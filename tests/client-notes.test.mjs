import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';
import {applyClientActivities} from '../server/activity-file-import.mjs';
import {applyContactImport} from '../server/contact-file-import.mjs';
import {prepareContacts} from '../server/pipedrive-contacts-parser.mjs';
import {planNotesImport,applyNotesImport,verifyNotesImport,notesImportMaintenance} from '../server/client-notes.mjs';
import '../public/assets/pipedrive-notes-parser.js';
const auth={role:'admin',id:'11111111-1111-4111-8111-111111111111',authId:'fixture'},baselineHash='a'.repeat(64),sourceHash='b'.repeat(64);
const note=(id,extra={})=>({id:String(id),line:Number(id)+1,html:'<div><strong>Ano 2025</strong></div><p>Informação real do cliente</p>',author:'Viviane Ferreira',addedAt:'2019-08-28 16:33:00',updatedAt:'2025-01-10 09:00:00',pinned:true,...extra});
const body=rows=>({format:'pipedrive-client-notes-v1',filename:'notes.xlsx',baselineHash,sourceHash,rows});
async function seed(){
 const env=environment(),activities=[{ID:10,Cliente:'Cebi','ID da organização':1,'ID da pessoa de contato':100},{ID:20,Cliente:'Leveros','ID da organização':1,'ID da pessoa de contato':200}];
 await applyClientActivities(env,{format:'client-activities-v1',sourceHash:baselineHash,rows:activities.map(a=>({kind:'Atividades',row:{importar:'SIM',atividade_id:String(a.ID),cliente_nome:a.Cliente,assunto:'Atividade '+a.ID,negocio_id:String(a.ID+1000),contato_id:String(a['ID da pessoa de contato']),concluida:'NÃO',responsavel_original:'Danielle',pre_cadastro:true}}))},auth);
 await applyContactImport(env,{format:'existing-client-contacts-v1',filename:'people.xlsx',sourceHash:'c'.repeat(64),activityHash:'d'.repeat(64),baselineHash,rows:prepareContacts(activities,activities.map(a=>({ID:a['ID da pessoa de contato'],Nome:'Contato '+a.ID,'ID da organização':1,'Organização':'Agua_SP'})))},auth);
 return env;
}
async function apply(env,rows){const b=body(rows),plan=await planNotesImport(env,b,auth);return applyNotesImport(env,{...b,previewId:plan.previewId,epoch:plan.epoch},auth);}

