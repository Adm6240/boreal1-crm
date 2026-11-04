import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';

const post=(env,path,body)=>worker.fetch(request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);

test('Executive close requires a delivered order, real stock debits, all billing documents and a financial reference',async()=>{
  const env=environment(),id=crypto.randomUUID(),body={id,revision:0,snapshot:{project:'Projeto',consultant:'Danielle',value:1000},movement:'Locação simples (CL100)',orderValue:1000,rental:{months:10,monthlyValue:100},delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',district:'Centro',city:'BH',state:'MG'},items:[{kind:'equipment',description:'XM7-40',quantity:1,supplyMode:'single'}]};
  const created=await post(env,'/api/client-orders?client=Cliente&state=MG',body);assert.equal(created.status,201);
  const close={revision:(await created.json()).order.revision,confirmed:true,financialEntries:[{batch:1,reference:'Título 123',date:'2026-11-04',amount:100}],notes:'Conferido'};
  assert.equal((await post(env,'/api/orders/finalization/'+id,close)).status,409);
  const doc={id:crypto.randomUUID(),key:'fixture',name:'documento.pdf'};
  const workflow={deliveries:[{number:1,quantities:[1],receivedAt:'2026-11-04',shipping:{stockLines:[{itemId:'printer',quantity:1}]}}],billings:[{batch:1,status:'completed',invoiceNumber:'NF1',invoiceFile:doc,contractNumber:'CL1',contractFile:doc}],receivedAt:'2026-11-04'};
  env.sqlite.prepare('UPDATE client_orders SET status=?,workflow=? WHERE id=?').run('completed',JSON.stringify(workflow),id);
  env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES ('printer','P','XM7-40','equipment','2026-11-04')").run();
  env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES ('in','printer',1,'2026-11-04','entry','{}','',1,'fixture','2026-11-04')").run();
  assert.equal((await post(env,'/api/orders/finalization/'+id,close)).status,409);
  env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,order_id,context,note,revision,author_id,created_at) VALUES ('out','printer',-1,'2026-11-04','dispatch',?,'{}','',1,'fixture','2026-11-04')").run(id);
  const listed=await (await worker.fetch(request('/api/orders/finalization'),env)).json();assert.equal(listed.orders[0].ready,true);
  assert.equal((await post(env,'/api/orders/finalization/'+id,{...close,financialEntries:[]})).status,400);
  const closed=await post(env,'/api/orders/finalization/'+id,close);assert.equal(closed.status,200,await closed.clone().text());
  const result=(await closed.json()).order;assert.equal(result.workflow.executiveReview.financialEntries[0].reference,'Título 123');assert.equal(result.status,'completed');
  assert.equal((await post(env,'/api/orders/finalization/'+id,close)).status,409);
  env.sqlite.prepare("UPDATE app_users SET role='accounting'").run();
  assert.equal((await worker.fetch(request('/api/orders/finalization'),env)).status,403);
  assert.equal((await post(env,'/api/orders/finalization/'+id,{...close,revision:1})).status,403);
  env.sqlite.prepare("UPDATE app_users SET role='executive-director'").run();
  assert.equal((await worker.fetch(request('/api/orders/finalization'),env)).status,200);
  assert.equal((await worker.fetch(request('/api/orders/workflow'),env)).status,403);
});
