import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';

const post=(env,path,body)=>worker.fetch(request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);

test('Executive close requires stock debit, fiscal documents, accounting stock confirmation and rental signature',async()=>{
  const env=environment(),id=crypto.randomUUID(),body={id,revision:0,snapshot:{project:'Projeto',consultant:'Danielle',value:1000},movement:'Locação simples (CL100)',orderValue:1000,rental:{months:10,monthlyValue:100},delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',district:'Centro',city:'BH',state:'MG'},items:[{kind:'equipment',description:'XM7-40',quantity:1,supplyMode:'single'}]};
  const created=await post(env,'/api/client-orders?client=Cliente&state=MG',body);assert.equal(created.status,201);
  const close={revision:(await created.json()).order.revision,confirmed:true,accountingStockConfirmed:true,accountingStockDate:'2026-11-04',signedContracts:[{batch:1,number:'CL1',signedAt:'2026-11-03'}],notes:'Conferido'};
  assert.equal((await post(env,'/api/orders/finalization/'+id,close)).status,409);
  const doc={id:crypto.randomUUID(),key:'fixture',name:'documento.pdf'};
  const workflow={deliveries:[{number:1,quantities:[1],receivedAt:'2026-11-04',shipping:{stockLines:[{itemId:'printer',quantity:1}]}}],billings:[{batch:1,status:'completed',invoiceNumber:'NF1',invoiceFile:doc,contractNumber:'CL1',contractFile:doc}],receivedAt:'2026-11-04'};
  env.sqlite.prepare('UPDATE client_orders SET status=?,workflow=? WHERE id=?').run('completed',JSON.stringify(workflow),id);
  env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES ('printer','P','XM7-40','equipment','2026-11-04')").run();
  env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES ('in','printer',1,'2026-11-04','entry','{}','',1,'fixture','2026-11-04')").run();
  assert.equal((await post(env,'/api/orders/finalization/'+id,close)).status,409);
  env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,order_id,context,note,revision,author_id,created_at) VALUES ('out','printer',-1,'2026-11-04','dispatch',?,'{}','',1,'fixture','2026-11-04')").run(id);
  const listed=await (await worker.fetch(request('/api/orders/finalization'),env)).json();assert.equal(listed.orders[0].ready,true);
  assert.equal((await post(env,'/api/orders/finalization/'+id,{...close,signedContracts:[]})).status,400);
  const closed=await post(env,'/api/orders/finalization/'+id,close);assert.equal(closed.status,200,await closed.clone().text());
  const result=(await closed.json()).order;assert.equal(result.workflow.executiveReview.accountingStock.date,'2026-11-04');assert.equal(result.workflow.executiveReview.signedContracts[0].number,'CL1');assert.equal(result.status,'completed');
  assert.equal((await post(env,'/api/orders/finalization/'+id,close)).status,409);
  env.sqlite.prepare("UPDATE app_users SET role='accounting'").run();
  assert.equal((await worker.fetch(request('/api/orders/finalization'),env)).status,403);
  assert.equal((await post(env,'/api/orders/finalization/'+id,{...close,revision:1})).status,403);
  env.sqlite.prepare("UPDATE app_users SET role='executive-director'").run();
  assert.equal((await worker.fetch(request('/api/orders/finalization'),env)).status,200);
  assert.equal((await worker.fetch(request('/api/orders/workflow'),env)).status,403);
});

test('Historical completed order without remessas reads its actual stock movement and shipping NF',async()=>{
 const env=environment(),id=crypto.randomUUID(),body={id,revision:0,snapshot:{project:'Projeto J&T Express',consultant:'Felipe',value:2675},movement:'Venda',orderValue:2675,delivery:{recipient:'Milton',postalCode:'30335790',street:'Av. Arthur Bernardes',number:'3112',district:'Vila Barragem',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',description:'CT-48',quantity:1,supplyMode:'single'}]};
 const created=await post(env,'/api/client-orders?client=Milton&state=MG',body);assert.equal(created.status,201);const revision=(await created.json()).order.revision;
 env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES ('ct','CT-48','CT-48','equipment','2026-10-28')").run();
 env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES ('received','ct',1,'2026-10-28','entry','{}','',1,'fixture','2026-10-28')").run();
 env.sqlite.prepare("UPDATE client_orders SET status='completed',order_ref='5946',workflow=? WHERE id=?").run(JSON.stringify({receivedAt:'2026-10-29',shipping:{invoiceNumber:'000.008.505',stockLines:[{itemId:'ct',quantity:1}]}}),id);
 env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,order_id,context,note,revision,author_id,created_at) VALUES ('shipped','ct',-1,'2026-10-28','dispatch',?,'{}','',1,'fixture','2026-10-28')").run(id);
 const listed=await (await worker.fetch(request('/api/orders/finalization'),env)).json();const entry=listed.orders[0];
 assert.equal(entry.legacy,true);assert.equal(entry.stock,true);assert.equal(entry.stockDate,'2026-10-28');assert.equal(entry.deliveries[0].invoiceNumber,'000.008.505');assert.equal(entry.ready,true);
 const closed=await post(env,'/api/orders/finalization/'+id,{revision,confirmed:true,accountingStockConfirmed:true,accountingStockDate:'2026-10-29',signedContracts:[],notes:''});assert.equal(closed.status,200,await closed.clone().text());
});
