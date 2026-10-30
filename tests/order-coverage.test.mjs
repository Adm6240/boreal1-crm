import test from 'node:test';import assert from 'node:assert/strict';import worker from '../server/index.mjs';import {environment,request} from './helpers.mjs';import {equipmentStatements} from '../server/maintenance.mjs';
const path='/api/client-orders?client=Cliente&state=MG';
const delivery={recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'};
const base=()=>({id:crypto.randomUUID(),revision:0,snapshot:{project:'Garantia',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery,items:[{kind:'equipment',description:'XM7',quantity:1}],notes:'',misuseSla:true,misuseSlaPeriod:'12 meses',pickupReturn:true});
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
 const r=await post(env,'/api/maintenance',reception);assert.equal(r.status,200,await r.clone().text());const os=(await r.json()).order;assert.equal(os.payload.misuseSlaPeriod,'12 meses');assert.equal(os.payload.pickupReturn,true);
 const old=await post(env,'/api/maintenance',{...reception,requestKey:crypto.randomUUID(),serial:'LEGACY'});assert.equal((await old.json()).order.payload.misuseSla,null);
});
