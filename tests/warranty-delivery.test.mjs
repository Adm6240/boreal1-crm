import test from 'node:test';import assert from 'node:assert/strict';import worker from '../server/index.mjs';import {environment,request} from './helpers.mjs';import {warrantyState} from '../server/maintenance.mjs';
test('Warranty starts on delivery, stays pending without delivery and preserves calendar-month expiry',()=>{
 const equipment={saleAt:'2026-10-13',deliveredAt:'2026-10-29',warrantyMonths:12};
 assert.equal(warrantyState(equipment,[],'2027-10-20').saleActive,true);assert.equal(warrantyState(equipment,[],'2027-10-29').saleActive,true);assert.equal(warrantyState(equipment,[],'2027-10-30').saleActive,false);assert.equal(warrantyState(equipment,[],'2026-10-28').saleActive,false);
 const pending=warrantyState({saleAt:'2026-10-13',warrantyMonths:12},[],'2026-10-30');assert.equal(pending.sale,null);assert.equal(pending.classification,'pending');assert.equal(warrantyState({deliveredAt:'2028-02-29',warrantyMonths:12},[],'2029-02-28').saleActive,true);
});
test('Confirmed customer receipt sets the warranty start for previously shipped equipment',async()=>{
 const env=environment(),id=crypto.randomUUID(),body={id,revision:0,snapshot:{project:'Entrega',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7',quantity:1}],notes:''};
 const post=(url,b)=>worker.fetch(request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}),env);
 assert.equal((await post('/api/client-orders?client=Cliente&state=MG',body)).status,201);
 env.sqlite.prepare("UPDATE client_orders SET status='dispatched',workflow=? WHERE id=?").run(JSON.stringify({saleAt:'2026-10-13',dispatchAt:'2026-10-20',warrantyMonths:12,events:[]}),id);
 env.sqlite.prepare('INSERT INTO service_equipment (id,serial_key,serial,order_id,payload,created_at) VALUES (?,?,?,?,?,?)').run('delivery-eq','DELIVERY-1','DELIVERY-1',id,JSON.stringify({saleAt:'2026-10-13',warrantyMonths:12}),'2026-10-20');
 const lookup=async()=>{const r=await worker.fetch(request('/api/maintenance/lookup?serial=DELIVERY-1&on=2027-10-20'),env);assert.equal(r.status,200);return r.json();};
 assert.equal((await lookup()).warranty.classification,'pending');
 assert.equal((await post('/api/orders/workflow/'+id,{module:'stock',action:'stock_complete',revision:1,receivedAt:'2026-10-19'})).status,400);
 assert.equal((await post('/api/orders/workflow/'+id,{module:'stock',action:'stock_complete',revision:1,receivedAt:'2026-10-29'})).status,200);
 const found=await lookup();assert.equal(found.equipment.deliveredAt,'2026-10-29');assert.equal(found.warranty.sale.start,'2026-10-29');assert.equal(found.warranty.sale.end,'2027-10-29');assert.equal(found.warranty.saleActive,true);
});
