import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';
const setRole=(env,role)=>env.sqlite.prepare('UPDATE app_users SET role=?').run(role);
const put=(ceo=8000000,director=7000000)=>request('/api/goals/executive',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({year:2026,ceo,director})});
test('Administrators and the executive director save executive targets; CEO has read access',async()=>{
 const env=environment();assert.equal((await worker.fetch(put(),env)).status,200);
 for(const role of ['ceo','executive-director','admin']){
  setRole(env,role);const result=await worker.fetch(request('/api/goals/executive?year=2026'),env);assert.equal(result.status,200);const data=await result.json();assert.equal(data.ceo,8000000);assert.equal(data.director,7000000);
  assert.equal((await worker.fetch(request('/api/goals/config'),env)).status,200);
  assert.equal((await worker.fetch(request('/api/goals/actuals?year=2026'),env)).status,200);
  if(role==='ceo')assert.equal((await worker.fetch(put(1,2),env)).status,403);
 }
});
test('All other roles are denied executive reads and writes without leaking into commercial config',async()=>{
 const env=environment();await worker.fetch(put(),env);
 for(const role of ['coordinator','commercial','stock','maintenance','dispatch','accounting']){
  setRole(env,role);assert.equal((await worker.fetch(request('/api/goals/executive?year=2026'),env)).status,403);assert.equal((await worker.fetch(put(),env)).status,403);
  const config=await (await worker.fetch(request('/api/goals/config'),env)).text();assert.ok(!config.includes('8000000'));assert.ok(!config.includes('7000000'));
 }
});
test('Validates amounts, preserves decimals, keeps years separate and commercial saves independent',async()=>{
 const env=environment();for(const value of [-1,'100',null,1e13])assert.equal((await worker.fetch(put(value),env)).status,400);
 assert.equal((await worker.fetch(put(100.55,0),env)).status,200);
 const config=await (await worker.fetch(request('/api/goals/config'),env)).json();assert.equal((await worker.fetch(request('/api/goals/config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(config.settings)}),env)).status,200);
 assert.equal((await (await worker.fetch(request('/api/goals/executive?year=2026'),env)).json()).ceo,100.55);
 assert.equal((await (await worker.fetch(request('/api/goals/executive?year=2027'),env)).json()).ceo,0);
});

test('Executive actuals count their linked sales and general revenue deduplicates commercial overlap',async()=>{
 const env=environment();await worker.fetch(put(),env);
 env.sqlite.prepare('INSERT INTO app_users (id,email,name,role,consultant_name,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?,?)').run('ceo-user','ceo@example.test','CEO','ceo','Danielle','fixture','2026','2026');
 env.sqlite.prepare('INSERT INTO app_users (id,email,name,role,consultant_name,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?,?)').run('director-user','director@example.test','Diretora','executive-director','Diretora Teste','fixture','2026','2026');
 env.sqlite.prepare('INSERT INTO goal_settings VALUES (2026,?,?,?)').run(JSON.stringify({year:2026,annual:{Danielle:1000,Nicholas:2000}}),'fixture','2026');
 for(const [name,amount] of [['Danielle',10000],['Nicholas',20000],['Diretora Teste',30000],['Nao elegivel',90000]])env.sqlite.prepare('INSERT INTO sales_history VALUES (2026,?,?,1,?,?,?,?)').run(name.toLowerCase(),name,amount,'fixture','fixture','2026');
 const result=await (await worker.fetch(request('/api/goals/executive?year=2026'),env)).json();
 assert.equal(result.monthly.CEO[0],100);assert.equal(result.monthly['Diretora executiva'][0],300);assert.equal(result.executiveMonthly[0],400);assert.equal(result.generalMonthly[0],600);assert.deepEqual(result.linked,{ceo:true,director:true});
 const commercial=await (await worker.fetch(request('/api/goals/actuals?year=2026'),env)).json();assert.equal(commercial.companyMonthly[0],300);assert.equal(commercial.monthly['Diretora Teste'],undefined);
});

test('Directorate base adds Workstation orders excluded from the imported monthly values',async()=>{
 const env=environment();
 for(const [id,role,name] of [['d','executive-director','Danielle'],['r','ceo','Rodrigo']])env.sqlite.prepare('INSERT INTO app_users (id,email,name,role,consultant_name,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?,?)').run(id,id+'@example.test',name,role,name,'fixture','2026','2026');
 env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run('c','MG|client','Cliente','MG','route','2026-01-01');
 const history=env.sqlite.prepare('INSERT INTO sales_history VALUES (2026,?,?,?,?,?,?,?)');
 for(const [name,month,cents] of [['Danielle',5,10000],['Rodrigo',6,30000]])history.run(name.toLowerCase(),name,month,cents,'Markdown colado.md · 2026-11-06','fixture','2026-11-06');
 const order=env.sqlite.prepare("INSERT INTO client_orders (id,client_id,project_key,payload,status,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,?,?,'generated',1,?,?,?,?)");
 for(const [client,name,month,value] of [['Sanesi','Danielle','05',10],['Remo','Danielle','05',20],['Prolagos','Rodrigo','06',30],['Holos','Rodrigo','06',40]]){
  const date=`2026-${month}-15T12:00:00Z`;order.run(client,'c',client,JSON.stringify({movement:'Venda',orderValue:value,snapshot:{consultant:name,client}}),'fixture','fixture',date,date);
 }
 const firehouseDate='2026-11-04T19:27:08.568Z';
 order.run('3c011b2a-8f7e-465b-8b80-3aa443da974a','c','Firehouse',JSON.stringify({movement:'Venda',orderValue:42270,snapshot:{consultant:'Danielle',client:'Firehouse'}}),'fixture','fixture',firehouseDate,firehouseDate);
 history.run('danielle','Danielle',11,4227000,'Markdown colado.md · 2026-11-06','fixture','2026-11-06');
 const result=await (await worker.fetch(request('/api/goals/executive?year=2026'),env)).json();
 assert.equal(result.monthly['Diretora executiva'][4],130);assert.equal(result.monthly['Diretora executiva'][10],42270);assert.equal(result.monthly.CEO[5],370);
 assert.equal(result.executiveMonthly[4],130);assert.equal(result.executiveMonthly[5],370);assert.equal(result.orderCount,4);
});
