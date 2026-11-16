import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';
import {deleteInactiveUser} from '../server/users.mjs';
import {sharedActivities} from '../server/shared-activities.mjs';
const owner='11111111-1111-4111-8111-111111111111';
function seed(env,{role='commercial',active=0,name='Conta de teste',createdBy='fixture'}={}){
 const id=crypto.randomUUID(),token=crypto.randomUUID(),email=id+'@example.test',userCode='ID-'+id;
 env.sqlite.prepare('INSERT INTO app_users(id,user_code,email,name,role,consultant_name,active,must_change_password,password_hash,auth_user_id,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,0,?,?,?,?,?)').run(id,userCode,email,name,role,name,active,'fixture-unused-hash','auth-'+id,createdBy,'2026','2026');
 env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),id,Date.now()+3600000);
 return {id,token,email,userCode,name,role};
}
const del=(env,id)=>worker.fetch(request('/api/users/'+id,{method:'DELETE'}),env);
async function ok(r,status=200){assert.equal(r.status,status,await r.clone().text());return r.json();}
const as=(actor,path,options={})=>new Request('https://boreal.test'+path,{...options,headers:{cookie:'__Host-boreal-session='+actor.token,'content-type':'application/json'}});
test('Administrator excludes inactive accounts of every profile and removes their login credentials and sessions',async()=>{
 const env=environment();
 for(const role of ['commercial','maintenance','stock','dispatch','accounting','technical-director','coordinator','admin','ceo','executive-director']){
  const user=seed(env,{role});await ok(await del(env,user.id));
  const listed=await ok(await worker.fetch(request('/api/users'),env));assert.ok(!listed.users.some(u=>u.id===user.id));
  const historical=env.sqlite.prepare('SELECT * FROM app_users WHERE id=?').get(user.id);assert.ok(historical.deleted_at);assert.equal(historical.deleted_by,owner);assert.equal(historical.active,0);assert.equal(historical.password_hash,null);assert.equal(historical.auth_user_id,null);assert.equal(historical.user_code,null);assert.notEqual(historical.email,user.email);assert.equal(historical.name,user.name);
  assert.equal(env.sqlite.prepare('SELECT count(*) n FROM app_sessions WHERE user_id=?').get(user.id).n,0);
  assert.equal((await worker.fetch(as(user,'/api/me'),env)).status,401);
  assert.equal((await del(env,user.id)).status,404);
 }
 const director=seed(env,{role:'technical-director',active:1});const team=await ok(await worker.fetch(as(director,'/api/maintenance-team'),env));assert.equal(team.accounts.length,0);
 assert.equal(env.sqlite.prepare("SELECT count(*) n FROM security_events WHERE action='user_deleted'").get().n,10);
});
test('Exclusion preserves personal activities, imported history, order attribution and the identity used by historical joins',async()=>{
 const env=environment(),user=seed(env,{name:'Pessoa histórica'}),activities=[{id:120,subject:'Visita concluída',client:'Cliente histórico',owner:user.name,completed:true}];
 env.sqlite.prepare('INSERT INTO user_activities(user_id,payload,revision,updated_at) VALUES (?,?,1,?)').run(user.id,JSON.stringify(activities),'2026');
 env.sqlite.prepare("INSERT INTO history_clients(id,legacy_key,name,state,route_token,created_at) VALUES ('historic-client','historic-client','Cliente histórico','MG','historic-route','2026')").run();
 env.sqlite.prepare("INSERT INTO client_access VALUES ('historic-client',?,?)").run(user.id,owner);
 env.sqlite.prepare("INSERT INTO client_orders(id,client_id,project_key,payload,status,revision,author_id,updated_by,created_at,updated_at,workflow) VALUES (?,'historic-client','historic-project',?,'completed',1,?,?,'2026','2026','{}')").run(crypto.randomUUID(),JSON.stringify({snapshot:{consultant:user.name},items:[]}),user.id,user.id);
 await ok(await del(env,user.id));
 assert.deepEqual(JSON.parse(env.sqlite.prepare('SELECT payload FROM user_activities WHERE user_id=?').get(user.id).payload),activities);
 assert.equal((await sharedActivities(env,{id:owner,role:'admin'}))[0].owner,user.name);
 const order=env.sqlite.prepare('SELECT o.author_id,u.name FROM client_orders o JOIN app_users u ON u.id=o.author_id').get();assert.equal(order.author_id,user.id);assert.equal(order.name,user.name);
 assert.equal(env.sqlite.prepare('SELECT count(*) n FROM client_access WHERE user_id=?').get(user.id).n,0);
});
test('Only administrators exclude users, and active, owner and self accounts are protected',async()=>{
 const env=environment(),target=seed(env),active=seed(env,{active:1});
 assert.equal((await del(env,active.id)).status,409);assert.equal((await del(env,owner)).status,409);
 for(const role of ['maintenance','technical-director','stock','coordinator','commercial','ceo']){
  const actor=seed(env,{role,active:1});assert.equal((await worker.fetch(as(actor,'/api/users/'+target.id,{method:'DELETE'}),env)).status,403,role);
 }
 await assert.rejects(()=>deleteInactiveUser(env,target.id,{id:target.id,role:'admin'}),/não pode ser excluída/);
 env.sqlite.prepare('UPDATE app_users SET active=0 WHERE id=?').run(owner);await assert.rejects(()=>deleteInactiveUser(env,owner,{id:target.id,role:'admin'}),/não pode ser excluída/);
});
test('Deleted logins cannot be edited or reset; their former email and ID can be registered again with a new identity',async()=>{
 const env=environment(),user=seed(env,{role:'maintenance'});await ok(await del(env,user.id));
 const update={name:user.name,email:user.email,userCode:user.userCode,role:user.role,active:true};
 assert.equal((await worker.fetch(request('/api/users/'+user.id,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(update)}),env)).status,404);
 assert.equal((await worker.fetch(request('/api/users/'+user.id+'/password',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'New-exclusive-fixture-2026!'})}),env)).status,404);
 assert.equal((await worker.fetch(request('/api/users/'+user.id+'/avatar'),env)).status,404);
 const login=await worker.fetch(new Request('https://boreal.test/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:user.email,password:'fixture-unused-hash'})}),env);assert.equal(login.status,401);
 const created=await ok(await worker.fetch(request('/api/users',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...update,password:'Brand-new-fixture-login-2026!'})}),env),201);assert.notEqual(created.user.id,user.id);assert.equal(created.user.userCode,user.userCode);assert.equal(created.user.email,user.email);assert.ok(env.sqlite.prepare('SELECT deleted_at FROM app_users WHERE id=?').get(user.id).deleted_at);
});
test('Reactivation during exclusion aborts all changes atomically',async()=>{
 const env=environment(),user=seed(env),batch=env.DB.batch;
 env.DB.batch=async statements=>{env.sqlite.prepare('UPDATE app_users SET active=1 WHERE id=?').run(user.id);return batch(statements);};
 await assert.rejects(()=>deleteInactiveUser(env,user.id,{id:owner,role:'admin'}));
 const row=env.sqlite.prepare('SELECT active,deleted_at,email FROM app_users WHERE id=?').get(user.id);assert.equal(row.active,1);assert.equal(row.deleted_at,null);assert.equal(row.email,user.email);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM app_sessions WHERE user_id=?').get(user.id).n,1);assert.equal(env.sqlite.prepare("SELECT count(*) n FROM security_events WHERE action='user_deleted'").get().n,0);
});
const until=async p=>{for(let i=0;i<160;i++){if(p())return;await new Promise(r=>setTimeout(r,10));}assert.fail('UI did not finish');};
test('Administrator sees Excluir conta for inactive accounts and can cancel or confirm the removal',async()=>{
 const env=environment(),inactive=seed(env,{name:'Conta desativada'}),active=seed(env,{active:1,name:'Conta ativa'}),dom=new JSDOM(readFileSync('public/index.html','utf8'),{url:'https://boreal.test',runScripts:'outside-only'}),w=dom.window;
 try{
  let allow=false,deletes=0;w.confirm=()=>allow;w.scrollTo=()=>{};
  w.fetch=async(path,options={})=>{if(options.method==='DELETE')deletes++;return worker.fetch(request(path,options),env);};
  w.sessionStorage.setItem('boreal-tab-user',owner);w.eval(readFileSync('public/assets/auth.js','utf8'));w.eval(readFileSync('public/assets/app.js','utf8'));w.eval(readFileSync('public/assets/settings.js','utf8'));w.eval(readFileSync('public/assets/users.js','utf8'));await w.BorealAuth.ready;await until(()=>w.document.querySelector('[data-delete-user]'));
  w.document.querySelector('.sidebar [data-view="settings"]').click();w.document.querySelector('[data-settings-tab="users"]').click();
  assert.ok(w.document.getElementById('settings').classList.contains('active'));assert.ok(w.document.querySelector('[data-settings-pane="users"]').classList.contains('active'));
  const button=w.document.querySelector('[data-delete-user="'+inactive.id+'"]');assert.equal(button.textContent,'Excluir conta');assert.equal(w.document.querySelector('[data-delete-user="'+active.id+'"]'),null);assert.equal(w.document.querySelector('[data-delete-user="'+owner+'"]'),null);
  button.click();assert.equal(deletes,0);assert.equal(env.sqlite.prepare('SELECT deleted_at FROM app_users WHERE id=?').get(inactive.id).deleted_at,null);
  allow=true;button.click();await until(()=>!w.document.querySelector('[data-delete-user="'+inactive.id+'"]'));assert.equal(deletes,1);assert.ok(env.sqlite.prepare('SELECT deleted_at FROM app_users WHERE id=?').get(inactive.id).deleted_at);assert.match(w.document.getElementById('toast').textContent,/Conta excluída/);
 }finally{w.close();}
});
