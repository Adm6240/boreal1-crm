import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
import {JSDOM,VirtualConsole} from 'jsdom';
import worker from '../server/index.mjs';
import {environment,eml,upload,request} from './helpers.mjs';
import {kitHistory} from './inventory-movement-fixtures.mjs';

async function until(check){for(let i=0;i<500;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('UI state did not settle');}
async function createPage(env,savedStorage={},sessionToken="fixture-admin-session",hostname='boreal.test'){
  const errors=[];const virtualConsole=new VirtualConsole();virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const html=fs.readFileSync('public/index.html','utf8');const scriptPaths=[...html.matchAll(/<script src="([^"?]+)[^"]*"><\/script>/g)].map(match=>match[1]);
  const dom=new JSDOM(html.replace(/<script src="[^"]+"><\/script>/g,''),{url:`https://${hostname}/`,runScripts:'dangerously',pretendToBeVisual:true,virtualConsole});
  const {window}=dom;window.syncIntervals=[];window.setInterval=(fn,ms)=>{window.syncIntervals.push({fn,ms});return window.syncIntervals.length;};Object.defineProperty(window,'crypto',{value:webcrypto});window.structuredClone=structuredClone;window.TextEncoder=TextEncoder;window.TextDecoder=TextDecoder;window.AbortController=AbortController;window.scrollTo=()=>{};
  for(const [key,value] of Object.entries(savedStorage))window.localStorage.setItem(key,value);
  window.fetch=async(input,options={})=>{const url=new URL(input,window.location.href);const headers=new Headers(options.headers || {});headers.set('cookie','__Host-boreal-session='+sessionToken);headers.set('oai-authenticated-user-id','authorized-test-user');headers.set('oai-authenticated-user-email','danielle.faria@borealtech.com.br');window.syncRequests=window.syncRequests||[];window.syncRequests.push(url.pathname);const response=await worker.fetch(new Request(url,{...options,headers}),env);const blob=response.blob.bind(response);response.blob=async()=>new window.Blob([await (await blob()).arrayBuffer()],{type:response.headers.get('content-type')});return response;};
  for(const scriptPath of scriptPaths){const script=window.document.createElement('script');let source=fs.readFileSync('public/'+scriptPath,'utf8');if(hostname==='boreal.test'){const fixtures=JSON.parse(fs.readFileSync('tests/fixtures/ui-data.json','utf8'));for(const [name,data] of Object.entries(fixtures))source=source.replace('const '+name+'=[];','const '+name+'='+data+';').replace('let '+name+'=[];','let '+name+'='+data+';');}script.textContent=source+'\n//# sourceURL='+scriptPath;window.document.body.appendChild(script);}
  window.eval('window.dashboardRenderCount=0;const originalDashboardRender=renderDashboard;renderDashboard=function(){window.dashboardRenderCount++;return originalDashboardRender(...arguments)}');
  await window.BorealAuth.ready;await window.BorealGoalsReady;await window.BorealImportsReady;await window.BorealActivitiesReady;
  return {dom,window,errors,doc:window.document};
}


import {applyClientActivities} from '../server/activity-file-import.mjs';
const syncAuth={role:'admin',authId:'11111111-1111-4111-8111-111111111111'};
async function seedSync(env){await applyClientActivities(env,{format:'client-activities-v1',sourceHash:'original',rows:[{kind:'Atividades',row:{atividade_id:'sync-1',importar:'SIM',assunto:'Antes',cliente_nome:'Cliente sincronizado',responsavel_original:'Danielle',concluida:'NÃO',pre_cadastro:true}}]},syncAuth);}
function remoteActivity(env,subject){const r=env.sqlite.prepare("SELECT * FROM import_records WHERE kind='Atividades'").get(),p=JSON.parse(r.payload);p.label=subject;p.row.assunto=subject;p.row.concluida='SIM';env.sqlite.prepare('UPDATE import_records SET payload=?,revision=revision+1 WHERE id=?').run(JSON.stringify(p),r.id);}
test('Open CRM receives another session updates without F5; unchanged signals avoid reloading; edits defer until close',async()=>{
 const env=environment();await seedSync(env);const {dom,window,doc,errors}=await createPage(env,{},'fixture-admin-session','boreal.example');
 try{await window.BorealLiveSync.ready;assert.equal(doc.querySelector('.version-full').textContent,'Versão 1.32');assert.ok(window.syncIntervals.some(t=>t.ms===5000));assert.equal(doc.getElementById('liveSyncStatus').dataset.state,'online');
  const requests=()=>window.syncRequests.filter(p=>p==='/api/imports/data').length;const before=requests();await window.BorealLiveSync.check();assert.equal(requests(),before);
  remoteActivity(env,'Alterada em outro computador');await window.BorealLiveSync.check();assert.equal(window.eval('activityRecords.find(r=>r.importRecordId).subject'),'Alterada em outro computador');assert.equal(window.eval('activityRecords.find(r=>r.importRecordId).completed'),true);
  window.eval('openActivityEditor(activityRecords.find(r=>r.importRecordId))');doc.getElementById('activitySubject').value='Meu rascunho';remoteActivity(env,'Nova alteração remota');await window.BorealLiveSync.check();assert.equal(doc.getElementById('activitySubject').value,'Meu rascunho');assert.equal(doc.getElementById('liveSyncStatus').dataset.state,'pending');window.eval('closeActivityEditor()');await window.BorealLiveSync.check();assert.equal(window.eval('activityRecords.find(r=>r.importRecordId).subject'),'Nova alteração remota');assert.equal(doc.getElementById('liveSyncStatus').dataset.state,'online');assert.deepEqual(errors,[]);
 }finally{window.BorealLiveSync.stop();dom.window.close();}
});
test('An editor opened during a request is preserved; failed refreshes retry and reconnect resumes',async()=>{
 const env=environment();await seedSync(env);const {dom,window,doc}=await createPage(env,{},'fixture-admin-session','boreal.example');
 try{await window.BorealLiveSync.ready;const fetch=window.fetch;let entered,release;const waiting=new Promise(r=>entered=r),gate=new Promise(r=>release=r);let pause=true;
 window.fetch=async(url,options)=>{const response=await fetch(url,options);if(pause&&url==='/api/imports/data'){entered();await gate;}return response;};remoteActivity(env,'Remota durante abertura');const check=window.BorealLiveSync.check();await waiting;window.eval('openActivityEditor(activityRecords.find(r=>r.importRecordId))');doc.getElementById('activitySubject').value='Rascunho protegido';pause=false;release();await check;assert.equal(doc.getElementById('activitySubject').value,'Rascunho protegido');assert.notEqual(window.eval('activityRecords.find(r=>r.importRecordId).subject'),'Remota durante abertura');window.eval('closeActivityEditor()');await window.BorealLiveSync.check();assert.equal(window.eval('activityRecords.find(r=>r.importRecordId).subject'),'Remota durante abertura');
 let fail=true;window.fetch=async(url,options)=>{if(fail&&url==='/api/imports/data')return new Response('{}',{status:503});return fetch(url,options);};remoteActivity(env,'Após retorno');await window.BorealLiveSync.check();assert.equal(doc.getElementById('liveSyncStatus').dataset.state,'error');fail=false;window.dispatchEvent(new window.Event('online'));await until(()=>doc.getElementById('liveSyncStatus').dataset.state==='online');assert.equal(window.eval('activityRecords.find(r=>r.importRecordId).subject'),'Após retorno');
 }finally{window.BorealLiveSync.stop();dom.window.close();}
});
test('Inventory, workflow and aftersales share the change check and stock entry forms are protected',async()=>{
 const env=environment(),{dom,window,doc}=await createPage(env,{},'fixture-admin-session','boreal.example');
 try{await window.BorealLiveSync.ready;const calls={inventory:0,workflow:0,service:0};for(const [name,obj] of [['inventory',window.BorealInventory],['workflow',window.BorealOrderFlow],['service',window.BorealMaintenance]]){const refresh=obj.refresh;obj.refresh=async options=>{calls[name]++;return refresh(options);};}
 const activate=id=>{doc.querySelector('main > .view.active').classList.remove('active');doc.getElementById(id).classList.add('active');};activate('stock');await window.BorealLiveSync.check();assert.equal(calls.inventory,1);assert.equal(calls.workflow,1);await window.BorealLiveSync.check();assert.equal(calls.inventory,1);
 window.BorealInventory.openSection('entry');env.sqlite.prepare("INSERT INTO inventory_items VALUES ('item','sku','Produto','Bixolon','equipment','new',0,0,'2026-10-23')").run();await window.BorealLiveSync.check();assert.equal(calls.inventory,1);window.BorealInventory.openSection('dashboard');await window.BorealLiveSync.check();assert.equal(calls.inventory,2);
 activate('maintenance-aftersales');await window.BorealLiveSync.check();assert.equal(calls.service,1);env.sqlite.prepare("INSERT INTO live_sync_versions VALUES ('service',1) ON CONFLICT(id) DO UPDATE SET revision=revision+1").run();await window.BorealLiveSync.check();assert.equal(calls.service,2);
 }finally{window.BorealLiveSync.stop();dom.window.close();}
});
