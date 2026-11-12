import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';
const url='/api/client-orders?client=Cancelamento%20teste&state=MG';
const post=(env,path,body)=>worker.fetch(request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
async function order(env,stage='awaiting_setup',project='Projeto XM7-40'){
 const p={id:crypto.randomUUID(),revision:0,snapshot:{project,consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',complement:'',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',brand:'Bixolon',description:'XM7-40',quantity:1}],notes:'Preservar'};
 assert.equal((await post(env,url,p)).status,201);if(stage!=='awaiting_setup')env.sqlite.prepare('UPDATE client_orders SET status=? WHERE id=?').run(stage,p.id);return p;
}
const cancel=(env,p,module,overrides={})=>post(env,'/api/orders/workflow/'+p.id,{action:'cancel',module,reason:'Cliente desistiu do projeto',confirmed:true,revision:1,...overrides});
const read=(env,path)=>worker.fetch(request(path),env).then(r=>r.json());
test('Each operational sector cancels its own pending stages with shared history, audit and safe retry',async()=>{
 for(const [module,stages]of Object.entries({stock:['awaiting_setup','awaiting_goods'],maintenance:['maintenance','maintenance_in_progress'],dispatch:['dispatch_pending','dispatch_preparing']}))for(const stage of stages){
  const env=environment(),p=await order(env,stage);env.sqlite.prepare('UPDATE app_users SET role=?').run(module);
  const response=await cancel(env,p,module);assert.equal(response.status,200,await response.clone().text());const data=await response.json();assert.equal(data.order.status,'cancelled');assert.equal(data.order.revision,2);assert.equal(data.order.notes,'Preservar');assert.equal(data.order.workflow.cancellation.fromStatus,stage);assert.equal(data.order.workflow.cancellation.module,module);assert.equal(data.order.workflow.cancellation.byName,'Danielle de Faria Lopes');assert.equal(data.order.workflow.events.at(-1).action,'cancel');assert.equal(data.project.stage,'Projeto');assert.equal(data.project.value,0);
  assert.equal((await (await cancel(env,p,module)).json()).alreadyCancelled,true);assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM security_events WHERE action='order_cancelled'").get().n,1);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_movements').get().n,0);
  for(const role of ['stock','maintenance','dispatch']){env.sqlite.prepare('UPDATE app_users SET role=?').run(role);assert.equal((await read(env,'/api/orders/workflow')).orders[0].status,'cancelled');}
 }
});
test('Cancellation requires owning sector, permission, reason, confirmation and current revision; terminal orders cannot be changed',async()=>{
 const env=environment(),p=await order(env,'maintenance');
 assert.equal((await cancel(env,p,'stock')).status,409);assert.equal((await cancel(env,p,'maintenance',{reason:' '})).status,400);assert.equal((await cancel(env,p,'maintenance',{reason:'x'.repeat(2001)})).status,400);assert.equal((await cancel(env,p,'maintenance',{confirmed:false})).status,400);assert.equal((await cancel(env,p,'maintenance',{revision:9})).status,409);
 for(const role of ['commercial','coordinator','stock','dispatch']){env.sqlite.prepare('UPDATE app_users SET role=?').run(role);assert.equal((await cancel(env,p,'maintenance')).status,403);}
 env.sqlite.prepare("UPDATE app_users SET role='admin'").run();assert.equal((await cancel(env,p,'maintenance')).status,200);
 assert.equal((await post(env,url,{...p,revision:2})).status,409);assert.equal((await post(env,url,{...p,revision:2,notes:'Reabrir cancelado'})).status,409);
 for(const action of ['maintenance_start','maintenance_finish','stock_warranty','dispatch_save','dispatch']){const module=action.startsWith('maintenance')?'maintenance':action.startsWith('stock')?'stock':'dispatch';assert.equal((await post(env,'/api/orders/workflow/'+p.id,{action,module,revision:2})).status,409);}
 for(const stage of ['dispatched','completed']){const other=await order(env,stage);assert.equal((await cancel(env,other,'dispatch')).status,409);assert.equal(env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(other.id).status,stage);}
});
test('Cancellation excludes sales and purchases, preserves project history and totals only remaining orders',async()=>{
 const env=environment(),first=await order(env),second=await order(env);env.sqlite.prepare("UPDATE client_orders SET status='completed' WHERE id=?").run(second.id);
 const response=await cancel(env,first,'stock');assert.equal(response.status,200);const result=await response.json();assert.equal(result.project.stage,'Concluído');assert.equal(result.project.value,100);
 const year=new Date().getFullYear(),actual=await read(env,'/api/goals/actuals?year='+year);assert.equal(actual.orderCount,1);assert.equal(actual.monthly.Danielle.reduce((a,b)=>a+b,0),100);
 const imported=await read(env,'/api/imports/data');const generated=imported.projects.find(p=>p.project==='Projeto XM7-40');assert.equal(generated.value,100);assert.equal(generated.purchases.length,1);assert.equal(generated.stage,'Concluído');
 const history=await read(env,url);assert.equal(history.orders.length,2);assert.equal(history.orders.filter(p=>p.status==='cancelled').length,1);
 const third=await order(env);const thirdData=await (await worker.fetch(request(url),env)).json();assert.equal(thirdData.orders.length,3);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM project_stages').get().n,1);
 const updated=await post(env,url,{...third,revision:1,notes:'Atualizado'});assert.equal((await updated.json()).projectValue,200);
});
test('Inconsistent shipments block cancellation without altering stock, order or audit',async()=>{
 const env=environment(),p=await order(env,'dispatch_preparing');env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,created_at) VALUES ('item','ITEM','Impressora','equipment',2,'2026-10-23')").run();env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,order_id,context,author_id,created_at) VALUES ('debit','item',-1,'2026-10-23','dispatch',?,'{}','fixture','2026-10-23')").run(p.id);
 assert.equal((await cancel(env,p,'dispatch')).status,409);assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='item'").get().balance,1);assert.equal(env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(p.id).status,'dispatch_preparing');assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM security_events WHERE action='order_cancelled'").get().n,0);
});

