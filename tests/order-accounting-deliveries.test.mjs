import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request,pdf} from './helpers.mjs';
const post=(env,path,body)=>worker.fetch(request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
const file={name:'documento.pdf',data:pdf.toString('base64')};
async function setup(movement='Venda'){
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Entrega em duas remessas',consultant:'Danielle',value:1000},movement,orderValue:1000,rental:/CL100|CL200/.test(movement)?{months:24,monthlyValue:100}:undefined,items:[{kind:'equipment',supplyMode:'single',description:'XM7-40',quantity:4},{kind:'accessory',description:'Cabo',quantity:4}],delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}};
 const response=await post(env,'/api/client-orders?client=Cliente&state=MG',payload);assert.equal(response.status,201,await response.clone().text());
 for(const [item,kind] of [['printer','equipment'],['cable','accessory']]){env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES (?,?,?,?,?)').run(item,item,item,kind,'2026-10-01');env.sqlite.prepare("INSERT INTO inventory_movements VALUES (?,?,4,'2026-10-01','entry',NULL,'{}','',1,'fixture','2026-10-01')").run('initial-'+item,item);}
 let order=(await response.json()).order;
 const move=async(body,expected=200)=>{const r=await post(env,'/api/orders/workflow/'+id,{revision:order.revision,...body,...(body.action==='dispatch'&&!body.delivery?{delivery:payload.delivery}:{})});assert.equal(r.status,expected,await r.clone().text());if(r.ok)order=(await r.json()).order;return r;};
 return {env,id,payload,move,get order(){return order;}};
}
test('Two physical shipments keep pending billing visible, debit only each shipment, and close only after the full balance arrives',async()=>{
 const s=await setup('Locação simples (CL100)'),{env,move}=s,lines=[{itemId:'printer',quantity:2},{itemId:'cable',quantity:2}];
 await move({module:'stock',action:'stock_intake',orderRef:'PARCIAL-100',available:true,warrantyMonths:12,saleAt:'2026-10-01',quantities:[5,2],stockLines:lines},400);
 await move({module:'stock',action:'stock_intake',orderRef:'PARCIAL-100',available:true,warrantyMonths:12,saleAt:'2026-10-01',quantities:[2,2],stockLines:lines});
 assert.equal(s.order.status,'maintenance');
 async function configure(){await move({module:'maintenance',action:'maintenance_start',technicians:['Vitor']});await move({module:'maintenance',action:'maintenance_finish',configurationNotes:'Configurado e testado'});assert.equal(s.order.status,'accounting');}
 await configure();
 await move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF1',invoiceFile:file},400);
 await move({module:'accounting',action:'accounting_save',pendingBilling:true});
 assert.equal(s.order.status,'dispatch_pending');assert.equal(s.order.workflow.billings[0].status,'pending');
 async function ship(serials,dispatchAt,receivedAt){
  await move({module:'dispatch',action:'dispatch_prepare'});
  await move({module:'dispatch',action:'dispatch_save',documentType:'invoice',invoiceNumber:'FORGED',carrier:'Interna',volumeCount:1,serialChecked:true,stockLines:lines,equipmentSerials:serials.map(serial=>({itemIndex:0,serial}))});
  assert.equal(s.order.workflow.shipping.documentType,s.order.workflow.billings.at(-1).status==='pending'?'pending':'invoice');
  await move({module:'dispatch',action:'dispatch',approved:true,dispatchAt});
  const stale=s.order.revision-1;await move({module:'dispatch',action:'dispatch',approved:true,dispatchAt,revision:stale},409);
  await move({module:'stock',action:'stock_complete',receivedAt,confirmedBy:'Cliente'},400);
  await move({module:'stock',action:'stock_tracking',trackingCode:'TRACK-'+serials[0]});assert.equal(s.order.status,'dispatched');
  await move({module:'stock',action:'stock_complete',receivedAt,confirmedBy:'Cliente'});assert.equal(s.order.workflow.deliveries.at(-1).tracking.code,'TRACK-'+serials[0]);assert.equal(s.order.workflow.deliveries.at(-1).confirmedBy,'Cliente');
 }
 await ship(['A1','A2'],'2026-10-02','2026-10-03');
 assert.equal((await (await worker.fetch(request('/api/coverage'),env)).json()).entries.reduce((n,e)=>n+e.quantity,0),2);
 assert.equal(s.order.status,'partial_delivery');assert.equal(s.order.workflow.deliveries[0].receivedAt,'2026-10-03');assert.equal(s.order.workflow.stockReservation,undefined);
 assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='printer'").get().balance,2);
 assert.equal(env.sqlite.prepare('SELECT stage FROM project_stages').get().stage,'Aprovado');
 await move({module:'stock',action:'stock_next_delivery',quantities:[3,2],stockLines:lines},400);
 await move({module:'stock',action:'stock_next_delivery',quantities:[2,2],stockLines:lines});await configure();
 await move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF2',invoiceFile:file,contractNumber:'CL-2',contractFile:file});
 assert.equal(s.order.workflow.billings.length,2);
 await ship(['A3','A4'],'2026-10-05','2026-10-06');
 assert.equal((await (await worker.fetch(request('/api/coverage'),env)).json()).entries.reduce((n,e)=>n+e.quantity,0),4);
 assert.equal(s.order.status,'completed');assert.equal(s.order.workflow.deliveries.length,2);assert.equal(s.order.workflow.billings[0].status,'pending');
 assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='printer'").get().balance,0);
 assert.equal(env.sqlite.prepare("SELECT count(*) n FROM inventory_movements WHERE order_id=? AND item_id='printer'").get(s.id).n,2);
 assert.equal(env.sqlite.prepare('SELECT count(*) n FROM service_equipment').get().n,4);
 assert.equal(env.sqlite.prepare('SELECT stage FROM project_stages').get().stage,'Concluído');
 await move({module:'accounting',action:'accounting_save',billingBatch:1,pendingBilling:false,invoiceNumber:'NF1',invoiceFile:file,contractNumber:'CL-1',contractFile:file});
 assert.equal(s.order.status,'completed');assert.equal(s.order.workflow.billings.every(b=>b.status==='completed'),true);
 const doc=s.order.workflow.billings.find(b=>b.batch===1).invoiceFile,r=await worker.fetch(request('/api/orders/documents/'+s.id+'/'+doc.id),env);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'application/pdf');
 assert.equal((await worker.fetch(new Request('https://boreal.test/api/orders/documents/'+s.id+'/'+doc.id),env)).status,401);
 const equipment=await (await worker.fetch(request('/api/maintenance/lookup?serial=A3&on=2026-10-06'),env)).json();assert.equal(equipment.equipment.deliveredAt,'2026-10-06');
 const c=await (await worker.fetch(request('/api/contracts/'+s.id),env)).json();assert.equal(c.contract.lines.find(l=>l.itemId==='printer').quantity,4);assert.equal(c.contract.lines.find(l=>l.itemId==='printer').serials.length,4);
});
test('Accounting rejects missing documents and stale updates without storing files or releasing the order',async()=>{
 const s=await setup('Locação com compras (CL200)'),{env,move}=s;
 env.sqlite.prepare("UPDATE client_orders SET status='accounting' WHERE id=?").run(s.id);
 await move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF'},400);
 await move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF',invoiceFile:file,contractNumber:'CL'},400);
 await move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF',invoiceFile:file,contractNumber:'CL',contractFile:{name:'invalid.pdf',data:btoa('not a pdf')}},400);
 assert.equal(env.objects.size,0);
 await move({module:'accounting',action:'accounting_save',pendingBilling:true,invoiceNumber:'NF'},400);
 await move({module:'accounting',action:'accounting_save',pendingBilling:true,revision:0},409);
 await move({module:'accounting',action:'accounting_save',pendingBilling:true});assert.equal(s.order.status,'dispatch_pending');
});

test('Dispatch prepares in parallel with accounting but cannot ship before accounting releases the batch',async()=>{
 const s=await setup(),{env,id,move}=s,lines=[{itemId:'printer',quantity:2},{itemId:'cable',quantity:2}];
 await move({module:'stock',action:'stock_intake',orderRef:'PARALELO',available:true,warrantyMonths:12,saleAt:'2026-10-01',quantities:[2,2],stockLines:lines});
 await move({module:'maintenance',action:'maintenance_start',technicians:['Vitor']});await move({module:'maintenance',action:'maintenance_finish',configurationNotes:'Configurado'});
 env.sqlite.prepare("UPDATE app_users SET role='dispatch'").run();const visible=await (await worker.fetch(request('/api/orders/workflow'),env)).json();assert.ok(visible.orders.some(o=>o.id===id&&o.status==='accounting'));
 await move({module:'dispatch',action:'dispatch_prepare'});await move({module:'dispatch',action:'dispatch_save',carrier:'Interna',volumeCount:1,serialChecked:true,stockLines:lines,equipmentSerials:['PAR-1','PAR-2'].map(serial=>({itemIndex:0,serial}))});assert.equal(s.order.workflow.shipping.documentType,'awaiting_accounting');
 await move({module:'dispatch',action:'dispatch',approved:true,dispatchAt:'2026-10-02'},409);assert.equal(s.order.status,'dispatch_preparing');assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='printer'").get().balance,4);
 env.sqlite.prepare("UPDATE app_users SET role='accounting'").run();await move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF-PAR',invoiceFile:file});assert.equal(s.order.status,'dispatch_preparing');assert.equal(s.order.workflow.shipping.documentType,'invoice');assert.equal(s.order.workflow.shipping.invoiceNumber,'NF-PAR');
 env.sqlite.prepare("UPDATE app_users SET role='dispatch'").run();await move({module:'dispatch',action:'dispatch',approved:true,dispatchAt:'2026-10-02'});assert.equal(s.order.status,'dispatched');assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='printer'").get().balance,2);
});


test('Accounting can operate its own queue while Stock and Dispatch cannot submit accounting actions',async()=>{
 const s=await setup(),{env,id,move}=s;env.sqlite.prepare("UPDATE client_orders SET status='accounting' WHERE id=?").run(id);
 for(const role of ['stock','dispatch','commercial']){env.sqlite.prepare('UPDATE app_users SET role=?').run(role);await move({module:'accounting',action:'accounting_save',pendingBilling:true},403);}
 env.sqlite.prepare("UPDATE app_users SET role='accounting'").run();assert.equal((await worker.fetch(request('/api/orders/workflow'),env)).status,200);
 await move({module:'stock',action:'stock_complete',receivedAt:'2026-10-30'},403);await move({module:'accounting',action:'accounting_save',pendingBilling:true});assert.equal(s.order.status,'dispatch_pending');
});

test('Accounting records a pending or completed stock write-off by shipment, and can regularize it after release',async()=>{
 const s=await setup(),{env,id,move}=s;env.sqlite.prepare("UPDATE client_orders SET status='accounting' WHERE id=?").run(id);
 await move({module:'accounting',action:'accounting_save',pendingBilling:true,accountingStockConfirmed:true,accountingStockDate:'2026-02-30'},400);
 await move({module:'accounting',action:'accounting_save',pendingBilling:true,accountingStockConfirmed:false});assert.equal(s.order.status,'dispatch_pending');assert.equal(s.order.workflow.accountingStockByBatch[0].confirmed,false);
 env.sqlite.prepare("UPDATE app_users SET role='stock'").run();await move({module:'accounting',action:'accounting_stock',billingBatch:1,accountingStockConfirmed:true,accountingStockDate:'2026-11-05'},403);
 env.sqlite.prepare("UPDATE app_users SET role='accounting'").run();await move({module:'accounting',action:'accounting_stock',billingBatch:1,accountingStockConfirmed:true,accountingStockDate:'2026-11-05'});assert.equal(s.order.status,'dispatch_pending');assert.equal(s.order.workflow.accountingStockByBatch[0].date,'2026-11-05');assert.equal(s.order.workflow.billings[0].status,'pending');
});


test('Contábil aceita nota e contrato de até 15 MB cada e rejeita arquivo maior',async()=>{
 const s=await setup('Locação simples (CL100)');s.env.sqlite.prepare("UPDATE client_orders SET status='accounting' WHERE id=?").run(s.id);const large=Buffer.alloc(15*1024*1024,32);large.write('%PDF-1.7\n');const doc={name:'contrato.pdf',data:large.toString('base64')};await s.move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF15',invoiceFile:doc,contractNumber:'CL15',contractFile:doc});assert.equal(s.order.workflow.billings[0].contractFile.size,15*1024*1024);assert.equal(s.order.workflow.billings[0].invoiceFile.size,15*1024*1024);
 const {accountingDocument}=await import('../server/order-deliveries.mjs');await assert.rejects(accountingDocument(s.env,s.id,{name:'grande.pdf',data:Buffer.alloc(15*1024*1024+1).toString('base64')},'contract'),/15 MB/);
});


test('Contrato de 60 MB é enviado em partes e anexado ao pedido correto',async()=>{
 const s=await setup('Locação simples (CL100)');s.env.sqlite.prepare("UPDATE client_orders SET status='accounting' WHERE id=?").run(s.id);const large=Buffer.alloc(60*1024*1024,32);large.write('%PDF-1.7\n');const req=request('/api/orders/'+s.id+'/accounting-document',{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-Document-Kind':'contract','X-Order-Revision':'1','X-File-Size':String(large.length),'X-File-Name':'contrato.pdf'},body:large});const r=await worker.fetch(req,s.env);assert.equal(r.status,200,await r.clone().text());const staged=await r.json();await s.move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF',invoiceFile:file,contractNumber:'C',contractFile:{stagedId:staged.id}});assert.equal(s.order.workflow.billings[0].contractFile.size,large.length);const d=await worker.fetch(request('/api/orders/documents/'+s.id+'/'+staged.id),s.env);assert.equal(d.status,200);assert.equal((await d.arrayBuffer()).byteLength,large.length);
});
