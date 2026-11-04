import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';

test('Owner can become executive director while retaining administrator permissions and linked sales',async()=>{
 const env=environment(),id='11111111-1111-4111-8111-111111111111';
 const put=request('/api/users/'+id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Danielle de Faria Lopes',email:'danielle.faria@borealtech.com.br',role:'executive-director',consultantName:'Danielle',active:true})});
 const changed=await worker.fetch(put,env);assert.equal(changed.status,200,await changed.clone().text());assert.equal((await changed.json()).user.role,'executive-director');
 assert.equal(env.sqlite.prepare('SELECT role FROM app_users WHERE id=?').get(id).role,'executive-director');
 env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update('fixture-admin-session').digest('hex'),id,Date.now()+3600000);
 const me=await (await worker.fetch(request('/api/me'),env)).json();assert.equal(me.user.role,'executive-director');assert.equal(me.user.roleName,'Diretora executiva');
 for(const path of ['/api/users','/api/clients','/api/orders/workflow','/api/orders/finalization','/api/inventory'])assert.equal((await worker.fetch(request(path),env)).status,200,path);
 env.sqlite.prepare('INSERT INTO sales_history VALUES (2026,?,?,1,?,?,?,?)').run('danielle','Danielle',267500,'fixture','fixture','2026');
 const result=await (await worker.fetch(request('/api/goals/executive?year=2026'),env)).json();assert.equal(result.monthly['Diretora executiva'][0],2675);
 const denied=await worker.fetch(request('/api/users/'+id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Danielle',email:'danielle.faria@borealtech.com.br',role:'commercial',consultantName:'Danielle',active:true})}),env);assert.equal(denied.status,400);
});
