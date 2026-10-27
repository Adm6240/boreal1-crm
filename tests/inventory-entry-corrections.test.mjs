import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';
const call=(env,path,data,method=data?'POST':'GET')=>worker.fetch(request('/api/inventory'+path,data?{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{}),env);
async function seed(env){for(const id of ['printer','battery','other'])env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES (?,?,?,?,?)').run(id,id,id,id==='printer'?'equipment':'accessory','2026-10-21');await call(env,'/entries',{id:'receipt',itemId:'battery',quantity:10,date:'2026-10-20',reference:'NF errada',note:'Original'});}
const balance=(env,id)=>env.sqlite.prepare('SELECT balance FROM inventory_items WHERE id=?').get(id).balance;
async function correction(env,id,values={}){const entry=await (await call(env,'/entries/'+id)).json();return {id:crypto.randomUUID(),revisions:entry.revisions,itemId:entry.itemId,quantity:entry.quantity,date:entry.date,reference:entry.reference,note:entry.note,reason:'Conferência da nota fiscal',condition:entry.condition,...values};}
test('Entry corrections atomically change item, quantity, date and document, preserve audit and retry safely',async()=>{
 const env=environment();await seed(env);const data=await correction(env,'receipt',{itemId:'other',quantity:7,date:'2026-10-21',reference:'NF correta',note:'Conferido'});
 for(let n=0;n<2;n++){const r=await call(env,'/entries/receipt',data,'PATCH');assert.equal(r.status,200,await r.clone().text());}
 assert.equal(balance(env,'battery'),0);assert.equal(balance(env,'other'),7);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_entry_corrections').get().n,1);
 const entry=await (await call(env,'/entries/receipt')).json();assert.equal(entry.date,'2026-10-21');assert.equal(entry.reference,'NF correta');assert.equal(entry.history[0].before[0].quantity,10);assert.equal(entry.history[0].after[0].itemId,'other');assert.match(entry.history[0].author,/Danielle/);
 assert.equal((await call(env,'/entries/receipt',{...data,id:crypto.randomUUID()},'PATCH')).status,409);
 assert.equal((await call(env,'/entries/receipt',{...await correction(env,'receipt'),reason:''},'PATCH')).status,400);
 env.sqlite.prepare("UPDATE app_users SET role='dispatch'").run();assert.equal((await call(env,'/entries/receipt',await correction(env,'receipt'),'PATCH')).status,403);
});
test('Consumed or serialized balances cannot be removed, and failed correction leaves no audit or partial stock',async()=>{
 const env=environment();await seed(env);env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('out','battery',-8,'2026-10-21','dispatch',NULL,'{}','',1,'fixture','2026-10-21')").run();
 const response=await call(env,'/entries/receipt',await correction(env,'receipt',{quantity:1}),'PATCH');assert.equal(response.status,409,await response.clone().text());assert.equal(balance(env,'battery'),2);assert.equal(env.sqlite.prepare('SELECT delta FROM inventory_movements WHERE id=?').get('receipt').delta,10);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_entry_corrections').get().n,0);
 env.sqlite.prepare("INSERT INTO inventory_serial_receipts VALUES ('serial-receipt','serials.xlsx','2026-10-21','entry','{}','fixture','2026-10-21')").run();
 env.sqlite.prepare("INSERT INTO inventory_serial_units (id,item_id,kind,serial,serial_key,status,revision,receipt_id,payload,created_at) VALUES ('serial','battery','battery','BAT','BAT','available',1,'serial-receipt','{}','2026-10-21')").run();
 const serialized=await call(env,'/entries/receipt',await correction(env,'receipt',{quantity:8}),'PATCH');assert.equal(serialized.status,409);assert.equal(balance(env,'battery'),2);
 env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('serial-receipt:battery','battery',1,'2026-10-21','entry',NULL,'{}','',1,'fixture','2026-10-21')").run();assert.equal((await call(env,'/entries/serial-receipt%3Abattery')).status,409);
 const movements=await (await call(env,'/movements')).json();assert.equal(movements.movements.find(m=>m.id==='serial-receipt:battery').correctable,0);assert.equal(movements.movements.find(m=>m.id==='out').correctable,0);
});
test('Kit correction applies original component ratios together, even after catalog deletion',async()=>{
 const env=environment();await seed(env);await call(env,'/kits',{id:'kit',name:'XM7',components:[{itemId:'printer',quantity:1},{itemId:'battery',quantity:2}]});await call(env,'/kit-entries',{id:'kitreceipt',kitId:'kit',quantity:3,condition:'new',date:'2026-10-20',reference:'NF kit'});
 env.sqlite.prepare("DELETE FROM inventory_kits WHERE id='kit'").run();const data=await correction(env,'kitreceipt:printer',{quantity:2,condition:'used',reference:'NF revisada'});const response=await call(env,'/entries/kitreceipt%3Aprinter',data,'PATCH');assert.equal(response.status,200,await response.clone().text());assert.equal(balance(env,'printer'),2);assert.equal(balance(env,'battery'),14);
 const rows=env.sqlite.prepare("SELECT * FROM inventory_movements WHERE json_extract(context,'$.kitId')='kit'").all();assert.deepEqual(rows.map(r=>r.delta).sort(),[2,4]);assert.ok(rows.every(r=>r.revision===2&&JSON.parse(r.context).condition==='used'));
 const list=await (await call(env,'/movements?grouped=1')).json();assert.equal(list.movements.find(m=>m.context.kitId==='kit').children.length,1);
 const stale=await correction(env,'kitreceipt:printer');await call(env,'/movements/kitreceipt%3Abattery',{note:'Mudou',revision:2},'PATCH');assert.equal((await call(env,'/entries/kitreceipt%3Aprinter',stale,'PATCH')).status,409);assert.equal(balance(env,'printer'),2);
});
test('Cancellation reverses every component of a kit exactly once and keeps history',async()=>{
 const env=environment();await seed(env);await call(env,'/kits',{id:'kit',name:'XM7',components:[{itemId:'printer',quantity:1},{itemId:'battery',quantity:2}]});await call(env,'/kit-entries',{id:'kitreceipt',kitId:'kit',quantity:3,condition:'new',date:'2026-10-20',reference:'NF kit'});
 const entry=await (await call(env,'/entries/kitreceipt%3Aprinter')).json(),body={id:crypto.randomUUID(),reason:'Entrada duplicada',revisions:entry.revisions};const response=await call(env,'/entries/kitreceipt%3Aprinter/cancel',body);assert.equal(response.status,200,await response.clone().text());assert.equal(balance(env,'printer'),0);assert.equal(balance(env,'battery'),10);assert.equal(env.sqlite.prepare("SELECT count(*) n FROM inventory_movements WHERE kind='entry_cancel'").get().n,2);assert.equal(env.sqlite.prepare("SELECT count(*) n FROM inventory_movements WHERE json_extract(context,'$.cancelled')=1").get().n,2);assert.equal((await call(env,'/entries/kitreceipt%3Aprinter/cancel',body)).status,409);
});
test('Cancellation fails atomically when stock is insufficient or revisions changed',async()=>{
 const env=environment();await seed(env);const entry=await (await call(env,'/entries/receipt')).json(),body={id:crypto.randomUUID(),reason:'Erro',revisions:entry.revisions};env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('out','battery',-8,'2026-10-21','dispatch',NULL,'{}','',1,'fixture','2026-10-21')").run();assert.equal((await call(env,'/entries/receipt/cancel',body)).status,409);assert.equal(balance(env,'battery'),2);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM inventory_entry_corrections').get().n,0);assert.equal(env.sqlite.prepare("SELECT count(*) n FROM inventory_movements WHERE kind='entry_cancel'").get().n,0);env.sqlite.prepare("UPDATE app_users SET role='commercial'").run();assert.equal((await call(env,'/entries/receipt/cancel',body)).status,403);
});
