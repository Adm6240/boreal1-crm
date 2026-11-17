import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';
const uid='88888888-8888-4888-8888-888888888888',other='77777777-7777-4777-8777-777777777777',admin='11111111-1111-4111-8111-111111111111',client='66666666-6666-4666-8666-666666666666';
const write=(path,body)=>request(path,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function call(token,path,body){return new Request('https://boreal.test'+path,{method:body?'PUT':'GET',headers:{cookie:'__Host-boreal-session='+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}
function fixture(){const env=environment();for(const [id,name,token]of [[uid,'Consultor A','a'],[other,'Consultor B','b']]){env.sqlite.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,?,'commercial',?,'fixture',0,1,'fixture','date','date')").run(id,id+'@example.test',name,name);env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),id,Date.now()+60000);}
 env.sqlite.prepare('INSERT INTO history_clients VALUES (?,?,?,?,?,?)').run(client,'cliente|MG','Cliente de outro consultor','MG','token','date');env.sqlite.prepare('INSERT INTO client_profiles (id,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?)').run(client,JSON.stringify({legalName:'Cliente de outro consultor',state:'MG',consultant:'Consultor B',commercial:{},delivery:{}}),other,other,'date','date');return env;}
const record={id:123,subject:'Minha tarefa delegada',client:'Cliente de outro consultor',clientProfileId:client,state:'MG',owner:'Consultor A',priority:'Normal',date:'2026-10-26',time:'09:00',type:'Tarefa',project:'Projeto A',completed:false,description:'Histórico',notes:[]};
test('Consultants read other consultants active and completed activities and client context without gaining ownership or write permissions',async()=>{
 const env=fixture(),bRecord={...record,owner:'Consultor B'};
 assert.equal((await worker.fetch(call('b','/api/activities',{revision:0,records:[bRecord,{...bRecord,id:125,completed:true,description:'Atendimento anterior do colega'}]}),env)).status,200);
 env.sqlite.prepare("INSERT INTO import_records (kind,source_key,client_id,payload,revision,author_id,created_at) VALUES ('Atividades','historic-b',?,?,1,?,'date')").run(client,JSON.stringify({owner:'Consultor B',label:'Importada do Pipedrive',row:{nota:'Histórico importado',concluida:'SIM',negocio_titulo:'Projeto B',data_vencimento:'2026-10-10'}}),other);
 const data=await (await worker.fetch(call('a','/api/imports/data'),env)).json();assert.equal(data.activities.length,3);assert.ok(data.activities.every(a=>a.readOnly===true));assert.equal(data.activities.filter(a=>a.completed).length,2);assert.ok(data.activities.some(a=>a.description==='Atendimento anterior do colega'));
 const imported=data.activities.find(a=>typeof a.importRecordId==='number'),shared=data.activities.find(a=>String(a.importRecordId).startsWith('shared:'));
 assert.equal((await worker.fetch(call('a',`/api/imports/activities/${imported.importRecordId}`,{revision:imported.revision,activity:{...imported,completed:false}}),env)).status,403);
 assert.equal((await worker.fetch(call('a',`/api/shared-activities/${other}/${bRecord.id}`,{revision:shared.revision,activity:{...shared,completed:true}}),env)).status,403);
 assert.equal((await worker.fetch(call('a','/api/client-history?client=Cliente%20de%20outro%20consultor&state=MG'),env)).status,200);
 assert.equal((await worker.fetch(call('a',`/api/clients/${client}/notes`),env)).status,200);
 assert.equal((await worker.fetch(call('a','/api/project-stages?client=Cliente%20de%20outro%20consultor&state=MG'),env)).status,200);
 assert.equal((await worker.fetch(call('a','/api/project-stages?client=Cliente%20de%20outro%20consultor&state=MG',{project:'Projeto B',stage:'Concluído'}),env)).status,403);
 const profiles=(await (await worker.fetch(call('a','/api/clients'),env)).json()).clients;assert.equal(profiles.find(p=>p.id===client).consultant,'Consultor B');
 assert.equal((await (await worker.fetch(call('a','/api/activities'),env)).json()).records.length,0);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM client_access WHERE user_id=?').get(uid).n,0);
});
test('Shared activities include every assignee independently of source user and account owner, without duplication',async()=>{
 const env=fixture();assert.equal((await worker.fetch(write('/api/activities',{revision:0,records:[record,{...record,id:124,owner:'Consultor B',subject:'Outra tarefa'}]}),env)).status,200);
 const data=await (await worker.fetch(call('a','/api/imports/data'),env)).json();assert.equal(data.activities.length,2);const assigned=data.activities[0];assert.equal(assigned.subject,record.subject);assert.equal(assigned.owner,'Consultor A');assert.equal(assigned.clientProfileId,client);assert.match(assigned.importRecordId,/^shared:/);assert.ok(Number.isSafeInteger(assigned.id));
 const profiles=await (await worker.fetch(call('a','/api/clients'),env)).json();assert.equal(profiles.clients[0].consultant,'Consultor B');
 const repeat=await (await worker.fetch(call('a','/api/imports/data'),env)).json();assert.deepEqual(repeat.activities,data.activities);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM import_records').get().n,0);
 assert.equal((await worker.fetch(call('a','/api/client-history?client=Cliente%20de%20outro%20consultor&state=MG'),env)).status,200);
});
test('Assignee can complete a delegated activity; unrelated users, stale writes and reassigning others are rejected',async()=>{
 const env=fixture();await worker.fetch(write('/api/activities',{revision:0,records:[record,{...record,id:124,owner:'Consultor B'}]}),env);const assigned=(await (await worker.fetch(call('a','/api/imports/data'),env)).json()).activities[0],path=`/api/shared-activities/${admin}/123`,body={revision:assigned.revision,activity:{...assigned,completed:true}};
 assert.equal((await worker.fetch(call('b',path,body),env)).status,403);assert.equal((await worker.fetch(call('a',path,{...body,activity:{...body.activity,owner:'Consultor B'}}),env)).status,403);
 const response=await worker.fetch(call('a',path,body),env);assert.equal(response.status,200,await response.clone().text());assert.equal((await worker.fetch(call('a',path,body),env)).status,409);
 const stored=env.sqlite.prepare('SELECT payload,revision FROM user_activities WHERE user_id=?').get(admin),rows=JSON.parse(stored.payload);assert.equal(rows[0].completed,true);assert.equal(rows[0].id,123);assert.equal(rows[0].owner,'Consultor A');assert.deepEqual(rows[1],{...record,id:124,owner:'Consultor B'});assert.equal(stored.revision,2);assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_profiles WHERE id=?').get(client).payload).consultant,'Consultor B');
 assert.equal((await worker.fetch(write('/api/activities',{revision:1,records:[record]}),env)).status,409);const reloaded=(await (await worker.fetch(call('a','/api/imports/data'),env)).json()).activities;assert.equal(reloaded.length,2);assert.equal(reloaded[0].completed,true);
});
test('Assigned activity deletion is authorized and does not remove other activities',async()=>{
 const env=fixture();await worker.fetch(write('/api/activities',{revision:0,records:[record,{...record,id:124,owner:'Consultor B'}]}),env);const assigned=(await (await worker.fetch(call('a','/api/imports/data'),env)).json()).activities[0],path=`https://boreal.test/api/shared-activities/${admin}/123`;
 const del=(token,revision)=>new Request(path,{method:'DELETE',headers:{cookie:'__Host-boreal-session='+token,'Content-Type':'application/json'},body:JSON.stringify({revision})});assert.equal((await worker.fetch(del('b',assigned.revision),env)).status,403);assert.equal((await worker.fetch(del('a','stale'),env)).status,409);assert.equal((await worker.fetch(del('a',assigned.revision),env)).status,200);assert.equal((await (await worker.fetch(call('a','/api/imports/data'),env)).json()).activities.length,1);const rows=JSON.parse(env.sqlite.prepare('SELECT payload FROM user_activities WHERE user_id=?').get(admin).payload);assert.ok(rows[0].deletedAt);assert.equal(rows[1].id,124);
});
