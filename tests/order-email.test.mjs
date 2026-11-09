import test from 'node:test';
import assert from 'node:assert/strict';
import {environment,request} from './helpers.mjs';
import worker from '../server/index.mjs';
import {notifyNewOrder,orderEmailMessage,retryOrderEmails} from '../server/order-email.mjs';

const order={id:'d8b6f3f0-9483-4125-a7c8-9c90221e77b1',number:'PED-5971',workflow:{company:'Boreal'},snapshot:{client:'Cliente Exemplo',project:'Leitura',consultant:'Danielle'},movement:'Venda',items:[{quantity:1,brand:'Bixolon',description:'XM7-40'}]};
const setup=()=>Object.assign(environment(),{BOREAL_ORDER_EMAIL_ENABLED:'true',BOREAL_GRAPH_TENANT_ID:'11111111-1111-4111-8111-111111111111',BOREAL_GRAPH_CLIENT_ID:'22222222-2222-4222-8222-222222222222',BOREAL_GRAPH_CLIENT_SECRET:'fixture-secret'});

test('Graph notification sends from Stock to Support once per generated order',async()=>{
  const env=setup(),requests=[];
  const fakeFetch=async (url,options)=>{
    requests.push({url,options});
    return url.includes('/oauth2/')?new Response(JSON.stringify({access_token:'fixture-token'}),{status:200}):new Response(null,{status:202});
  };
  assert.equal((await notifyNewOrder(env,order,'https://boreal.example',fakeFetch)).status,'sent');
  assert.equal((await notifyNewOrder(env,order,'https://boreal.example',fakeFetch)).status,'sent');
  assert.equal(requests.length,2);
  const sent=JSON.parse(requests[1].options.body);
  assert.match(requests[1].url,/users\/estoque%40borealtech\.com\.br\/sendMail$/);
  assert.equal(sent.message.toRecipients[0].emailAddress.address,'suporte@borealtech.com.br');
  assert.match(sent.message.body.content,/Cliente Exemplo/);
  assert.match(sent.message.body.content,/1 × Bixolon XM7-40/);
  assert.match(sent.message.body.content,/https:\/\/boreal\.example/);
  assert.equal(sent.saveToSentItems,undefined);
  assert.equal(env.sqlite.prepare('SELECT attempts,status FROM order_email_notifications').get().attempts,1);
});

test('Missing authorization queues the notice; retry sends it after configuration',async()=>{
  const env=setup();delete env.BOREAL_GRAPH_CLIENT_SECRET;
  assert.equal((await notifyNewOrder(env,order,'https://boreal.example')).status,'pending_configuration');
  env.BOREAL_GRAPH_CLIENT_SECRET='fixture-secret';let calls=0;
  const result=await retryOrderEmails(env,'https://boreal.example',async()=>order,async url=>{calls++;return url.includes('/oauth2/')?new Response(JSON.stringify({access_token:'fixture-token'}),{status:200}):new Response(null,{status:202});});
  assert.equal(result.processed[0].status,'sent');assert.equal(calls,2);
  assert.equal((await retryOrderEmails(env,'https://boreal.example',async()=>order)).processed.length,0);
});

test('An uncertain Graph response is not retried automatically',async()=>{
  const env=setup(),result=await notifyNewOrder(env,order,'https://boreal.example',async url=>{
    if(url.includes('/oauth2/'))return new Response(JSON.stringify({access_token:'fixture-token'}),{status:200});
    throw new Error('Connection closed after submission');
  });
  assert.equal(result.status,'review');
  assert.equal((await retryOrderEmails(env,'https://boreal.example',async()=>order)).processed.length,0);
  assert.equal(orderEmailMessage(order,'https://boreal.example').subject,'Novo pedido PED-5971 | Cliente Exemplo');
});

test('Order creation triggers one notice; saving the same order does not resend it',async()=>{
  const env=setup(),originalFetch=globalThis.fetch;let calls=0;
  globalThis.fetch=async url=>{calls++;return String(url).includes('/oauth2/')?new Response(JSON.stringify({access_token:'fixture-token'}),{status:200}):new Response(null,{status:202});};
  try{
    const payload={id:order.id,revision:0,snapshot:{project:'Leitura',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente Exemplo',postalCode:'30100000',street:'Rua Exemplo',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',brand:'Bixolon',description:'XM7-40',quantity:1}]};
    const save=()=>worker.fetch(request('/api/client-orders?client=Cliente%20Exemplo&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);
    const first=await save();assert.equal(first.status,201,await first.clone().text());assert.equal((await first.json()).emailNotification.status,'sent');
    assert.equal((await save()).status,200);assert.equal(calls,2);
    assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM order_email_notifications').get().n,1);
  }finally{globalThis.fetch=originalFetch;}
});
