import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';
const send=(env,path,body,method='POST')=>worker.fetch(request(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
async function createItem(env,location='Boreal'){
 const id=crypto.randomUUID();const r=await send(env,'/api/inventory/items',{id,sku:'CAP-CT48',name:'Capa CT-48',manufacturer:'Clemal',kind:'accessory',condition:'new',minimum:0,location});assert.equal(r.status,200,await r.clone().text());return env.sqlite.prepare('SELECT * FROM inventory_items WHERE id=?').get(id);
}
const remove=(env,item,extra={})=>send(env,'/api/inventory/items/'+item.id,{confirmed:true,original:item,...extra},'DELETE');
const audit=env=>env.sqlite.prepare("SELECT * FROM security_events WHERE action='inventory_item_deleted'").all();
async function order(env,item,workflow){
 const id=crypto.randomUUID(),r=await send(env,'/api/client-orders?client=Cliente&state=MG',{id,revision:0,snapshot:{project:'Teste',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'accessory',description:item.name,quantity:1}],notes:''});assert.equal(r.status,201,await r.clone().text());env.sqlite.prepare('UPDATE client_orders SET workflow=? WHERE id=?').run(JSON.stringify(workflow),id);return id;
}
test('Deleting an unused item removes only the chosen location and records the exact catalog identity',async()=>{
 const env=environment(),item=await createItem(env),other=await createItem(env,'Aurora');const r=await remove(env,item);assert.equal(r.status,200,await r.clone().text());assert.equal(env.sqlite.prepare('SELECT id FROM inventory_items WHERE id=?').get(item.id),undefined);assert.ok(env.sqlite.prepare('SELECT id FROM inventory_items WHERE id=?').get(other.id));assert.equal(audit(env).length,1);const recorded=JSON.parse(audit(env)[0].target);assert.equal(recorded.id,item.id);assert.equal(recorded.sku,item.sku);assert.equal(recorded.location,'Boreal');assert.equal((await remove(env,item)).status,404);assert.equal(audit(env).length,1);const list=await (await worker.fetch(request('/api/inventory'),env)).json();assert.deepEqual(list.items.map(i=>i.id),[other.id]);
});
test('Deletion checks confirmation, stale identity and stock/admin permission on the server',async()=>{
 const env=environment(),item=await createItem(env);assert.equal((await remove(env,item,{confirmed:false})).status,400);env.sqlite.prepare("UPDATE inventory_items SET name='Nome alterado' WHERE id=?").run(item.id);assert.equal((await remove(env,item)).status,409);const fresh=env.sqlite.prepare('SELECT * FROM inventory_items WHERE id=?').get(item.id);
 for(const role of ['commercial','coordinator','dispatch','maintenance']){env.sqlite.prepare('UPDATE app_users SET role=?').run(role);assert.equal((await remove(env,fresh)).status,403,role);}
 env.sqlite.prepare("UPDATE app_users SET role='stock'").run();assert.equal((await remove(env,fresh)).status,200);assert.equal(audit(env).length,1);
});
test('Zero balance alone cannot remove history, kit components, orders, serials or imported records',async()=>{
 const cases=[
  ['saldo',async(env,i)=>env.sqlite.prepare('UPDATE inventory_items SET balance=1 WHERE id=?').run(i.id)],
  ['movimentações',async(env,i)=>{for(const [n,d] of [[1,1],[2,-1]])env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,?,'2026-11-03','entry','{}','',1,'fixture','2026-11-03')").run('m'+n,i.id,d);}],
  ['kit',async(env,i)=>env.sqlite.prepare("INSERT INTO inventory_kits (id,name,components,created_at) VALUES ('kit','Kit',?,'2026-11-03')").run(JSON.stringify([{itemId:i.id,quantity:1}]))],
  ['pedido',async(env,i)=>order(env,i,{stockReservation:{lines:[{itemId:i.id,quantity:1}]}})],
  ['pedido',async(env,i)=>order(env,i,{deliveries:[{shipping:{stockLines:[{itemId:i.id,quantity:1}]}}]})],
  ['seriais',async(env,i)=>env.sqlite.prepare("INSERT INTO inventory_serial_receipts (id,filename,date,mode,payload,author_id,created_at) VALUES ('receipt','Itens','2026-11-03','entry',?,'fixture','2026-11-03')").run(JSON.stringify({mapping:{battery:i.id}}))],
  ['importação',async(env,i)=>{env.sqlite.prepare("INSERT INTO inventory_import_batches (id,fingerprint,filename,payload,status,author_id,created_at) VALUES ('batch','hash','Planilha','{}','applied','fixture','2026-11-03')").run();env.sqlite.prepare("INSERT INTO inventory_import_items (item_id,identity_key,batch_id,status,history_net,reason,payload) VALUES (?,'key','batch','ready',0,'','{}')").run(i.id);}],
 ];
 for(const [message,setup] of cases){const env=environment(),i=await createItem(env);await setup(env,i);const r=await remove(env,i);assert.equal(r.status,409,await r.clone().text());assert.match((await r.json()).error,new RegExp(message));assert.ok(env.sqlite.prepare('SELECT id FROM inventory_items WHERE id=?').get(i.id));assert.equal(audit(env).length,0);}
});
test('A concurrent balance or reservation change blocks deletion atomically and writes no deletion audit',async()=>{
 for(const kind of ['balance','reservation']){
  const env=environment(),item=await createItem(env),orderId=kind==='reservation'?await order(env,item,{}):null,batch=env.DB.batch;env.DB.batch=async statements=>{if(kind==='balance')env.sqlite.prepare('UPDATE inventory_items SET balance=1 WHERE id=?').run(item.id);else env.sqlite.prepare('UPDATE client_orders SET workflow=? WHERE id=?').run(JSON.stringify({stockReservation:{lines:[{itemId:item.id,quantity:1}]}}),orderId);return batch(statements);};
  const r=await remove(env,item);assert.equal(r.status,409,await r.clone().text());assert.ok(env.sqlite.prepare('SELECT id FROM inventory_items WHERE id=?').get(item.id));assert.equal(audit(env).length,0);
 }
});
