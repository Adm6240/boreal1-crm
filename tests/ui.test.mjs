import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM,VirtualConsole} from 'jsdom';
import worker from '../server/index.mjs';
import {environment,eml,upload} from './helpers.mjs';

async function until(check){for(let i=0;i<80;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('UI state did not settle');}
test('Existing client and activity flows show email cards only in the client history; hostile HTML is isolated',async()=>{
  const env=environment();assert.equal((await worker.fetch(upload(eml(),'proposta.eml','Arte de Limpar Ltda'),env)).status,201);
  const errors=[];const virtualConsole=new VirtualConsole();virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const html=fs.readFileSync('public/index.html','utf8');const scriptPaths=[...html.matchAll(/<script src="([^"?]+)[^"]*"><\/script>/g)].map(match=>match[1]);
  const dom=new JSDOM(html.replace(/<script src="[^"]+"><\/script>/g,''),{url:'https://boreal.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole});
  const {window}=dom;window.structuredClone=structuredClone;window.TextEncoder=TextEncoder;window.TextDecoder=TextDecoder;window.AbortController=AbortController;window.scrollTo=()=>{};
  window.fetch=async(input,options={})=>{const url=new URL(input,window.location.href);const headers=new Headers(options.headers || {});headers.set('oai-authenticated-user-id','authorized-test-user');const response=await worker.fetch(new Request(url,{...options,headers}),env);const blob=response.blob.bind(response);response.blob=async()=>new window.Blob([await (await blob()).arrayBuffer()],{type:response.headers.get('content-type')});return response;};
  for(const scriptPath of scriptPaths){const script=window.document.createElement('script');script.textContent=fs.readFileSync('public/'+scriptPath,'utf8');window.document.body.appendChild(script);}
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