test('Cancellation cannot race a dispatch, and does not credit stock or serials that were only selected for preparation',async()=>{
 const env=environment(),p=await order(env,'dispatch_preparing');env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,created_at) VALUES ('ready-item','READY','Impressora','equipment',1,'2026-10-23')").run();env.sqlite.prepare("INSERT INTO inventory_serial_receipts VALUES ('receipt','seriais.xlsx','2026-10-23','entry','{}','fixture','2026-10-23')").run();env.sqlite.prepare("INSERT INTO inventory_serial_units (id,item_id,kind,serial,serial_key,status,revision,receipt_id,payload,created_at) VALUES ('serial','ready-item','equipment','EQ-001','EQ-001','available',1,'receipt','{}','2026-10-23')").run();env.sqlite.prepare('UPDATE client_orders SET workflow=? WHERE id=?').run(JSON.stringify({shipping:{stockLines:[{itemId:'ready-item',quantity:1}],serialStock:{unitIds:['serial']}}}),p.id);
 assert.equal((await cancel(env,p,'dispatch')).status,200);assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='ready-item'").get().balance,1);assert.equal(env.sqlite.prepare("SELECT revision,status FROM inventory_serial_units WHERE id='serial'").get().revision,1);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_serial_events').get().n,0);
 const other=await order(env,'dispatch_preparing','Projeto concorrente');const batch=env.DB.batch;env.DB.batch=async statements=>{env.sqlite.prepare("UPDATE client_orders SET status='dispatched',revision=revision+1 WHERE id=?").run(other.id);return batch(statements);};assert.equal((await cancel(env,other,'dispatch')).status,409);assert.equal(env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(other.id).status,'dispatched');assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM security_events WHERE action='order_cancelled'").get().n,1);
});
test('Manual project estimates without orders keep their value unspecified',async()=>{
 const env=environment(),p=await order(env),clientId=env.sqlite.prepare('SELECT client_id FROM client_orders WHERE id=?').get(p.id).client_id;env.sqlite.prepare("INSERT INTO project_stages (client_id,project_key,project_name,stage,source,revision,updated_by,updated_at) VALUES (?,'nova proposta','Nova proposta','Proposta','manual',1,'fixture','2026-10-23')").run(clientId);const stages=await read(env,'/api/project-stages?client=Cancelamento%20teste&state=MG');assert.equal(stages.stages.find(s=>s.project==='Nova proposta').value,undefined);
});

test('Comercial cancela apenas seus pedidos antes do despacho, com motivo e conferência de reserva',async()=>{
 const env=environment(),p=await order(env,'maintenance'),other=await order(env,'accounting','Projeto de outro consultor');const payload=JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders WHERE id=?').get(other.id).payload);payload.snapshot.consultant='Viviane';env.sqlite.prepare('UPDATE client_orders SET payload=? WHERE id=?').run(JSON.stringify(payload),other.id);env.sqlite.prepare("UPDATE app_users SET role='commercial',consultant_name='Danielle'").run();
 assert.equal((await cancel(env,other,'commercial')).status,403);assert.equal((await cancel(env,p,'maintenance')).status,403);let r=await cancel(env,p,'commercial',{reason:''});assert.equal(r.status,400);
 env.sqlite.prepare('UPDATE client_orders SET workflow=? WHERE id=?').run(JSON.stringify({stockReservation:{lines:[{itemId:'x',quantity:1}]}}),p.id);r=await cancel(env,p,'commercial');assert.equal(r.status,400);r=await cancel(env,p,'commercial',{returned:true});assert.equal(r.status,200,await r.clone().text());let saved=(await r.json()).order;assert.equal(saved.status,'cancelled');assert.equal(saved.workflow.cancellation.sector,'Comercial');assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM security_events WHERE action='order_cancelled'").get().n,1);
 for(const stage of ['dispatched','completed','partial_delivery']){env.sqlite.prepare("UPDATE app_users SET role='admin'").run();const terminal=await order(env,stage,'Projeto '+stage);env.sqlite.prepare("UPDATE app_users SET role='commercial'").run();assert.equal((await cancel(env,terminal,'commercial')).status,409);}
});
