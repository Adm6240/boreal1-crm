import test from 'node:test';import assert from 'node:assert/strict';import worker from '../server/index.mjs';import {environment,request} from './helpers.mjs';import {equipmentStatements} from '../server/maintenance.mjs';
const path='/api/client-orders?client=Cliente&state=MG';
const delivery={recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'};
const base=()=>({id:crypto.randomUUID(),revision:0,snapshot:{project:'Garantia',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery,items:[{kind:'equipment',supplyMode:'single',description:'XM7',quantity:1}],notes:'',slaPeriod:'24 meses',slaResponseTime:{value:48,unit:'hours'},slaNotes:'Troca em caso de indisponibilidade.',misuseSla:true,misuseSlaPeriod:'12 meses',pickupReturn:true});
const post=(env,url,body)=>worker.fetch(request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
test('Order coverage saves, reopens, preserves legacy edits and clears the period when SLA is disabled',async()=>{
 const env=environment(),b=base();let r=await post(env,path,b);assert.equal(r.status,201);let o=(await r.json()).order;assert.equal(o.misuseSla,true);assert.equal(o.misuseSlaPeriod,'12 meses');assert.equal(o.pickupReturn,true);
 const legacy={...b,revision:1,notes:'Edição por cliente antigo'};delete legacy.misuseSla;delete legacy.misuseSlaPeriod;delete legacy.pickupReturn;r=await post(env,path,legacy);assert.equal(r.status,200);o=(await r.json()).order;assert.equal(o.misuseSla,true);assert.equal(o.pickupReturn,true);
 r=await post(env,path,{...b,revision:2,misuseSla:false,misuseSlaPeriod:'Antigo',pickupReturn:false});assert.equal(r.status,200);o=(await r.json()).order;assert.equal(o.misuseSlaPeriod,'');assert.equal(o.pickupReturn,false);
 const list=await (await worker.fetch(request(path),env)).json();assert.equal(list.orders[0].misuseSla,false);
});
test('Reject invalid coverage and require a period only when SLA is enabled',async()=>{
 const env=environment();for(const patch of [{misuseSla:true,misuseSlaPeriod:''},{misuseSla:true,misuseSlaPeriod:' '.repeat(3)},{misuseSla:'yes'},{misuseSlaPeriod:'a'.repeat(121)},{pickupReturn:'no'}])assert.equal((await post(env,path,{...base(),...patch})).status,400);
 assert.equal((await post(env,path,{...base(),misuseSla:false,misuseSlaPeriod:''})).status,201);
});
test('Conditions reach shipped equipment, maintenance lookup and the new service order; old equipment remains unknown',async()=>{
 const env=environment(),b=base();assert.equal((await post(env,path,b)).status,201);
 const workflow={saleAt:'2026-10-01',warrantyMonths:12,mutationKey:'coverage',shipping:{equipmentSerials:[{itemIndex:0,serial:'COVER-1'}],invoiceNumber:'NF1'}};
 env.sqlite.prepare('UPDATE client_orders SET workflow=? WHERE id=?').run(JSON.stringify(workflow),b.id);const row=env.sqlite.prepare('SELECT * FROM client_orders WHERE id=?').get(b.id);await env.DB.batch(equipmentStatements(env,row,workflow,'2026-10-01'));
 const found=await (await worker.fetch(request('/api/maintenance/lookup?serial=COVER-1&on=2026-10-30'),env)).json();assert.equal(found.equipment.misuseSla,true);assert.equal(found.equipment.misuseSlaPeriod,'12 meses');assert.equal(found.equipment.pickupReturn,true);
 const reception={requestKey:crypto.randomUUID(),serial:'COVER-1',enteredAt:'2026-10-30',client:'Cliente',model:'XM7',contact:'Contato',phone:'3130000000',email:'',defect:'Falha',physical:'Conservado',accessories:'Nenhum',origin:delivery,inboundTracking:'Em mãos'};
 const r=await post(env,'/api/maintenance',reception);assert.equal(r.status,200,await r.clone().text());const os=(await r.json()).order;assert.equal(os.payload.misuseSlaPeriod,'12 meses');assert.equal(os.payload.pickupReturn,true);assert.equal(os.payload.slaPeriod,'24 meses');assert.deepEqual(os.payload.slaResponseTime,{value:48,unit:'hours'});assert.equal(os.payload.slaNotes,'Troca em caso de indisponibilidade.');
 const old=await post(env,'/api/maintenance',{...reception,requestKey:crypto.randomUUID(),serial:'LEGACY'});assert.equal((await old.json()).order.payload.misuseSla,null);
});

test('SLA validity and response deadline are independent from misuse coverage and survive omitted legacy fields',async()=>{
 const env=environment(),b={...base(),misuseSla:false};delete b.misuseSlaPeriod;let r=await post(env,path,b);assert.equal(r.status,201,await r.clone().text());let o=(await r.json()).order;assert.equal(o.slaPeriod,'24 meses');assert.equal(o.misuseSla,false);assert.deepEqual(o.slaResponseTime,{value:48,unit:'hours'});
 const legacy={...b,revision:1};delete legacy.slaPeriod;delete legacy.slaResponseTime;delete legacy.slaNotes;r=await post(env,path,legacy);assert.equal(r.status,200);o=(await r.json()).order;assert.equal(o.slaPeriod,'24 meses');assert.deepEqual(o.slaResponseTime,{value:48,unit:'hours'});assert.equal(o.slaNotes,'Troca em caso de indisponibilidade.');
 r=await post(env,path,{...legacy,revision:2,slaResponseTime:{value:2,unit:'days'},slaPeriod:'12 meses',slaNotes:'Atendimento em dias úteis.'});assert.equal(r.status,200);o=(await r.json()).order;assert.deepEqual(o.slaResponseTime,{value:2,unit:'days'});
 r=await post(env,path,{...legacy,revision:3,slaResponseTime:null,slaNotes:''});assert.equal(r.status,200);o=(await r.json()).order;assert.equal(o.slaResponseTime,null);assert.equal(o.slaNotes,'');
});
test('SLA rejects invalid units, nonpositive deadlines, overlong notes and malformed values',async()=>{
 const env=environment();for(const patch of [{slaResponseTime:{value:0,unit:'hours'}},{slaResponseTime:{value:-1,unit:'days'}},{slaResponseTime:{value:2,unit:'weeks'}},{slaResponseTime:{value:'48',unit:'hours'}},{slaResponseTime:[]},{slaPeriod:12},{slaPeriod:'a'.repeat(121)},{slaNotes:'a'.repeat(2001)}])assert.equal((await post(env,path,{...base(),...patch})).status,400);
});

test('SLA selector persists No without requiring details, preserves saved conditions and restores Yes',async()=>{
 const env=environment(),b={...base(),hasSla:true};assert.equal((await post(env,path,b)).status,201);
 let r=await post(env,path,{...b,revision:1,hasSla:false,slaResponseTime:'ignored hidden value'});assert.equal(r.status,200);let o=(await r.json()).order;assert.equal(o.hasSla,false);assert.equal(o.slaPeriod,'24 meses');assert.deepEqual(o.slaResponseTime,{value:48,unit:'hours'});
 const legacy={...b,revision:2};delete legacy.hasSla;r=await post(env,path,legacy);assert.equal(r.status,200);assert.equal((await r.json()).order.hasSla,false);
 r=await post(env,path,{...b,revision:3,hasSla:true});assert.equal(r.status,200);assert.equal((await r.json()).order.hasSla,true);
 assert.equal((await post(env,path,{...base(),hasSla:'no'})).status,400);
 const fresh={...base(),id:crypto.randomUUID(),hasSla:false};delete fresh.misuseSla;delete fresh.misuseSlaPeriod;delete fresh.pickupReturn;delete fresh.slaPeriod;delete fresh.slaResponseTime;delete fresh.slaNotes;assert.equal((await post(env,path,fresh)).status,201);
});
