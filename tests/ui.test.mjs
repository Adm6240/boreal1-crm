import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM,VirtualConsole} from 'jsdom';
import worker from '../server/index.mjs';
import {environment,eml,upload} from './helpers.mjs';

async function until(check){for(let i=0;i<80;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('UI state did not settle');}
function createPage(env){
  const errors=[];const virtualConsole=new VirtualConsole();virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const html=fs.readFileSync('public/index.html','utf8');const scriptPaths=[...html.matchAll(/<script src="([^"?]+)[^"]*"><\/script>/g)].map(match=>match[1]);
  const dom=new JSDOM(html.replace(/<script src="[^"]+"><\/script>/g,''),{url:'https://boreal.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole});
  const {window}=dom;window.structuredClone=structuredClone;window.TextEncoder=TextEncoder;window.TextDecoder=TextDecoder;window.AbortController=AbortController;window.scrollTo=()=>{};
  window.fetch=async(input,options={})=>{const url=new URL(input,window.location.href);const headers=new Headers(options.headers || {});headers.set('oai-authenticated-user-id','authorized-test-user');const response=await worker.fetch(new Request(url,{...options,headers}),env);const blob=response.blob.bind(response);response.blob=async()=>new window.Blob([await (await blob()).arrayBuffer()],{type:response.headers.get('content-type')});return response;};
  for(const scriptPath of scriptPaths){const script=window.document.createElement('script');script.textContent=fs.readFileSync('public/'+scriptPath,'utf8');window.document.body.appendChild(script);}
  return {dom,window,errors,doc:window.document};
}
test('Existing client and activity flows show email cards only in the client history; hostile HTML is isolated',async()=>{
  const env=environment();assert.equal((await worker.fetch(upload(eml(),'proposta.eml','Arte de Limpar Ltda'),env)).status,201);
  const {dom,window,errors}=createPage(env);
  const doc=window.document;doc.querySelector('[data-view="clients"]').click();doc.querySelector('[data-history-client="Arte de Limpar Ltda"]').click();
  await until(()=>doc.querySelector('[data-email-id]'));
  assert.equal(doc.getElementById('activityDetail').getAttribute('aria-hidden'),'false');assert.equal(doc.getElementById('detailClientName').textContent,'Arte de Limpar Ltda');
  assert.equal([...doc.querySelectorAll('.nav')].filter(n=>/e-mail/i.test(n.textContent)).length,0);
  assert.equal(doc.querySelectorAll('.detail-history-head button').length,2);assert.equal(doc.getElementById('historyCopyAddress').hidden,true);
  assert.match(doc.getElementById('detailTimeline').textContent,/Proposta – Juína/);assert.match(doc.getElementById('detailTimeline').textContent,/Solicitada atualização/);
  const card=doc.querySelector('[data-email-id]');card.open=true;await until(()=>card.querySelector('iframe'));
  const frame=card.querySelector('iframe');assert.equal(frame.getAttribute('sandbox'),'');assert.ok(!frame.srcdoc.includes('<script'));assert.ok(!frame.srcdoc.includes('https://tracking.invalid'));assert.match(frame.srcdoc,/data:image\/png;base64/);
  assert.equal(window.injected,undefined);assert.ok(doc.querySelector('a[download][href^="/api/client-history/files/"]'));
  doc.getElementById('detailQuickNote').value='Nota adicionada após o e-mail';doc.getElementById('saveQuickNote').click();await until(()=>doc.querySelector('[data-email-id]'));
  assert.match(doc.getElementById('detailTimeline').textContent,/Nota adicionada após o e-mail/);
  doc.getElementById('closeActivityDetail').click();doc.querySelector('[data-history-client="Águas de Minas"]').click();
  await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));
  assert.equal(doc.querySelectorAll('[data-email-id]').length,0);
  doc.getElementById('closeActivityDetail').click();doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-activity-view="calendar"]').click();assert.equal(doc.getElementById('activityCalendarView').hidden,false);doc.querySelector('[data-activity-view="list"]').click();assert.equal(doc.getElementById('activityListView').hidden,false);
  assert.deepEqual(errors,[]);dom.window.close();
});

test('Gerar pedido replaces Ganho/Perdido, autofills the project, saves delivery/items and reopens across page reloads',async()=>{
  const env=environment();let page=createPage(env);const {doc,window}=page;
  doc.querySelector('[data-history-client="Arte de Limpar Ltda"]').click();
  assert.equal(doc.querySelector('.detail-status.lost'),null);assert.equal(doc.getElementById('generateOrderBtn').textContent,'Gerar pedido');
  doc.getElementById('generateOrderBtn').focus();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
  assert.match(doc.getElementById('orderAutoFields').textContent,/Arte de Limpar Ltda/);assert.match(doc.getElementById('orderAutoFields').textContent,/Felipe Henrique/);
  assert.equal(doc.getElementById('orderSoftware').value,'Não cadastrado');assert.equal(doc.getElementById('orderSoftware').readOnly,true);
  const form=doc.getElementById('clientOrderForm');
  const delivery={recipient:'Destinatário de teste',postalCode:'30100-000',street:'Rua de teste',number:'100',district:'Centro',city:'Belo Horizonte',state:'MG',complement:'Sala 2'};
  for(const [name,value] of Object.entries(delivery)){form.elements.namedItem(name).value=value;form.elements.namedItem(name).dispatchEvent(new window.Event('input',{bubbles:true}));}
  const equipment=doc.querySelector('.order-item.equipment');equipment.querySelector('[data-field="description"]').value='Equipamento de teste';equipment.querySelector('[data-field="quantity"]').value='3';
  doc.getElementById('orderAddAccessory').click();const accessory=doc.querySelector('.order-item.accessory');accessory.querySelector('[data-field="description"]').value='Cabo de teste';accessory.querySelector('[data-field="quantity"]').value='6';
  doc.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(doc.getElementById('orderDiscard').hidden,false);assert.equal(doc.getElementById('activityDetail').getAttribute('aria-hidden'),'false');
  doc.getElementById('orderKeepEditing').click();doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden && doc.querySelector('[data-open-order]'));
  assert.match(doc.getElementById('detailTimeline').textContent,/3 × Equipamento de teste/);assert.match(doc.getElementById('detailTimeline').textContent,/6 × Cabo de teste/);assert.match(doc.getElementById('detailTimeline').textContent,/Aguardando configuração do fluxo/);
  assert.equal(doc.activeElement.id,'generateOrderBtn');assert.deepEqual(page.errors,[]);page.dom.window.close();
  page=createPage(env);const next=page.doc;
  next.querySelector('[data-history-client="Arte de Limpar Ltda"]').click();await until(()=>next.querySelector('[data-open-order]'));next.querySelector('[data-open-order]').click();await until(()=>!next.getElementById('orderFields').disabled);
  assert.equal(next.getElementById('clientOrderForm').elements.namedItem('street').value,'Rua de teste');assert.equal(next.querySelector('.order-item.accessory [data-field="quantity"]').value,'6');
  next.getElementById('orderNotes').value='Pedido revisado';next.getElementById('saveClientOrder').click();await until(()=>next.getElementById('clientOrderModal').hidden && next.querySelector('[data-open-order]'));
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_orders').get().n,1);assert.equal(env.sqlite.prepare('SELECT revision FROM client_orders').get().revision,2);
  next.getElementById('closeActivityDetail').click();next.querySelector('[data-history-client="Águas de Minas"]').click();await until(()=>!next.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.equal(next.querySelectorAll('[data-open-order]').length,0);
  assert.deepEqual(page.errors,[]);page.dom.window.close();
});
