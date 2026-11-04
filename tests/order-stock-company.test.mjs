import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';

const post=(env,path,body)=>worker.fetch(request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
async function setup(){
 const env=environment(),id=crypto.randomUUID();
 for(const [location,prefix] of [['Boreal','b'],['Aurora','a'],['Boreal Filial ES','e']]){
  for(const [suffix,sku,name,kind] of [['eq','URO-COL','CT-48','equipment'],['bat','BAT','BATERIA CT-48','accessory'],['cover',prefix==='a'?'CAP-CT48':'URO-CAP','CAPA PROTETORA COLETOR CT-48','accessory']]){
   env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,manufacturer,kind,condition,minimum,created_at,location) VALUES (?,?,?,?,?,?,?,?,?)').run(prefix+suffix,sku,name,'Clemal',kind,'new',0,'2026-10-01',location);
   env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,3,'2026-10-01','entry','{}','',1,'fixture','2026-10-01')").run('entry-'+prefix+suffix,prefix+suffix);
  }
 }
 env.sqlite.prepare('INSERT INTO inventory_kits (id,name,components,created_at) VALUES (?,?,?,?)').run('kit','CT-48',JSON.stringify([{itemId:'aeq',quantity:1},{itemId:'abat',quantity:1},{itemId:'acover',quantity:1}]),'2026-10-01');
 const body={id,revision:0,snapshot:{project:'Projeto',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,company:'Boreal',delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'BH',state:'MG'},items:[{kind:'equipment',description:'CT-48',quantity:1,supplyMode:'kit'}]};
 const created=await post(env,'/api/client-orders?client=Cliente&state=MG',body);assert.equal(created.status,201,await created.clone().text());
 return {env,id};
}
const intake=(prefix,revision=1)=>({action:'stock_intake',module:'stock',revision,available:true,orderRef:'123',warrantyMonths:12,saleAt:'2026-10-01',stockLines:[{itemId:prefix+'eq',quantity:1},{itemId:prefix+'bat',quantity:1},{itemId:prefix+'cover',quantity:1}]});
test('Reservations reject the other company and use the local kit even when the template references the other branch',async()=>{
 for(const [company,correct,wrong] of [['Boreal','b','a'],['Aurora','a','b'],['Boreal Filial ES','e','b']]){
  const {env,id}=await setup();env.sqlite.prepare('UPDATE client_orders SET workflow=? WHERE id=?').run(JSON.stringify({company}),id);
  const rejected=await post(env,'/api/orders/workflow/'+id,intake(wrong));assert.equal(rejected.status,409,await rejected.clone().text());
  assert.equal(env.sqlite.prepare('SELECT revision FROM client_orders WHERE id=?').get(id).revision,1);
  const accepted=await post(env,'/api/orders/workflow/'+id,intake(correct));assert.equal(accepted.status,200,await accepted.clone().text());
  const saved=(await accepted.json()).order;assert.ok(saved.workflow.stockReservation.lines.every(line=>line.itemId.startsWith(correct)));
 }
});
test('Dispatch refuses an existing reservation or prepared shipment belonging to the other company',async()=>{
 const {env,id}=await setup(),lines=intake('a').stockLines;
 env.sqlite.prepare("UPDATE client_orders SET status='dispatch_preparing',workflow=? WHERE id=?").run(JSON.stringify({company:'Boreal',stockReservation:{lines},shipping:{stockLines:lines,documentType:'invoice',carrier:'Interna',volumeCount:1,serialChecked:true,equipmentSerials:[{itemIndex:0,serial:'SERIAL'}]},warrantyMonths:12,saleAt:'2026-10-01'}),id);
 const saved=await post(env,'/api/orders/workflow/'+id,{action:'dispatch_save',module:'dispatch',revision:1,carrier:'Interna',volumeCount:1,documentType:'invoice',invoiceNumber:'1',serialChecked:true,stockLines:lines,equipmentSerials:[{itemIndex:0,serial:'SERIAL'}]});assert.equal(saved.status,409);
 const shipped=await post(env,'/api/orders/workflow/'+id,{action:'dispatch',module:'dispatch',revision:1,approved:true,dispatchAt:'2026-10-02',delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'BH',state:'MG'}});assert.equal(shipped.status,409,await shipped.clone().text());
 assert.equal(env.sqlite.prepare("SELECT count(*) n FROM inventory_movements WHERE order_id=?").get(id).n,0);
});
test('Reservation screen offers items and kit components only from the order company',async()=>{
 const {env}=await setup(),dom=new JSDOM('<div id="stockOrdersPanel"></div><div id="inventoryApp"></div><div id="reservationStockSelection"></div><p id="workflowError"></p>',{url:'https://boreal.test',runScripts:'outside-only'}),w=dom.window;
 try{
  w.BorealAuth={user:{role:'admin'},ready:Promise.resolve()};w.fetch=(url,options)=>worker.fetch(request(url,options),env);w.BorealOrderFlow={setListMode(){}};
  w.eval(fs.readFileSync('public/assets/kit-composition.js','utf8'));w.eval(fs.readFileSync('public/assets/inventory-dashboard.js','utf8'));w.eval(fs.readFileSync('public/assets/inventory.js','utf8'));
  for(const [company,prefix] of [['Boreal','b'],['Aurora','a'],['Boreal Filial ES','e']]){
   await w.BorealInventory.prepareReservation({workflow:{company},items:[{kind:'equipment',description:'CT-48',quantity:1,supplyMode:'kit'}]});
   const selects=[...w.document.querySelectorAll('#reservationLines select')];assert.equal(selects.length,3);
   assert.deepEqual(selects.map(s=>s.value).sort(),[prefix+'bat',prefix+'cover',prefix+'eq'].sort());
   for(const select of selects)assert.ok([...select.options].filter(o=>o.value).every(o=>o.value.startsWith(prefix)));
  }
 }finally{w.close();}
});
