import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request} from './helpers.mjs';

const path='/api/client-orders?client=Cliente%20de%20teste&state=MG';
function payload(){return {id:crypto.randomUUID(),revision:0,snapshot:{project:'Projeto de teste',consultant:'Consultora de teste',contact:'Contato de teste',email:'test@example.test',phone:'3130000000',value:12000,software:null},movement:'Venda',orderValue:11950.75,delivery:{recipient:'Cliente de teste',postalCode:'30100-000',street:'Rua de teste',number:'S/N',complement:'Sala 2',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',brand:'Marca de teste',description:'Modelo A',quantity:2},{kind:'accessory',brand:'',description:'Cabo',quantity:4}],notes:'Aguardar configuração do fluxo.'};}
const save=(env,body,url=path)=>worker.fetch(request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
test('Orders persist with delivery/items, retry safely, allow independent orders on the same project and isolate clients',async()=>{
  const env=environment(),body=payload();const response=await save(env,body);assert.equal(response.status,201,await response.clone().text());
  const {order}=await response.json();assert.equal(order.status,'awaiting_setup');assert.equal(order.snapshot.software,null);assert.equal(order.snapshot.client,'Cliente de teste');assert.equal(order.movement,'Venda');assert.equal(order.orderValue,11950.75);assert.equal(order.delivery.postalCode,'30100000');assert.equal(order.items[1].quantity,4);
  assert.equal(env.sqlite.prepare('SELECT stage FROM project_stages').get().stage,'Aprovado');
  const stages=await (await worker.fetch(request('/api/project-stages?client=Cliente%20de%20teste&state=MG'),env)).json();assert.equal(stages.stages[0].value,11950.75);
  assert.equal((await save(env,body)).status,200);
  const list=await (await worker.fetch(request(path),env)).json();assert.equal(list.orders.length,1);assert.equal(list.orders[0].id,order.id);assert.equal(list.orders[0].delivery.complement,'Sala 2');
  const duplicate={...body,id:crypto.randomUUID(),snapshot:{...body.snapshot,project:'  PROJETO   DE TESTE  '}};assert.equal((await save(env,duplicate)).status,201);assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_orders').get().n,2);assert.equal((await save(env,duplicate)).status,200);const totals=await (await worker.fetch(request('/api/project-stages?client=Cliente%20de%20teste&state=MG'),env)).json();assert.equal(totals.stages[0].value,23901.50);
  const other=await (await worker.fetch(request('/api/client-orders?client=Outro&state=MG'),env)).json();assert.deepEqual(other.orders,[]);
  assert.equal(env.sqlite.prepare('SELECT author_id FROM client_orders').get().author_id,'11111111-1111-4111-8111-111111111111');
});
test('Updating a saved order retains its identity and rejects stale overwrites',async()=>{
  const env=environment(),body=payload();await save(env,body);const edited={...body,revision:1,movement:'Locação simples (CL100)',orderValue:12500,notes:'Entrega pela manhã.'};
  const changed=await save(env,edited);assert.equal(changed.status,200);const {order}=await changed.json();assert.equal(order.revision,2);assert.equal(order.id,body.id);
  assert.equal((await save(env,edited)).status,200); // Retry after a lost response.
  assert.equal((await save(env,{...edited,notes:'Outra sessão tentou sobrescrever.'})).status,409);
  const current=await (await worker.fetch(request(path),env)).json();assert.equal(current.orders[0].notes,'Entrega pela manhã.');assert.equal(current.orders[0].movement,'Locação simples (CL100)');assert.equal(current.orders[0].orderValue,12500);assert.equal(current.orders[0].revision,2);
});
test('Coverage counts dispatched equipment by delivery city once, including completed orders',async()=>{
  const env=environment(),body={...payload(),items:[{kind:'equipment',supplyMode:'single',brand:'Bixolon',description:'XM7-40',quantity:150},{kind:'accessory',brand:'',description:'Cabo',quantity:10}]};
  await save(env,body);
  const coverage=async()=>(await (await worker.fetch(request('/api/coverage'),env)).json()).entries;
  assert.deepEqual(await coverage(),[]);
  assert.equal((await worker.fetch(new Request('https://boreal.test/api/coverage'),env)).status,401);
  env.sqlite.prepare("UPDATE client_orders SET status = 'dispatched' WHERE id = ?").run(body.id);
  assert.deepEqual(await coverage(),[{state:'MG',city:'Belo Horizonte',brand:'Bixolon',category:'Impressora móvel',quantity:150}]);
  env.sqlite.prepare("UPDATE client_orders SET status = 'completed' WHERE id = ?").run(body.id);
  assert.equal((await coverage())[0].quantity,150);
  const second={...payload(),id:crypto.randomUUID(),snapshot:{...body.snapshot,project:'Outro projeto'},delivery:{...body.delivery,city:'Uberlândia'},items:[{kind:'equipment',supplyMode:'single',brand:'Zebra',description:'TC-22',category:'Coletor de dados',quantity:7}]};
  await save(env,second);env.sqlite.prepare("UPDATE client_orders SET status = 'dispatched' WHERE id = ?").run(second.id);
  assert.deepEqual(await coverage(),[{state:'MG',city:'Belo Horizonte',brand:'Bixolon',category:'Impressora móvel',quantity:150},{state:'MG',city:'Uberlândia',brand:'Zebra',category:'Coletor de dados',quantity:7}]);
});
test('Order validation allows an empty delivery address, but rejects a partial one, forged status and unauthorized requests',async()=>{
  const env=environment(),body=payload();
  assert.equal((await worker.fetch(new Request('https://boreal.test'+path),env)).status,401);
  const foreign=request(path,{method:'POST',headers:{'Content-Type':'application/json',origin:'https://untrusted.invalid'},body:JSON.stringify(body)});assert.equal((await worker.fetch(foreign,env)).status,403);
  for(const quantity of [0,-1,1.5,100001,'2'])assert.equal((await save(env,{...body,items:[{...body.items[0],quantity}]})).status,400);
  assert.equal((await save(env,{...body,delivery:{recipient:'',postalCode:'',street:'',number:'',complement:'',district:'',city:'',state:''}})).status,201);
  assert.equal((await save(env,{...body,id:crypto.randomUUID(),delivery:{...body.delivery,street:''}})).status,201);
  assert.equal((await save(env,{...body,delivery:{...body.delivery,postalCode:'123'}})).status,400);
  assert.equal((await save(env,{...body,items:[]})).status,400);
  for(const movement of ['', 'Troca', 'CL300'])assert.equal((await save(env,{...body,movement})).status,400);
  for(const orderValue of [null,'12000',-1,1.234,1e13])assert.equal((await save(env,{...body,orderValue})).status,400);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM history_clients').get().n,1);
  const forged=await save(env,{...body,id:crypto.randomUUID(),status:'sent_to_departments',authorId:'forged'});assert.equal((await forged.json()).order.status,'awaiting_setup');
  assert.equal((await worker.fetch(request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:' '.repeat(70000)}),env)).status,413);
});
test('All movement types are accepted and free movements may have a zero order value',async()=>{
  for(const movement of ['Venda','Locação simples (CL100)','Locação com compras (CL200)','Empréstimo','Doação','Substituição']){
    const env=environment(),body={...payload(),movement,orderValue:0};
    const response=await save(env,body);assert.equal(response.status,201,await response.clone().text());
    const {order}=await response.json();assert.equal(order.movement,movement);assert.equal(order.orderValue,0);
  }
});
test('Goal actuals include generated paid orders once, grouped by consultant and Brazil month',async()=>{
  const env=environment(),url='/api/goals/actuals?year=2026';
  env.sqlite.prepare('INSERT INTO goal_settings (year,payload,updated_by,updated_at) VALUES (2026,?,?,?)').run(JSON.stringify({year:2026,annual:{'Felipe Henrique':0,Danielle:0}}),'fixture','2026-10-27');
  assert.equal((await worker.fetch(new Request('https://boreal.test'+url),env)).status,401);
  assert.equal((await worker.fetch(request('/api/goals/actuals?year=xyz'),env)).status,400);
  const original={...payload(),orderValue:100000,snapshot:{...payload().snapshot,consultant:'Felipe Henrique'}};
  assert.equal((await save(env,original)).status,201);assert.equal((await save(env,original)).status,200);
  const read=async()=>((await worker.fetch(request(url),env)).json());
  assert.equal((await read()).orderCount,1);
  const edited={...original,revision:1,orderValue:120000};assert.equal((await save(env,edited)).status,200);
  const second={...payload(),id:crypto.randomUUID(),movement:'Locação simples (CL100)',orderValue:50000.25,snapshot:{...payload().snapshot,project:'Outro projeto',consultant:'Danielle'}};
  assert.equal((await save(env,second)).status,201);
  const third={...payload(),id:crypto.randomUUID(),movement:'Locação com compras (CL200)',orderValue:25000,snapshot:{...payload().snapshot,project:'Mais um projeto',consultant:'Danielle'}};
  assert.equal((await save(env,third)).status,201);
  for(const movement of ['Empréstimo','Doação','Substituição']){
    const excluded={...payload(),id:crypto.randomUUID(),movement,orderValue:999999,snapshot:{...payload().snapshot,project:'Projeto '+movement,consultant:'Felipe Henrique'}};
    assert.equal((await save(env,excluded)).status,201);
  }
  const result=await read();assert.equal(result.orderCount,3);
  const month=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',month:'2-digit'}).format(new Date()))-1;
  assert.equal(result.monthly['Felipe Henrique'][month],120000);
  assert.equal(result.monthly.Danielle[month],75000.25);
  assert.equal(result.monthly['Felipe Henrique'].reduce((a,b)=>a+b,0),120000);
  env.sqlite.prepare('UPDATE client_orders SET created_at = ? WHERE id = ?').run('2026-10-01T01:00:00.000Z',original.id);
  const boundary=await read();assert.equal(boundary.monthly['Felipe Henrique'][8],120000);
  assert.equal((await (await worker.fetch(request('/api/goals/actuals?year=2025'),env)).json()).orderCount,0);
});
test('A generated order moves through Stock, Maintenance, Accounting and Dispatch with shared history',async()=>{
 const env=environment(),body=payload();await save(env,body);let revision=1;
 const move=async(data,expected=200)=>{const r=await worker.fetch(request(`/api/orders/workflow/${body.id}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,...data,...(data.action==='dispatch'&&data.delivery===undefined?{delivery:body.delivery}:{})})}),env);assert.equal(r.status,expected,await r.clone().text());if(r.ok)revision=(await r.clone().json()).order.revision;return r;};
 env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,minimum,created_at) VALUES ('fixture-stock','FIXTURE','Modelo A','equipment',0,0,'2026-01-01')").run();
 env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('initial','fixture-stock',10,'2026-01-01','entry',NULL,'{}','',1,'fixture','2026-01-01')").run();
 await move({module:'stock',action:'stock_intake',orderRef:'PED 100/2026',available:false,warrantyMonths:36,saleAt:'2026-09-24'});
 await move({module:'stock',action:'stock_arrived',stockLines:[{itemId:'fixture-stock',quantity:2}]});
 for(const technicians of [[],['Daniel','Daniel'],['Técnico inválido']])await move({module:'maintenance',action:'maintenance_start',technicians},400);
 const started=await move({module:'maintenance',action:'maintenance_start',technicians:['Daniel','Fernando Teixeira']});
 const startedOrder=(await started.json()).order;
 assert.equal(startedOrder.status,'maintenance_in_progress');
 assert.equal(startedOrder.workflow.maintenancePeriods.length,1);assert.deepEqual(startedOrder.workflow.technicians,['Daniel','Fernando Teixeira']);assert.deepEqual(startedOrder.workflow.maintenancePeriods[0].technicians,['Daniel','Fernando Teixeira']);
 assert.equal(startedOrder.workflow.maintenancePeriods[0].technician,'Daniel, Fernando Teixeira');
 assert.equal(startedOrder.workflow.maintenancePeriods[0].startAt,startedOrder.workflow.maintenanceStartedAt);
 await move({module:'maintenance',action:'maintenance_finish',configurationNotes:'Software instalado e teste realizado'});
 await move({module:'accounting',action:'accounting_save',pendingBilling:false,invoiceNumber:'NF-1234',invoiceFile:{name:'NF.pdf',data:Buffer.from('%PDF-1.4 Teste').toString('base64')}});
 await move({module:'dispatch',action:'dispatch_prepare'});
 const base={module:'dispatch',action:'dispatch_save',documentType:'invoice',invoiceNumber:'FORGED',carrier:'Transportadora',carrierName:'Transportes MG',volumeCount:3,serialChecked:false,equipmentSerials:[{itemIndex:0,serial:'S100'},{itemIndex:0,serial:'S101'}],stockLines:[{itemId:'fixture-stock',quantity:2}]};
 await move({...base,carrierName:''},400);await move(base);
 await move({module:'dispatch',action:'dispatch',approved:true,dispatchAt:'2026-09-25'},400);
 const prepared=await move({...base,serialChecked:true});assert.equal((await prepared.json()).order.workflow.shipping.invoiceNumber,'NF-1234');
 await move({module:'dispatch',action:'dispatch',approved:true,dispatchAt:'2026-09-25',delivery:null},400);
 await move({module:'dispatch',action:'dispatch',approved:true,dispatchAt:'2026-09-25'});
 await move({module:'stock',action:'stock_tracking',trackingCode:'TRACK-001'});
 await move({module:'stock',action:'stock_complete',receivedAt:'2026-09-24',confirmedBy:'Maria'},400);
 const completed=await move({module:'stock',action:'stock_complete',receivedAt:'2026-09-28',confirmedBy:'Maria'}),{order}=await completed.json();
 assert.equal(order.status,'completed');assert.equal(order.workflow.receivedAt,'2026-09-28');assert.equal(order.workflow.deliveries.length,1);
 assert.equal(order.workflow.maintenancePeriods[0].finishAt,order.workflow.maintenanceFinishedAt);
 assert.deepEqual(order.workflow.events.filter(e=>['maintenance_finish','accounting_save'].includes(e.action)).map(e=>e.status),['accounting','dispatch_pending']);
 assert.equal(env.sqlite.prepare('SELECT stage FROM project_stages WHERE project_name=?').get('Projeto de teste').stage,'Concluído');
});

test('Project phase can be moved manually and remains available to every session',async()=>{
  const env=environment(),url='/api/project-stages?client=Cliente%20de%20teste&state=MG';
  const changed=await worker.fetch(request(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({project:'Projeto 10 DT-40',stage:'Proposta'})}),env);
  assert.equal(changed.status,200,await changed.clone().text());assert.equal((await changed.json()).project.stage,'Proposta');
  const read=await (await worker.fetch(request(url),env)).json();assert.deepEqual(read.stages.map(item=>[item.project,item.stage]),[['Projeto 10 DT-40','Proposta']]);
  assert.equal((await worker.fetch(request(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({project:'Projeto 10 DT-40',stage:'Inválido'})}),env)).status,400);
});

test('Multiple purchases sum project value and a completed delivery does not close pending purchases',async()=>{
 const env=environment(),a=payload(),b={...payload(),snapshot:{...a.snapshot},orderValue:500};await save(env,a);await save(env,b);env.sqlite.prepare("UPDATE client_orders SET status='completed' WHERE id=?").run(a.id);
 const read=async()=> (await (await worker.fetch(request('/api/project-stages?client=Cliente%20de%20teste&state=MG'),env)).json()).stages[0];let p=await read();assert.equal(p.stage,'Aprovado');assert.equal(p.value,12450.75);env.sqlite.prepare("UPDATE client_orders SET status='completed' WHERE id=?").run(b.id);assert.equal((await read()).stage,'Concluído');const c={...payload(),snapshot:{...a.snapshot},orderValue:300};await save(env,c);p=await read();assert.equal(p.stage,'Aprovado');assert.equal(p.value,12750.75);
});

test('Client orders survive spacing differences, renames and cancellation using stable client ID',async()=>{
 const env=environment(),body=payload(),name='57.475.324 THIAGO EVANGELISTA DE CASTRO';
 const url='/api/client-orders?'+new URLSearchParams({client:name,state:'MG'});
 assert.equal((await save(env,body,url)).status,201);
 const client=env.sqlite.prepare('SELECT * FROM history_clients').get();
 env.sqlite.prepare("UPDATE client_orders SET status='cancelled' WHERE id=?").run(body.id);
 const legacy='/api/client-orders?'+new URLSearchParams({client:name.replace('324 ','324'),state:'MG'});
 const result=await worker.fetch(request(legacy),env);assert.equal(result.status,200);assert.equal((await result.json()).orders[0].id,body.id);
 const byId=legacy+'&clientId='+client.id;
 env.sqlite.prepare('UPDATE history_clients SET name=?,legacy_key=? WHERE id=?').run('Nome alterado','MG|nome alterado',client.id);
 assert.equal((await (await worker.fetch(request(byId),env)).json()).orders[0].status,'cancelled');
 assert.equal((await worker.fetch(request(legacy+'&clientId='+crypto.randomUUID()),env)).status,404);
 assert.equal((await worker.fetch(request(legacy+'&clientId=invalid'),env)).status,400);
 assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM history_clients').get().n,1);
});

test('Legacy client fallback refuses ambiguous names and keeps states isolated',async()=>{
 const env=environment();
 assert.equal((await save(env,payload(),'/api/client-orders?'+new URLSearchParams({client:'57.475.324 THIAGO',state:'MG'}))).status,201);
 const id=crypto.randomUUID();env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run(id,'MG|57.475.324thiago','57.475.324THIAGO','MG',id,'2026-01-01');
 const query='/api/client-orders?'+new URLSearchParams({client:'57.475.324  THIAGO',state:'MG'});
 assert.equal((await worker.fetch(request(query),env)).status,409);
 assert.deepEqual((await (await worker.fetch(request(query.replace('state=MG','state=SP')),env)).json()).orders,[]);
});

test('New equipment requires kit or single; choice persists through edits and stock intake',async()=>{
 const env=environment(),body=payload();
 for(const mode of [undefined,'','full',null,{},true]){const bad={...body,id:crypto.randomUUID(),items:[{...body.items[0],supplyMode:mode}]};const r=await save(env,bad);assert.equal(r.status,400);assert.match((await r.json()).error,/fornecimento/);}
 assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM client_orders').get().n,0);
 const mixed={...body,items:[{...body.items[0],supplyMode:'kit'},{...body.items[0],supplyMode:'single',description:'Outro equipamento'},{...body.items[1]}]};
 assert.equal((await save(env,mixed)).status,201);let current=(await (await worker.fetch(request(path),env)).json()).orders[0];assert.deepEqual(current.items.map(i=>i.supplyMode),['kit','single',undefined]);
 const oldClient={...mixed,revision:1,notes:'Manter a definição'};oldClient.items=oldClient.items.map(({supplyMode,...i})=>i);assert.equal((await save(env,oldClient)).status,200);current=(await (await worker.fetch(request(path),env)).json()).orders[0];assert.equal(current.items[0].supplyMode,'kit');
 const stock=await worker.fetch(request('/api/orders/workflow/'+body.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'stock_intake',module:'stock',revision:current.revision,available:false,orderRef:'KIT-100',warrantyMonths:0,saleAt:'2026-11-03'})}),env);assert.equal(stock.status,200);assert.equal((await stock.json()).order.items[0].supplyMode,'kit');
 const accessory={...payload(),id:crypto.randomUUID(),items:[{...body.items[1],supplyMode:'kit'}]};assert.equal((await save(env,accessory)).status,400);
});

test('Legacy equipment stays unclassified without inventing a kit, and newly added equipment still requires a choice',async()=>{
 const env=environment(),body=payload();await save(env,body);const legacy=JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload);delete legacy.items[0].supplyMode;env.sqlite.prepare('UPDATE client_orders SET payload=?').run(JSON.stringify(legacy));
 const old={...body,revision:1,notes:'Edição antiga',items:legacy.items};assert.equal((await save(env,old)).status,200);const list=(await (await worker.fetch(request(path),env)).json()).orders;assert.equal(list[0].items[0].supplyMode,undefined);
 assert.equal((await save(env,{...old,revision:2,items:[...old.items,{...old.items[0],description:'Novo modelo'}]})).status,400);
 const corrected={...old,revision:2,items:old.items.map(i=>i.kind==='equipment'?{...i,supplyMode:'kit'}:i)};assert.equal((await save(env,corrected)).status,200);assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload).items[0].supplyMode,'kit');
});

test('Backup and CL100 addendum are linked to original order, use suffixes and retain financial rules',async()=>{
 const env=environment(),base=payload();base.movement='Locação simples (CL100)';base.rental={months:24,unitMonthlyValue:100,monthlyValue:200};let r=await save(env,base);assert.equal(r.status,201,await r.clone().text());env.sqlite.prepare("UPDATE client_orders SET order_ref='5000',status='completed',workflow=? WHERE id=?").run(JSON.stringify({company:'Boreal',receivedAt:'2026-01-01'}),base.id);
 const backup={...payload(),movement:'Backup',orderValue:0,company:'Boreal',contractLink:{parentId:base.id,type:'backup'}};r=await save(env,backup);assert.equal(r.status,201,await r.clone().text());let order=(await r.json()).order;assert.equal(order.number,'5000-1');assert.equal(order.orderValue,0);assert.equal(order.contractLink.parentId,base.id);
 const invalid={...backup,id:crypto.randomUUID(),orderValue:1};assert.equal((await save(env,invalid)).status,400);
 const add={...payload(),company:'Boreal',movement:'Locação simples (CL100)',rental:{months:12,unitMonthlyValue:100,monthlyValue:200},contractLink:{parentId:base.id,type:'addendum',signatureDate:'2026-11-01'}};r=await save(env,add);assert.equal(r.status,201,await r.clone().text());order=(await r.json()).order;assert.equal(order.number,'5000-2');assert.equal(order.contractLink.signatureDate,'2026-11-01');assert.equal(order.orderValue,2400);assert.equal(order.rental.monthlyValue,200);
 const returnRequest={action:'request_return',revision:0,requestId:crypto.randomUUID()};r=await worker.fetch(request('/api/contracts/'+base.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(returnRequest)}),env);assert.equal(r.status,409);assert.match((await r.json()).error,/entrega ainda em andamento/);
 const stock={revision:1,module:'stock',action:'stock_intake',available:false,orderRef:'5002',warrantyMonths:12,saleAt:'2026-11-01'};r=await worker.fetch(request('/api/orders/workflow/'+add.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(stock)}),env);assert.equal(r.status,409);
});
test('Maintenance accepts one or all technicians, preserves legacy periods and finishes the selected team together',async()=>{
 for(const technicians of [['Vitor'],['Daniel','Felipe M.','Vitor','Fernando Teixeira']]){
 const env=environment(),body=payload();await save(env,body);const legacy={technician:'Daniel',startAt:'2026-01-01T10:00:00Z',finishAt:'2026-01-01T11:00:00Z'};env.sqlite.prepare("UPDATE client_orders SET status='maintenance',workflow=? WHERE id=?").run(JSON.stringify({maintenancePeriods:[legacy]}),body.id);
 const call=async(action,revision,extra={})=>worker.fetch(request('/api/orders/workflow/'+body.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({module:'maintenance',action,revision,...extra})}),env);
 const started=await call('maintenance_start',1,{technicians});assert.equal(started.status,200,await started.clone().text());const first=(await started.json()).order;assert.deepEqual(first.workflow.technicians,technicians);assert.deepEqual(first.workflow.maintenancePeriods[0],legacy);assert.deepEqual(first.workflow.maintenancePeriods[1].technicians,technicians);
 assert.equal((await call('maintenance_start',1,{technicians})).status,409);
 const finished=await call('maintenance_finish',first.revision,{configurationNotes:'Equipe concluiu configuração e testes.'});assert.equal(finished.status,200,await finished.clone().text());const last=(await finished.json()).order;assert.deepEqual(last.workflow.technicians,technicians);assert.equal(last.workflow.maintenancePeriods[1].finishAt,last.workflow.maintenanceFinishedAt);assert.deepEqual(last.workflow.maintenancePeriods[0],legacy);
 }
});

test('Data original determina o período dos resultados e pode ser corrigida sem alterar o fluxo ou a data de criação',async()=>{
 const env=environment();for(const year of [2025,2026])env.sqlite.prepare('INSERT INTO goal_settings (year,payload,updated_by,updated_at) VALUES (?,?,?,?)').run(year,JSON.stringify({year,annual:{'Felipe Henrique':0}}),'fixture','2026-10-27');
 const p={...payload(),orderDate:'2025-12-20',orderValue:500,snapshot:{...payload().snapshot,consultant:'Felipe Henrique'}};let r=await save(env,p);assert.equal(r.status,201,await r.clone().text());let o=(await r.json()).order;assert.equal(o.orderDate,'2025-12-20');const created=o.createdAt;let result=await (await worker.fetch(request('/api/goals/actuals?year=2025'),env)).json();assert.equal(result.monthly['Felipe Henrique'][11],500);assert.equal((await (await worker.fetch(request('/api/goals/actuals?year=2026'),env)).json()).orderCount,0);
 env.sqlite.prepare("UPDATE client_orders SET status='dispatch_preparing',workflow=json_set(workflow,'$.stockReservation',json(?)) WHERE id=?").run(JSON.stringify({lines:[{itemId:'item',quantity:1}]}),p.id);r=await worker.fetch(request('/api/orders/'+p.id+'/issue-date',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:1,orderDate:'2026-02-15'})}),env);assert.equal(r.status,200,await r.clone().text());o=(await r.json()).order;assert.equal(o.createdAt,created);assert.equal(o.status,'dispatch_preparing');assert.equal(o.orderDate,'2026-02-15');assert.equal(o.workflow.stockReservation.lines.length,1);assert.equal(o.workflow.events.at(-1).previousDate,'2025-12-20');assert.equal((await (await worker.fetch(request('/api/goals/actuals?year=2025'),env)).json()).orderCount,0);result=await (await worker.fetch(request('/api/goals/actuals?year=2026'),env)).json();assert.equal(result.monthly['Felipe Henrique'][1],500);
 assert.equal((await worker.fetch(request('/api/orders/'+p.id+'/issue-date',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:2,orderDate:'2026-02-30'})}),env)).status,400);env.sqlite.prepare("UPDATE app_users SET role='commercial',consultant_name='Outro'").run();assert.equal((await worker.fetch(request('/api/orders/'+p.id+'/issue-date',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:2,orderDate:'2026-01-01'})}),env)).status,403);
});


test('Somente Danielle e CEO podem criar pedidos com endereço pendente; despacho sempre exige endereço completo',async()=>{
 const env=environment(),p={...payload(),delivery:{recipient:'Cliente',postalCode:'',street:'',number:'',complement:'',district:'',city:'',state:'MG'}};let r=await save(env,p);assert.equal(r.status,201,await r.clone().text());let order=(await r.json()).order;assert.equal(order.delivery.recipient,'Cliente');assert.equal(order.delivery.street,'');assert.equal(order.delivery.state,'MG');
 env.sqlite.prepare("UPDATE client_orders SET status='dispatch_preparing',workflow=? WHERE id=?").run(JSON.stringify({stockReservation:{lines:[]},shipping:{documentType:'declaration',carrier:'Interna',volumeCount:1,serialChecked:true,equipmentSerials:[],noSerialItems:[0],stockLines:[]},warrantyMonths:12,saleAt:'2026-01-01'}),p.id);r=await worker.fetch(request('/api/orders/workflow/'+p.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'dispatch',module:'dispatch',revision:1,approved:true,dispatchAt:'2026-10-01',delivery:p.delivery})}),env);assert.equal(r.status,400);assert.match((await r.json()).error,/endereço/i);
 env.sqlite.prepare("UPDATE app_users SET role='ceo',email='rodrigo@boreal.example'").run();r=await save(env,{...p,id:crypto.randomUUID(),snapshot:{...p.snapshot,project:'CEO'}});assert.equal(r.status,201,await r.clone().text());
 for(const role of ['commercial','coordinator','admin']){env.sqlite.prepare("UPDATE app_users SET role=?,email='outra@boreal.example',consultant_name='Consultora de teste'").run(role);r=await save(env,{...p,id:crypto.randomUUID(),snapshot:{...p.snapshot,project:'Sem endereço '+role}});assert.equal(r.status,400,await r.clone().text());}
});
