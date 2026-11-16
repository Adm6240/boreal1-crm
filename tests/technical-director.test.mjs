import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import bcrypt from 'bcryptjs';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';

function account(env,role,name=role){
 const id=crypto.randomUUID(),token=crypto.randomUUID();
 env.sqlite.prepare('INSERT INTO app_users(id,email,user_code,name,role,active,must_change_password,password_hash,created_by,created_at,updated_at) VALUES (?,?,?,?,?,1,0,?,?,?,?)').run(id,id+'@example.test',id,name,role,'fixture-unused-hash','fixture','2026','2026');
 env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),id,Date.now()+3600000);
 return {id,token};
}
const as=(a,path,body,method=body===undefined?'GET':'POST')=>new Request('https://boreal.test'+path,{method,headers:{cookie:'__Host-boreal-session='+a.token,'content-type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})});
async function jsonOk(response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}

test('Director inherits Maintenance access and cannot administer users, CRM, inventory or another sector',async()=>{
 const env=environment(),director=account(env,'technical-director'),maintenance=account(env,'maintenance');
 const me=await jsonOk(await worker.fetch(as(director,'/api/me'),env));assert.equal(me.user.role,'technical-director');assert.equal(me.user.roleName,'Diretor Técnico');
 for(const path of ['/api/maintenance','/api/maintenance/service-pilot','/api/orders/workflow','/api/parts-requests']){
  const a=await worker.fetch(as(director,path),env),b=await worker.fetch(as(maintenance,path),env);assert.equal(a.status,200,path);assert.equal(a.status,b.status,path);
 }
 for(const path of ['/api/users','/api/clients','/api/inventory','/api/integrations/access'])assert.equal((await worker.fetch(as(director,path),env)).status,403,path);
 assert.equal((await worker.fetch(as(director,'/api/users',{role:'admin',name:'Injected',email:'injected@example.test',password:'Injection-secret-2026'}),env)).status,403);
 assert.equal((await worker.fetch(as(director,'/api/users/'+maintenance.id,{role:'admin',name:'Injected',email:'injected@example.test'},'PUT'),env)).status,403);
 assert.equal((await worker.fetch(as(director,'/api/orders/workflow/'+crypto.randomUUID(),{module:'stock',action:'stock_intake',revision:1}),env)).status,403);
 env.sqlite.prepare('UPDATE app_users SET must_change_password=1 WHERE id=?').run(director.id);
 assert.equal((await worker.fetch(as(director,'/api/maintenance-team'),env)).status,403);
});

test('Persistent team additions and exclusions drive workflow and parts selectors without deleting history or logins',async()=>{
 const env=environment(),director=account(env,'technical-director'),maintenance=account(env,'maintenance','Técnico com login');
 for(const role of ['maintenance','stock','commercial']){
  const actor=account(env,role),list=await jsonOk(await worker.fetch(as(actor,'/api/maintenance-team'),env));assert.equal(list.canManage,false);assert.equal(list.accounts,undefined);
  for(const method of ['POST','DELETE'])assert.equal((await worker.fetch(as(actor,'/api/maintenance-team',{name:'Invasão'},method),env)).status,403);
 }
 const route='/api/maintenance-team';
 assert.equal((await worker.fetch(as(director,route,null),env)).status,400);
 await jsonOk(await worker.fetch(as(director,route,{name:'José Novo'}),env));
 assert.equal((await worker.fetch(as(director,route,{name:' jose novo '}),env)).status,409);
 const workflow=await jsonOk(await worker.fetch(as(maintenance,'/api/orders/workflow'),env));assert.ok(workflow.technicians.some(t=>t.name==='José Novo'));
 const parts=await jsonOk(await worker.fetch(as(maintenance,'/api/parts-requests'),env));assert.ok(parts.technicians.some(t=>t.id==='team:José Novo'));
 // A real order accepts the newly created name, then retains it after exclusion.
 env.sqlite.prepare("INSERT INTO history_clients(id,legacy_key,name,state,route_token,created_at) VALUES ('team-client','team-client','Cliente','MG','team-route','2026')").run();
 const orderId=crypto.randomUUID();
 env.sqlite.prepare("INSERT INTO client_orders(id,client_id,project_key,payload,status,revision,author_id,updated_by,created_at,updated_at,workflow) VALUES (?,'team-client','team-project',?,'maintenance',1,'fixture','fixture','2026','2026','{}')").run(orderId,JSON.stringify({id:orderId,snapshot:{client:'Cliente'},items:[]}));
 const path='/api/orders/workflow/'+orderId,started=await jsonOk(await worker.fetch(as(director,path,{module:'maintenance',action:'maintenance_start',revision:1,technicians:['José Novo']}),env));assert.deepEqual(started.order.workflow.technicians,['José Novo']);
 await jsonOk(await worker.fetch(as(director,route,{name:'José Novo'},'DELETE'),env));
 const after=await jsonOk(await worker.fetch(as(maintenance,'/api/orders/workflow'),env));assert.ok(!after.technicians.some(t=>t.name==='José Novo'));assert.deepEqual(after.orders[0].workflow.technicians,['José Novo']);
 await jsonOk(await worker.fetch(as(director,path,{module:'maintenance',action:'maintenance_finish',revision:2,configurationNotes:'Concluído após exclusão do cadastro.'}),env));
 await jsonOk(await worker.fetch(as(director,route,{name:'Técnico com login'},'DELETE'),env));
 assert.equal((await worker.fetch(as(maintenance,'/api/me'),env)).status,200);
 assert.ok(!(await jsonOk(await worker.fetch(as(maintenance,'/api/parts-requests'),env))).technicians.some(t=>t.name==='Técnico com login'));
 assert.equal(env.sqlite.prepare('SELECT count(*) n FROM security_events WHERE action IN (?,?)').get('maintenance_technician_added','maintenance_technician_removed').n,3);
 // Starting another order with the excluded technician is rejected.
 env.sqlite.prepare("UPDATE client_orders SET status='maintenance',revision=3 WHERE id=?").run(orderId);
 assert.equal((await worker.fetch(as(director,path,{module:'maintenance',action:'maintenance_start',revision:3,technicians:['José Novo']}),env)).status,400);
});

test('Director resets only Maintenance passwords, revokes sessions and forces a personal password',async()=>{
 const env=environment(),director=account(env,'technical-director'),maintenance=account(env,'maintenance'),plain=account(env,'maintenance','Outra manutenção');
 const route='/api/users/'+maintenance.id+'/password',password='Exclusive-reset-2026!';
 assert.equal((await worker.fetch(as(plain,route,{password}),env)).status,403);
 for(const role of ['admin','commercial','stock','technical-director']){
  const target=account(env,role);assert.equal((await worker.fetch(as(director,'/api/users/'+target.id+'/password',{password,role:'maintenance'}),env)).status,403,role);
 }
 const list=await jsonOk(await worker.fetch(as(director,'/api/maintenance-team'),env));assert.ok(list.accounts.some(u=>u.id===maintenance.id));assert.ok(!list.accounts.some(u=>u.id===director.id));assert.ok(list.accounts.every(u=>!('password_hash' in u)));
 await jsonOk(await worker.fetch(as(director,route,{password}),env));
 assert.equal((await worker.fetch(as(maintenance,'/api/me'),env)).status,401);
 const row=env.sqlite.prepare('SELECT password_hash,must_change_password FROM app_users WHERE id=?').get(maintenance.id);assert.equal(row.must_change_password,1);assert.ok(await bcrypt.compare(password,row.password_hash));
 const login=await jsonOk(await worker.fetch(new Request('https://boreal.test/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:maintenance.id+'@example.test',password})}),env));assert.equal(login.user.mustChangePassword,true);
});

test('Administrator creates the new profile with ID login and mandatory first password change',async()=>{
 const env=environment();const r=await worker.fetch(request('/api/users',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Diretor Técnico',userCode:'DIRETOR-TECNICO',role:'technical-director',password:'Director-temporary-2026!'})}),env);
 const data=await jsonOk(r,201);assert.equal(data.user.role,'technical-director');assert.equal(data.user.email,'');assert.equal(data.user.mustChangePassword,true);
 const response=await worker.fetch(new Request('https://boreal.test/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'DIRETOR-TECNICO',password:'Director-temporary-2026!'})}),env);const login=await jsonOk(response);assert.equal(login.user.roleName,'Diretor Técnico');assert.equal(login.user.mustChangePassword,true);
});

const until=async predicate=>{for(let i=0;i<150;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}assert.fail('UI did not finish');};
test('Director UI adds and removes names and resets a Maintenance account without exposing general user settings',async()=>{
 const env=environment(),actor=account(env,'technical-director'),maintenance=account(env,'maintenance','Manutenção');
 const dom=new JSDOM(readFileSync('public/index.html','utf8'),{url:'https://boreal.test',runScripts:'outside-only'}),w=dom.window;
 const currentPassword='Ricardo-current-fixture-2026!';env.sqlite.prepare('UPDATE app_users SET password_hash=? WHERE id=?').run(await bcrypt.hash(currentPassword,4),actor.id);let sessionToken=actor.token;
 try{
  w.confirm=()=>true;w.scrollTo=()=>{};
  w.fetch=async(path,opts={})=>{const response=await worker.fetch(new Request('https://boreal.test'+path,{...opts,headers:{...opts.headers,cookie:'__Host-boreal-session='+sessionToken}}),env);const match=response.headers.get('set-cookie')?.match(/__Host-boreal-session=([^;]+)/);if(match)sessionToken=match[1];return response;};
  w.sessionStorage.setItem('boreal-tab-user',actor.id);w.eval(readFileSync('public/assets/auth.js','utf8'));w.eval(readFileSync('public/assets/app.js','utf8'));w.eval(readFileSync('public/assets/settings.js','utf8'));await w.BorealAuth.ready;
  assert.equal(w.BorealAuth.user.role,'maintenance');assert.equal(w.BorealAuth.user.profileRole,'technical-director');assert.equal(w.BorealAuth.canView('maintenance'),true);assert.equal(w.BorealAuth.canView('maintenance-aftersales'),true);assert.equal(w.BorealAuth.canView('settings'),true);assert.equal(w.BorealAuth.canWorkflow('stock'),false);assert.equal(w.document.querySelector('[data-settings-tab="users"]').hidden,true);
  w.eval(readFileSync('public/assets/maintenance-team.js','utf8'));await until(()=>w.document.querySelector('[data-mt-add]'));
  assert.equal(w.BorealAuth.canView('maintenance-production'),true);w.document.querySelector('[data-operation-jump="maintenance-production"]').click();assert.ok(w.document.getElementById('maintenance-production').classList.contains('active'));assert.equal(w.document.getElementById('maintenanceServicePilot').closest('.view').id,'maintenance-production');assert.equal(w.document.querySelector('#maintenance #maintenanceServicePilot'),null);assert.ok(w.document.querySelector('.nav[data-view="maintenance"]').classList.contains('active'));w.document.querySelector('[data-operation-jump="maintenance"]').click();assert.ok(w.document.getElementById('maintenance').classList.contains('active'));assert.ok(!w.document.getElementById('maintenance-production').classList.contains('active'));
  const settings=w.document.querySelector('.sidebar [data-view="settings"]');assert.equal(settings.hidden,false);settings.click();assert.ok(w.document.getElementById('settings').classList.contains('active'));assert.ok(w.document.querySelector('[data-settings-pane="account"]').classList.contains('active'));
  const teamTab=w.document.querySelector('[data-settings-tab="maintenance-team"]');assert.equal(teamTab.hidden,false);for(const tab of w.document.querySelectorAll('[data-settings-tab]'))assert.equal(tab.hidden,!['account','maintenance-team'].includes(tab.dataset.settingsTab));teamTab.click();assert.ok(w.document.querySelector('[data-settings-pane="maintenance-team"]').classList.contains('active'));
  const root=w.document.getElementById('maintenanceTeamManager');assert.equal(root.hidden,false);assert.equal(root.closest('[data-settings-pane]').dataset.settingsPane,'maintenance-team');
  w.document.querySelector('.sidebar [data-view="maintenance"]').click();const shortcut=w.document.getElementById('maintenanceSettingsShortcut');assert.equal(shortcut.hidden,false);shortcut.click();assert.ok(w.document.getElementById('settings').classList.contains('active'));assert.ok(w.document.querySelector('[data-settings-pane="maintenance-team"]').classList.contains('active'));
  let add=root.querySelector('[data-mt-add]');add.elements.name.value='Técnico UI';add.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>root.querySelector('[data-mt-remove="Técnico UI"]'));
  root.querySelector('[data-mt-remove="Técnico UI"]').click();await until(()=>!root.querySelector('[data-mt-remove="Técnico UI"]'));
  const form=root.querySelector('[data-mt-password]');form.elements.id.value=maintenance.id;form.elements.password.value='UI-exclusive-reset-2026!';form.elements.confirmation.value=form.elements.password.value;form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>root.querySelector('[data-mt-status]').textContent.includes('Senha redefinida'));
  assert.equal(form.elements.password.value,'');assert.equal(form.elements.confirmation.value,'');assert.equal(env.sqlite.prepare('SELECT must_change_password FROM app_users WHERE id=?').get(maintenance.id).must_change_password,1);
  w.document.querySelector('[data-settings-tab="account"]').click();const own=w.document.getElementById('changePasswordForm');own.elements.currentPassword.value=currentPassword;own.elements.password.value='Ricardo-new-fixture-password-2026!';own.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await until(()=>own.querySelector('[role="status"]').textContent.includes('Senha alterada'));assert.equal(own.elements.password.value,'');assert.ok(await bcrypt.compare('Ricardo-new-fixture-password-2026!',env.sqlite.prepare('SELECT password_hash FROM app_users WHERE id=?').get(actor.id).password_hash));assert.equal((await worker.fetch(as(actor,'/api/me'),env)).status,401);assert.equal((await worker.fetch(as({...actor,token:sessionToken},'/api/me'),env)).status,200);
 }finally{w.close();}
});

test('The Maintenance settings tab is restricted to directors and administrators',async()=>{
 for(const role of ['maintenance','commercial','stock','admin']){
  const env=environment(),actor=account(env,role),dom=new JSDOM(readFileSync('public/index.html','utf8'),{url:'https://boreal.test',runScripts:'outside-only'}),w=dom.window;
  try{
   w.fetch=async(path,opts={})=>worker.fetch(new Request('https://boreal.test'+path,{...opts,headers:{...opts.headers,cookie:'__Host-boreal-session='+actor.token}}),env);
   w.sessionStorage.setItem('boreal-tab-user',actor.id);w.eval(readFileSync('public/assets/auth.js','utf8'));await w.BorealAuth.ready;w.eval(readFileSync('public/assets/maintenance-team.js','utf8'));
   const manage=role==='admin';assert.equal(w.document.querySelector('[data-settings-tab="maintenance-team"]').hidden,!manage);assert.equal(w.document.querySelector('[data-settings-pane="maintenance-team"]').hidden,!manage);assert.equal(w.BorealAuth.canView('settings'),['admin','commercial'].includes(role));
   if(manage)await until(()=>w.document.querySelector('[data-mt-add]'));else assert.equal(w.document.getElementById('maintenanceTeamManager').hidden,true);
  }finally{w.close();}
 }
});
