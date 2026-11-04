import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
import worker from '../server/index.mjs';
import {environment,request,authorizedInventoryRequest} from './helpers.mjs';
const post=async(env,path,body,method='POST')=>worker.fetch(await authorizedInventoryRequest(env,'/api/inventory'+path,body,method),env);
async function ok(response){assert.equal(response.status,200,await response.clone().text());return response.json();}
async function catalog(env){for(const [id,name,kind] of [['eq','Impressora','equipment'],['bat','Bateria','accessory']])await ok(await post(env,'/items',{id,sku:id,name,kind,minimum:0,condition:'new'}));}
const entry=(itemId,quantity,location='Boreal')=>({id:crypto.randomUUID(),itemId,quantity,location,date:'2026-10-28',reference:'NF teste'});
const list=env=>worker.fetch(request('/api/inventory'),env).then(ok);

test('Destination isolates stock, allows the same SKU in both branches, and retries cannot duplicate or change destination',async()=>{
 const env=environment();await catalog(env);await ok(await post(env,'/entries',entry('eq',10)));
 const aurora=entry('eq',3,'Aurora');await ok(await post(env,'/entries',aurora));await ok(await post(env,'/entries',aurora));
 let {items}=await list(env);assert.equal(items.find(i=>i.id==='eq').balance,10);const a=items.find(i=>i.sku==='EQ'&&i.location==='Aurora');assert.equal(a.balance,3);assert.notEqual(a.id,'eq');
 assert.equal((await post(env,'/entries',{...aurora,location:'Boreal'})).status,409);
 assert.equal((await post(env,'/entries',entry('eq',5,'Outra'))).status,400);
 const movements=await ok(await worker.fetch(request('/api/inventory/movements?grouped=1&location=Aurora'),env));assert.equal(movements.movements.length,1);assert.equal(movements.movements[0].location,'Aurora');
 // Cancellation debits only the branch that received the equipment.
 await ok(await post(env,'/entries/'+aurora.id+'/cancel',{id:crypto.randomUUID(),revisions:[{id:aurora.id,revision:1}],reason:'Cancelamento de teste'}));
 items=(await list(env)).items;assert.equal(items.find(i=>i.id==='eq').balance,10);assert.equal(items.find(i=>i.id===a.id).balance,0);
});

test('Boreal Filial ES has isolated entries, movement filters and serial search',async()=>{
 const env=environment();await catalog(env);
 await ok(await post(env,'/entries',entry('eq',7,'Boreal')));
 await ok(await post(env,'/entries',entry('eq',3,'Boreal Filial ES')));
 const {items}=await list(env),main=items.find(i=>i.id==='eq'),branch=items.find(i=>i.sku===main.sku&&i.location==='Boreal Filial ES');
 assert.equal(main.balance,7);assert.equal(branch.balance,3);assert.notEqual(main.id,branch.id);
 const movements=await ok(await worker.fetch(request('/api/inventory/movements?location='+encodeURIComponent('Boreal Filial ES')),env));
 assert.ok(movements.movements.length);assert.ok(movements.movements.every(m=>m.location==='Boreal Filial ES'));
 assert.equal((await worker.fetch(request('/api/inventory/serial-stock/entries?location='+encodeURIComponent('Boreal Filial ES')),env)).status,200);
 const id=crypto.randomUUID(),created=await worker.fetch(request('/api/client-orders?client=Cliente&state=ES',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,revision:0,company:'Boreal Filial ES',snapshot:{project:'Teste ES',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,items:[{kind:'equipment',description:'Impressora',quantity:1,supplyMode:'single'}],delivery:{}})}),env);
 assert.equal(created.status,201,await created.clone().text());assert.equal((await created.json()).order.workflow.company,'Boreal Filial ES');
});

test('Kit and serial entries route all components to Aurora and preserve Boreal balances',async()=>{
 const env=environment();await catalog(env);
 await ok(await post(env,'/kits',{id:'kit',name:'Kit teste',components:[{itemId:'eq',quantity:1},{itemId:'bat',quantity:1}]}));
 const payload={id:crypto.randomUUID(),kitId:'kit',quantity:2,location:'Aurora',condition:'new',date:'2026-10-28',reference:'NF kit'};
 await ok(await post(env,'/kit-entries',payload));await ok(await post(env,'/kit-entries',payload));
 let items=(await list(env)).items;assert.deepEqual(items.filter(i=>i.location==='Boreal').map(i=>i.balance),[0,0]);assert.deepEqual(items.filter(i=>i.location==='Aurora').map(i=>i.balance),[2,2]);
 const serial={type:'kit',kitId:'kit',location:'Aurora',quantity:1,condition:'new',date:'2026-10-28',reference:'NF serial',rows:[{equipment:'A-EQ-001',battery:'A-BAT-001'}]};
 const preview=await ok(await post(env,'/serial-stock/integrated/preview',serial));await ok(await post(env,'/serial-stock/integrated/apply',{...serial,previewId:preview.id,confirmed:true}));
 items=(await list(env)).items;assert.deepEqual(items.filter(i=>i.location==='Boreal').map(i=>i.balance),[0,0]);assert.deepEqual(items.filter(i=>i.location==='Aurora').map(i=>i.balance),[3,3]);
 const units=await ok(await worker.fetch(request('/api/inventory/serial-stock'),env));assert.equal(units.units.length,2);assert.ok(units.units.every(u=>u.location==='Aurora'));
});

test('Dashboard switches branches, shows zero stock for the other branch, and entry forms require a destination',async()=>{
 const env=environment();await catalog(env);await ok(await post(env,'/entries',entry('eq',7)));
 const dom=new JSDOM('<div id="stockOrdersPanel"></div><div id="inventoryApp"></div>',{url:'https://boreal.test',runScripts:'outside-only'}),w=dom.window;
 try{
  w.BorealAuth={user:{role:'admin'},ready:Promise.resolve()};w.fetch=(url,options)=>worker.fetch(request(url,options),env);w.BorealOrderFlow={setListMode(){}};
  w.eval(fs.readFileSync('public/assets/kit-composition.js','utf8'));w.eval(fs.readFileSync('public/assets/inventory-dashboard.js','utf8'));w.eval(fs.readFileSync('public/assets/inventory.js','utf8'));await w.BorealInventory.refresh();
  w.document.querySelector('[data-inv-tab="dashboard"]').click();assert.equal(w.document.querySelector('[data-stock-category="equipment"] strong').textContent,'7');
  const select=w.document.getElementById('inventoryLocation');select.value='Aurora';select.dispatchEvent(new w.Event('change'));assert.equal(w.document.querySelector('[data-stock-category="equipment"] strong').textContent,'0');
  w.document.getElementById('inventoryLocation').value='Boreal Filial ES';w.document.getElementById('inventoryLocation').dispatchEvent(new w.Event('change'));assert.equal(w.document.querySelector('[data-stock-category="equipment"] strong').textContent,'0');assert.match(w.document.querySelector('.inv-dashboard-selection').textContent,/Boreal Filial ES/);
  w.document.querySelector('[data-inv-tab="entry"]').click();for(const id of ['inventoryEntry','inventoryKitEntry']){const field=w.document.getElementById(id).elements.location;assert.equal(field.required,true);assert.equal(field.value,'');}
  assert.ok([...w.document.getElementById('inventoryEntry').elements.location.options].some(o=>o.value==='Boreal Filial ES'));
 }finally{w.close();}
});