test('Pipedrive note parser preserves HTML, original IDs, dates, author and pin flags; duplicated IDs are rejected',()=>{
 const original={ID:12,'Conteúdo':'<b>Ano 2025</b><div>Equipamentos: XM7-40</div>','Organização':'Agua_SP','ID da organização':42,'Pessoa de contato':'Marcelo','ID da pessoa de contato':10,'Título do negócio':'Cebi','ID do negócio':5,'Data adicionada':'2019-08-28 16:33:00','Atualizado em':'2025-01-10 10:00:00','Usuário':'Viviane','Anotação fixada ao negócio':'Sim'};
 const n=BorealNotesParser.parse([original])[0];assert.equal(n.id,'12');assert.equal(n.html,original.Conteúdo);assert.equal(n.personId,'10');assert.equal(n.organizationId,'42');assert.equal(n.dealTitle,'Cebi');assert.equal(n.author,'Viviane');assert.equal(n.addedAt,original['Data adicionada']);assert.equal(n.pinned,true);assert.deepEqual(n.original,original);
 assert.throws(()=>BorealNotesParser.parse([original,original]),/repetido/);assert.throws(()=>BorealNotesParser.parse([{Assunto:'Atividade'}]),/exportação de Notas/);
});
test('Exact deal, person and client aliases resolve notes; group labels and contradictory identities never merge clients',async()=>{
 const env=await seed();await applyClientActivities(env,{format:'client-activities-v1',sourceHash:'e'.repeat(64),rows:[{kind:'Atividades',row:{importar:'SIM',atividade_id:'30',cliente_nome:'Fora da base',assunto:'Outro',concluida:'NÃO',responsavel_original:'Danielle',pre_cadastro:true}}]},auth);
 const plan=await planNotesImport(env,body([note(1,{dealTitle:'Cebi',personId:'100',organization:'Agua_SP',organizationId:'1'}),note(2,{dealId:'1020'}),note(3,{personId:'100'}),note(4,{dealTitle:'Fora da base'}),note(5,{organization:'Agua_SP',organizationId:'1'}),note(6,{dealTitle:'Cebi',personId:'200'}),note(7,{person:'Contato 10'}),note(8,{html:''})]),auth);
 assert.equal(plan.counts.ready,3);assert.equal(plan.counts.outsideBase,1);assert.equal(plan.counts.ambiguous,1);assert.equal(plan.counts.conflict,1);assert.equal(plan.counts.unresolved,1);assert.equal(plan.counts.invalid,1);assert.equal(plan.counts.newClients,0);assert.deepEqual(plan.ready.map(n=>n.client),['Cebi','Leveros','Cebi']);assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_notes').get().n,0);
 const c=env.sqlite.prepare("SELECT id,payload FROM client_profiles WHERE json_extract(payload,'$.legalName')='Cebi'").get(),p=JSON.parse(c.payload);p.legalName='Cebi Informática';env.sqlite.prepare('UPDATE client_profiles SET payload=?,revision=revision+1 WHERE id=?').run(JSON.stringify(p),c.id);assert.equal((await planNotesImport(env,body([note(9,{dealTitle:'Cebi'})]),auth)).ready[0].client,'Cebi Informática');
});
test('Note import is idempotent, preserves author and source content and leaves clients, contacts, activities and users intact',async()=>{
 const env=await seed(),before=await verifyNotesImport(env,sourceHash),html='<strong>Parceria</strong><div>Contrato e equipamentos</div>';
 assert.equal((await apply(env,[note(1,{dealTitle:'Cebi',html}),note(2,{personId:'200',pinned:false})])).counts.ready,2);
 const after=await verifyNotesImport(env,sourceHash);assert.equal(after.totals.notes,2);assert.equal(after.totals.clients,2);for(const key of ['profileDigest','activityDigest','contactDigest','personalDigest'])assert.equal(after[key],before[key]);
 const saved=env.sqlite.prepare("SELECT * FROM client_notes WHERE id='pd-note-1'").get();assert.equal(saved.html,html);assert.equal(saved.author,'Viviane Ferreira');assert.equal(saved.added_at,'2019-08-28 16:33:00');assert.equal(saved.pinned,1);assert.equal(JSON.parse(saved.source_payload).baselineHash,baselineHash);
 const replay=await apply(env,[note(1,{dealTitle:'Cebi',html}),note(2,{personId:'200',pinned:false})]);assert.equal(replay.counts.ready,0);assert.equal(replay.counts.duplicates,2);assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM app_users').get().n,1);
 const conflict=await planNotesImport(env,body([note(1,{dealTitle:'Leveros'})]),auth);assert.equal(conflict.counts.conflict,1);assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_notes').get().n,2);
});
test('Historical business names cannot borrow another client contact; a holding does not replace an identified business',async()=>{
 const env=await seed(),plan=await planNotesImport(env,body([note(1,{dealTitle:'São Marcos Laboratório',personId:'100',organization:'Cebi'}),note(2,{dealTitle:'Cebi',personId:'100',organization:'Leveros'}),note(3,{dealTitle:'Cébi',personId:'100'})]),auth);
 assert.equal(plan.counts.ready,2);assert.equal(plan.counts.unresolved,1);assert.deepEqual(plan.ready.map(note=>note.client),['Cebi','Cebi']);assert.equal(plan.ready.some(note=>note.id==='1'),false);
});
test('Changed previews, duplicated IDs and concurrent disappearance abort without partial notes',async()=>{
 const env=await seed(),b=body([note(1,{dealTitle:'Cebi'}),note(2,{dealTitle:'Leveros'})]),preview=await planNotesImport(env,b,auth);
 await assert.rejects(()=>applyNotesImport(env,{...b,previewId:'wrong'},auth),e=>e.status===409);await assert.rejects(()=>planNotesImport(env,body([note(1),note(1)]),auth),/repetido/);
 const batch=env.DB.batch;env.DB.batch=async statements=>{env.sqlite.prepare("UPDATE client_profiles SET revision=revision+1 WHERE json_extract(payload,'$.legalName')='Leveros'").run();return batch(statements);};await assert.rejects(()=>applyNotesImport(env,{...b,previewId:preview.previewId},auth),e=>e.status===409);
 assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_notes').get().n,0);assert.equal(env.sqlite.prepare("SELECT COUNT(*) AS n FROM security_events WHERE action='client_notes_imported'").get().n,0);
});
test('Notes for pre-registered clients have 50-row pages and enforce the authenticated consultant wallet and admin-only import',async()=>{
 const env=await seed();await apply(env,Array.from({length:51},(_,i)=>note(i+1,{dealTitle:'Cebi',pinned:false})));
 const id=env.sqlite.prepare("SELECT id FROM client_profiles WHERE json_extract(payload,'$.legalName')='Cebi'").get().id,url=`/api/clients/${id}/notes`;
 let response=await worker.fetch(request(url),env),page=await response.json();assert.equal(response.status,200);assert.equal(page.notes.length,50);assert.equal(page.hasMore,true);page=await (await worker.fetch(request(url+'?offset=50'),env)).json();assert.equal(page.notes.length,1);assert.equal(page.hasMore,false);
 const uid='88888888-8888-4888-8888-888888888888';env.sqlite.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,'Outro','commercial','Outro','fixture-hash',0,1,'fixture','2026-10-26','2026-10-26')").run(uid,'other@example.test');env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update('notes-commercial').digest('hex'),uid,Date.now()+60000);
 const call=(path,options={})=>new Request('https://boreal.test'+path,{...options,headers:{cookie:'__Host-boreal-session=notes-commercial',...options.headers}});
 assert.equal((await worker.fetch(call(url),env)).status,403);assert.equal((await worker.fetch(call('/api/imports/notes/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body([note(99)]))}),env)).status,403);
 env.sqlite.prepare("UPDATE app_users SET consultant_name='Danielle' WHERE id=?").run(uid);assert.equal((await worker.fetch(call(url),env)).status,200);env.sqlite.prepare("UPDATE app_users SET role='stock' WHERE id=?").run(uid);assert.equal((await worker.fetch(call(url),env)).status,403);assert.equal((await worker.fetch(new Request('https://boreal.test'+url),env)).status,401);
});
test('Deleting a client removes only its own imported notes through the schema relationship',async()=>{
 const env=await seed();await apply(env,[note(1,{dealTitle:'Cebi'}),note(2,{dealTitle:'Leveros'})]);const id=env.sqlite.prepare("SELECT id FROM client_profiles WHERE json_extract(payload,'$.legalName')='Cebi'").get().id;env.sqlite.prepare('DELETE FROM client_profiles WHERE id=?').run(id);assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_notes').get().n,1);assert.equal(env.sqlite.prepare('SELECT id FROM client_notes').get().id,'pd-note-2');
});
test('Scoped note import rejects changed files, wrong bases, expired credentials and non-administrators',async()=>{
 const env=await seed(),token='f'.repeat(64);env.BOREAL_NOTES_IMPORT_TOKEN_SHA256=createHash('sha256').update(token).digest('hex');env.BOREAL_NOTES_IMPORT_EXPIRES_AT=new Date(Date.now()+60000).toISOString();env.BOREAL_NOTES_IMPORT_SOURCE_SHA256=sourceHash;env.BOREAL_NOTES_IMPORT_BASELINE_SHA256=baselineHash;
 const b=body([note(1,{dealTitle:'Cebi'})]),call=override=>notesImportMaintenance(new Request('https://boreal.test/api/maintenance/client-notes-20261026',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({...b,action:'preview',...override})}),env);
 await assert.rejects(()=>planNotesImport(env,b,{role:'commercial'}),e=>e.status===403);await assert.rejects(()=>call({sourceHash:'e'.repeat(64)}),e=>e.status===403);await assert.rejects(()=>call({baselineHash:'e'.repeat(64)}),e=>e.status===403);assert.equal((await call({})).counts.ready,1);env.BOREAL_NOTES_IMPORT_EXPIRES_AT=new Date(0).toISOString();await assert.rejects(()=>call({}),e=>e.status===403);
});
