import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';
const setRole=(env,role)=>env.sqlite.prepare('UPDATE app_users SET role=?').run(role);
const put=(ceo=8000000,director=7000000)=>request('/api/goals/executive',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({year:2026,ceo,director})});
test('Only administrators save executive targets; executive roles see both and all commercial targets',async()=>{
 const env=environment();assert.equal((await worker.fetch(put(),env)).status,200);
 for(const role of ['ceo','executive-director','admin']){
  setRole(env,role);const result=await worker.fetch(request('/api/goals/executive?year=2026'),env);assert.equal(result.status,200);const data=await result.json();assert.equal(data.ceo,8000000);assert.equal(data.director,7000000);
  assert.equal((await worker.fetch(request('/api/goals/config'),env)).status,200);
  assert.equal((await worker.fetch(request('/api/goals/actuals?year=2026'),env)).status,200);
  if(role!=='admin')assert.equal((await worker.fetch(put(1,2),env)).status,403);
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
