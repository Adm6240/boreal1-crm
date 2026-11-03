import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request,pdf} from './helpers.mjs';
const path='/api/client-orders?client=Cliente%20Proposta&state=MG';
const json=(body)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
async function fixture(){const env=environment(),body={id:crypto.randomUUID(),revision:0,snapshot:{project:'Projeto PDF',consultant:'Danielle',value:100},company:'Boreal',movement:'Venda',orderValue:100,hasSla:false,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'BH',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'CT-48',quantity:1}],notes:''};const r=await worker.fetch(request(path,json(body)),env);assert.equal(r.status,201);return {env,body,order:(await r.json()).order};}
const url=id=>'/api/orders/'+id+'/proposal';
const upload=(env,order,bytes=pdf,headers={})=>worker.fetch(request(url(order.id),{method:'PUT',headers:{'Content-Type':'application/pdf','X-File-Name':encodeURIComponent('Proposta São Paulo.pdf'),'X-Order-Revision':String(order.revision),...headers},body:bytes}),env);
const download=(env,id)=>worker.fetch(request(url(id)),env);

test('Proposal stores exactly one private PDF, retries safely, cannot be replaced, and downloads original bytes',async()=>{
 const {env,order}=await fixture();const r=await upload(env,order);assert.equal(r.status,201,await r.clone().text());const saved=(await r.json()).order;assert.equal(saved.revision,2);assert.equal(saved.workflow.proposal.name,'Proposta São Paulo.pdf');assert.equal(saved.workflow.proposal.sha256.length,64);assert.equal(env.objects.size,1);
 assert.equal((await upload(env,order)).status,200);assert.equal(env.objects.size,1);
 assert.equal((await upload(env,saved,Buffer.from('%PDF-1.4\nOutra proposta\n%%EOF'))).status,409);assert.equal(env.objects.size,1);
 const response=await download(env,order.id);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),pdf);assert.equal(response.headers.get('content-type'),'application/pdf');assert.match(response.headers.get('content-disposition'),/^attachment/);assert.match(response.headers.get('cache-control'),/no-store/);assert.equal(response.headers.get('x-content-type-options'),'nosniff');
});

test('Proposal validates PDF content, size, filename, revision and authenticated origin before storing',async()=>{
 const {env,order}=await fixture();assert.equal((await download(env,order.id)).status,404);
 assert.equal((await worker.fetch(new Request('https://boreal.test'+url(order.id)),env)).status,401);
 assert.equal((await upload(env,order,Buffer.from('<html>fake</html>'))).status,400);
 assert.equal((await upload(env,order,pdf,{'Content-Type':'text/html'})).status,415);
 for(const name of ['proposta.exe','../proposta.pdf','evil\r\n.pdf'])assert.equal((await upload(env,order,pdf,{'X-File-Name':encodeURIComponent(name)})).status,400);
 assert.equal((await upload(env,{...order,revision:99})).status,409);
 assert.equal((await upload(env,order,pdf,{'Origin':'https://evil.invalid'})).status,403);
 assert.equal((await upload(env,order,Buffer.alloc(10*1024*1024+1))).status,413);assert.equal(env.objects.size,0);
});

test('Operational sectors can download the same proposal but cannot upload, and commercial access requires both wallet and order ownership',async()=>{
 const {env,order}=await fixture();assert.equal((await upload(env,order)).status,201);
 for(const role of ['stock','maintenance','accounting','dispatch','coordinator']){env.sqlite.prepare('UPDATE app_users SET role=?').run(role);assert.equal((await download(env,order.id)).status,200);if(role!=='coordinator')assert.equal((await upload(env,{...order,revision:2})).status,403);}
 env.sqlite.prepare("UPDATE app_users SET role='commercial',consultant_name='Outro'").run();assert.equal((await download(env,order.id)).status,403);
 const row=env.sqlite.prepare('SELECT client_id FROM client_orders WHERE id=?').get(order.id);env.sqlite.prepare('INSERT INTO client_access (client_id,user_id,granted_by) SELECT ?,id,id FROM app_users').run(row.client_id);assert.equal((await download(env,order.id)).status,403);env.sqlite.prepare("UPDATE app_users SET consultant_name='Danielle'").run();assert.equal((await download(env,order.id)).status,200);
 env.sqlite.prepare("UPDATE app_users SET consultant_name='Outro'").run();assert.equal((await download(env,order.id)).status,403);
});

test('Order edits, sector transitions, cancellation and completion retain the same proposal reference',async()=>{
 const {env,order,body}=await fixture();const saved=(await (await upload(env,order)).json()).order,proposal=saved.workflow.proposal;
 const edited=await worker.fetch(request(path,json({...body,revision:2,notes:'Alterado',workflow:{proposal:null}})),env);assert.equal(edited.status,200);assert.deepEqual((await edited.json()).order.workflow.proposal,proposal);
 const moved=await worker.fetch(request('/api/orders/workflow/'+order.id,json({action:'stock_intake',module:'stock',revision:3,available:false,orderRef:'PDF-100',warrantyMonths:12,saleAt:'2026-11-03'})),env);assert.equal(moved.status,200,await moved.clone().text());assert.deepEqual((await moved.json()).order.workflow.proposal,proposal);
 const cancelled=await worker.fetch(request('/api/orders/workflow/'+order.id,json({action:'cancel',module:'stock',revision:4,reason:'Cancelamento de teste',confirmed:true})),env);assert.equal(cancelled.status,200);assert.deepEqual((await cancelled.json()).order.workflow.proposal,proposal);assert.equal((await download(env,order.id)).status,200);
 env.sqlite.prepare("UPDATE client_orders SET status='completed' WHERE id=?").run(order.id);assert.equal((await download(env,order.id)).status,200);assert.equal(env.objects.size,1);
});

test('Concurrent uploads preserve one proposal; failed object storage never commits a document reference',async()=>{
 const {env,order}=await fixture();const responses=await Promise.all([upload(env,order),upload(env,order)]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,201]);assert.equal(env.objects.size,1);
 const other=await fixture();other.env.BUCKET.put=async()=>{throw new Error('storage unavailable')};assert.equal((await upload(other.env,other.order)).status,503);assert.equal(JSON.parse(other.env.sqlite.prepare('SELECT workflow FROM client_orders').get().workflow).proposal,undefined);
});

test('A stage change during upload rejects the stale attachment and removes only its uncommitted object',async()=>{
 const {env,order}=await fixture(),put=env.BUCKET.put;
 env.BUCKET.put=async(...args)=>{await put(...args);env.sqlite.prepare('UPDATE client_orders SET revision=revision+1 WHERE id=?').run(order.id);};
 assert.equal((await upload(env,order)).status,409);assert.equal(env.objects.size,0);assert.equal(JSON.parse(env.sqlite.prepare('SELECT workflow FROM client_orders').get().workflow).proposal,undefined);
});
