import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash,webcrypto} from 'node:crypto';
import {JSDOM,VirtualConsole} from 'jsdom';
import worker from '../server/index.mjs';
import {environment,eml,upload,request,authorizedInventoryRequest} from './helpers.mjs';
import {kitHistory} from './inventory-movement-fixtures.mjs';
import {applyClientActivities as seedContactActivities} from '../server/activity-file-import.mjs';
import {applyContactImport} from '../server/contact-file-import.mjs';
import {prepareContacts} from '../server/pipedrive-contacts-parser.mjs';
import {planNotesImport,applyNotesImport} from '../server/client-notes.mjs';
import XLSX from 'xlsx';

async function noteFixture(){
 const env=environment(),auth={role:'admin',authId:'11111111-1111-4111-8111-111111111111'},baselineHash='a'.repeat(64);
 await seedContactActivities(env,{format:'client-activities-v1',sourceHash:baselineHash,rows:['Cebi','Outra empresa'].map((name,index)=>({kind:'Atividades',row:{importar:'SIM',atividade_id:String(8800+index),cliente_nome:name,assunto:'FUP '+name,concluida:'NÃO',responsavel_original:'Danielle',pre_cadastro:true}}))},auth);
 return {env,auth,baselineHash};
}
test('Client note cards keep rich text, use their own icon, collapse independently and never leak to a different client',async()=>{
 const {env,auth,baselineHash}=await noteFixture(),b={format:'pipedrive-client-notes-v1',filename:'notes.xlsx',sourceHash:'b'.repeat(64),baselineHash,rows:[{id:'501',dealTitle:'Cebi',html:'<b>Ano 2025</b><div>Informações da parceria Cebi</div><script>window.badNote=true</script><img src=x onerror="window.badNote=true">',author:'Viviane Ferreira',addedAt:'2019-08-28 16:33:00',pinned:true},{id:'502',dealTitle:'Outra empresa',html:'<p>Informação exclusiva da outra empresa</p>',author:'Danielle',addedAt:'2020-01-02 09:00:00',pinned:false}]};
 const p=await planNotesImport(env,b,auth);await applyNotesImport(env,{...b,previewId:p.previewId,epoch:p.epoch},auth);
 const page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{
  const records=JSON.parse(window.eval('JSON.stringify(activityRecords)')),cebi=records.find(r=>r.client==='Cebi'),other=records.find(r=>r.client==='Outra empresa');
  window.openActivityDetail(cebi.id);await until(()=>doc.querySelector('[data-client-note="pd-note-501"]'));
  let card=doc.querySelector('[data-client-note="pd-note-501"]');assert.equal(card.open,true);assert.equal(card.querySelector('.client-note-content strong,.client-note-content b').textContent,'Ano 2025');assert.match(card.textContent,/Viviane Ferreira/);assert.match(card.textContent,/2019/);assert.ok(card.closest('.history-entry').querySelector('.client-note-symbol svg'));assert.equal(card.querySelector('script,img'),null);assert.equal(window.badNote,undefined);
  card.querySelector('summary').click();await until(()=>!card.open);await window.BorealHistory.render(cebi);await until(()=>doc.getElementById('historyNoteStatus').textContent==='');card=doc.querySelector('[data-client-note="pd-note-501"]');assert.equal(card.open,false);
  card.querySelector('summary').click();await until(()=>card.open);window.openActivityDetail(other.id);await until(()=>doc.querySelector('[data-client-note="pd-note-502"]'));assert.equal(doc.querySelector('[data-client-note="pd-note-501"]'),null);assert.doesNotMatch(doc.getElementById('detailTimeline').textContent,/Informações da parceria Cebi/);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Imported notes preserve tables, emphasis and safe links while blocking active HTML and remote image loading',async()=>{
 const page=await createPage(environment()),{doc,window}=page;
 try{
  const note={id:'rich-note',author:'Consultor',addedAt:'2026-10-26 10:00:00',pinned:true,text:'Modelo XM7-40, quantidade 10',html:'<table><tr><th>Modelo</th><th>Quantidade</th></tr><tr><td>XM7-40</td><td>10</td></tr></table><span style="font-weight:700;background-image:url(https://example.invalid/tracker)">Informação importante</span><a href="https://example.invalid/proposta">Proposta</a><a href="javascript:window.badNote=true">Inseguro</a><img src="https://example.invalid/imagem.png" onerror="window.badNote=true"><iframe src="https://example.invalid"></iframe><script>window.badNote=true</script>'};
  const host=doc.createElement('div');host.innerHTML=window.BorealClientNotes.event(note).html;doc.body.append(host);assert.equal(host.querySelector('table td').textContent,'XM7-40');assert.equal(host.querySelectorAll('table th').length,2);assert.equal(host.querySelector('[data-note-bold]').textContent,'Informação importante');assert.equal(host.querySelector('a[href="https://example.invalid/proposta"]').target,'_blank');assert.match(host.querySelector('a[href="https://example.invalid/proposta"]').rel,/noopener/);assert.ok(host.querySelector('a[href="https://example.invalid/imagem.png"]'));assert.equal(host.querySelector('script,iframe,img,[style],a[href^="javascript:"]'),null);assert.equal(window.badNote,undefined);assert.deepEqual(page.errors,[]);host.remove();
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Administrator imports the Pipedrive notes Excel in Settings, sees client links and safely repeats the file',async()=>{
 const {env}=await noteFixture(),page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{
  window.XLSX=XLSX;doc.querySelector('[data-view="settings"]').click();doc.querySelector('[data-settings-tab="imports"]').click();const mode=doc.getElementById('importMode');mode.value='client-notes';mode.dispatchEvent(new window.Event('change'));assert.equal(doc.getElementById('clientNotesImportPanel').hidden,false);assert.equal(doc.getElementById('pipedriveImportPanel').hidden,true);
  const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([{ID:701,'Conteúdo':'<b>Informação importante</b>','Título do negócio':'Cebi','Data adicionada':'2019-08-28 16:33:00','Atualizado em':'2025-01-10 09:00:00','Usuário':'Viviane Ferreira','Anotação fixada ao negócio':'Sim'}]),'note list');const bytes=XLSX.write(book,{type:'buffer',bookType:'xlsx'}),file=new window.File([bytes],'notes.xlsx');Object.defineProperty(file,'arrayBuffer',{value:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});Object.defineProperty(doc.getElementById('notesImportFile'),'files',{configurable:true,value:[file]});doc.getElementById('notesImportFile').dispatchEvent(new window.Event('change'));
  await until(()=>doc.getElementById('notesImportStatus').textContent.includes('notas lidas'));doc.getElementById('notesImportPreview').click();await until(()=>doc.getElementById('notesImportStatus').textContent.includes('Conferência concluída'));assert.match(doc.getElementById('notesImportResults').textContent,/Cebi/);assert.equal(doc.getElementById('notesImportApply').disabled,true);
  doc.getElementById('notesImportConfirmed').checked=true;doc.getElementById('notesImportConfirmed').dispatchEvent(new window.Event('change'));doc.getElementById('notesImportApply').click();await until(()=>doc.getElementById('notesImportStatus').textContent.includes('Importação concluída'));assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_notes').get().n,1);
  doc.getElementById('notesImportPreview').click();await until(()=>doc.getElementById('notesImportStatus').textContent.includes('Conferência concluída'));assert.deepEqual([...doc.querySelectorAll('#notesImportResults .import-summary b')].map(node=>node.textContent),['1','0','1','0']);assert.equal(doc.getElementById('notesImportApply').disabled,true);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Imported contacts show all channels and activity person remains distinct from the primary client contact during editing',async()=>{
 const env=environment(),auth={role:'admin',authId:'11111111-1111-4111-8111-111111111111'},base='a'.repeat(64),activities=[{ID:901,'Cleinte. ':'Cliente Contatos','ID da organização':10,'ID da pessoa de contato':102}];
 await seedContactActivities(env,{format:'client-activities-v1',sourceHash:base,rows:[{kind:'Atividades',row:{importar:'SIM',atividade_id:'901',cliente_nome:'Cliente Contatos',assunto:'Projeto com contato próprio',contato_id:'102',contato_nome:'Bruno',concluida:'NÃO',responsavel_original:'Danielle',pre_cadastro:true}}]},auth);
 const people=[{ID:101,Nome:'Ana','ID da organização':10,'E-mail - Trabalho':'ana@example.test','Telefone - Trabalho':'3133331111'},{ID:102,Nome:'Bruno','ID da organização':10,'E-mail - Trabalho':'bruno@example.test','E-mail - Outros':'alternativo@example.test','Telefone - Trabalho':'3133332222','Telefone - Celular':'31999992222'},...Array.from({length:9},(_,i)=>({ID:103+i,Nome:`Colega ${i+1}`,'ID da organização':10,'Telefone - Celular':`3199999000${i}`}))];
 await applyContactImport(env,{format:'existing-client-contacts-v1',sourceHash:'b'.repeat(64),activityHash:'c'.repeat(64),baselineHash:base,filename:'people.xlsx',rows:prepareContacts(activities,people)},auth);
 const {dom,window,doc,errors}=await createPage(env,{},'fixture-admin-session','boreal.example');
 try{
  assert.equal(window.eval('activityRecords.find(r=>r.importRecordId).contact'),'Bruno');assert.equal(window.eval('activityRecords.find(r=>r.importRecordId).email'),'bruno@example.test');
  const client=window.BorealClients.all().find(p=>p.legalName==='Cliente Contatos');assert.equal(client.importContacts.length,11);assert.match(doc.querySelector(`[data-edit-profile="${client.id}"]`).textContent,/11 contatos importados/);window.BorealClients.openById(client.id);const panel=doc.getElementById('importedClientContacts');assert.ok(panel.closest('.profile-scroll'));assert.match(panel.textContent,/Todos os contatos \(11\)/);assert.equal(panel.querySelectorAll('.imported-client-contact').length,11);assert.match(panel.textContent,/Ana/);assert.match(panel.textContent,/Bruno/);assert.match(panel.textContent,/Colega 9/);assert.match(panel.textContent,/alternativo@example.test/);assert.match(panel.textContent,/3133332222/);assert.match(panel.textContent,/31999992222/);doc.getElementById('closeProfile').click();
  const classification=doc.querySelector(`[data-classify-profile="${client.id}"]`);classification.value='Varejo';classification.dispatchEvent(new window.Event('change'));await until(()=>window.BorealClients.getById(client.id).segment==='Varejo');assert.equal(window.BorealClients.getById(client.id).importContacts.length,11);window.BorealClients.openById(client.id);assert.equal(doc.querySelectorAll('#importedClientContacts .imported-client-contact').length,11);doc.getElementById('closeProfile').click();
  window.eval('openActivityDetail(activityRecords.find(r=>r.importRecordId).id)');await until(()=>!doc.getElementById('detailPeople').hidden);assert.match(doc.getElementById('detailPeopleCount').textContent,/11/);assert.equal(doc.querySelectorAll('#detailPeopleList button').length,5);assert.match(doc.getElementById('detailPersonCard').textContent,/Bruno/);
  doc.getElementById('detailPeopleMore').click();assert.equal(doc.querySelectorAll('#detailPeopleList button').length,11);const colleague=[...doc.querySelectorAll('#detailPeopleList button')].find(node=>node.textContent==='Colega 9');colleague.click();assert.match(doc.getElementById('detailPersonCard').textContent,/31999990008/);assert.equal(doc.getElementById('detailContact').textContent,'Bruno');
  doc.getElementById('detailPeopleSearch').value='alternativo@example.test';doc.getElementById('detailPeopleSearch').dispatchEvent(new window.Event('input'));assert.equal(doc.querySelectorAll('#detailPeopleList button').length,1);doc.getElementById('closeActivityDetail').click();
  window.eval('openActivityEditor(activityRecords.find(r=>r.importRecordId))');assert.equal(doc.getElementById('activityContact').value,'Bruno');doc.getElementById('activityContact').value='Bruno atualizado';doc.getElementById('activityEmail').value='bruno.novo@example.test';doc.getElementById('activityEditorForm').requestSubmit();await until(()=>{const row=env.sqlite.prepare("SELECT payload FROM import_records WHERE kind='Atividades'").get();return JSON.parse(row.payload).activity?.contact==='Bruno atualizado';});
  assert.equal(JSON.parse(env.sqlite.prepare("SELECT payload FROM import_records WHERE kind='Atividades'").get().payload).activity.email,'bruno.novo@example.test');assert.deepEqual(errors,[]);
 }finally{dom.window.close();}
});

async function until(check){for(let i=0;i<500;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('UI state did not settle');}
test('The shared order window keeps its action buttons bound to the form through Maintenance and Accounting with a long history',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Configuração CT-48',consultant:'Danielle',value:100},company:'Aurora',movement:'Venda',orderValue:100,hasSla:false,delivery:{recipient:'Cliente de demonstração',postalCode:'30100000',street:'Rua de teste',number:'10',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'CT-48',quantity:2}],notes:'Boleto 30/60/90'};
 const response=await worker.fetch(request('/api/client-orders?client=Cliente%20de%20demonstracao&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(response.status,201);env.sqlite.prepare("UPDATE client_orders SET status='maintenance',order_ref='5964',workflow=? WHERE id=?").run(JSON.stringify({company:'Aurora',warrantyMonths:12,events:Array.from({length:25},(_,i)=>({label:'Conferência anterior '+i,at:'2026-11-03T12:00:00Z',by:'fixture'}))}),id);
 const page=await createPage(env),{doc,window}=page;try{
  doc.querySelector('[data-view="maintenance"]').click();await window.BorealOrderFlow.refresh();assert.equal(doc.querySelectorAll('#maintenanceBoard .order-column').length,2);assert.equal(doc.querySelector('#maintenanceBoard [data-stage="maintenance_in_progress"]'),null);assert.match(doc.querySelector('#maintenanceBoard [data-stage="maintenance"] .maintenance-progress').textContent,/Aguardando configuração/);doc.querySelector(`#maintenanceBoard [data-workflow-order="${id}"]`).click();const form=doc.getElementById('workflowForm'),submit=doc.getElementById('workflowSubmit');assert.equal(submit.form,form);assert.equal(doc.querySelectorAll('#workflowOverlay [role=dialog]').length,1);assert.equal(doc.querySelector('.workflow-history').open,false);assert.match(doc.getElementById('workflowStageTitle').textContent,/iniciar trabalho/);assert.equal(submit.textContent,'Iniciar manutenção');assert.match(doc.getElementById('workflowContext').textContent,/Aurora.*Manutenção/);
  assert.match(doc.querySelector('#workflowBody .maintenance-progress').textContent,/Aguardando configuração/);submit.click();assert.equal(env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(id).status,'maintenance');assert.match(doc.querySelector('[name=technicians][value="Fernando Teixeira"]').closest('label').textContent,/Gerente Técnico/);doc.querySelector('[name=technicians][value="Fernando Teixeira"]').checked=true;doc.querySelector('[name=technicians][value=Daniel]').checked=true;assert.equal(doc.querySelectorAll('[name=technicians]:checked').length,2);submit.click();await until(()=>doc.getElementById('workflowOverlay').hidden);assert.equal(env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(id).status,'maintenance_in_progress');assert.match(doc.querySelector('#maintenanceBoard [data-stage="maintenance"] .maintenance-progress').textContent,/Em manutenção/);
  doc.querySelector(`#maintenanceBoard [data-workflow-order="${id}"]`).click();assert.match(doc.getElementById('workflowStageTitle').textContent,/finalizar trabalho/);assert.equal(submit.textContent,'Finalizar manutenção');assert.equal(form.reportValidity(),false);form.elements.configurationNotes.value='Lacre e seriais conferidos. Equipamento configurado e testado.';doc.querySelector('.workflow-history summary').click();assert.equal(doc.querySelector('.workflow-history').open,true);assert.match(doc.querySelector('.workflow-history').textContent,/Daniel, Fernando Teixeira/);assert.match(doc.querySelector('.workflow-history').textContent,/Gerente Técnico/);assert.equal(form.elements.configurationNotes.value,'Lacre e seriais conferidos. Equipamento configurado e testado.');submit.click();await until(()=>doc.getElementById('workflowOverlay').hidden);assert.equal(env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(id).status,'accounting');assert.ok(doc.querySelector('#maintenanceBoard [data-stage="maintenance_done"] [data-workflow-order]'));
  doc.querySelector('[data-view="accounting"]').click();await window.BorealOrderFlow.refresh();doc.querySelector(`#accountingBoard [data-workflow-order="${id}"]`).click();assert.match(doc.getElementById('workflowStageTitle').textContent,/Contábil/);assert.equal(submit.form,form);form.elements.pendingBilling.value='yes';form.elements.pendingBilling.dispatchEvent(new window.Event('change',{bubbles:true}));form.elements.accountingNotes.value='Faturamento em conferência';submit.click();await until(()=>doc.getElementById('workflowOverlay').hidden);const saved=env.sqlite.prepare('SELECT status,workflow FROM client_orders WHERE id=?').get(id);assert.equal(saved.status,'dispatch_pending');assert.equal(JSON.parse(saved.workflow).events.length,28);assert.equal(JSON.parse(saved.workflow).configurationNotes,'Lacre e seriais conferidos. Equipamento configurado e testado.');assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});
test('Verification field is visible immediately and an approved correction refreshes a stale pending dialog before code execution',async()=>{
 const env=environment();env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,minimum,created_at) VALUES ('verify','CT48','CT-48','equipment',0,0,'2026-11-03')").run();env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES ('verify-entry','verify',2,'2026-11-03','entry','{}','Original',1,'fixture','2026-11-03')").run();
 const page=await createPage(env),{window,doc}=page;try{
  const api=window.BorealInventoryApproval,r=(await api.call('/edit-requests',{method:'PATCH',path:'/api/inventory/movements/verify-entry/authorized-edit',payload:{id:crypto.randomUUID(),revision:1,quantity:1,date:'2026-11-03',context:{},note:'Corrigido com código',reason:'Movimentação errada',confirmed:true,serials:[]}})).request;
  assert.equal(r.status,'pending');await api.call('/edit-requests/'+r.id+'/approve',{reviewed:true});const {code}=await api.call('/edit-requests/'+r.id+'/code');let reads=0;const fetch=window.fetch;window.fetch=(url,options)=>{if(url==='/api/inventory/edit-requests/'+r.id){reads++;assert.equal(options.cache,'no-store');}return fetch(url,options);};
  const completed=api.showRequest(r);const form=doc.querySelector('[data-code-form]');assert.equal(form.hidden,false);assert.ok(form.elements.code);await until(()=>doc.querySelector('[data-state]').textContent.includes('Autorizado pelo ADM'));assert.equal(reads,1);
  form.elements.code.value=code.slice(0,4)+' '+code.slice(4);form.elements.code.dispatchEvent(new window.Event('input'));assert.equal(form.elements.code.value,code);form.querySelector('[type=submit]').click();await completed;assert.ok(reads>=2);assert.equal(env.sqlite.prepare("SELECT note FROM inventory_movements WHERE id='verify-entry'").get().note,'Corrigido com código');assert.equal(env.sqlite.prepare('SELECT balance FROM inventory_items').get().balance,1);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});
test('Entry deletion requests go to ADM Settings, show reason and rotating code, and return to Stock for execution',async()=>{
 const env=environment();for(const id of ['cover','equipment']){env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,minimum,created_at) VALUES (?,?,?,'accessory',0,0,'2026-11-03')").run(id,id,id==='cover'?'Capa Protetora ZQ-52X':'ZQ-521');env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,20,'2026-10-30','entry','{\"reference\":\"202634\"}','Entrada por seriais',1,'fixture','2026-10-30')").run('receipt:'+id,id);}
 const page=await createPage(env),{doc,window}=page;window.BorealInventoryApproval.submit=page.approvalSubmit;window.alert=()=>{};
 try{
  doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="movements"]').click();await until(()=>doc.querySelector('[data-delete-entry="receipt:cover"]'));assert.equal(doc.querySelector('[data-issue-edit-code]'),null);
  doc.querySelector('[data-delete-entry="receipt:cover"]').click();await until(()=>doc.querySelector('.inv-correction-overlay form [name="reason"]'));let form=doc.querySelector('.inv-correction-overlay form');assert.match(form.closest('section').textContent,/Capa Protetora/);form.elements.reason.value='Capa não recebida nesta nota fiscal';form.elements.confirmed.checked=true;form.querySelector('[type=submit]').click();await until(()=>doc.querySelector('[data-code-form]'));assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='cover'").get().balance,20);assert.equal(doc.querySelector('[data-code-form]').hidden,false);assert.equal(doc.querySelector('[data-code-form] [name=code]').disabled,false);assert.match(doc.querySelector('[data-code-help]').textContent,/ADM ainda precisa analisar/);const pendingForm=doc.querySelector('[data-code-form]');pendingForm.elements.code.value='00000000';pendingForm.querySelector('[type=submit]').click();await until(()=>doc.querySelector('.inv-correction-overlay:last-child [role=status]').textContent.includes('ADM ainda precisa analisar'));assert.equal(env.sqlite.prepare('SELECT status FROM inventory_edit_requests').get().status,'pending');
  doc.querySelector('.inv-correction-overlay [data-review]').click();await until(()=>doc.querySelector('[data-reviewed]'));assert.equal(doc.querySelector('[data-settings-pane="inventory-approvals"] [data-review]').dataset.requestId,env.sqlite.prepare('SELECT id FROM inventory_edit_requests').get().id);assert.match(doc.querySelector('[data-settings-pane="inventory-approvals"] [data-review]').textContent,/Capa não recebida nesta nota fiscal/);doc.querySelector('[data-approve]').click();assert.match(doc.querySelector('[data-settings-pane="inventory-approvals"] [role=status]:last-child').textContent,/Confirme/);doc.querySelector('[data-reviewed]').checked=true;doc.querySelector('[data-approve]').click();await until(()=>/^\d{8}$/.test(doc.querySelector('[data-adm-code]')?.textContent||''));const code=doc.querySelector('[data-adm-code]').textContent;
  doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('[data-inventory-requests]'));doc.querySelector('[data-inventory-requests]').click();await until(()=>doc.querySelector('[data-request]'));doc.querySelector('[data-request]').click();await until(()=>doc.querySelector('[data-code-form]')&&!doc.querySelector('[data-code-form]').hidden);form=doc.querySelector('[data-code-form]');form.elements.code.value=code;form.querySelector('[type=submit]').click();await until(()=>env.sqlite.prepare('SELECT status FROM inventory_edit_requests').get().status==='executed');assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='cover'").get().balance,0);assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='equipment'").get().balance,20);await until(()=>!doc.querySelector('.inv-correction-overlay'));assert.equal(doc.querySelector('[data-delete-entry="receipt:cover"]'),null);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});
async function createPage(env,savedStorage={},sessionToken="fixture-admin-session",hostname='boreal.test'){
  const errors=[];const virtualConsole=new VirtualConsole();virtualConsole.on('jsdomError',error=>errors.push(error.message));
  const html=fs.readFileSync('public/index.html','utf8');const scriptPaths=[...html.matchAll(/<script src="([^"?]+)[^"]*"><\/script>/g)].map(match=>match[1]);
  const dom=new JSDOM(html.replace(/<script src="[^"]+"><\/script>/g,''),{url:`https://${hostname}/`,runScripts:'dangerously',pretendToBeVisual:true,virtualConsole});
  const {window}=dom;Object.defineProperty(window,'crypto',{value:webcrypto});window.structuredClone=structuredClone;window.TextEncoder=TextEncoder;window.TextDecoder=TextDecoder;window.AbortController=AbortController;window.scrollTo=()=>{};
  for(const [key,value] of Object.entries(savedStorage))window.localStorage.setItem(key,value);
  const sessionHash=Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(sessionToken))).toString('hex'),sessionUser=env.sqlite.prepare('SELECT user_id FROM app_sessions WHERE token_hash=?').get(sessionHash);if(sessionUser)window.sessionStorage.setItem('boreal-tab-user',sessionUser.user_id);
  window.fetch=async(input,options={})=>{const url=new URL(input,window.location.href);const headers=new Headers(options.headers || {});headers.set('cookie','__Host-boreal-session='+sessionToken);headers.set('oai-authenticated-user-id','authorized-test-user');headers.set('oai-authenticated-user-email','danielle.faria@borealtech.com.br');const response=await worker.fetch(new Request(url,{...options,headers}),env);const blob=response.blob.bind(response);response.blob=async()=>new window.Blob([await (await blob()).arrayBuffer()],{type:response.headers.get('content-type')});return response;};
  for(const scriptPath of scriptPaths){const script=window.document.createElement('script');let source=fs.readFileSync('public/'+scriptPath,'utf8');if(hostname==='boreal.test'){const fixtures=JSON.parse(fs.readFileSync('tests/fixtures/ui-data.json','utf8'));for(const [name,data] of Object.entries(fixtures))source=source.replace('const '+name+'=[];','const '+name+'='+data+';').replace('let '+name+'=[];','let '+name+'='+data+';');}script.textContent=source+'\n//# sourceURL='+scriptPath;window.document.body.appendChild(script);}
  window.eval('window.dashboardRenderCount=0;const originalDashboardRender=renderDashboard;renderDashboard=function(){window.dashboardRenderCount++;return originalDashboardRender(...arguments)}');
  await window.BorealAuth.ready;await window.BorealGoalsReady;await window.BorealImportsReady;await window.BorealActivitiesReady;
  const approvalSubmit=window.BorealInventoryApproval?.submit;
  if(window.BorealInventoryApproval)window.BorealInventoryApproval.submit=async(path,body,method)=>{const response=await worker.fetch(await authorizedInventoryRequest(env,'/api/inventory'+path,body,method),env);const result=await response.json();if(!response.ok)throw new Error(result.error);return result;};
  return {dom,window,errors,doc:window.document,approvalSubmit};
}

test('Imported activity without a project uses its subject in editing and orders and persists the automatic choice across reloads',async()=>{
 const env=environment(),subject='FUP 2026- Projeto Troca dos Coletores';const {applyImport}=await import('../server/imports.mjs');
 await applyImport(env,{filename:'atividades.xlsx',rows:[{kind:'Clientes',row:{importar:'SIM',cliente_id:'CERTEL',nome:'Certel',estado:'SC',consultor_destino:'Danielle'}},{kind:'Atividades',row:{importar:'SIM',atividade_id:'CERTEL-FUP',cliente_id:'CERTEL',assunto:subject,negocio_titulo:'',consultor_destino:'Danielle',concluida:'NÃO',data_vencimento:'2026-10-23',hora_vencimento:'09:00',nota:'Histórico original da atividade'}}]},{role:'admin',authId:'fixture'});
 const row=env.sqlite.prepare("SELECT id,client_id FROM import_records WHERE kind='Atividades'").get(),activityId=8000000000000+row.id;
 const persisted=()=>JSON.parse(env.sqlite.prepare('SELECT payload FROM import_records WHERE id=?').get(row.id).payload);
 for(let pass=0;pass<2;pass++){
  const page=await createPage(env),{doc,window}=page;
  try{
   doc.querySelector('[data-view="activities"]').click();doc.querySelector(`[data-open-activity="${activityId}"]`).click();
   doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
   assert.equal(doc.getElementById('orderProject').selectedOptions[0].textContent,subject);doc.getElementById('cancelClientOrder').click();
   doc.querySelector(`[data-edit-focus="${activityId}"]`).click();assert.equal(doc.getElementById('activityProject').value,subject);
   const nextSubject=pass?subject+' 2027':subject;
   doc.getElementById('activitySubject').value=nextSubject;doc.getElementById('activitySubject').dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(doc.getElementById('activityProject').value,nextSubject);
   doc.getElementById('activityDescription').textContent='Histórico original da atividade\nAtualização sem copiar o projeto';
   assert.equal(doc.getElementById('activityEditorForm').checkValidity(),true);doc.querySelector('#activityEditorForm [type="submit"]').click();
   await until(()=>persisted().activity?.project===nextSubject);
   assert.equal(persisted().activity.projectFromSubject,true);assert.equal(persisted().row.nota,'Histórico original da atividade');assert.equal(persisted().owner,'Danielle');
   assert.equal(env.sqlite.prepare("SELECT COUNT(*) AS n FROM import_records WHERE kind='Atividades'").get().n,1);assert.equal(env.sqlite.prepare('SELECT client_id FROM import_records WHERE id=?').get(row.id).client_id,row.client_id);assert.deepEqual(page.errors,[]);
  }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
 }
});

test('New activities follow the subject automatically, preserve a chosen project and save an empty project without a validation blocker',async()=>{
 const page=await createPage(environment()),{doc,window}=page;
 const enter=(id,value)=>{doc.getElementById(id).value=value;doc.getElementById(id).dispatchEvent(new window.Event('input',{bubbles:true}));};
 try{
  doc.querySelector('[data-view="activities"]').click();doc.getElementById('newActivityBtn').click();
  enter('activitySubject','  Cotação XM7-40  ');assert.equal(doc.getElementById('activityProject').value,'Cotação XM7-40');
  enter('activitySubject','Cotação 10 XM7-40');assert.equal(doc.getElementById('activityProject').value,'Cotação 10 XM7-40');
  enter('activityProject','Projeto do cliente');enter('activitySubject','Retornar proposta');assert.equal(doc.getElementById('activityProject').value,'Projeto do cliente');
  enter('activityClient','Cliente do projeto automático');doc.getElementById('activityEditorForm').requestSubmit();
  let saved=JSON.parse(window.localStorage.getItem('boreal-activities-v1')).find(record=>record.client==='Cliente do projeto automático');assert.equal(saved.project,'Projeto do cliente');assert.equal(saved.projectFromSubject,false);
  doc.querySelector(`[data-open-activity="${saved.id}"]`).click();doc.querySelector(`[data-edit-focus="${saved.id}"]`).click();enter('activitySubject','Retornar proposta ajustada');assert.equal(doc.getElementById('activityProject').value,'Projeto do cliente');
  enter('activityProject','');assert.equal(doc.getElementById('activityEditorForm').checkValidity(),true);doc.getElementById('activityEditorForm').requestSubmit();
  saved=JSON.parse(window.localStorage.getItem('boreal-activities-v1')).find(record=>record.id===saved.id);assert.equal(saved.project,'Retornar proposta ajustada');assert.equal(saved.projectFromSubject,true);
  doc.getElementById('detailNewActivity').click();enter('activitySubject','Próximo contato');assert.equal(doc.getElementById('activityProject').value,'Retornar proposta ajustada');doc.getElementById('cancelActivityEditor').click();
  doc.getElementById('newActivityBtn').click();doc.getElementById('activitySubject').value='Assunto preenchido antes de salvar';enter('activityClient','Outro cliente automático');doc.getElementById('activityEditorForm').requestSubmit();
  const fallback=JSON.parse(window.localStorage.getItem('boreal-activities-v1')).find(record=>record.client==='Outro cliente automático');assert.equal(fallback.project,'Assunto preenchido antes de salvar');assert.equal(fallback.projectFromSubject,true);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Completing an activity offers a clean follow-up for the same client and project, controlled by administrator settings',async()=>{
 const env=environment(),original={id:91234,subject:'Contato inicial',client:'Cliente Follow-up',clientProfileId:null,project:'Projeto XM7-40',projectExplicit:true,state:'MG',owner:'Danielle',stage:'Projeto',value:0,priority:'Normal',type:'Reunião',date:'2026-10-19',time:'10:00',endTime:'10:30',contact:'Ana',email:'ana@example.test',phone:'31999999999',organization:'Concessionária',notes:[{text:'Histórico anterior'}],description:'Histórico anterior',completed:false};
 const page=await createPage(env,{'boreal-activities-v1':JSON.stringify([original])}),{doc,window}=page;
 try{
  await window.BorealActivitySettingsReady;
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-complete-activity="91234"]').click();
  assert.equal(doc.getElementById('activityEditor').classList.contains('open'),true);
  assert.equal(doc.getElementById('activityClient').value,'Cliente Follow-up');
  assert.equal(doc.getElementById('activityProject').value,'Projeto XM7-40');
  assert.equal(doc.getElementById('activityContact').value,'Ana');
  assert.equal(doc.getElementById('activitySubject').value,'');
  assert.equal(doc.getElementById('activityDescription').textContent,'');
  assert.equal(JSON.parse(window.localStorage.getItem('boreal-activities-v1')).length,1);
  doc.getElementById('activitySubject').value='Retornar com proposta';doc.getElementById('activityEditorForm').requestSubmit();
  const records=JSON.parse(window.localStorage.getItem('boreal-activities-v1'));
  assert.equal(records.length,2);assert.equal(records.find(r=>r.id===91234).completed,true);
  assert.equal(records.find(r=>r.subject==='Retornar com proposta').completed,false);
  assert.deepEqual(records.find(r=>r.subject==='Retornar com proposta').notes,[]);
  doc.querySelector('[data-view="settings"]').click();doc.querySelector('[data-settings-tab="activities"]').click();
  doc.getElementById('scheduleNextActivity').checked=false;doc.getElementById('activitySettingsForm').requestSubmit();
  await until(()=>window.BorealActivitySettings.scheduleNext===false);
  assert.equal(env.sqlite.prepare('SELECT schedule_next FROM activity_settings WHERE id=1').get().schedule_next,0);
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-complete-activity="91234"]').click();doc.querySelector('[data-complete-activity="91234"]').click();
  assert.equal(doc.getElementById('activityEditor').classList.contains('open'),false);
  assert.equal(JSON.parse(window.localStorage.getItem('boreal-activities-v1')).length,2);
  assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

function openStockImport({doc,window}){doc.querySelector('[data-view="settings"]').click();doc.querySelector('[data-settings-tab="imports"]').click();const mode=doc.getElementById('importMode');mode.value='stock';mode.dispatchEvent(new window.Event('change'));}

test('Stock movement filters show expandable kit, condition and contact after project',async()=>{
 const env=environment();kitHistory(env,{legacy:true});kitHistory(env,{number:'NOVO',condition:'new'});const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="dashboard"]').click();await until(()=>doc.querySelector('#inventoryBalances table'));
  doc.getElementById('inventoryCondition').value='new';doc.getElementById('inventoryCondition').dispatchEvent(new window.Event('change'));assert.equal(doc.querySelectorAll('#inventoryBalances tbody tr').length,5);
  doc.querySelector('[data-inv-tab="movements"]').click();await until(()=>doc.querySelectorAll('[data-expand-movement]').length===2);
  const f=doc.getElementById('inventoryFilters');f.elements.number.value='5947';f.elements.condition.value='used';f.querySelector('[type="submit"]').click();await until(()=>doc.querySelectorAll('[data-expand-movement]').length===1);
  let button=doc.querySelector('[data-expand-movement]');assert.equal(button.textContent,'+');assert.equal(button.getAttribute('aria-expanded'),'false');assert.equal(doc.querySelectorAll('.inv-child-row[hidden]').length,4);
  const headings=[...doc.querySelectorAll('#inventoryMovements th')].map(h=>h.textContent);assert.equal(headings[headings.indexOf('Projeto')+1],'Contato');assert.match(doc.getElementById('inventoryMovements').textContent,/Solicitante de teste/);
  button.click();assert.equal(button.getAttribute('aria-expanded'),'true');assert.equal(doc.querySelectorAll('.inv-child-row[hidden]').length,0);button.click();assert.equal(doc.querySelectorAll('.inv-child-row[hidden]').length,4);
  f.elements.condition.value='new';f.querySelector('[type="submit"]').click();await until(()=>doc.querySelector('#inventoryMovements .inv-empty'));assert.equal(f.elements.number.value,'5947');
  assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Movement observation opens on focus, hides Save after persistence and reloads the saved text',async()=>{
 const env=environment();kitHistory(env);const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="dashboard"]').click();await until(()=>doc.querySelector('#inventoryBalances table'));doc.querySelector('[data-inv-tab="movements"]').click();await until(()=>doc.querySelector('[data-inv-note]'));
  let field=doc.querySelector('[data-inv-note]'),id=field.dataset.invNote,button=doc.querySelector('[data-save-note]');assert.equal(field.readOnly,true);assert.equal(button.hidden,true);
  field.focus();assert.equal(field.readOnly,false);assert.equal(button.hidden,false);field.value='Teste salvo';field.dispatchEvent(new window.Event('input',{bubbles:true}));button.click();
  await until(()=>button.hidden&&field.readOnly);assert.equal(env.sqlite.prepare('SELECT note FROM inventory_movement_notes WHERE movement_id=?').get(id).note,'Teste salvo');assert.equal(field.closest('.inv-note-editor').querySelector('[role="status"]').textContent,'Salvo');
  doc.getElementById('inventoryReload').click();await until(()=>doc.querySelector('[data-inv-note]')!==field);field=doc.querySelector('[data-inv-note]');assert.equal(field.value,'Teste salvo');assert.equal(field.readOnly,true);
  field.focus();field.value='Descartar';field.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(field.value,'Teste salvo');assert.equal(field.readOnly,true);assert.equal(doc.querySelector('[data-save-note]').hidden,true);
  assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Administrator removes one stock import with a scoped preview and can restore it from the removed imports section',async()=>{
 const env=environment();kitHistory(env);const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="dashboard"]').click();await until(()=>doc.querySelector('#inventoryBalances table'));openStockImport(page);await until(()=>doc.querySelector('[data-remove-stock-import]'));
  doc.querySelector('[data-remove-stock-import]').click();await until(()=>doc.getElementById('stockRemovalConfirmed'));assert.match(doc.getElementById('stockImportRemoval').textContent,/5 registros de histórico/);doc.getElementById('stockRemovalConfirmed').checked=true;doc.getElementById('stockRemovalApply').click();
  await until(()=>env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_import_batches').get().n===0);await until(()=>doc.querySelector('[data-restore-stock-import]'));assert.equal(doc.querySelector('[data-remove-stock-import]'),null);assert.match(doc.getElementById('stockImportStatus').textContent,/Dados importados removidos/);
  doc.querySelector('#stockImportHistory details').open=true;doc.querySelector('[data-restore-stock-import]').click();await until(()=>env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_import_batches').get().n===1);await until(()=>doc.querySelector('[data-remove-stock-import]'));assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_import_lines').get().n,5);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Inventory UI registers individual components, displays kit capacity, records entries and edits movement notes',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();assert.equal(window.BorealInventory.currentSection(),'orders');assert.equal(doc.getElementById('stockSubsections'),null);assert.equal(doc.querySelectorAll('#inventoryApp > .inv-tabs [data-inv-tab]').length,6);assert.equal(doc.querySelector('[data-inv-tab="incomplete"]'),null);
  doc.querySelector('[data-inv-tab="dashboard"]').click();await until(()=>doc.querySelector('#inventoryContent .inv-stats'));assert.match(doc.getElementById('inventoryContent').textContent,/Impressoras/);assert.match(doc.getElementById('inventoryContent').textContent,/Baterias/);assert.match(doc.getElementById('inventoryContent').textContent,/Carregadores/);assert.match(doc.getElementById('inventoryContent').textContent,/Capas/);assert.ok(doc.getElementById('inventoryModel'));assert.doesNotMatch(doc.getElementById('inventoryContent').textContent,/Unidades em estoque|Itens cadastrados|Acessórios avulsos|Ver kits incompletos e reposição/);
  doc.querySelector('[data-inv-tab="entry"]').click();let f=doc.getElementById('inventoryItem');f.elements.location.value='Boreal';assert.ok(doc.getElementById('inventoryEntry'));assert.ok(doc.getElementById('inventoryKit'));f.elements.sku.value='XM7-BAT';f.elements.name.value='Bateria XM7-40';f.elements.manufacturer.value='Bixolon';f.elements.kind.value='accessory';f.elements.minimum.value='2';f.querySelector('[type="submit"]').click();
  await until(()=>env.sqlite.prepare('SELECT count(*) n FROM inventory_items').get().n===1);await until(()=>!f.querySelector('[type="submit"]').disabled);
  doc.querySelector('[data-inv-tab="entry"]').click();f=doc.getElementById('inventoryEntry');f.elements.location.value='Boreal';f.elements.itemId.selectedIndex=1;f.elements.quantity.value='7';f.elements.reference.value='Saldo inicial';f.querySelector('[type="submit"]').click();await until(()=>env.sqlite.prepare('SELECT balance FROM inventory_items').get().balance===7);await until(()=>!f.querySelector('[type="submit"]').disabled);
  doc.querySelector('[data-inv-tab="entry"]').click();f=doc.getElementById('inventoryKit');f.elements.name.value='Kit bateria';f.querySelector('select').selectedIndex=1;f.querySelector('[data-stock-quantity]').value='2';f.querySelector('[type="submit"]').click();await until(()=>env.sqlite.prepare('SELECT count(*) n FROM inventory_kits').get().n===1);await until(()=>!f.querySelector('[type="submit"]').disabled);
  doc.querySelector('[data-inv-tab="entry"]').click();doc.querySelector('[data-edit-kit]').click();f=doc.getElementById('inventoryKit');assert.equal(f.elements.name.value,'Kit bateria');f.elements.name.value='Kit bateria fechado';doc.getElementById('inventoryKitSubmit').click();await until(()=>env.sqlite.prepare('SELECT name FROM inventory_kits').get().name==='Kit bateria fechado');await until(()=>doc.querySelector('.inv-kit-list')?.textContent.includes('Kit bateria fechado'));
  doc.querySelector('[data-inv-tab="entry"]').click();f=doc.getElementById('inventoryKitEntry');f.elements.location.value='Boreal';f.elements.kitId.selectedIndex=1;f.elements.kitId.dispatchEvent(new window.Event('change'));f.elements.condition.value='used';f.elements.condition.dispatchEvent(new window.Event('change'));f.elements.quantity.value='3';f.elements.quantity.dispatchEvent(new window.Event('input'));assert.match(doc.getElementById('inventoryKitEntryPreview').textContent,/Kit bateria fechado · Usado/);assert.match(doc.getElementById('inventoryKitEntryPreview').textContent,/6 × Bateria XM7-40/);f.elements.reference.value='NF fabricante';f.querySelector('[type="submit"]').click();await until(()=>env.sqlite.prepare('SELECT balance FROM inventory_items').get().balance===13);await until(()=>!f.querySelector('[type="submit"]').disabled);
  doc.querySelector('[data-inv-tab="dashboard"]').click();assert.match(doc.getElementById('inventoryContent').textContent,/Situação dos kits · Kit bateria fechado/);assert.match(doc.getElementById('inventoryContent').textContent,/Kits completos6/);assert.match(doc.getElementById('inventoryContent').textContent,/Kits incompletos0/);assert.match(doc.getElementById('inventoryBalances').textContent,/Bateria XM7-40/);assert.equal(doc.querySelector('#inventoryBalances th:nth-child(2)').textContent,'Fabricante');assert.equal(doc.querySelector('#inventoryBalances td:nth-child(2)').textContent,'Bixolon');
  doc.querySelector('[data-inv-tab="movements"]').click();await until(()=>doc.querySelector('[data-inv-note]'));assert.ok(doc.querySelector('#inventoryFilters [name="itemId"]'));assert.ok(doc.querySelector('#inventoryFilters [name="direction"]'));const initialMovementId=env.sqlite.prepare("SELECT id FROM inventory_movements WHERE json_extract(context,'$.reference')='Saldo inicial'").get().id,noteInput=doc.querySelector(`[data-inv-note="${initialMovementId}"]`),noteEditor=noteInput.closest('.inv-note-editor');noteInput.value='Conferência concluída';noteEditor.querySelector('[data-save-note]').click();await until(()=>noteEditor.querySelector('.inv-note-feedback').textContent==='Salvo');assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM inventory_movements WHERE note='Conferência concluída'").get().n,1);
  const filter=doc.getElementById('inventoryFilters'),modality=filter.elements.namedItem('movement');assert.ok(modality);assert.equal(modality.options.length,7);modality.value='sale';filter.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await until(()=>doc.querySelector('#inventoryMovements .inv-empty'));assert.match(doc.getElementById('inventoryMovements').textContent,/Nenhuma movimentação/);modality.value='';filter.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await until(()=>doc.querySelector('[data-inv-note]'));assert.equal(filter.elements.namedItem('movement').value,'');
  await window.BorealInventory.prepareDispatch({id:'demo',workflow:{shipping:{}},items:[]});
  assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Commercial requests keep the authenticated consultant from activity through order generation',async()=>{
  const env=environment(),id='67dac2fe-2030-422e-ba97-0c0ab4710f4e',token='nicholas-session',now='2026-09-29T12:00:00.000Z';
  env.sqlite.prepare('INSERT INTO app_users (id,user_code,email,name,role,consultant_name,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,0,1,?,?,?)').run(id,'Nicholas','nicholas.penha@borealtech.com.br','Nicholas','commercial','Nicholas','test-hash','test',now,now);
  env.sqlite.prepare('INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),id,Date.now()+3600000);
  const own={id:1,subject:'Projeto Nicholas',client:'Cliente Nicholas',project:'Projeto Nicholas',state:'MG',owner:'Nicholas',stage:'Contato',priority:'Normal',type:'Chamada',date:'2026-10-14',time:'09:00',endTime:'09:30',notes:[]};const page=await createPage(env,{'boreal-activities-v1':JSON.stringify([own])},token),{doc,window}=page;
  try{
    doc.querySelector('[data-view="activities"]').click();doc.getElementById('newActivityBtn').click();
    assert.equal(doc.getElementById('activityOwner').value,'Nicholas');assert.equal(doc.getElementById('activityOwner').disabled,true);
    doc.getElementById('activitySubject').value='Teste Nicholas';doc.getElementById('activityClient').value='Cliente Nicholas';doc.getElementById('activityProject').value='Projeto Nicholas';
    doc.querySelector('#activityEditorForm button[type="submit"]').click();
    const created=JSON.parse(window.localStorage.getItem('boreal-activities-v1')).find(record=>record.subject==='Teste Nicholas');assert.equal(created.owner,'Nicholas');
    doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
    assert.match(doc.getElementById('orderAutoFields').textContent,/ConsultorNicholas/);assert.doesNotMatch(doc.getElementById('orderAutoFields').textContent,/Felipe Henrique/);
    assert.deepEqual(page.errors,[]);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Navigation separates CRM from order management and opens each new area',async()=>{
  const page=await createPage(environment()),{doc}=page;
  const nav=doc.querySelector('.sidebar-nav'),divider=nav.querySelector('[role="separator"]');
  assert.equal(divider.getAttribute('aria-label'),'Gerenciamento de pedidos');
  assert.equal(divider.previousElementSibling.dataset.view,'activities');
  assert.equal(divider.nextElementSibling.dataset.view,'stock');
  for(const [id,label] of [['stock','Estoque'],['maintenance','Manutenção'],['accounting','Contábil'],['dispatch','Expedição']]){
    const button=nav.querySelector(`[data-view="${id}"]`);button.click();
    assert.equal(doc.getElementById(id).classList.contains('active'),true);
    assert.equal(button.classList.contains('active'),true);
    assert.equal(doc.getElementById(id).querySelector('h1').textContent,label);
  }
  nav.querySelector('[data-view="overview"]').click();assert.equal(doc.getElementById('overview').classList.contains('active'),true);
  await page.window.BorealGeo.refresh();
  await until(()=>!doc.getElementById('goalDataStatus').textContent.includes('Carregando'));
  assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
});
test('Overview keeps dispatched equipment totals and filters after removing its redundant map',async()=>{
  const env=environment(),id=crypto.randomUUID();
  const body={id,revision:0,snapshot:{project:'Projeto XM7-40',consultant:'Felipe Henrique',contact:'Eduardo',email:'',phone:'',value:100000,software:null},movement:'Locação com compras (CL200)',orderValue:100000,delivery:{recipient:'Cliente',postalCode:'30570670',street:'Rua Catumbi',number:'100',complement:'',district:'Caiçaras',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',brand:'Bixolon',description:'XM7-40',quantity:150}],notes:''};
  const url='/api/client-orders?client=Cliente%20Teste&state=MG';
  const response=await worker.fetch(request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);assert.equal(response.status,201,await response.clone().text());
  env.sqlite.prepare("UPDATE client_orders SET status = 'completed' WHERE id = ?").run(id);
  const page=await createPage(env),{doc,window}=page;
  try{
    await until(()=>doc.getElementById('kpiClients').textContent==='150');
    assert.equal(doc.getElementById('brazilMap'),null);
    assert.ok(doc.getElementById('marketMap'));
    assert.equal(doc.getElementById('kpiStates').textContent,'1 estado com despacho');
    doc.getElementById('stateFilter').value='MG';doc.getElementById('stateFilter').dispatchEvent(new window.Event('change'));
    assert.equal(doc.getElementById('kpiClients').textContent,'150');
    doc.getElementById('stateFilter').value='SP';doc.getElementById('stateFilter').dispatchEvent(new window.Event('change'));
    assert.equal(doc.getElementById('kpiClients').textContent,'0');
    doc.getElementById('stateFilter').value='MG';doc.getElementById('stateFilter').dispatchEvent(new window.Event('change'));
    doc.getElementById('brandFilter').value='Zebra';doc.getElementById('brandFilter').dispatchEvent(new window.Event('change'));
    assert.equal(doc.getElementById('kpiClients').textContent,'0');
    doc.getElementById('clearFilters').click();
    assert.equal(doc.getElementById('stateFilter').value,'Todos');
    assert.equal(doc.getElementById('brandFilter').value,'Todas');
    assert.equal(doc.getElementById('kpiClients').textContent,'150');assert.deepEqual(page.errors,[]);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});
test('CEP fills client and order delivery addresses without replacing number or complement',async()=>{
  const page=await createPage(environment()),{doc,window}=page;
  const previous=window.fetch;window.fetch=(url,options)=>String(url).startsWith('/api/cep/')?Promise.resolve(Response.json({street:'Praça da Sé',district:'Sé',city:'São Paulo',state:'SP'})):previous(url,options);
  try{
    doc.getElementById('newClientBtn').click();
    const profile=doc.getElementById('clientProfileForm');profile.elements.namedItem('delivery.number').value='57';profile.elements.namedItem('delivery.complement').value='Sala 2';
    const cep=profile.elements.namedItem('delivery.postalCode');cep.value='01001000';cep.dispatchEvent(new window.Event('input',{bubbles:true}));
    await until(()=>profile.elements.namedItem('delivery.city').value==='São Paulo');
    assert.equal(profile.elements.namedItem('delivery.street').value,'Praça da Sé');assert.equal(profile.elements.namedItem('delivery.district').value,'Sé');assert.equal(profile.elements.namedItem('delivery.state').value,'SP');assert.equal(cep.value,'01001-000');
    assert.equal(profile.elements.namedItem('delivery.number').value,'57');assert.equal(profile.elements.namedItem('delivery.complement').value,'Sala 2');
    doc.getElementById('discardProfile').click();
    doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();
    await until(()=>!doc.getElementById('orderFormStatus').textContent.includes('Carregando'));
    const order=doc.getElementById('clientOrderForm');order.elements.namedItem('number').value='123';order.elements.namedItem('complement').value='Bloco B';
    const orderCep=order.elements.namedItem('postalCode');orderCep.value='01001000';orderCep.dispatchEvent(new window.Event('input',{bubbles:true}));
    await until(()=>order.elements.namedItem('city').value==='São Paulo');
    assert.equal(order.elements.namedItem('street').value,'Praça da Sé');assert.equal(order.elements.namedItem('state').value,'SP');assert.equal(order.elements.namedItem('number').value,'123');assert.equal(order.elements.namedItem('complement').value,'Bloco B');
    assert.deepEqual(page.errors,[]);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Existing client and activity flows show email cards only in the client history; hostile HTML is isolated',async()=>{
  const env=environment();assert.equal((await worker.fetch(upload(eml(),'proposta.eml','Arte de Limpar Ltda'),env)).status,201);
  const {dom,window,errors}=await createPage(env);
  const doc=window.document;doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();
  await until(()=>doc.querySelector('[data-email-id]'));
  assert.equal(doc.getElementById('activityDetail').getAttribute('aria-hidden'),'false');assert.equal(doc.getElementById('detailClientName').textContent,'Arte de Limpar Ltda');
  assert.equal([...doc.querySelectorAll('.nav')].filter(n=>/e-mail/i.test(n.textContent)).length,0);
  assert.equal(doc.querySelectorAll('.detail-history-head button').length,2);assert.equal(doc.getElementById('historyCopyAddress').hidden,true);
  assert.match(doc.getElementById('detailTimeline').textContent,/Proposta – Juína/);assert.match(doc.getElementById('detailTimeline').textContent,/Solicitada atualização/);
  const card=doc.querySelector('[data-email-id]');card.open=true;await until(()=>card.querySelector('iframe'));
  const frame=card.querySelector('iframe');assert.equal(frame.getAttribute('sandbox'),'');assert.ok(!frame.srcdoc.includes('<script'));assert.ok(!frame.srcdoc.includes('https://tracking.invalid'));assert.match(frame.srcdoc,/data:image\/png;base64/);
  assert.equal(window.injected,undefined);assert.ok(doc.querySelector('a[download][href^="/api/client-history/files/"]'));
  doc.getElementById('detailQuickNote').textContent='Nota adicionada após o e-mail';doc.getElementById('saveQuickNote').click();await until(()=>doc.querySelector('[data-email-id]'));
  assert.match(doc.getElementById('detailTimeline').textContent,/Nota adicionada após o e-mail/);
  doc.getElementById('closeActivityDetail').click();doc.querySelector('[data-open-activity="2"]').click();
  await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));
  assert.equal(doc.querySelectorAll('[data-email-id]').length,0);
  doc.getElementById('closeActivityDetail').click();doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-activity-view="calendar"]').click();assert.equal(doc.getElementById('activityCalendarView').hidden,false);doc.querySelector('[data-activity-view="list"]').click();assert.equal(doc.getElementById('activityListView').hidden,false);
  assert.deepEqual(errors,[]);dom.window.close();
});

test('Client notes start in regular type; bold applies only to selected text and is safely rendered',async()=>{
  const env=environment(),page=await createPage(env),{doc,window}=page;doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();
  const editor=doc.getElementById('detailQuickNote'),content='Texto normal e trecho forte <img src=x onerror=alert(1)>';
  editor.textContent=content;const textNode=editor.firstChild,start=content.indexOf('trecho'),range=doc.createRange();range.setStart(textNode,start);range.setEnd(textNode,start+'trecho forte'.length);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  assert.equal(doc.getElementById('detailBoldButton').getAttribute('aria-pressed'),'false');doc.getElementById('detailBoldButton').click();assert.match(editor.innerHTML,/<strong>/);
  doc.getElementById('saveQuickNote').click();await until(()=>doc.querySelector('.history-note strong'));
  const card=doc.querySelector('.history-note');assert.equal(card.querySelector('strong').textContent,'trecho forte');assert.match(card.querySelector('p').textContent,/Texto normal e trecho forte/);assert.equal(card.querySelector('img'),null);
  const saved=JSON.parse(window.localStorage.getItem('boreal-activities-v1'))[0].notes[0];assert.equal(saved.segments[0].bold,false);assert.equal(saved.segments[1].bold,true);
  assert.equal(editor.textContent,'');assert.equal(doc.getElementById('detailBoldButton').getAttribute('aria-pressed'),'false');
  const noteCount=doc.querySelectorAll('.history-note').length;editor.textContent='Segunda anotação sem destaque';doc.getElementById('saveQuickNote').click();await until(()=>doc.querySelectorAll('.history-note').length===noteCount+1);
  const latest=[...doc.querySelectorAll('.history-note')].find(card=>card.textContent.includes('Segunda anotação sem destaque'));assert.ok(latest);assert.equal(latest.querySelector('p strong'),null);await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
});

test('Editing the focus card keeps normal description text and preserves selected bold text',async()=>{
  const page=await createPage(environment()),{doc,window}=page;doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();
  doc.querySelector('[data-edit-focus]').click();const editor=doc.getElementById('activityDescription');assert.match(editor.textContent,/Eduardo solicitou/);
  const node=editor.firstChild,phrase='Eduardo solicitou',start=node.nodeValue.indexOf(phrase),range=doc.createRange();range.setStart(node,start);range.setEnd(node,start+phrase.length);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  doc.getElementById('activityDescriptionBold').click();assert.equal(editor.querySelector('strong').textContent,phrase);
  doc.querySelector('#activityEditorForm button[type="submit"]').click();await until(()=>doc.querySelector('.focus-description strong'));
  const focus=doc.querySelector('.focus-description');assert.equal(focus.querySelector('strong').textContent,phrase);assert.match(focus.textContent,/inventário transferido para outubro/);
  doc.querySelector('[data-edit-focus]').click();assert.equal(doc.getElementById('activityDescription').querySelector('strong').textContent,phrase);
  const saved=JSON.parse(window.localStorage.getItem('boreal-activities-v1'))[0];assert.equal(saved.descriptionSegments[0].bold,false);assert.equal(saved.descriptionSegments[1].bold,true);
  doc.getElementById('cancelActivityEditor').click();await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
});

test('Activity formatting toolbar saves italic, underline, lists and indentation safely',async()=>{
  const page=await createPage(environment()),{doc,window}=page;doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.querySelector('[data-edit-focus]').click();
  const editor=doc.getElementById('activityDescription'),buttons=[...doc.querySelectorAll('.activity-rich-tools [data-format]')];
  assert.deepEqual(buttons.map(button=>button.dataset.format),['bold','italic','underline','insertOrderedList','insertUnorderedList','outdent','indent']);
  const range=doc.createRange();range.selectNodeContents(editor);range.collapse(false);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  const commands=[];doc.execCommand=command=>{commands.push(command);return true;};
  for(const button of buttons.slice(1))button.click();
  assert.deepEqual(commands,['italic','underline','insertOrderedList','insertUnorderedList','outdent','indent']);
  delete doc.execCommand;
  editor.innerHTML='Texto normal <em>itálico</em> e <u>sublinhado</u><ol><li>Primeiro</li><li><blockquote>Segundo recuado</blockquote></li></ol><ul><li>Marcador</li></ul><a href="javascript:alert(1)" onclick="alert(1)">texto seguro</a><img src=x onerror=alert(1)>';
  doc.querySelector('#activityEditorForm button[type="submit"]').click();await until(()=>doc.querySelector('.focus-description ol'));
  const saved=JSON.parse(window.localStorage.getItem('boreal-activities-v1'))[0];assert.match(saved.descriptionHtml,/<ol><li>Primeiro<\/li>/);assert.doesNotMatch(saved.descriptionHtml,/(?:href|onclick|onerror|<img)/i);
  const focus=doc.querySelector('.focus-description');assert.equal(focus.querySelector('em').textContent,'itálico');assert.equal(focus.querySelector('u').textContent,'sublinhado');assert.equal(focus.querySelectorAll('ol li').length,2);assert.equal(focus.querySelector('blockquote').textContent,'Segundo recuado');assert.equal(focus.querySelector('ul li').textContent,'Marcador');assert.equal(focus.querySelector('a'),null);
  doc.querySelector('[data-edit-focus]').click();assert.equal(doc.getElementById('activityDescription').querySelector('ol li').textContent,'Primeiro');assert.equal(doc.getElementById('activityDescription').querySelector('blockquote').textContent,'Segundo recuado');
  await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
});

test('Client detail keeps several projects together and filters today, tomorrow and completed after reload',async()=>{
  const env=environment(),page=await createPage(env),{doc,window}=page;
  try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();
  doc.getElementById('detailNewActivity').click();
  assert.equal(doc.getElementById('activityClient').value,'Arte de Limpar Ltda');
  assert.equal(doc.getElementById('activityProject').value,'Locação 02 DT-40');
  assert.ok([...doc.querySelectorAll('#clientProjectOptions option')].some(option=>option.value==='Locação 02 DT-40'));
  doc.getElementById('activitySubject').value='Apresentar outro equipamento';
  doc.getElementById('activityProject').value='Novo projeto 02';
  doc.getElementById('activityDate').value=window.eval('isoWithOffset(1)');
  doc.querySelector('#activityEditorForm button[type="submit"]').click();
  assert.equal(doc.querySelectorAll('.client-focus-card').length,2);
  assert.match(doc.getElementById('detailProjectCount').textContent,/2 projetos/);
  assert.match(doc.getElementById('detailFocus').textContent,/Locação 02 DT-40/);
  assert.match(doc.getElementById('detailFocus').textContent,/Novo projeto 02/);
  const newId=JSON.parse(window.localStorage.getItem('boreal-activities-v1')).find(item=>item.project==='Novo projeto 02').id;
  assert.equal(JSON.parse(window.localStorage.getItem('boreal-activities-v1')).find(item=>item.id===newId).notes.length,0);
  doc.querySelector('[data-client-filter="today"]').click();assert.equal(doc.querySelectorAll('.client-focus-card').length,1);
  assert.match(doc.getElementById('detailFocus').textContent,/Locação 02 DT-40/);
  doc.querySelector('[data-client-filter="tomorrow"]').click();assert.equal(doc.querySelectorAll('.client-focus-card').length,1);
  assert.match(doc.getElementById('detailFocus').textContent,/Novo projeto 02/);
  doc.querySelector('[data-complete-focus]').click();assert.equal(doc.querySelectorAll('.client-focus-card').length,1);
  assert.equal(doc.querySelector('[data-complete-focus]').classList.contains('checked'),true);
  doc.querySelector('[data-client-filter="completed"]').click();assert.equal(doc.querySelectorAll('.client-focus-card').length,1);
  assert.match(doc.getElementById('detailFocus').textContent,/Novo projeto 02/);
  const storage={'boreal-activities-v1':window.localStorage.getItem('boreal-activities-v1')};
  await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
  const fresh=await createPage(env,storage);fresh.doc.querySelector('[data-view="activities"]').click();fresh.doc.querySelector('[data-open-activity="1"]').click();
  fresh.doc.querySelector('[data-client-filter="all"]').click();
  assert.equal(fresh.doc.querySelectorAll('.client-focus-card').length,2);
  assert.match(fresh.doc.getElementById('detailFocus').textContent,/Novo projeto 02/);
  await until(()=>!fresh.doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.deepEqual(fresh.errors,[]);fresh.dom.window.close();
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Gerar pedido separates active projects whose activities inherited the same project field',async()=>{
  const env=environment(),page=await createPage(env),{doc,window}=page;
  try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();
  doc.querySelector('[data-edit-focus="1"]').click();doc.getElementById('activitySubject').value='Projeto XM7-40';doc.getElementById('activityProject').value='Projeto XM7-40';
  doc.querySelector('#activityEditorForm button[type="submit"]').click();
  doc.getElementById('detailNewActivity').click();doc.getElementById('activitySubject').value='Projeto 100 XM7-40 - Rio de Janeiro';
  assert.equal(doc.getElementById('activityProject').value,'Projeto XM7-40');doc.getElementById('activityProject').value='Projeto 100 XM7-40 - Rio de Janeiro';
  doc.querySelector('#activityEditorForm button[type="submit"]').click();
  doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
  assert.equal(doc.getElementById('orderProject').selectedOptions[0].textContent,'Projeto 100 XM7-40 - Rio de Janeiro');
  const names=[...doc.querySelectorAll('#orderProject option')].map(option=>option.textContent);
  assert.ok(names.includes('Projeto XM7-40'));
  assert.ok(names.includes('Projeto 100 XM7-40 - Rio de Janeiro'));
  const form=doc.getElementById('clientOrderForm');
  for(const [project,value] of [['Projeto 100 XM7-40 - Rio de Janeiro','100.000,00'],['Projeto XM7-40','25.000,00']]){
    const option=[...doc.querySelectorAll('#orderProject option')].find(item=>item.textContent===project);
    doc.getElementById('orderProject').value=option.value;
    doc.getElementById('orderProject').dispatchEvent(new window.Event('change',{bubbles:true}));
    doc.getElementById('orderMovement').value='Venda';doc.getElementById('orderValue').value=value;
    for(const [name,input] of Object.entries({recipient:'Arte de Limpar',postalCode:'30100-000',street:'Rua das Flores',number:'10',district:'Centro',city:'Belo Horizonte',state:'MG'}))form.elements.namedItem(name).value=input;
    doc.querySelector('.order-item.equipment [data-field="description"]').value='XM7-40';
    doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);
    if(project==='Projeto 100 XM7-40 - Rio de Janeiro'){
      doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
    }
  }
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_orders').get().n,2);
  const saved=env.sqlite.prepare('SELECT payload FROM client_orders').all().map(row=>JSON.parse(row.payload).snapshot.project);
  assert.deepEqual(new Set(saved),new Set(['Projeto XM7-40','Projeto 100 XM7-40 - Rio de Janeiro']));
  await window.BorealGeo.refresh();await window.BorealGoals.refresh();
  await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));
  assert.deepEqual(page.errors,[]);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Every open client activity appears separately; next due project and completion toggle stay in sync',async()=>{
  const env=environment(),page=await createPage(env),{doc,window}=page;
  try{
    doc.querySelector('[data-view="activities"]').click();
    assert.equal(doc.querySelector('[data-activity-date="Para fazer"]').classList.contains('active'),true);
    doc.querySelector('[data-open-activity="1"]').click();
    doc.querySelector('[data-edit-focus="1"]').click();doc.getElementById('activitySubject').value='Projeto XM7-40';doc.getElementById('activityProject').value='Projeto XM7-40';
    doc.querySelector('#activityEditorForm button[type="submit"]').click();
    for(const [subject,offset] of [['Projeto 100 XM7-40 - RJ',1],['Enviar proposta',2]]){
      doc.getElementById('detailNewActivity').click();doc.getElementById('activitySubject').value=subject;doc.getElementById('activityProject').value='Projeto 100 XM7-40 - RJ';
      doc.getElementById('activityDate').value=window.eval(`isoWithOffset(${offset})`);
      doc.querySelector('#activityEditorForm button[type="submit"]').click();
    }
    const mine=()=>[...doc.querySelectorAll('#taskRows .activity-table-row')].filter(row=>row.querySelector('.activity-client-cell b')?.textContent==='Arte de Limpar Ltda');
    assert.equal(mine().length,3);assert.equal(doc.querySelectorAll('#detailFocus .client-focus-card').length,3);
    assert.match(doc.getElementById('detailProjectTab').textContent,/Projeto 100 XM7-40 - RJ/);
    assert.match(doc.getElementById('detailProjectCount').textContent,/2 projetos/);
    doc.querySelector('[data-complete-focus="1"]').click();
    assert.match(doc.getElementById('detailProjectTab').textContent,/Projeto 100 XM7-40 - RJ/);
    assert.equal(doc.querySelector('[data-complete-focus="1"]').classList.contains('checked'),true);
    assert.equal(mine().length,3);
    doc.querySelector('[data-complete-focus="1"]').click();
    assert.equal(doc.querySelector('[data-complete-focus="1"]').classList.contains('checked'),false);
    assert.match(doc.getElementById('detailProjectTab').textContent,/Projeto 100 XM7-40 - RJ/);
    const second=mine().find(row=>row.textContent.includes('Projeto 100 XM7-40 - RJ'));
    second.querySelector('[data-complete-activity]').click();
    assert.equal(mine().length,3);
    assert.equal(mine().find(row=>row.textContent.includes('Projeto 100 XM7-40 - RJ')).querySelector('.activity-check').classList.contains('checked'),true);
    mine().find(row=>row.textContent.includes('Projeto 100 XM7-40 - RJ')).querySelector('[data-complete-activity]').click();
    assert.equal(mine().length,3);
    doc.querySelector('[data-activity-date="Amanhã"]').click();assert.equal(mine().length,1);
    doc.querySelector('[data-activity-date="Para fazer"]').click();assert.equal(mine().length,3);
    doc.getElementById('closeActivityDetail').click();
    await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));
    assert.deepEqual(page.errors,[]);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Activity owner filter scopes open and overdue totals and keeps client name prominent',async()=>{
  const page=await createPage(environment()),{doc,window}=page;
  try{
    await until(()=>[...doc.getElementById('activityOwnerFilter').options].some(option=>option.value==='Danielle'));
    window.eval(`activityRecords=[
      {id:901,subject:'Retorno Danielle',client:'Cliente Danielle',project:'Projeto D',projectExplicit:true,value:0,stage:'Contato',segment:'Indústria',state:'MG',type:'Tarefa',priority:'Normal',contact:'',email:'',phone:'',organization:'Cliente Danielle',owner:'Danielle',date:isoWithOffset(-1),time:'09:00',completed:false,notes:[]},
      {id:902,subject:'Retorno Felipe',client:'Cliente Felipe',project:'Projeto F',projectExplicit:true,value:0,stage:'Contato',segment:'Empreiteiro',state:'MG',type:'Tarefa',priority:'Normal',contact:'',email:'',phone:'',organization:'Cliente Felipe',owner:'Felipe Henrique',date:isoWithOffset(-1),time:'10:00',completed:false,notes:[]},
      {id:903,subject:'Cadastro invertido',client:'Varejo',project:'Nova Log',projectExplicit:true,value:0,stage:'Contato',segment:'Varejo',state:'MG',type:'Tarefa',priority:'Normal',contact:'',email:'',phone:'',organization:'Varejo',owner:'Danielle',date:isoWithOffset(0),time:'11:00',completed:false,notes:[]}
    ];renderActivities()`);
    doc.getElementById('activityOwnerFilter').value='Danielle';doc.getElementById('activityOwnerFilter').dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.equal(doc.getElementById('activityOpenCount').textContent,'2');assert.equal(doc.getElementById('overdueCount').textContent,'1');
    doc.querySelector('[data-activity-date="Vencido"]').click();assert.equal(doc.querySelectorAll('#taskRows .activity-table-row').length,1);assert.match(doc.getElementById('taskRows').textContent,/Cliente Danielle/);
    doc.querySelector('[data-activity-date="Para fazer"]').click();const corrected=doc.querySelector('[data-activity-id="903"]');assert.equal(corrected.querySelector('.activity-client-cell b').textContent,'Nova Log');assert.equal(corrected.querySelector('.activity-client-cell small').textContent,'Varejo');assert.match(corrected.textContent,/Nova Log/);
    doc.getElementById('activityOwnerFilter').value='Todos os responsáveis';doc.getElementById('activityOwnerFilter').dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.equal(doc.getElementById('activityOpenCount').textContent,'3');assert.equal(doc.getElementById('overdueCount').textContent,'2');assert.deepEqual(page.errors,[]);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('A round annual goal saves even before allocation and dashboard filters use it after reload',async()=>{
  const env=environment(),page=await createPage(env),{doc,window}=page;
  doc.querySelector('[data-view="settings"]').click();const input=doc.getElementById('settingsGeneralGoal');
  input.value='4000000';input.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(input.checkValidity(),true);assert.match(doc.getElementById('allocationStatus').textContent,/2.560.000 ainda não distribuídos/);
  doc.querySelector('#goalsSettingsForm button[type="submit"]').click();
  await until(()=>window.getSalesGoals().generalTarget===4000000);
  assert.equal(window.getSalesGoals().generalTarget,4000000);assert.match(doc.getElementById('goalAnnual').textContent,/5\.200\.000/);assert.match(doc.getElementById('bonusGeneralValue').textContent,/4\.000\.000/);
  await until(()=>doc.getElementById('goalDataStatus').textContent.includes('pedidos gerados'));
  assert.match(doc.getElementById('bonusSuperValue').textContent,/5\.200\.000/);assert.equal(doc.getElementById('goalPercent').textContent,'0%');assert.match(doc.getElementById('goalRemaining').textContent,/5\.200\.000/);
  assert.match(doc.getElementById('periodTarget').textContent,/130% da anual ÷ 12.*433\.333,33/);assert.match(doc.getElementById('periodRealized').textContent,/R\$\s0/);assert.equal(doc.getElementById('periodPercent').textContent,'0%');
  doc.querySelector('[data-goal-target="general"]').click();
  assert.equal(doc.querySelector('[data-goal-target="general"]').getAttribute('aria-pressed'),'true');assert.match(doc.getElementById('goalAnnualLabel').textContent,/META ANUAL · 100%/);assert.match(doc.getElementById('goalAnnual').textContent,/4\.000\.000/);
  assert.match(doc.getElementById('periodTarget').textContent,/100% da anual ÷ 12.*333\.333,33/);assert.match(doc.getElementById('monthlyGoalDescription').textContent,/meta mensal/i);assert.equal(doc.getElementById('monthlyGoalLegend').textContent,'Meta 100%');
  doc.querySelector('[data-goal-target="super"]').click();assert.match(doc.getElementById('goalAnnual').textContent,/5\.200\.000/);
  assert.equal(doc.querySelector('#monthlyGoals .month-column:nth-child(9) .month-actual').classList.contains('met'),false);
  const saved=JSON.parse(env.sqlite.prepare('SELECT payload FROM goal_settings').get().payload);assert.equal(saved.monthly,undefined);
  const storage={'boreal-goals-settings-v1':JSON.stringify({...saved,monthly:{Danielle:[80000,95000,105000,110000,130000,135000,145000,150000,165000]}}),'boreal-goals-updated-at':window.localStorage.getItem('boreal-goals-updated-at')};
  await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.deepEqual(page.errors,[]);
  const fresh=await createPage(env,storage),next=fresh.doc;
  assert.equal(fresh.window.getSalesGoals().generalTarget,4000000);assert.match(next.getElementById('settingsGeneralGoal').value,/4000000/);assert.match(next.getElementById('goalAnnual').textContent,/5\.200\.000/);
  next.getElementById('ownerFilter').value='Danielle';next.getElementById('ownerFilter').dispatchEvent(new fresh.window.Event('change',{bubbles:true}));
  await until(()=>next.getElementById('goalDataStatus').textContent.includes('pedidos gerados'));
  assert.match(next.getElementById('goalAnnual').textContent,/1\.872\.000/);assert.match(next.getElementById('periodTarget').textContent,/156\.000,00/);assert.match(next.getElementById('periodRealized').textContent,/R\$\s0/);assert.equal(next.getElementById('periodPercent').textContent,'0%');
  next.querySelector('[data-goal-target="general"]').click();assert.match(next.getElementById('goalAnnual').textContent,/1\.440\.000/);assert.match(next.getElementById('periodTarget').textContent,/120\.000,00/);assert.match(next.getElementById('sellerGoals').textContent,/Meta anual.*1\.440\.000/s);
  next.querySelector('[data-goal-target="super"]').click();assert.match(next.getElementById('goalAnnual').textContent,/1\.872\.000/);assert.match(next.getElementById('sellerGoals').textContent,/Supermeta anual.*1\.872\.000/s);
  assert.equal(next.querySelector('#monthlyGoals .month-column:nth-child(9) .month-actual').classList.contains('met'),false);
  next.getElementById('periodFilter').value='Este mês';next.getElementById('periodFilter').dispatchEvent(new fresh.window.Event('change',{bubbles:true}));
  assert.match(next.getElementById('periodTarget').textContent,/156\.000,00/);assert.equal(next.getElementById('goalsPeriodLabel').textContent,'Acompanhamento mensal');
  next.getElementById('clearFilters').click();await until(()=>next.getElementById('periodTarget').textContent.includes('433.333,33')&&next.getElementById('kpiClients').textContent!=='—');
  assert.match(next.getElementById('goalAnnual').textContent,/5\.200\.000/);
  await until(()=>!next.getElementById('historyEmailStatus').textContent.includes('Carregando')&&next.getElementById('kpiClients').textContent!=='—');assert.deepEqual(fresh.errors,[]);fresh.dom.window.close();await page.window.BorealFlushActivities?.();page.dom.window.close();
});

test('Gerar pedido replaces Ganho/Perdido, autofills the project, saves delivery/items and reopens across page reloads',async()=>{
  const env=environment();let page=await createPage(env);const {doc,window}=page;
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();
  assert.equal(doc.querySelector('.detail-status.lost'),null);assert.equal(doc.getElementById('generateOrderBtn').textContent,'Gerar pedido');
  doc.getElementById('generateOrderBtn').focus();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
  assert.match(doc.getElementById('orderAutoFields').textContent,/Arte de Limpar Ltda/);assert.match(doc.getElementById('orderAutoFields').textContent,/Felipe Henrique/);
  assert.equal(doc.getElementById('orderSoftware').value,'');assert.equal(doc.getElementById('orderSoftware').readOnly,false);doc.getElementById('orderSoftware').value='Sistema Projeto A';doc.getElementById('orderSoftware').dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(doc.getElementById('orderMovement').value,'');assert.equal(doc.getElementById('orderValue').value,'');
  doc.getElementById('orderMovement').value='Locação com compras (CL200)';doc.getElementById('orderMovement').dispatchEvent(new window.Event('change',{bubbles:true}));
  doc.getElementById('orderValue').value='12.345,67';doc.getElementById('orderValue').dispatchEvent(new window.Event('input',{bubbles:true}));
  const form=doc.getElementById('clientOrderForm');
  const delivery={recipient:'Destinatário de teste',postalCode:'30100-000',street:'Rua de teste',number:'100',district:'Centro',city:'Belo Horizonte',state:'MG',complement:'Sala 2'};
  for(const [name,value] of Object.entries(delivery)){form.elements.namedItem(name).value=value;form.elements.namedItem(name).dispatchEvent(new window.Event('input',{bubbles:true}));}
  const equipment=doc.querySelector('.order-item.equipment');equipment.querySelector('[data-field="description"]').value='Equipamento de teste';equipment.querySelector('[data-field="quantity"]').value='3';
  doc.getElementById('orderAddAccessory').click();const accessory=doc.querySelector('.order-item.accessory');accessory.querySelector('[data-field="description"]').value='Cabo de teste';accessory.querySelector('[data-field="quantity"]').value='6';
  doc.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(doc.getElementById('orderDiscard').hidden,false);assert.equal(doc.getElementById('activityDetail').getAttribute('aria-hidden'),'false');
  doc.getElementById('orderKeepEditing').click();doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden && doc.querySelector('[data-open-order]'));
  assert.match(doc.getElementById('detailTimeline').textContent,/3 × Equipamento de teste/);assert.match(doc.getElementById('detailTimeline').textContent,/6 × Cabo de teste/);assert.match(doc.getElementById('detailTimeline').textContent,/Locação com compras \(CL200\)/);assert.match(doc.getElementById('detailTimeline').textContent,/12\.345,67/);assert.match(doc.getElementById('detailTimeline').textContent,/Pendente no Estoque/);
  const first=env.sqlite.prepare('SELECT payload FROM client_orders').get();assert.equal(JSON.parse(first.payload).movement,'Locação com compras (CL200)');assert.equal(JSON.parse(first.payload).orderValue,12345.67);
  doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));
  doc.querySelector('#stockBoard [data-workflow-order]').click();
  assert.match(doc.getElementById('workflowBody').textContent,/Arte de Limpar Ltda/);
  assert.match(doc.getElementById('workflowBody').textContent,/3 × Equipamento de teste/);
  assert.ok(doc.getElementById('workflowForm').elements.namedItem('orderRef'));
  doc.getElementById('workflowClose').click();
  await until(()=>doc.getElementById('goalRealized').textContent.includes('12.346'));
  assert.match(doc.getElementById('sellerGoals').textContent,/Felipe Henrique.*12\.346/);
  assert.equal(doc.activeElement.id,'generateOrderBtn');assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
  page=await createPage(env);const next=page.doc;
  next.querySelector('[data-view="activities"]').click();next.querySelector('[data-open-activity="1"]').click();await until(()=>next.querySelector('[data-open-order]'));next.querySelector('[data-open-order]').click();await until(()=>!next.getElementById('orderFields').disabled);
  assert.equal(next.getElementById('clientOrderForm').elements.namedItem('street').value,'Rua de teste');assert.equal(next.querySelector('.order-item.accessory [data-field="quantity"]').value,'6');
  assert.equal(next.getElementById('orderMovement').value,'Locação com compras (CL200)');assert.match(next.getElementById('orderValue').value,/12\.345,67/);
  next.getElementById('orderMovement').value='Empréstimo';next.getElementById('orderValue').value='0,00';next.getElementById('orderNotes').value='Pedido revisado';next.getElementById('saveClientOrder').click();await until(()=>next.getElementById('clientOrderModal').hidden && next.querySelector('[data-open-order]'));
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_orders').get().n,1);assert.equal(env.sqlite.prepare('SELECT revision FROM client_orders').get().revision,2);
  assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload).orderValue,0);assert.match(next.getElementById('detailTimeline').textContent,/Empréstimo/);assert.match(next.getElementById('detailTimeline').textContent,/0,00/);
  await until(()=>next.getElementById('goalDataStatus').textContent.includes('0 pedidos gerados'));
  assert.equal(next.getElementById('goalRealized').textContent,'R$ 0');
  next.querySelector('[data-view="stock"]').click();await until(()=>next.querySelector('#stockBoard [data-stage="awaiting_setup"] [data-workflow-order]'));
  next.querySelector('#stockBoard [data-stage="awaiting_setup"] [data-workflow-order]').click();
  next.getElementById('workflowForm').elements.namedItem('orderRef').value='PED 88/2026';
  next.getElementById('workflowForm').elements.namedItem('warrantyMonths').value='36';
  next.getElementById('workflowForm').elements.namedItem('saleAt').value='2026-10-14';
  next.querySelector('input[name="available"][value="yes"]').checked=true;next.getElementById('workflowSubmit').click();
  await until(()=>next.getElementById('workflowOverlay').hidden&&next.querySelector('#stockBoard [data-stage="maintenance"] [data-workflow-order]'));
  next.querySelector('[data-view="maintenance"]').click();await until(()=>next.querySelector('#maintenanceBoard [data-stage="maintenance"] [data-workflow-order]'));
  next.querySelector('#maintenanceBoard [data-stage="maintenance"] [data-workflow-order]').click();
  assert.deepEqual([...next.querySelectorAll('input[name="technicians"]')].map(input=>input.value),['Daniel','Felipe M.','Vitor','Fernando Teixeira']);
  assert.ok([...next.querySelectorAll('input[name="technicians"]')].every(input=>input.type==='checkbox'));
  next.querySelector('input[name="technicians"][value="Daniel"]').checked=true;
  next.getElementById('workflowSubmit').click();await until(()=>next.getElementById('workflowOverlay').hidden&&next.querySelector('#maintenanceBoard [data-stage="maintenance"] .maintenance-progress-active'));
  next.querySelector('#maintenanceBoard [data-stage="maintenance"] [data-workflow-order]').click();
  assert.match(next.getElementById('workflowBody').textContent,/Daniel/);
  next.getElementById('workflowForm').elements.namedItem('configurationNotes').value='Equipamento configurado e testado';
  next.getElementById('workflowSubmit').click();await until(()=>next.getElementById('workflowOverlay').hidden&&next.querySelector('#maintenanceBoard [data-stage="maintenance_done"] [data-workflow-order]'));
  next.querySelector('[data-view="dispatch"]').click();await until(()=>next.querySelector('#dispatchBoard [data-stage="dispatch_pending"] [data-workflow-order]'));
  assert.match(next.getElementById('dispatchBoard').textContent,/Daniel/);
  next.querySelector('#dispatchBoard [data-stage="dispatch_pending"] [data-workflow-order]').click();assert.match(next.getElementById('workflowBody').textContent,/Técnicos responsáveisDaniel/);
  next.getElementById('workflowSubmit').click();await until(()=>next.getElementById('workflowOverlay').hidden&&next.querySelector('#dispatchBoard [data-stage="dispatch_preparing"] [data-workflow-order]'));
  next.querySelector('#dispatchBoard [data-stage="dispatch_preparing"] [data-workflow-order]').click();
  env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,minimum,created_at) VALUES ('ui-stock','UI-XM7','Equipamento de teste','equipment',0,0,'2026-10-15')").run();
  env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('ui-entry','ui-stock',10,'2026-10-15','entry',NULL,'{}','',1,'fixture','2026-10-15')").run();
  await page.window.BorealInventory.prepareDispatch({id:'ui-dispatch',workflow:{shipping:{}},items:[{kind:'equipment',supplyMode:'single',brand:'Bixolon',description:'XM7-40',quantity:3}]});
  await until(()=>next.querySelector('#dispatchStockLines select'));assert.equal(next.getElementById('dispatchAddItem').classList.contains('inv-secondary-action'),true);next.querySelector('#dispatchStockLines select').value='ui-stock';next.querySelector('#dispatchStockLines input').value='3';
  const shippingForm=next.getElementById('workflowForm');shippingForm.elements.namedItem('documentType').value='invoice';
  assert.equal(shippingForm.elements.namedItem('equipmentSerials_0'),null);assert.match(shippingForm.elements.namedItem('serialNotes').closest('label').textContent,/^Observação\s+Opcional/);assert.equal(next.querySelectorAll('.serial-sheet tbody tr').length,3);const serialWindow=next.querySelector('[data-serial-sheet-overlay]');assert.equal(serialWindow.hidden,true);assert.match(next.querySelector('.serial-sheet-summary').textContent,/3 equipamentos/);next.querySelector('[data-serial-open]').click();assert.equal(serialWindow.hidden,false);
  shippingForm.elements.namedItem('documentType').dispatchEvent(new page.window.Event('change',{bubbles:true}));
  shippingForm.elements.namedItem('invoiceNumber').value='NF 54321';shippingForm.elements.namedItem('carrier').value='Correios';
  const paste=(input,value)=>{const event=new page.window.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{getData:()=>value}});input.dispatchEvent(event);};paste(next.querySelector('[data-serial-row="0"][data-serial-column="equipment"]'),'UI-S001\nUI-S002\nUI-S003');paste(next.querySelector('[data-serial-row="0"][data-serial-column="seal"]'),'L-001\nL-002\nL-003');paste(next.querySelector('[data-serial-row="0"][data-serial-column="battery"]'),'B-001\nB-002\nB-003');paste(next.querySelector('[data-serial-row="0"][data-serial-column="charger"]'),'F-001\nF-002\nF-003');assert.deepEqual([...next.querySelectorAll('[data-serial-column="equipment"]')].map(input=>input.value),['UI-S001','UI-S002','UI-S003']);next.querySelector('[data-serial-preview]').click();await until(()=>next.querySelector('[data-serial-message]').textContent==='Tabela e estoque conferidos.');assert.equal(serialWindow.hidden,true);assert.match(next.querySelector('[data-serial-summary-status]').textContent,/3 de 3 linhas preenchidas e conferidas/);
  shippingForm.elements.namedItem('volumeCount').value='2';next.querySelector('input[name="serialChecked"][value="yes"]').checked=true;
  next.getElementById('workflowSubmit').click();await until(()=>next.getElementById('workflowOverlay').hidden&&next.querySelector('#dispatchBoard [data-stage="dispatch_preparing"] .order-ticket small'));
  next.querySelector('#dispatchBoard [data-stage="dispatch_preparing"] [data-workflow-order]').click();assert.match(next.getElementById('workflowBody').textContent,/NF 54321 · Correios · 2 volumes/);await until(()=>next.querySelectorAll('[data-serial-column="equipment"]').length===3);assert.deepEqual([...next.querySelectorAll('[data-serial-column="equipment"]')].map(input=>input.value),['UI-S001','UI-S002','UI-S003']);assert.equal(next.querySelector('[data-serial-row="2"][data-serial-column="charger"]').value,'F-003');
  assert.equal(next.getElementById('workflowSend').hidden,false);next.getElementById('workflowSend').click();
  next.getElementById('workflowForm').elements.namedItem('approved').checked=true;
  next.getElementById('workflowSubmit').click();await until(()=>next.getElementById('workflowOverlay').hidden&&next.querySelector('#dispatchBoard [data-stage="dispatch_done"] [data-workflow-order]'));
  next.getElementById('closeActivityDetail').click();next.querySelector('[data-open-activity="2"]').click();await until(()=>!next.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.equal(next.querySelectorAll('[data-open-order]').length,0);
  assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
});

test('Client registration is editable, survives reload and supplies software plus delivery address to the order',async()=>{
  const env=environment();let page=await createPage(env);let {doc,window}=page;
  await window.BorealClients.ready;doc.querySelector('[data-view="clients"]').click();
  assert.equal(doc.querySelector('[data-history-client]'),null);doc.querySelector('[data-edit-legacy="0"]').click();
  assert.equal(doc.getElementById('clientProfileModal').hidden,false);
  const f=doc.getElementById('clientProfileForm');const fill=(name,value)=>{const element=f.elements.namedItem(name);element.value=value;element.dispatchEvent(new window.Event('change',{bubbles:true}));};
  for(const [name,value] of Object.entries({icmsStatus:'taxpayer',cnpj:'11.222.333/0001-81','stateRegistration':'ISENTO','municipalRegistration':'12345','delivery.recipient':'Almoxarifado','delivery.postalCode':'30100-000','delivery.street':'Rua Santa Luzia','delivery.number':'57','delivery.district':'Centro','delivery.city':'Belo Horizonte','delivery.state':'MG','commercial.name':'Eduardo Silva','commercial.email':'eduardo@example.test','financial.name':'Marina','financial.email':'marina@example.test',equipment:'DT-40',software:'Sistema Zebra','hasBought':'yes',lastSaleDate:'2026-09-01',lastSaleDescription:'Duas impressoras'}))fill(name,value);
  doc.getElementById('saveProfile').click();await until(()=>doc.getElementById('clientProfileModal').hidden && doc.querySelector('[data-edit-profile]'));
  assert.equal(doc.querySelector('[data-classify-profile]').value,'Varejo');assert.match(doc.getElementById('clientRows').textContent,/11.222.333\/0001-81/);
  doc.querySelector('[data-edit-profile]').click();assert.equal(f.elements.namedItem('financial.name').value,'Marina');assert.equal(f.elements.namedItem('cnpj').value,'11222333000181');doc.getElementById('cancelProfile').click();
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
  assert.equal(doc.getElementById('orderSoftware').value,'');assert.equal(doc.getElementById('clientOrderForm').elements.namedItem('street').value,'Rua Santa Luzia');assert.match(doc.getElementById('orderAutoFields').textContent,/Eduardo Silva/);
  assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
  page=await createPage(env);({doc,window}=page);await window.BorealClients.ready;doc.querySelector('[data-view="clients"]').click();
  assert.equal(doc.querySelectorAll('[data-edit-profile]').length,1);doc.querySelector('[data-edit-profile]').click();
  assert.equal(doc.getElementById('clientProfileForm').elements.namedItem('software').value,'Sistema Zebra');
  assert.equal(doc.getElementById('clientProfileForm').elements.namedItem('lastSaleDescription').value,'Duas impressoras');
  doc.getElementById('cancelProfile').click();doc.getElementById('newClientBtn').click();
  const newForm=doc.getElementById('clientProfileForm');for(const [name,value] of Object.entries({legalName:'Nova cliente',tradeName:'Nova Loja',segment:'Varejo',state:'SP',icmsStatus:'exempt',cnpj:'45.723.174/0001-10','delivery.recipient':'Recebimento Nova Loja','delivery.postalCode':'01310-100','delivery.street':'Avenida Paulista','delivery.number':'1000','delivery.district':'Bela Vista','delivery.city':'São Paulo','delivery.state':'SP','commercial.name':'Carla Compras','commercial.email':'carla@nova.test','commercial.phone':'11 99999-0000',software:'Sistema Nova',hasBought:'no'})){newForm.elements.namedItem(name).value=value;newForm.elements.namedItem(name).dispatchEvent(new window.Event('change',{bubbles:true}));}
  doc.getElementById('saveProfile').click();await until(()=>doc.getElementById('clientProfileModal').hidden && doc.querySelectorAll('[data-edit-profile]').length===2);
  assert.match(doc.getElementById('clientRows').textContent,/Nova cliente/);
  let created=JSON.parse(window.localStorage.getItem('boreal-activities-v1')).find(item=>item.client==='Nova cliente');assert.ok(created?.clientProfileId);assert.equal(created.state,'SP');assert.equal(created.contact,'Carla Compras');window.eval("{const record=activityRecords.find(item=>item.client==='Nova cliente');delete record.clientProfileId;record.state='MG';persistActivities();}");window.BorealLinkActivityClients();created=JSON.parse(window.localStorage.getItem('boreal-activities-v1')).find(item=>item.client==='Nova cliente');assert.ok(created.clientProfileId);assert.equal(created.state,'SP');
  doc.querySelector('[data-view="activities"]').click();doc.getElementById('newActivityBtn').click();assert.ok([...doc.querySelectorAll('#activityClientOptions option')].some(option=>option.value==='Nova cliente'));doc.getElementById('activityClient').value='Nova cliente';doc.getElementById('activityClient').dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(doc.getElementById('activityContact').value,'Carla Compras');assert.equal(doc.getElementById('activityOrganization').value,'Varejo');doc.getElementById('cancelActivityEditor').click();
  doc.querySelector(`[data-open-activity="${created.id}"]`).click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);assert.equal(doc.getElementById('clientOrderForm').elements.namedItem('street').value,'Avenida Paulista');assert.equal(doc.getElementById('clientOrderForm').elements.namedItem('state').value,'SP');assert.match(doc.getElementById('orderAutoFields').textContent,/Carla Compras/);
  assert.deepEqual(page.errors,[]);await page.window.BorealFlushActivities?.();page.dom.window.close();
});

test('Activity detail pre-registers the same client, fills address by CEP and opens the incomplete profile for completion',async()=>{
  const env=environment(),activity={id:764,subject:'Mapear cliente',client:'Cliente Pré-cadastro',project:'Projeto inicial',projectExplicit:true,value:0,stage:'Contato',segment:'Indústria',state:'MG',software:'',type:'Tarefa',priority:'Normal',contact:'Ana',email:'ana@example.test',phone:'31999999999',organization:'Indústria',owner:'Felipe Henrique',date:'2026-10-20',time:'09:00',completed:false,notes:[]};
  const page=await createPage(env,{'boreal-activities-v1':JSON.stringify([activity])}),{doc,window}=page,previous=window.fetch;
  try{
    window.fetch=(url,options)=>String(url).startsWith('/api/cep/')?Promise.resolve(Response.json({street:'Praça da Sé',district:'Sé',city:'São Paulo',state:'SP'})):previous(url,options);
    doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="764"]').click();await until(()=>doc.getElementById('clientPreRegistrationName').textContent==='Cliente Pré-cadastro');
    const form=doc.getElementById('clientPreRegistrationForm');assert.equal(form.elements.namedItem('commercial.name'),null);form.elements.borealCustomer.value='no';form.elements.state.value='MG';form.elements.equipment.value='XM7-40 · 20 unidades';form.elements.software.value='Sistema de leitura';form.elements.namedItem('delivery.postalCode').value='01001000';form.elements.namedItem('delivery.postalCode').dispatchEvent(new window.Event('input',{bubbles:true}));await until(()=>form.elements.namedItem('delivery.street').value==='Praça da Sé');form.elements.namedItem('delivery.number').value='100';form.querySelector('[type="submit"]').click();
    await until(()=>env.sqlite.prepare('SELECT COUNT(*) n FROM client_profiles').get().n===1);await until(()=>doc.getElementById('clientPreRegistrationStatus').textContent.includes('disponível na aba Clientes'));const saved=JSON.parse(env.sqlite.prepare('SELECT payload FROM client_profiles').get().payload);assert.equal(saved.registrationStatus,'incomplete');assert.equal(saved.delivery.street,'Praça da Sé');assert.equal(saved.delivery.state,'SP');assert.equal(saved.commercial.name,'Ana');assert.equal(saved.commercial.email,'ana@example.test');assert.match(doc.getElementById('clientRows').textContent,/Cliente Pré-cadastro/);assert.match(doc.getElementById('clientRows').textContent,/Cadastro a completar/);assert.ok(JSON.parse(window.localStorage.getItem('boreal-activities-v1'))[0].clientProfileId);
    doc.getElementById('completeClientRegistration').click();await until(()=>doc.getElementById('clientProfileModal').hidden===false);assert.equal(doc.getElementById('profileTitle').textContent,'Atualizar cliente');assert.equal(doc.getElementById('clientProfileForm').elements.namedItem('legalName').value,'Cliente Pré-cadastro');assert.equal(doc.getElementById('clientProfileForm').elements.namedItem('equipment').value,'XM7-40 · 20 unidades');assert.deepEqual(page.errors,[]);
  }finally{window.fetch=previous;await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Imported client pre-registration fixes its missing state without resaving every activity and can generate an order',async()=>{
  const env=environment(),{applyImport}=await import('../server/imports.mjs');
  await applyImport(env,{filename:'clientes-sem-uf.xlsx',rows:[
    {kind:'Clientes',row:{importar:'SIM',cliente_id:'CLI-SEM-UF',nome:'Agua _SP',estado:'',consultor_destino:'Danielle'}},
    {kind:'Atividades',row:{importar:'SIM',atividade_id:'ATI-SEM-UF',cliente_id:'CLI-SEM-UF',assunto:'Contato Agua',negocio_titulo:'Projeto Agua SP',consultor_destino:'Danielle',concluida:'NÃO',data_vencimento:'2026-10-19'}},
  ]},{role:'admin',authId:'fixture'});
  const page=await createPage(env),{doc,window}=page;
  try{
    await until(()=>doc.querySelector('[data-open-activity^="800000"]'));doc.querySelector('[data-open-activity^="800000"]').click();
    assert.equal(doc.getElementById('detailClientName').textContent,'Projeto Agua SP');assert.equal(doc.getElementById('detailOrganization').textContent,'Concessionária');
    const form=doc.getElementById('clientPreRegistrationForm');form.elements.borealCustomer.value='no';form.elements.state.value='SP';form.elements.namedItem('delivery.state').value='SP';form.elements.namedItem('delivery.city').value='São Paulo';form.querySelector('[type="submit"]').click();
    await until(()=>doc.getElementById('clientPreRegistrationStatus').textContent.includes('disponível na aba Clientes'));
    assert.equal(env.sqlite.prepare("SELECT state FROM history_clients WHERE name='Projeto Agua SP'").get().state,'SP');
    assert.equal(JSON.parse(env.sqlite.prepare("SELECT payload FROM client_profiles WHERE id=(SELECT id FROM history_clients WHERE name='Projeto Agua SP')").get().payload).state,'SP');assert.doesNotMatch(doc.getElementById('clientRows').textContent,/Agua _SP/);assert.match(doc.getElementById('clientRows').textContent,/Projeto Agua SP/);
    await new Promise(resolve=>setTimeout(resolve,50));assert.equal(env.sqlite.prepare("SELECT revision FROM import_records WHERE kind='Atividades'").get().revision,1);
    doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
    assert.equal(doc.getElementById('clientOrderForm').elements.namedItem('state').value,'SP');assert.match(doc.getElementById('orderAutoFields').textContent,/Danielle/);assert.deepEqual(page.errors,[]);
  }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Completing a matching client updates the existing profile instead of creating a duplicate',async()=>{
  const env=environment(),base={legalName:'Arte de Limpar Ltda',tradeName:'Arte de Limpar',segment:'Varejo',state:'MG',icmsStatus:'taxpayer',cnpj:'11.222.333/0001-81',stateRegistration:'ISENTO',municipalRegistration:'123',delivery:{recipient:'Almoxarifado',postalCode:'30100-000',street:'Rua A',number:'57',complement:'',district:'Centro',city:'Belo Horizonte',state:'MG'},commercial:{name:'Eduardo',email:'eduardo@example.test',phone:'31999999999'},financial:{name:'Marina',email:'marina@example.test',phone:'3133333333'},equipment:'DT-40',software:'Sistema anterior',hasBought:'yes',lastSaleDate:'2026-09-01',lastSaleDescription:'Duas impressoras'};
  const created=await worker.fetch(request('/api/clients',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:0,origin:{name:base.legalName,state:'MG'},profile:base})}),env);assert.equal(created.status,201,await created.clone().text());const original=(await created.json()).client;
  const page=await createPage(env),{doc,window}=page;
  try{
    await window.BorealClients.ready;doc.querySelector('[data-view="clients"]').click();
    window.eval("clients.push(['ARTE DE LIMPAR LTDA','','','','','']);BorealClients.render()");
    assert.equal(doc.querySelectorAll('[data-edit-profile]').length,1);assert.equal([...doc.querySelectorAll('[data-edit-legacy]')].filter(row=>/arte de limpar/i.test(row.textContent)).length,0);
    doc.getElementById('newClientBtn').click();const form=doc.getElementById('clientProfileForm'),fill=(name,value)=>{const element=form.elements.namedItem(name);element.value=value;element.dispatchEvent(new window.Event('change',{bubbles:true}));};
    for(const [name,value] of Object.entries({...base,tradeName:'Arte de Limpar atualizada',software:'Sistema atualizado'}))if(!['delivery','commercial','financial'].includes(name))fill(name,value);
    for(const [group,values] of Object.entries({delivery:base.delivery,commercial:base.commercial,financial:base.financial}))for(const [name,value] of Object.entries(values))fill(`${group}.${name}`,value);
    doc.getElementById('saveProfile').click();await until(()=>doc.getElementById('clientProfileModal').hidden);
    assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_profiles').get().n,1);const row=env.sqlite.prepare('SELECT id,revision,payload FROM client_profiles').get();assert.equal(row.id,original.id);assert.equal(row.revision,2);assert.equal(JSON.parse(row.payload).software,'Sistema atualizado');
    assert.equal(doc.querySelectorAll('[data-edit-profile]').length,1);assert.equal([...doc.querySelectorAll('[data-edit-legacy]')].filter(row=>/arte de limpar/i.test(row.textContent)).length,0);assert.deepEqual(page.errors,[]);
  }finally{page.dom.window.close();}
});

test('Administrator can delete a client from the list after an explicit confirmation',async()=>{
  const env=environment(),id='33333333-3333-4333-8333-333333333333',now='2026-10-13T00:00:00.000Z';
  const profile={legalName:'Cliente para excluir',tradeName:'Exclusão teste',segment:'Varejo',state:'MG',icmsStatus:'taxpayer',cnpj:'11222333000181',stateRegistration:'',municipalRegistration:'',delivery:{recipient:'',postalCode:'',street:'',number:'',complement:'',district:'',city:'',state:'MG'},commercial:{name:'Contato',email:'',phone:''},financial:{name:'',email:'',phone:''},equipment:'',software:'',hasBought:'no',lastSaleDate:'',lastSaleDescription:''};
  env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run(id,'mg|cliente para excluir',profile.legalName,'MG','delete-route',now);
  env.sqlite.prepare('INSERT INTO client_profiles (id,cnpj,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,?,1,?,?,?,?)').run(id,profile.cnpj,JSON.stringify(profile),'fixture','fixture',now,now);
  const activity={id:765,clientProfileId:id,client:profile.legalName,state:'MG',subject:'Atividade vinculada',project:'Projeto',projectExplicit:true,value:0,stage:'Contato',segment:'Varejo',software:null,type:'Tarefa',priority:'Normal',contact:'Contato',email:'',phone:'',organization:profile.legalName,owner:'Danielle',date:'2026-10-13',time:'09:00',endTime:'09:30',description:'Atividade de teste.',completed:false,notes:[]};
  const page=await createPage(env,{'boreal-activities-v1':JSON.stringify([activity])}),{doc,window}=page;
  try{
    await window.BorealClients.ready;doc.querySelector('[data-view="clients"]').click();
    window.eval("deals.push({id:999,stage:'Projeto',segment:'Varejo',client:'Cliente para excluir',project:'Projeto classificação',value:1000,date:'13 out.',owner:'D',ownerName:'Danielle',state:'MG',period:'Este mês',contact:'Contato',phone:'',note:''})");
    assert.deepEqual([...doc.getElementById('pipelineSegmentFilter').options].map(option=>option.value),['Todos','Concessionária','Indústria','Varejo','Empreiteiro']);
    const classification=doc.querySelector('[data-classify-profile]');assert.ok(classification);classification.value='Indústria';classification.dispatchEvent(new window.Event('change',{bubbles:true}));await until(()=>JSON.parse(env.sqlite.prepare('SELECT payload FROM client_profiles WHERE id = ?').get(id).payload).segment==='Indústria');assert.equal(doc.getElementById('clientProfileModal').hidden,true);assert.equal(doc.querySelector('[data-classify-profile]').value,'Indústria');
    assert.equal(window.eval("activityRecords.find(record=>record.id===765).segment"),'Indústria');assert.equal(window.eval("deals.find(deal=>deal.id===999).segment"),'Indústria');doc.getElementById('pipelineSegmentFilter').value='Indústria';doc.getElementById('pipelineSegmentFilter').dispatchEvent(new window.Event('change',{bubbles:true}));assert.match(doc.getElementById('kanban').textContent,/Projeto classificação/);
    assert.equal(window.BorealAuth.user.role,'admin');assert.equal(doc.querySelectorAll('[data-edit-profile]').length,1);const remove=doc.querySelector('[data-delete-profile]');assert.ok(remove,doc.getElementById('clientRows').innerHTML);assert.equal(remove.textContent,'Excluir');remove.click();
    assert.equal(doc.getElementById('clientDeleteModal').hidden,false);assert.match(doc.getElementById('deleteClientDescription').textContent,/Cliente para excluir/);
    doc.getElementById('cancelDeleteClient').click();assert.equal(doc.getElementById('clientDeleteModal').hidden,true);assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_profiles').get().n,1);
    doc.querySelector('[data-delete-profile]').click();doc.getElementById('confirmDeleteClient').click();
    await until(()=>doc.getElementById('clientDeleteModal').hidden && !doc.querySelector('[data-edit-profile]'));
    assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_profiles').get().n,0);assert.deepEqual(JSON.parse(window.localStorage.getItem('boreal-activities-v1')),[]);assert.doesNotMatch(doc.getElementById('clientRows').textContent,/Cliente para excluir/);assert.deepEqual(page.errors,[]);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Activity-only projects share classification and stage with the commercial funnel filters',async()=>{
  const env=environment(),page=await createPage(env),{doc,window}=page;
  try{
    await window.BorealImportsReady;
    window.eval(`activityRecords.push({id:991,subject:'Projeto 10 DT-40',client:'Supermédica Distribuidora Hospitalar Ltda',project:'Projeto 10 DT-40',projectExplicit:true,value:0,stage:'Concluído',segment:'Varejo',state:'GO',type:'Tarefa',priority:'Normal',contact:'Janine',email:'',phone:'',organization:'Supermédica Distribuidora Hospitalar Ltda',owner:'Felipe Henrique',date:'2026-09-30',time:'09:00',completed:false,notes:[]});BorealSyncPipeline(activityRecords);renderKanban();`);
    doc.getElementById('pipelineSegmentFilter').value='Varejo';doc.getElementById('pipelineSegmentFilter').dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.match(doc.querySelectorAll('#kanban .column')[4].textContent,/Projeto 10 DT-40/);
    window.eval('openActivityDetail(991)');doc.querySelector('[data-project-stage="Projeto"]').click();
    await until(()=>env.sqlite.prepare('SELECT stage FROM project_stages').get()?.stage==='Projeto');
    await until(()=>doc.querySelectorAll('#kanban .column')[2].textContent.includes('Projeto 10 DT-40'));
    assert.doesNotMatch(doc.querySelectorAll('#kanban .column')[4].textContent,/Projeto 10 DT-40/);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Commercial funnel paginates 50 opportunities and resets to the first page when filtered',async()=>{
  const page=await createPage(environment()),{doc,window}=page;
  try{
    await window.BorealImportsReady;
    window.eval(`deals.splice(0,deals.length,...Array.from({length:120},(_,index)=>({id:'page-'+index,stage:'Contato',segment:index<70?'Varejo':'Indústria',client:'Cliente '+(index+1),project:'Projeto '+(index+1),value:100,date:'2026-10-15',sourceDate:'2026-10-15',owner:'D',ownerName:index<70?'Danielle':'Felipe Henrique',state:'MG',contact:'',phone:'',note:''})));renderKanban()`);
    assert.equal(doc.querySelectorAll('#kanban .deal-card').length,50);
    assert.match(doc.querySelector('[data-pipeline-range]').textContent,/1–50 de 120/);
    assert.equal(doc.querySelector('#kanban .column-head span').textContent,'120');
    doc.querySelector('[data-pipeline-next]').click();
    assert.equal(doc.querySelectorAll('#kanban .deal-card').length,50);
    assert.match(doc.querySelector('[data-pipeline-range]').textContent,/51–100 de 120/);
    doc.getElementById('pipelineSegmentFilter').value='Varejo';doc.getElementById('pipelineSegmentFilter').dispatchEvent(new window.Event('change',{bubbles:true}));
    assert.equal(doc.querySelectorAll('#kanban .deal-card').length,50);
    assert.match(doc.querySelector('[data-pipeline-range]').textContent,/1–50 de 70/);
    assert.match(doc.getElementById('pipelineTotal').textContent,/70 oportunidades/);
    assert.deepEqual(page.errors,[]);
  }finally{page.dom.window.close();}
});

test('Opportunity overview filters imported ISO dates by current month, quarter and year',async()=>{
  const page=await createPage(environment()),{doc,window}=page;
  try{
    await window.BorealImportsReady;
    window.eval(`(()=>{const now=new Date(),year=now.getFullYear(),month=String(now.getMonth()+1).padStart(2,'0'),make=(id,sourceDate,ownerName='Danielle')=>({id,stage:'Contato',segment:'Varejo',client:'Cliente '+id,project:'Projeto '+id,value:100,date:sourceDate,sourceDate,owner:'D',ownerName,state:'MG',contact:'',phone:'',note:''});deals.splice(0,deals.length,make(1,year+'-'+month+'-05'),make(2,year+'-'+month+'-15','Felipe Henrique'),make(3,year+'-01-10'),make(4,(year-1)+'-12-10'));renderDashboard()})()`);
    doc.getElementById('periodFilter').value='Este mês';doc.getElementById('periodFilter').dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(doc.getElementById('kpiOpen').textContent,'2');
    doc.getElementById('periodFilter').value='Este ano';doc.getElementById('periodFilter').dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(doc.getElementById('kpiOpen').textContent,'3');
    doc.getElementById('ownerFilter').value='Danielle';doc.getElementById('ownerFilter').dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(doc.getElementById('kpiOpen').textContent,'2');
    assert.deepEqual(page.errors,[]);
  }finally{page.dom.window.close();}
});
test('Dashboard KPI cards open the real filtered opportunity records with pagination',async()=>{
  const page=await createPage(environment()),{doc,window}=page;
  try{
    await window.BorealImportsReady;
    window.eval(`(()=>{const now=new Date(),date=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-10',make=(index,stage)=>({id:'breakdown-'+index,stage,segment:'Varejo',client:'Cliente '+index,project:'Projeto '+index,value:10,date,sourceDate:date,owner:'D',ownerName:'Danielle',state:'MG',contact:'',phone:'',note:''});deals.splice(0,deals.length,...Array.from({length:52},(_,index)=>make(index+1,'Perdido')),make(99,'Concluído'));renderDashboard()})()`);
    assert.equal(doc.getElementById('kpiLost').textContent,'52');assert.equal(doc.getElementById('kpiWon').textContent,'1');assert.equal(doc.getElementById('kpiOpen').textContent,'0');
    doc.querySelector('[data-opportunity-list="lost"]').click();assert.equal(doc.getElementById('opportunityBreakdown').hidden,false);assert.equal(doc.querySelectorAll('#opportunityBreakdownRows tr').length,50);assert.match(doc.getElementById('opportunityBreakdownTitle').textContent,/perdidos/i);assert.match(doc.getElementById('opportunityBreakdownRange').textContent,/1–50 de 52/);
    doc.getElementById('opportunityBreakdownNext').click();assert.equal(doc.querySelectorAll('#opportunityBreakdownRows tr').length,2);assert.match(doc.getElementById('opportunityBreakdownRange').textContent,/51–52 de 52/);
    doc.querySelector('[data-opportunity-list="won"]').click();assert.match(doc.getElementById('opportunityBreakdownRows').textContent,/Cliente 99/);doc.querySelector('[data-breakdown-deal]').click();assert.equal(doc.getElementById('drawerTitle').textContent,'Cliente 99');
    assert.deepEqual(page.errors,[]);
  }finally{page.dom.window.close();}
});
test('Closed order value is authoritative and activity search stays on overdue, today and future tasks',async()=>{
  const env=environment(),clientId='44444444-4444-4444-8444-444444444444',orderId='55555555-5555-4555-8555-555555555555',now='2026-10-13T12:00:00.000Z',profile={legalName:'Supermédica Distribuidora Hospitalar Ltda',tradeName:'Supermédica',segment:'Varejo',state:'GO',commercial:{name:'Janine',email:'janine@example.test',phone:'6296614874'},financial:{},delivery:{},equipment:'DT-40',software:'SIAC-Proprio',hasBought:'yes'};
  env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run(clientId,`GO|${profile.legalName.toLocaleLowerCase('pt-BR')}`,profile.legalName,'GO','supermedica-route',now);
  env.sqlite.prepare('INSERT INTO client_profiles (id,cnpj,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,NULL,?,1,?,?,?,?)').run(clientId,JSON.stringify(profile),'fixture','fixture',now,now);
  const order={snapshot:{client:profile.legalName,state:'GO',project:'Projeto 10 DT-40',consultant:'Felipe Henrique',contact:'Janine',email:'janine@example.test',phone:'6296614874',value:99999,software:'SIAC-Proprio'},movement:'Venda',orderValue:13000,delivery:{recipient:'Janine',postalCode:'74000000',street:'Rua',number:'1',complement:'',district:'Centro',city:'Goiânia',state:'GO'},items:[{kind:'equipment',supplyMode:'single',brand:'Urovo',description:'DT-40',quantity:10}],notes:''};
  env.sqlite.prepare('INSERT INTO client_orders (id,client_id,project_key,payload,status,workflow,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(orderId,clientId,'projeto 10 dt-40',JSON.stringify(order),'completed','{}',1,'fixture','fixture',now,now);
  const make=(id,date,subject,client=profile.legalName)=>({id,subject,client,project:'Projeto 10 DT-40',projectExplicit:true,value:0,stage:'Concluído',segment:'Varejo',state:'GO',type:'Tarefa',priority:'Normal',contact:'Janine',email:'',phone:'',organization:client,owner:'Felipe Henrique',date,time:'09:00',completed:false,notes:[]});
  const activities=[make(1001,'2026-09-30','Atividade vencida'),make(1002,'2026-10-13','Atividade de hoje'),make(1003,'2026-12-01','Atividade futura'),make(1004,'2026-10-13','Outro cliente','Cliente diferente')];
  const page=await createPage(env,{'boreal-activities-v1':JSON.stringify(activities)}),{doc,window}=page;
  try{
    doc.querySelector('[data-view="activities"]').click();const search=doc.getElementById('globalSearch');search.value='supermedica';search.dispatchEvent(new window.Event('input',{bubbles:true}));search.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    assert.equal(doc.querySelector('.view.active').id,'activities');assert.equal(doc.querySelectorAll('#taskRows [data-activity-id]').length,3);assert.match(doc.getElementById('taskRows').textContent,/Atividade vencida/);assert.match(doc.getElementById('taskRows').textContent,/Atividade de hoje/);assert.match(doc.getElementById('taskRows').textContent,/Atividade futura/);assert.doesNotMatch(doc.getElementById('taskRows').textContent,/Outro cliente/);
    doc.querySelector('[data-open-activity="1001"]').click();await until(()=>doc.getElementById('detailValue').textContent.includes('13.000'));assert.match(doc.getElementById('detailValue').textContent,/13\.000/);
    doc.getElementById('closeActivityDetail').click();doc.querySelector('[data-view="pipeline"]').click();doc.getElementById('pipelineSegmentFilter').value='Varejo';doc.getElementById('pipelineSegmentFilter').dispatchEvent(new window.Event('change',{bubbles:true}));assert.match(doc.getElementById('kanban').textContent,/Projeto 10 DT-40/);assert.match(doc.getElementById('kanban').textContent,/13\.000/);
    [...doc.querySelectorAll('.deal-card')].find(card=>card.textContent.includes('Projeto 10 DT-40')).click();assert.match(doc.getElementById('drawerBody').textContent,/Detalhes da compra/);assert.match(doc.getElementById('drawerBody').textContent,/10 × Urovo · DT-40/);assert.match(doc.getElementById('drawerBody').textContent,/Goiânia \/ GO/);assert.match(doc.getElementById('drawerBody').textContent,/13\/10\/2026/);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Commercial UI shows only own goal and read-only workflow; administrator user form persists new access',async()=>{
 const env=environment(),admin=await createPage(env);try{
 const {doc,window}=admin;doc.querySelector('[data-view="settings"]').click();doc.querySelector('[data-settings-tab="users"]').click();await until(()=>doc.querySelector('[data-edit-user]'));
 doc.getElementById('addUser').click();const form=doc.getElementById('userForm');for(const [key,value] of Object.entries({name:'Nicholas',email:'nicholas@example.test',userCode:'C001',consultantName:'Nicholas',password:'Example123@!'}))form.elements.namedItem(key).value=value;
 assert.equal(form.elements.password.minLength,11);assert.equal(form.checkValidity(),true);form.querySelector('[type="submit"]').click();await until(()=>form.hidden);assert.match(doc.getElementById('usersList').textContent,/Nicholas/);assert.deepEqual(admin.errors,[]);
 const row=env.sqlite.prepare("SELECT * FROM app_users WHERE email='nicholas@example.test'").get();assert.equal(row.role,'commercial');env.sqlite.prepare('UPDATE app_users SET must_change_password=0 WHERE id=?').run(row.id);env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update('fixture-commercial-session').digest('hex'),row.id,Date.now()+60000);
 const commercial=await createPage(env,{},'fixture-commercial-session');try{const d=commercial.doc;assert.equal(d.getElementById('authGate').hidden,true);assert.match(d.querySelector('.header-actions').textContent,/Nicholas/);assert.equal(d.querySelector('[data-settings-tab="users"]').hidden,true);assert.equal(d.querySelector('[data-settings-tab="goals"]').hidden,true);assert.match(d.getElementById('sellerGoals').textContent,/Nicholas/);assert.doesNotMatch(d.getElementById('sellerGoals').textContent,/Danielle|Felipe/);assert.equal(commercial.window.BorealAuth.canWorkflow('stock'),false);assert.equal(d.getElementById('activityOwner').value,'Nicholas');assert.deepEqual(commercial.errors,[]);await commercial.window.BorealGeo.refresh();}finally{commercial.dom.window.close();}
 }finally{admin.dom.window.close();}
});

test('Header logout locks the app and displays login without a reload',async()=>{
 const page=await createPage(environment());try{const {doc}=page;const button=doc.getElementById('headerLogout');assert.equal(button.textContent,'Sair');button.click();await until(()=>doc.body.dataset.auth==='locked');assert.equal(doc.getElementById('authGate').hidden,false);assert.equal(doc.getElementById('loginForm').hidden,false);assert.match(doc.getElementById('authMessage').textContent,/saiu/);assert.deepEqual(page.errors,[]);}finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Screenshot activity keeps its corrected project across cards, editor, order and reload',async()=>{
 const env=environment();const initial=await createPage(env);let records=JSON.parse(initial.window.eval('JSON.stringify(activityRecords)'));initial.dom.window.close();
 records.push({...records[0],id:990,subject:'100 XM7',description:'teste integração',date:records[0].date});
 let storage={'boreal-activities-v1':JSON.stringify(records)};
 for(let pass=0;pass<2;pass++){const page=await createPage(env,storage);try{const {doc,window}=page;doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="990"]').click();assert.equal(doc.querySelector('[data-focus-id="990"] .client-focus-project').textContent,'Projeto 100 XM7-40');assert.equal(doc.querySelector('[data-focus-id="1"] .client-focus-project').textContent,'Locação 02 DT-40');doc.querySelector('[data-edit-focus="990"]').click();assert.equal(doc.getElementById('activityProject').value,'Projeto 100 XM7-40');doc.getElementById('cancelActivityEditor').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);assert.equal(doc.getElementById('orderProject').selectedOptions[0].textContent,'Projeto 100 XM7-40');storage={'boreal-activities-v1':window.localStorage.getItem('boreal-activities-v1')};}finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}}
});

test('Order amount formats reais during typing without changing the numeric value',async()=>{
 const page=await createPage(environment());try{const {doc,window}=page;const input=doc.getElementById('orderValue');input.value='500000';input.setSelectionRange(6,6);input.dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(input.value.replace(/\s/g,''),'R$500.000,00');assert.equal(input.selectionStart,input.value.indexOf(','));input.value='1234,56';input.dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(input.value.replace(/\s/g,''),'R$1.234,56');
 const type=digits=>{input.value='';for(const digit of digits){const start=input.selectionStart??input.value.length,end=input.selectionEnd??start;input.value=input.value.slice(0,start)+digit+input.value.slice(end);input.setSelectionRange(start+1,start+1);input.dispatchEvent(new window.Event('input',{bubbles:true}));}};
 type('1100000000');assert.equal(input.value.replace(/\s/g,''),'R$1.100.000.000,00');assert.equal(input.selectionStart,input.value.indexOf(','));
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Commercial navigation hides internal sectors and limits stock to read-only consultation tabs',async()=>{
 const env=environment();env.sqlite.prepare("UPDATE app_users SET role='commercial'").run();
 env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,condition,balance,manufacturer,created_at) VALUES ('commercial-stock','COM-STOCK','XM7-40','equipment','used',12,'Bixolon','2026-10-23')").run();
 const page=await createPage(env),{doc,window}=page;
 try{
  assert.deepEqual([...doc.querySelectorAll('.sidebar [data-view]')].filter(node=>!node.hidden).map(node=>node.dataset.view),['overview','market-analysis','pipeline','clients','activities','stock','settings']);
  doc.querySelector('[data-view="stock"]').click();await window.BorealInventory.refresh();
  assert.deepEqual([...doc.querySelectorAll('[data-inv-tab]')].filter(node=>!node.hidden).map(node=>node.dataset.invTab),['orders','cancelled','dashboard','movements']);
  for(const view of ['maintenance','maintenance-aftersales','accounting','dispatch','dispatch-aftersales']){
   assert.equal(window.BorealAuth.canView(view),false);
   doc.querySelector(`[data-view="${view}"],[data-operation-jump="${view}"]`).click();
   window.switchView(view);assert.equal(doc.querySelector('.view.active').id,'stock');
  }
  assert.equal(doc.getElementById('maintenanceSubsections').hidden,true);assert.equal(doc.getElementById('dispatchSubsections').hidden,true);
  for(const section of ['orders','cancelled','dashboard','movements']){
   doc.querySelector(`[data-inv-tab="${section}"]`).click();assert.equal(window.BorealInventory.currentSection(),section);
   if(section==='dashboard')assert.match(doc.getElementById('inventoryContent').textContent,/XM7-40/);
  }
  await until(()=>doc.getElementById('inventoryMovements')?.textContent.includes('Nenhuma movimentação'));
  for(const section of ['serials','entry','catalog']){
   doc.querySelector(`[data-inv-tab="${section==='catalog'?'entry':section}"]`).click();window.BorealInventory.openSection(section);
   assert.equal(window.BorealInventory.currentSection(),'movements');
  }
  assert.equal(doc.getElementById('inventoryEntry'),null);assert.equal(doc.getElementById('serialStockTable'),null);
  assert.equal(window.BorealAuth.canWorkflow('stock'),false);assert.ok(doc.getElementById('headerLogout'));assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Administrator and coordinator retain operational navigation and all stock tabs',async()=>{
 for(const role of ['admin','coordinator']){
  const env=environment();env.sqlite.prepare('UPDATE app_users SET role=?').run(role);
  const page=await createPage(env),{doc,window}=page;
  try{
   for(const view of ['maintenance','accounting','dispatch']){assert.equal(window.BorealAuth.canView(view),true);assert.equal(doc.querySelector(`[data-view="${view}"]`).hidden,false);}
   doc.querySelector('[data-view="stock"]').click();await window.BorealInventory.refresh();
   assert.deepEqual([...doc.querySelectorAll('[data-inv-tab]')].filter(node=>!node.hidden).map(node=>node.dataset.invTab),['orders','cancelled','dashboard','movements','serials','entry']);
   window.BorealInventory.openSection('entry');assert.equal(window.BorealInventory.currentSection(),'entry');
   window.BorealInventory.openSection('serials');await until(()=>doc.getElementById('serialStockTable'));assert.equal(window.BorealInventory.currentSection(),'serials');assert.deepEqual(page.errors,[]);
  }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
 }
});

test('Sector accounts open only their own page and keep logout available',async()=>{
 for(const role of ['stock','maintenance','dispatch']){
  const env=environment();env.sqlite.prepare('UPDATE app_users SET role=?').run(role);
  const page=await createPage(env),{doc,window}=page;
  try{
   assert.deepEqual([...doc.querySelectorAll('.sidebar [data-view]')].filter(n=>!n.hidden).map(n=>n.dataset.view),[role]);
   assert.equal(doc.querySelector('.view.active').id,role);
   assert.equal(doc.getElementById('globalSearch').closest('label').hidden,true);
   window.switchView('overview');assert.equal(doc.querySelector('.view.active').id,role);
   assert.ok(doc.querySelector('.header-actions .auth-logout'));
   await window.BorealGeo.refresh();await window.BorealOrderFlow.refresh();await new Promise(resolve=>setTimeout(resolve,100));
   assert.deepEqual(page.errors,[]);
  }finally{window.close();}
 }
});

test('Published beta starts without demonstration clients, opportunities or activities',async()=>{
 const env=environment(),legacy={'boreal-activities-v1':JSON.stringify([{id:1,client:'Cliente de demonstração'}])};
 const page=await createPage(env,legacy,'fixture-admin-session','boreal-workstation.example');
 try{
  const {doc,window}=page;
  assert.equal(window.deals?.length||0,0);
  assert.equal(window.clients?.length||0,0);
  assert.equal(doc.querySelectorAll('.deal-card').length,0);
  assert.equal(doc.querySelectorAll('#clientRows tr[data-edit-legacy]').length,0);
  assert.equal(doc.querySelectorAll('#taskRows .activity-table-row').length,0);
  assert.equal(window.localStorage.getItem('boreal-activities-v1'),null);
  assert.equal(window.localStorage.getItem('boreal-activities-v1'),null);
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Administrator import tab loads linked durable activities and projects',async()=>{
 const env=environment();const {applyImport}=await import('../server/imports.mjs');
 await applyImport(env,{filename:'base.xlsx',rows:[{kind:'Clientes',row:{importar:'SIM',cliente_id:'CLI-IMPORT',nome:'Cliente importado',estado:'MG',consultor_destino:'Danielle'}},{kind:'Atividades',row:{importar:'SIM',atividade_id:'ATI-IMPORT',cliente_id:'CLI-IMPORT',nota:'18/01 Contato'+ '\n'.repeat(19)+'<div>01/02 Retorno&nbsp;enviado</div>',assunto:'Atividade importada',consultor_destino:'Danielle',concluida:'NÃO',data_vencimento:'2026-10-02'}},{kind:'Negócios',row:{importar:'SIM',negocio_id:'NEG-IMPORT',cliente_id:'CLI-IMPORT',titulo:'Projeto importado',consultor_destino:'Danielle',status:'Aberto',etapa:'Projeto'}}]},{role:'admin',authId:'fixture'});
 const page=await createPage(env),{doc,window}=page;
 try{await until(()=>doc.getElementById('taskRows').textContent.includes('Atividade importada'));assert.equal(doc.querySelector('[data-settings-tab="imports"]').hidden,false);doc.querySelector('[data-settings-tab="imports"]').click();assert.equal(doc.querySelector('[data-settings-pane="imports"]').classList.contains('active'),true);assert.match(doc.getElementById('kanban').textContent,/Projeto importado/);doc.querySelector('[data-open-activity^="800000"]').click();assert.equal(doc.querySelector('#detailFocus .focus-description').textContent,'18/01 Contato\n\n01/02 Retorno enviado');doc.querySelector('[data-edit-focus^="800000"]').click();assert.equal(doc.getElementById('activityDescription').textContent,'18/01 Contato\n\n01/02 Retorno enviado');doc.getElementById('cancelActivityEditor').click();doc.querySelector('[data-complete-activity^="800000"]').click();await until(()=>JSON.parse(env.sqlite.prepare("SELECT payload FROM import_records WHERE kind='Atividades'").get().payload).activity?.completed===true);assert.deepEqual(page.errors,[]);}finally{window.close();}
});

 test('Large imported client base updates dashboard once per load and yields to the browser',async()=>{
  const env=environment(),now='2026-10-01T18:38:00.000Z';
  const insert=env.sqlite.prepare('INSERT INTO client_profiles (id,cnpj,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,NULL,?,1,?,?,?,?)');
  const base={tradeName:'',segment:'Varejo',state:'MG',cnpj:'',commercial:{name:'Contato',email:'',phone:''},financial:{},delivery:{},equipment:'',software:'',hasBought:'no',imported:true};
  for(let index=0;index<2000;index++){
    const id=crypto.randomUUID(),name='Cliente importado '+index;
    env.sqlite.prepare('INSERT INTO history_clients VALUES (?,?,?,?,?,?)').run(id,'MG|'+name,name,'MG',crypto.randomUUID(),now);
    insert.run(id,JSON.stringify({...base,legalName:name}),'fixture','fixture',now,now);
  }
  const page=await createPage(env,{},'fixture-admin-session','boreal.production.test');
  try{
    assert.equal(page.window.BorealClients.all().length,2000);
    assert.equal(page.doc.querySelectorAll('#clientRows [data-edit-profile]').length,2000);
    assert.ok(page.window.dashboardRenderCount<=2,'Client and activity loading must not repaint the dashboard for each imported row');
    assert.equal(page.doc.querySelectorAll('#activityClientOptions option').length,2000);
    assert.deepEqual(page.errors,[]);
  }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Administrator selects company import mode and imports headerless water company data into the map',async()=>{
 const page=await createPage(environment()),{window,doc}=page;const XLSX=(await import('xlsx')).default;
 try{
  const mode=doc.getElementById('importMode');mode.value='companies';mode.dispatchEvent(new window.Event('change'));
  assert.equal(doc.getElementById('pipedriveImportPanel').hidden,true);assert.equal(doc.getElementById('companyImportPanel').hidden,false);
  window.XLSX=XLSX;const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([
   ['Sudeste','Abadia dos Dourados','MG','Sociedade de economia mista','Regional','Companhia de Saneamento de Minas Gerais','COPASA'],
   ['Sudeste','Dona Eusébia','MG','Autarquia','Local','Serviço Autônomo de Água e Esgoto','SAAE']
  ]),'Planilha1');const bytes=XLSX.write(wb,{type:'array',bookType:'xlsx'});
  Object.defineProperty(doc.getElementById('marketImportFile'),'files',{configurable:true,value:[{name:'base.xlsx',size:bytes.byteLength,arrayBuffer:async()=>bytes}]});
  doc.getElementById('marketImportFile').dispatchEvent(new window.Event('change'));
  await until(()=>doc.getElementById('marketImportStatus').textContent.includes('válida'));
  assert.match(doc.getElementById('marketImportStatus').textContent,/2 linha/);
  doc.getElementById('marketImportPreview').click();await until(()=>!doc.getElementById('marketImportApply').disabled);
  assert.match(doc.getElementById('marketImportResults').textContent,/COPASA/);assert.match(doc.getElementById('marketImportResults').textContent,/Dona Euzébia/);
  doc.getElementById('marketImportApply').click();await until(()=>doc.getElementById('marketImportStatus').textContent.includes('Importação concluída'));
  const response=await window.fetch('/api/market-analysis?state=MG'),data=await response.json();assert.equal(data.entries.length,2);assert.equal(data.entries.find(r=>r.acronym==='SAAE').legalNature,'Autarquia');assert.equal(data.entries.every(r=>r.sector==='Saneamento'),true);
  assert.deepEqual(page.errors,[]);
 }finally{window.close();}
});

test('Boreal customer filter colors only served cities and shows equipment at company level',async()=>{
 const env=environment();
 const {marketApply}=await import('../server/market-analysis.mjs');
 await marketApply(new Request('https://boreal.test/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rows:[{estado:'MG',municipio:'Belo Horizonte',companhia:'Companhia de Saneamento de Minas Gerais',sigla:'COPASA'},{estado:'MG',municipio:'Água Boa',companhia:'Outra Companhia'},{estado:'MG',municipio:'Belo Horizonte',companhia:'Companhia Compartilhada'}]})}),env,{role:'admin',authId:'11111111-1111-4111-8111-111111111111'});
 const profile={legalName:'COPASA',state:'MG',commercial:{name:''},hasBought:'yes',equipment:'800 impressoras XM7-40',lastSaleDate:'2026-09-30',lastSaleDescription:'800 impressoras XM7-40'};
 env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run('copasa','copasa|mg','COPASA','MG','copasa-route','2026-01-01');
 env.sqlite.prepare('INSERT INTO client_profiles (id,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?)').run('copasa',JSON.stringify(profile),'test','test','2026-01-01','2026-01-01');
 const order={number:'PED-102',snapshot:{client:'COPASA',state:'MG',project:'Renovação móvel',consultant:'Danielle'},orderValue:24000,delivery:{city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',brand:'Zebra',category:'Impressora móvel',description:'ZQ521',quantity:12}]};
 env.sqlite.prepare('INSERT INTO client_orders (id,client_id,project_key,payload,status,workflow,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run('copasa-order','copasa','renovacao movel',JSON.stringify(order),'completed',JSON.stringify({events:[{status:'completed',at:'2026-10-18T10:00:00.000Z'}]}),1,'test','test','2026-10-18','2026-10-18');
 const page=await createPage(env),{doc,window}=page;
 try{
 doc.querySelector('[data-view="market-analysis"]').click();await until(()=>doc.querySelector('#marketMap [data-uf="MG"]'));
 const filter=doc.getElementById('marketBorealClient');filter.value='yes';filter.dispatchEvent(new window.Event('change'));
 await until(()=>doc.querySelector('#marketMap .market-boreal'));
 assert.equal(doc.querySelectorAll('#marketMap .market-boreal').length,1);assert.equal(doc.getElementById('marketCoveredCount').textContent,'1');
 doc.querySelector('#marketMap [data-city="Belo Horizonte"]').dispatchEvent(new window.Event('click'));
 assert.match(doc.getElementById('marketDetail').textContent,/800 impressoras XM7-40/);assert.match(doc.getElementById('marketDetail').textContent,/não representa uma distribuição por município/);
 const brand=doc.getElementById('marketBrand');brand.value='zebra';brand.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelector('#marketMap [data-city="Belo Horizonte"]').classList.contains('market-brand-zebra'),true);assert.match(doc.getElementById('marketDetail').textContent,/12 × Zebra · ZQ521/);assert.match(doc.getElementById('marketDetail').textContent,/18\/10\/2026/);assert.equal(doc.querySelectorAll('[data-brand-legend]:not([hidden])').length,3);brand.value='';brand.dispatchEvent(new window.Event('change'));
 filter.value='no';filter.dispatchEvent(new window.Event('change'));
 assert.equal(doc.querySelectorAll('#marketMap .market-target').length,1);assert.equal(doc.querySelectorAll('#marketMap .market-shared').length,0);assert.equal(doc.getElementById('marketCompanyCount').textContent,'1');assert.equal(doc.getElementById('marketCoveredCount').textContent,'1');
 assert.match(doc.getElementById('marketDetail').textContent,/já atendida por uma companhia/);assert.doesNotMatch(doc.getElementById('marketDetail').textContent,/800 impressoras/);
 doc.getElementById('marketClear').click();await until(()=>doc.querySelector('#marketMap .market-covered'));assert.equal(filter.value,'');assert.equal(doc.getElementById('marketCoveredCount').textContent,'2');assert.equal(doc.querySelectorAll('#marketMap .market-boreal').length,0);
 filter.value='no';filter.dispatchEvent(new window.Event('change'));assert.match(doc.getElementById('marketDetail').textContent,/Companhias para atuação/);assert.doesNotMatch(doc.getElementById('marketDetail').textContent,/Companhia Compartilhada/);assert.match(doc.getElementById('marketDetail').textContent,/Outra Companhia/);assert.match(doc.getElementById('marketDetail').textContent,/1 sem cliente Boreal/);
 const companyFilter=doc.getElementById('marketCompany');companyFilter.value='companhia compartilhada';companyFilter.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelectorAll('#marketMap .market-target').length,0);assert.equal(doc.getElementById('marketCoveredCount').textContent,'0');
 filter.value='yes';filter.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelectorAll('#marketMap .market-boreal').length,1);assert.equal(doc.getElementById('marketCoveredCount').textContent,'1');
 assert.deepEqual(page.errors,[]);
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Market sector filter separates water from energy and keeps Boreal coverage sector-specific',async()=>{
 const env=environment(),{marketApply}=await import('../server/market-analysis.mjs'),admin={role:'admin',authId:'11111111-1111-4111-8111-111111111111'};
 await marketApply(new Request('https://boreal.test/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rows:[{estado:'MG',municipio:'Belo Horizonte',companhia:'Companhia de Água',segmento:'Saneamento'},{estado:'MG',municipio:'Belo Horizonte',companhia:'Companhia de Energia BH',segmento:'Energia elétrica'},{estado:'MG',municipio:'Uberlândia',companhia:'Companhia de Energia Triângulo',segmento:'Energia'}]})}),env,admin);
 env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run('water-client','agua|mg','Companhia de Água','MG','water-route','2026-01-01');env.sqlite.prepare('INSERT INTO client_profiles (id,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?)').run('water-client',JSON.stringify({legalName:'Companhia de Água',state:'MG',commercial:{name:''},financial:{name:''},delivery:{},hasBought:'yes'}),'test','test','2026-01-01','2026-01-01');
 const page=await createPage(env),{doc,window}=page;try{
  doc.querySelector('[data-view="market-analysis"]').click();await until(()=>doc.querySelector('#marketMap [data-uf="MG"]'));doc.querySelector('#marketMap [data-uf="MG"]').dispatchEvent(new window.Event('click'));await until(()=>doc.querySelector('#marketMap [data-city="Belo Horizonte"]'));
  const sector=doc.getElementById('marketSector'),coverage=doc.getElementById('marketBorealClient');sector.value='water';sector.dispatchEvent(new window.Event('change'));assert.equal(doc.getElementById('marketCompanyCount').textContent,'1');assert.equal(doc.getElementById('marketCoveredCount').textContent,'1');assert.equal(doc.getElementById('marketCompany').options.length,2);
  sector.value='energy';sector.dispatchEvent(new window.Event('change'));assert.equal(doc.getElementById('marketCompanyCount').textContent,'2');assert.equal(doc.getElementById('marketCoveredCount').textContent,'2');assert.equal(doc.getElementById('marketCompany').options.length,3);
  coverage.value='no';coverage.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelectorAll('#marketMap .market-target').length,2,'a water customer must not mark energy coverage');
  doc.getElementById('marketClear').click();await until(()=>doc.querySelector('#marketMap [data-city="Belo Horizonte"]'));assert.equal(sector.value,'');assert.equal(doc.getElementById('marketCoveredCount').textContent,'2');assert.deepEqual(page.errors,[]);
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Municipality search works from the national map and opens the matching state',async()=>{
 const env=environment(),{marketApply}=await import('../server/market-analysis.mjs');
 await marketApply(new Request('https://boreal.test/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rows:[{estado:'MG',municipio:'Belo Horizonte',companhia:'Companhia de Água',segmento:'Saneamento'}]})}),env,{role:'admin',authId:'11111111-1111-4111-8111-111111111111'});
 const page=await createPage(env),{doc,window}=page;try{
  doc.querySelector('[data-view="market-analysis"]').click();await until(()=>doc.querySelector('#marketMap [data-uf="MG"]'));
  const search=doc.getElementById('marketMunicipality');assert.equal(search.disabled,false);assert.match(doc.getElementById('marketMunicipalities').textContent+doc.getElementById('marketMunicipalities').innerHTML,/Belo Horizonte/);
  search.value='Belo Horizonte';search.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  await until(()=>doc.getElementById('marketState').value==='MG'&&doc.querySelector('#marketMap .market-selected'));
  assert.equal(doc.querySelector('#marketMap .market-selected').dataset.city,'Belo Horizonte');assert.match(doc.getElementById('marketDetail').textContent,/Companhia de Água/);assert.deepEqual(page.errors,[]);
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Large prospect list stays in its scroll panel while map and relevant legend remain visible',async()=>{
 const env=environment(),{marketApply}=await import('../server/market-analysis.mjs');
 const rows=Array.from({length:146},(_,i)=>({estado:'MG',municipio:'Belo Horizonte',companhia:`Companhia alvo ${i+1}`}));
 for(let offset=0;offset<rows.length;offset+=100)await marketApply(new Request('https://boreal.test/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rows:rows.slice(offset,offset+100)})}),env,{role:'admin',authId:'11111111-1111-4111-8111-111111111111'});
 const page=await createPage(env),{doc,window}=page;
 try{
  const style=doc.createElement('style');style.textContent=fs.readFileSync('public/assets/market-analysis.css','utf8');doc.head.append(style);
  doc.querySelector('[data-view="market-analysis"]').click();await until(()=>doc.querySelector('#marketMap [data-uf="MG"]'));
  const filter=doc.getElementById('marketBorealClient');filter.value='no';filter.dispatchEvent(new window.Event('change'));
  await until(()=>doc.querySelectorAll('#marketDetail .market-company-card').length===146);
  assert.equal(doc.querySelectorAll('#marketMap [data-city]').length,853);
  const bodyStyle=window.getComputedStyle(doc.querySelector('.market-board-body')),detailStyle=window.getComputedStyle(doc.getElementById('marketDetail')),mapStyle=window.getComputedStyle(doc.querySelector('#marketMap svg'));
  assert.equal(bodyStyle.height,'clamp(560px,70vh,720px)');assert.equal(bodyStyle.minHeight,'0');assert.equal(detailStyle.overflowY,'auto');assert.equal(detailStyle.minHeight,'0');assert.equal(mapStyle.position,'absolute');assert.equal(mapStyle.height,'100%');
  assert.equal(window.getComputedStyle(doc.querySelector('.market-board-head')).position,'static');
  assert.equal(doc.querySelectorAll('[data-market-legend="no"]:not([hidden])').length,1);assert.equal(doc.querySelectorAll('[data-market-legend="all"]:not([hidden])').length,0);
  filter.value='yes';filter.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelectorAll('[data-market-legend="yes"]:not([hidden])').length,1);assert.equal(doc.querySelectorAll('[data-market-legend="no"]:not([hidden])').length,0);
  assert.deepEqual(page.errors,[]);
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('CEMIG remains linked and Zebra sale filter refreshes after another session updates the profile',async()=>{
 const env=environment(),{marketApply}=await import('../server/market-analysis.mjs'),id='cemig-regression',profile={legalName:'Cemig Distribuição',tradeName:'Cemig',state:'MG',commercial:{},financial:{},delivery:{city:'Belo Horizonte',state:'MG'},hasBought:'no',equipment:'Zebra',lastSaleDescription:'',lastSaleDate:''};
 await marketApply(new Request('https://boreal.test/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rows:[{estado:'MG',municipio:'Abadia dos Dourados',companhia:'Cemig Distribuição',sigla:'Cemig-D',segmento:'Energia elétrica'}]})}),env,{role:'admin',authId:'fixture'});
 env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run(id,'cemig-regression|mg',profile.legalName,'MG','cemig-regression-route','2026-01-01');
 env.sqlite.prepare('INSERT INTO client_profiles (id,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?)').run(id,JSON.stringify(profile),'fixture','fixture','2026-01-01','2026-01-01');
 const page=await createPage(env),{doc,window}=page;
 try{
  const style=doc.createElement('style');style.textContent=fs.readFileSync('public/assets/market-analysis.css','utf8');doc.head.append(style);
  doc.querySelector('[data-view="market-analysis"]').click();await until(()=>doc.querySelector('#marketMap [data-uf="MG"]')&&doc.getElementById('marketMap').getAttribute('aria-busy')==='false');
  assert.equal(doc.querySelectorAll('#marketMap .state-labels text').length,27);
  const labelStyle=window.getComputedStyle(doc.querySelector('#marketMap [data-label="MG"]'));assert.equal(labelStyle.fill,'#092554');assert.equal(labelStyle.stroke,'#fff');assert.match(style.textContent,/paint-order:stroke fill/);assert.equal(labelStyle.fontSize,'44px');
  doc.getElementById('marketEquipmentSource').value='sold';doc.getElementById('marketEquipmentSource').dispatchEvent(new window.Event('change'));doc.getElementById('marketBrand').value='zebra';doc.getElementById('marketBrand').dispatchEvent(new window.Event('change'));assert.equal(doc.getElementById('marketCoveredCount').textContent,'0');
  doc.querySelector('[data-view="overview"]').click();
  env.sqlite.prepare('UPDATE client_profiles SET payload=?,revision=revision+1 WHERE id=?').run(JSON.stringify({...profile,hasBought:'yes',lastSaleDescription:'1600 ZQ-521',lastSaleDate:'2025-08-25'}),id);
  doc.querySelector('[data-view="market-analysis"]').click();await until(()=>doc.querySelector('#marketMap [data-uf="MG"].market-brand-zebra')&&doc.getElementById('marketMap').getAttribute('aria-busy')==='false');
  assert.equal(doc.getElementById('marketBrand').value,'zebra');assert.equal(doc.getElementById('marketCoveredCount').textContent,'2');
  doc.getElementById('marketBorealClient').value='yes';doc.getElementById('marketBorealClient').dispatchEvent(new window.Event('change'));await until(()=>doc.querySelector('#marketMap [data-city="Abadia dos Dourados"].market-brand-zebra'));
  doc.querySelector('#marketMap [data-city="Abadia dos Dourados"]').dispatchEvent(new window.Event('click'));
  assert.match(doc.getElementById('marketDetail').textContent,/Cliente Boreal/);assert.match(doc.getElementById('marketDetail').textContent,/1600 × Zebra/);assert.match(doc.getElementById('marketDetail').textContent,/ZQ-521/);assert.match(doc.getElementById('marketDetail').textContent,/25\/08\/2025/);assert.match(doc.getElementById('marketDetail').textContent,/Venda informada no cadastro/);assert.deepEqual(page.errors,[]);
 }finally{await page.window.BorealFlushActivities?.();window.close();}
});

test('Presentation mode keeps all market filters inside fullscreen and restores them on exit',async()=>{
 const page=await createPage(environment()),{doc,window}=page;
 try{
  const board=doc.getElementById('marketBoard'),filters=doc.querySelector('#market-analysis>.market-filters'),section=doc.getElementById('market-analysis');let fullscreen=null;
  Object.defineProperty(doc,'fullscreenElement',{configurable:true,get:()=>fullscreen});
  board.requestFullscreen=()=>{fullscreen=board;doc.dispatchEvent(new window.Event('fullscreenchange'));return Promise.resolve();};
  doc.exitFullscreen=()=>{fullscreen=null;doc.dispatchEvent(new window.Event('fullscreenchange'));return Promise.resolve();};
  doc.getElementById('marketPresentation').click();
  assert.equal(filters.parentElement,board);assert.equal(filters.nextElementSibling.classList.contains('market-board-body'),true);
  for(const id of ['marketState','marketSector','marketCompany','marketBorealClient','marketBrand','marketMunicipality','marketClear'])assert.equal(board.contains(doc.getElementById(id)),true);
  assert.equal(doc.getElementById('marketExitPresentation').hidden,false);
  doc.getElementById('marketExitPresentation').click();
  assert.equal(filters.parentElement,section);assert.equal(filters.nextElementSibling.classList.contains('market-kpis'),true);assert.equal(doc.getElementById('marketExitPresentation').hidden,true);
  assert.deepEqual(page.errors,[]);
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Administrator homologates prior monthly sales and dashboard includes them after reload',async()=>{
 const env=environment(),settings={year:2026,generalTarget:4560000,superPercent:130,generalBonusPercent:100,superBonusPercent:200,annual:{Felipe:0,Nicholas:1280000,Talita:1280000,Viviane:2000000}};
 env.sqlite.prepare('INSERT INTO goal_settings (year,payload,updated_by,updated_at) VALUES (?,?,?,?)').run(2026,JSON.stringify(settings),'test','2026-01-01');
 const page=await createPage(env),{window,doc}=page,XLSX=(await import('xlsx')).default;
 try{
  const mode=doc.getElementById('importMode');mode.value='sales-history';mode.dispatchEvent(new window.Event('change'));
  assert.equal(doc.getElementById('pipedriveImportPanel').hidden,true);assert.equal(doc.getElementById('companyImportPanel').hidden,true);assert.equal(doc.getElementById('salesHistoryPanel').hidden,false);
  assert.equal(window.XLSX,undefined,'direct import starts without an Excel reader');
  const append=doc.body.appendChild.bind(doc.body);let readerLoads=0;doc.body.appendChild=node=>{const result=append(node);if(node.tagName==='SCRIPT'&&node.src.endsWith('/assets/xlsx.min.js')){readerLoads++;queueMicrotask(()=>{window.eval(fs.readFileSync('public/assets/xlsx.min.js','utf8'));node.dispatchEvent(new window.Event('load'));});}return result;};
  const workbook=XLSX.utils.book_new();XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['Time Comercial 2026'],['','Felipe','Nicholas','Talita','Viviane','Meta geral'],['Referência:','-',1280000,1280000,2000000],['Janeiro',0,7710,35690,490231],['Setembro',143066,78799.37,209284.78,235519],['Outubro',null,null,null,null,0]]),'Metas 2025');const bytes=XLSX.write(workbook,{type:'array',bookType:'xlsx'});
  Object.defineProperty(doc.getElementById('salesHistoryFile'),'files',{configurable:true,value:[{name:'Metas 2026.xlsx',size:bytes.byteLength,arrayBuffer:async()=>window.Uint8Array.from(new Uint8Array(bytes)).buffer}]});doc.getElementById('salesHistoryFile').dispatchEvent(new window.Event('change'));
  await until(()=>doc.querySelectorAll('#salesHistoryMappings select').length===4).catch(error=>{throw new Error(error.message+'; status: '+doc.getElementById('salesHistoryStatus').textContent+'; reader loads: '+readerLoads)});assert.equal(doc.getElementById('salesHistoryYear').value,'2026');assert.equal(readerLoads,1);assert.ok(window.XLSX?.read);
  doc.getElementById('salesHistoryPreview').click();await until(()=>!doc.getElementById('salesHistoryApply').disabled);assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM sales_history').get().n,0);assert.match(doc.getElementById('salesHistoryResults').textContent,/Felipe/);
  doc.getElementById('salesHistoryApply').click();await until(()=>doc.getElementById('salesHistoryStatus').textContent.includes('homologado')&&doc.getElementById('goalDataStatus').textContent.includes('8 valores mensais homologados'));
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM sales_history').get().n,8);assert.equal(window.getSalesGoals().monthly.Nicholas[8],78799.37);assert.equal(window.getSalesGoals().monthly.Nicholas[9],0);assert.match(doc.getElementById('salesHistorySaved').textContent,/Viviane/);
  const reopened=await createPage(env);assert.equal(reopened.window.getSalesGoals().monthly.Nicholas[8],78799.37);assert.deepEqual(reopened.errors,[]);reopened.dom.window.close();
  assert.deepEqual(page.errors,[]);
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('National market opens other states and isolates Boreal coverage for same-name municipalities',async()=>{
 const env=environment(),{marketApply}=await import('../server/market-analysis.mjs');await marketApply(new Request('https://boreal.test/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rows:[{estado:'MG',municipio:'Água Boa',companhia:'Copasa',sigla:'COPASA'},{estado:'MT',municipio:'Água Boa',companhia:'Empresa alvo'}]})}),env,{role:'admin',authId:'11111111-1111-4111-8111-111111111111'});
 env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run('copasa','copasa|mg','Copasa','MG','route-copasa','2026-01-01');env.sqlite.prepare('INSERT INTO client_profiles (id,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?)').run('copasa',JSON.stringify({legalName:'Copasa',state:'MG',commercial:{name:''},financial:{name:''},delivery:{},hasBought:'yes',equipment:'800 XM7-40'}),'test','test','2026-01-01','2026-01-01');
 const page=await createPage(env),{doc,window}=page;try{
 doc.querySelector('[data-view="market-analysis"]').click();await until(()=>doc.querySelector('#marketMap [data-uf="MT"]'));assert.equal(doc.getElementById('marketCoveredCount').textContent,'2');assert.equal(doc.getElementById('marketState').options.length,28);
 const filter=doc.getElementById('marketBorealClient');filter.value='yes';filter.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelector('#marketMap [data-uf="MG"]').classList.contains('market-boreal'),true);assert.equal(doc.querySelector('#marketMap [data-uf="MT"]').classList.contains('market-boreal'),false);
 doc.querySelector('#marketMap [data-uf="MT"]').dispatchEvent(new window.Event('click'));await until(()=>doc.querySelector('#marketMap [data-city="Água Boa"]'));assert.equal(doc.getElementById('marketState').value,'MT');assert.equal(doc.querySelectorAll('#marketMap .market-boreal').length,0);assert.equal(doc.getElementById('marketCoveredCount').textContent,'0');assert.match(doc.getElementById('marketTotalLabel').textContent,/142.*Mato Grosso/);
 filter.value='no';filter.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelectorAll('#marketMap .market-target').length,1);doc.querySelector('#marketMap [data-city="Água Boa"]').dispatchEvent(new window.Event('click'));assert.match(doc.getElementById('marketDetail').textContent,/MUNICÍPIO · MT/);assert.match(doc.getElementById('marketDetail').textContent,/Empresa alvo/);assert.doesNotMatch(doc.getElementById('marketDetail').textContent,/800 XM7/);
 doc.getElementById('marketBackBrazil').click();await until(()=>doc.querySelector('#marketMap [data-uf="MT"]'));assert.equal(doc.getElementById('marketState').value,'BR');assert.equal(doc.querySelector('#marketMap [data-uf="MT"]').classList.contains('market-target'),true);assert.equal(doc.querySelector('#marketMap [data-uf="MG"]').classList.contains('market-target'),false);assert.deepEqual(page.errors,[]);
 }finally{await page.window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Company import accepts files above 20 MB and previews large data in batches with cross-batch deduplication',async()=>{
 const env=environment(),page=await createPage(env),{window,doc}=page,XLSX=(await import('xlsx')).default;
 try{
 window.XLSX=XLSX;const matrix=[['estado','municipio','companhia','observacao'],...Array.from({length:1200},(_,i)=>['MG','Belo Horizonte',`Companhia grande ${i}`,'Descrição extensa '.repeat(240)])];matrix.push(matrix[1]);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(matrix),'Base nacional');const bytes=XLSX.write(wb,{type:'array',bookType:'xlsx'});
 const batches=[],fetch=window.fetch;window.fetch=(url,options)=>{if(String(url)==='/api/market/import/preview'){const payload=JSON.parse(options.body);batches.push({rows:payload.rows.length,bytes:new TextEncoder().encode(options.body).length});}return fetch(url,options);};
 Object.defineProperty(doc.getElementById('marketImportFile'),'files',{configurable:true,value:[{name:'base-grande.xlsx',size:25*1024*1024,arrayBuffer:async()=>bytes}]});doc.getElementById('marketImportFile').dispatchEvent(new window.Event('change'));await until(()=>doc.getElementById('marketImportStatus').textContent.includes('válida'));assert.match(doc.getElementById('marketImportStatus').textContent,/1.201 linha/);
 doc.getElementById('marketImportPreview').click();await until(()=>!doc.getElementById('marketImportApply').disabled);assert.deepEqual(batches.map(batch=>batch.rows),[500,500,201]);assert.ok(batches.every(batch=>batch.bytes<4*1024*1024));assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM market_presence').get().n,0);
 const summary=[...doc.querySelectorAll('#marketImportResults .import-summary b')].map(item=>item.textContent);assert.deepEqual(summary,['1.200','1.200','0','1']);doc.getElementById('marketImportApply').click();await until(()=>doc.getElementById('marketImportStatus').textContent.includes('Importação concluída'));await until(()=>!doc.getElementById('marketImportFile').disabled&&doc.getElementById('marketMap').getAttribute('aria-busy')!=='true');assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM market_presence').get().n,1200);await window.BorealGeo.refresh();
 Object.defineProperty(doc.getElementById('marketImportFile'),'files',{configurable:true,value:[{name:'acima-do-limite.xlsx',size:51*1024*1024,arrayBuffer:async()=>{throw new Error('Oversized file must not be read');}}]});doc.getElementById('marketImportFile').dispatchEvent(new window.Event('change'));assert.match(doc.getElementById('marketImportStatus').textContent,/50 MB/);assert.equal(doc.getElementById('marketImportApply').disabled,true);assert.deepEqual(page.errors,[]);
 }finally{window.close();}
});

test('Retail organization never merges company activities, notes or order client, including legacy records after reload',async()=>{
 const env=environment(),make=(id,client)=>({id,client:'Varejo',clientProfileId:'shared-group',project:client,projectExplicit:true,organization:'Varejo',segment:'Não informado',state:'GO',subject:'FUP '+client,contact:'Contato '+client,phone:'123',email:'',owner:'Felipe Henrique',date:'2026-10-02',time:'09:00',endTime:'',type:'Tarefa',priority:'Normal',stage:'Contato',value:0,description:'Histórico '+client,completed:false,notes:[{date:'01/10/2026',author:'Felipe',text:'Nota exclusiva '+client}]});
 let storage={'boreal-activities-v1':JSON.stringify([make(901,'Supermedica Hospitalar'),make(902,'Leveros Refrigelo'),make(903,'Gerwall Auto peças'),make(904,'Nova Log')])};
 for(let pass=0;pass<2;pass++){const page=await createPage(env,storage),{doc,window}=page;try{
  doc.querySelector('[data-view="activities"]').click();window.openActivityDetail(901);await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));
  assert.equal(doc.getElementById('detailClientName').textContent,'Supermedica Hospitalar');assert.equal(doc.getElementById('detailOrganization').textContent,'Varejo');assert.equal(doc.querySelectorAll('#detailFocus [data-focus-id]').length,1);assert.match(doc.getElementById('detailFocus').textContent,/Histórico Supermedica/);assert.doesNotMatch(doc.getElementById('detailFocus').textContent,/Leveros|Gerwall|Nova Log/);assert.match(doc.getElementById('detailTimeline').textContent,/Nota exclusiva Supermedica/);assert.doesNotMatch(doc.getElementById('detailTimeline').textContent,/Nota exclusiva Leveros/);
  if(pass===0){doc.getElementById('detailQuickNote').textContent='Nova anotação Supermedica';doc.getElementById('saveQuickNote').click();}
  window.openActivityDetail(902);await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.equal(doc.getElementById('detailClientName').textContent,'Leveros Refrigelo');assert.equal(doc.querySelectorAll('#detailFocus [data-focus-id]').length,1);assert.doesNotMatch(doc.getElementById('detailTimeline').textContent,/Nova anotação Supermedica|Nota exclusiva Supermedica/);
  doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);assert.match(doc.getElementById('orderAutoFields').textContent,/Leveros Refrigelo/);assert.doesNotMatch(doc.getElementById('orderAutoFields').textContent,/ClienteVarejo/);storage={'boreal-activities-v1':window.localStorage.getItem('boreal-activities-v1')};assert.deepEqual(page.errors,[]);
 }finally{window.close();}}
});

test('Legacy water labels from Pipedrive display each deal as its own client',async()=>{
 const env=environment(),make=(id,label,client,state)=>({id,client:label,clientProfileId:'shared-water-group',project:client,projectExplicit:true,organization:label,segment:'Saneamento',state,subject:'FUP '+client,contact:'Contato '+client,email:'',phone:'',owner:'Danielle',date:'2026-10-20',time:'09:00',endTime:'',type:'Tarefa',priority:'Normal',stage:'Contato',value:0,description:'Histórico '+client,completed:false,notes:[]}),records=[make(1201,'Agua_ES','Prefeitura de Colatina _ Sanear','ES'),make(1202,'Agua_ES','Saae São Mateus','ES'),make(1203,'Agua_AL (Control)','Equatorial Ceal','AL'),make(1204,'MG','Century Telecom','MG')];
 const page=await createPage(env,{'boreal-activities-v1':JSON.stringify(records)}),{doc,window}=page;
 try{doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-activity-date="Para fazer"]').click();const text=doc.getElementById('taskRows').textContent;for(const client of ['Prefeitura de Colatina _ Sanear','Saae São Mateus','Equatorial Ceal','Century Telecom'])assert.match(text,new RegExp(client));assert.doesNotMatch(text,/Agua_ES|Agua_AL/);window.openActivityDetail(1202);await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));assert.equal(doc.getElementById('detailClientName').textContent,'Saae São Mateus');assert.equal(doc.getElementById('detailOrganization').textContent,'Concessionária');assert.equal(doc.querySelectorAll('#detailFocus [data-focus-id]').length,1);assert.doesNotMatch(doc.getElementById('detailFocus').textContent,/Colatina|Equatorial|Century/);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Customer project picker switches and edits three projects without leaving the client',async()=>{
 const env=environment();const make=(id,project)=>({id,client:'Supermedica Hospitalar',state:'GO',project,projectExplicit:true,organization:'Varejo',segment:'Varejo',subject:'Atualizar '+project,contact:'Janine',email:'janine@example.test',phone:'123',owner:'Felipe Henrique',date:'2026-10-14',time:'09:00',endTime:'',type:'Tarefa',priority:'Normal',stage:'Contato',value:0,description:'Histórico '+project,completed:false,notes:[]});
 const page=await createPage(env,{'boreal-activities-v1':JSON.stringify([make(1101,'10 DT-40'),make(1102,'20 XM7-40'),make(1103,'Registro Zebra')])}),{doc,window}=page;
 try{doc.querySelector('[data-view="activities"]').click();window.openActivityDetail(1101);assert.equal(doc.querySelectorAll('#detailProjectSelect option').length,3);
 const card=doc.querySelector('[data-focus-id="1102"]');card.click();assert.equal(doc.getElementById('detailProjectTab').textContent,'20 XM7-40');assert.equal(doc.getElementById('detailProjectSelect').value,'1102');assert.equal(doc.querySelector('[data-focus-id="1102"]').classList.contains('selected'),true);assert.equal(doc.getElementById('activityEditor').classList.contains('open'),false);
 for(const [id,project]of [[1102,'20 XM7-40'],[1103,'Registro Zebra'],[1101,'10 DT-40']]){const picker=doc.getElementById('detailProjectSelect');picker.value=String(id);picker.dispatchEvent(new window.Event('change'));assert.equal(doc.getElementById('detailProjectTab').textContent,project);assert.equal(doc.getElementById('detailClientName').textContent,'Supermedica Hospitalar');doc.getElementById('editSelectedClientProject').click();assert.equal(doc.getElementById('activityProject').value,project);doc.getElementById('activityDescription').textContent='Atualização '+project;doc.querySelector('#activityEditorForm button[type="submit"]').click();assert.equal(doc.getElementById('activityDetail').classList.contains('open'),true);assert.equal(doc.querySelector('.view.active').id,'activities');}
 const saved=JSON.parse(window.localStorage.getItem('boreal-activities-v1'));for(const r of saved)assert.equal(r.description,'Atualização '+r.project);assert.equal(doc.querySelector('#detailFocus button.client-focus-project').tagName,'BUTTON');await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));await window.BorealOrderFlow.refresh();await window.BorealGoals.refresh();await new Promise(resolve=>setTimeout(resolve,30));assert.deepEqual(page.errors,[]);
 }finally{window.close();}
});

test('Generate order starts a new purchase for the same project; history edits the exact selected order',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;
 try{doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();const prepare=async(value)=>{doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);const f=doc.getElementById('clientOrderForm');for(const [k,v]of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',complement:'',district:'Centro',city:'Belo Horizonte',state:'MG'}))f.elements.namedItem(k).value=v;doc.getElementById('orderMovement').value='Venda';doc.getElementById('orderValue').value=value;doc.querySelector('.order-item.equipment [data-field="description"]').value='DT-40';doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);};
 await prepare('1.000,00');await until(()=>doc.querySelectorAll('[data-open-order]').length===1);const first=env.sqlite.prepare('SELECT id FROM client_orders').get().id;await prepare('2.000,00');await until(()=>doc.querySelectorAll('[data-open-order]').length===2);assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_orders').get().n,2);doc.querySelector(`[data-open-order="${first}"]`).click();await until(()=>!doc.getElementById('orderFields').disabled);assert.match(doc.getElementById('orderValue').value,/1\.000/);doc.getElementById('orderNotes').value='Editar primeiro pedido';doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders WHERE id=?').get(first).payload).notes,'Editar primeiro pedido');assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_orders').get().n,2);await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));await window.BorealOrderFlow.refresh();await window.BorealGoals.refresh();await new Promise(resolve=>setTimeout(resolve,30));assert.deepEqual(page.errors,[]);
 }finally{window.close();}
});

test('Administrator stock import in Settings previews variants, keeps disputed balances pending and resumes without duplicating',async()=>{
 const env=environment(),page=await createPage(env),{window,doc}=page,X=(await import('xlsx')).default;
 try{
  assert.equal(doc.querySelector('[data-inv-tab="import"]'),null);openStockImport(page);assert.ok(doc.getElementById('stockImportFile'));assert.match(doc.getElementById('stockImportPanel').textContent,/334 ou 344/);
  window.XLSX=X;const workbook=X.utils.book_new();X.utils.book_append_sheet(workbook,X.utils.aoa_to_sheet([['MODELO','TIPO DE PRODUTO','DESCRIÇÃO','CONFIGURAÇÃO','STATUS','EQUIPAMENTO','SALDO','ENTRADA','SAÍDA','CLIENTE','DATA','MOVIMENTAÇÃO'],['XM7-40','IMPRESSORA','Impressora XM7-40','Bluetooth','USADO','XM7-40',3,3,0,'Fornecedor','2026-10-09','Compra'],['Bateria XM7-40','BATERIA','Bateria XM7-40','','NOVO','XM7-40',344,334,0,'Fornecedor','2026-10-09','Compra'],['Capa XM7-40','CAPA','Capa XM7-40','Padrão','NOVO','XM7-40',-8,0,4,'Cliente','2026-10-09','DEVOLVIDO']]),'Estoque Geral');const bytes=X.write(workbook,{type:'array',bookType:'xlsx'});
  Object.defineProperty(doc.getElementById('stockImportFile'),'files',{configurable:true,value:[{name:'Estoque conferido.xlsx',size:bytes.byteLength,arrayBuffer:async()=>new Uint8Array(bytes).buffer}]});doc.getElementById('stockImportFile').dispatchEvent(new window.Event('change'));await until(()=>doc.getElementById('stockImportStatus').textContent.includes('registros de histórico'));assert.ok(doc.getElementById('stockImportCapsRow'));doc.getElementById('stockImportCapsRow').selectedIndex=1;
  doc.getElementById('stockImportPreview').click();await until(()=>doc.querySelectorAll('[data-import-item]').length===3);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_items').get().n,0);assert.match(doc.getElementById('stockImportItems').textContent,/Aguardando conferência/);assert.equal(doc.getElementById('stockImportPrevious').disabled,true);
  doc.getElementById('stockImportApply').click();assert.match(doc.getElementById('stockImportStatus').textContent,/Marque a confirmação/);doc.getElementById('stockImportConfirmed').checked=true;doc.getElementById('stockImportApply').click();await until(()=>env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_import_items').get().n===3);await until(()=>doc.getElementById('stockImportStatus').textContent.includes('concluída'));assert.equal(env.sqlite.prepare('SELECT SUM(balance) n FROM inventory_items').get().n,3);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_movements').get().n,0);await until(()=>doc.querySelectorAll('form[data-pending]').length===2);
  doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="dashboard"]').click();await until(()=>doc.getElementById('inventoryBalances').textContent.includes('Aguardando conferência'));openStockImport(page);await until(()=>doc.querySelectorAll('[data-import-item]').length===3);assert.equal(doc.getElementById('stockImportApply').disabled,true);assert.deepEqual(page.errors,[]);
 }finally{window.close();}
});


test('Stock users cannot access spreadsheet import through inventory or Settings',async()=>{
 const env=environment();env.sqlite.prepare("UPDATE app_users SET role='stock',consultant_name=NULL").run();const page=await createPage(env),{window,doc}=page;await window.BorealInventory.refresh();await window.BorealOrderFlow.refresh();
 try{assert.equal(doc.querySelector('[data-inv-tab="import"]'),null);assert.equal(doc.querySelector('[data-settings-tab="imports"]').hidden,true);const mode=doc.getElementById('importMode');mode.value='stock';mode.dispatchEvent(new window.Event('change'));assert.equal(doc.getElementById('stockImportPanel').hidden,true);assert.equal(doc.getElementById('stockImportFile'),null);window.BorealStockImport.mount(doc.getElementById('stockImportPanel'));assert.equal(doc.getElementById('stockImportFile'),null);assert.match(doc.getElementById('stockImportPanel').textContent,/somente para o administrador/);assert.deepEqual(page.errors,[]);}finally{await window.BorealFlushActivities?.();window.close();}
});

test('Serial Excel import is admin-only in Settings, previews physical kits and loose spares, preserves zeros and supports replenishing incomplete kits',async()=>{
 const env=environment();for(const [id,kind] of [['serial-eq','equipment'],['serial-bat','accessory'],['serial-chg','accessory']])env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES (?,?,?,?,?)').run(id,id,id,kind,'2026-10-17');
 const page=await createPage(env),{window,doc}=page,X=(await import('xlsx')).default;
 try{
  openStockImport(page);const mode=doc.getElementById('importMode');mode.value='stock-serials';mode.dispatchEvent(new window.Event('change'));await until(()=>doc.querySelector('#serialMap-equipment option[value="serial-eq"]'));assert.equal(doc.getElementById('serialImportPanel').hidden,false);assert.equal(doc.getElementById('stockImportPanel').hidden,true);assert.equal(doc.getElementById('pipedriveImportPanel').hidden,true);
  window.XLSX=X;const workbook=X.utils.book_new();X.utils.book_append_sheet(workbook,X.utils.aoa_to_sheet([['TABELA SERIAL NUMBER'],['ITEM','S/N (EQUIPAMENTO)','LACRE','S/N BATERIA','S/N CARREGADOR'],[1,'000EQ1','LC1','000BAT1','000CHG1'],[2,'000EQ2','LC2','','000CHG2'],[3,'','','000BAT2','']]),'Serial');const bytes=X.write(workbook,{type:'array',bookType:'xlsx'});Object.defineProperty(doc.getElementById('serialImportFile'),'files',{configurable:true,value:[{name:'Kits.xlsx',size:bytes.byteLength,arrayBuffer:async()=>new Uint8Array(bytes).buffer}]});for(const [kind,id] of [['equipment','serial-eq'],['battery','serial-bat'],['charger','serial-chg']])doc.getElementById('serialMap-'+kind).value=id;
  doc.getElementById('serialImportForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await until(()=>doc.getElementById('serialImportStatus').textContent.includes('Prévia pronta')).catch(e=>{throw new Error(e.message+'; '+doc.getElementById('serialImportStatus').textContent+'; '+page.errors.join('; '))});assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_serial_units').get().n,0);assert.match(doc.getElementById('serialImportPreview').textContent,/000EQ1/);assert.match(doc.getElementById('serialImportPreview').textContent,/Sobressalente/);
  doc.getElementById('serialImportApply').click();assert.match(doc.getElementById('serialImportStatus').textContent,/Marque/);doc.getElementById('serialImportConfirmed').checked=true;doc.getElementById('serialImportApply').click();await until(()=>doc.getElementById('serialImportStatus').textContent.includes('concluída'));assert.equal(env.sqlite.prepare('SELECT SUM(balance) n FROM inventory_items').get().n,6);
  doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="serials"]').click();await until(()=>doc.querySelector('[data-serial-refill]'));assert.match(doc.getElementById('serialStockTable').textContent,/Pendente Bateria/);assert.match(doc.getElementById('serialStockTable').textContent,/000EQ2/);assert.match(doc.getElementById('serialStockTable').textContent,/000EQ1/);const refill=doc.querySelector('[data-serial-refill]');refill.elements.accessoryId.selectedIndex=1;refill.querySelector('button').click();await until(()=>env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_serial_shortages WHERE active_key IS NOT NULL').get().n===0);await until(()=>!doc.querySelector('[data-serial-refill]'));assert.match(doc.getElementById('serialStockTable').textContent,/000EQ2/);assert.equal(env.sqlite.prepare('SELECT SUM(balance) n FROM inventory_items').get().n,6);
  doc.querySelector('[data-serial-history]').click();await until(()=>doc.getElementById('serialStockHistory')?.textContent.includes('Histórico de'));assert.match(doc.getElementById('serialStockHistory').textContent,/Kits.xlsx/);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Dispatch UI requires explicit kit-break consent and resets it when quantities or serials change',async()=>{
 const env=environment();for(const [id,kind] of [['eq-ui','equipment'],['bat-ui','accessory'],['chg-ui','accessory']])env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES (?,?,?,?,?)').run(id,id,id,kind,'2026-10-17');const receipt={filename:'Seriais.xlsx',date:'2026-10-17',mode:'entry',mapping:{equipment:'eq-ui',battery:'bat-ui',charger:'chg-ui'},rows:[{equipment:'EQ-UI',seal:'L-UI',battery:'B-UI',charger:'C-UI'}]};
 const call=async(path,data)=>worker.fetch(request('/api/inventory/serial-stock'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}),env);const p=await (await call('/receipts/preview',receipt)).json();assert.equal((await call('/receipts/apply',{...receipt,previewId:p.id,confirmed:true})).status,200);
 const page=await createPage(env),{window,doc}=page;
 try{
	  const target=doc.createElement('div');target.id='dispatchStockSelection';doc.body.append(target);await window.BorealInventory.prepareDispatch({id:'serial-demo',workflow:{shipping:{stockLines:[{itemId:'bat-ui',quantity:1}]}},items:[]});assert.equal(doc.querySelector('[data-serial-open]').classList.contains('inv-secondary-action'),true);assert.equal(doc.querySelector('[data-serial-sheet-overlay]').hidden,true);assert.throws(()=>window.BorealSerialStock.readDispatch(),/Confira a tabela/);assert.equal(doc.querySelector('[data-serial-sheet-overlay]').hidden,false);
  doc.querySelector('[data-serial-preview]').click();await until(()=>doc.getElementById('serialKitBreakConsent'));assert.equal(doc.getElementById('serialKitBreakConsent').checked,false);assert.match(target.textContent,/EQ-UI/);assert.throws(()=>window.BorealSerialStock.readDispatch(),/Estoque de acessórios avulsos insuficiente/);doc.getElementById('serialKitBreakConsent').checked=true;assert.equal(window.BorealSerialStock.readDispatch().allowKitBreak,true);
  const quantity=doc.querySelector('#dispatchStockLines input');quantity.value='2';quantity.dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(doc.getElementById('serialKitBreakConsent'),null);assert.throws(()=>window.BorealSerialStock.readDispatch(),/Confira a tabela/);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Pipedrive activity list Excel is recognized, mapped and previewed without renaming the worksheet',async()=>{
 const env=environment(),profileId='22222222-2222-4222-8222-222222222222',now='2026-10-20T12:00:00.000Z';
 env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run(profileId,'raw-client|MG','Cliente exportado','MG','raw-client-route',now);
 env.sqlite.prepare('INSERT INTO client_profiles (id,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?)').run(profileId,JSON.stringify({legalName:'Cliente exportado',state:'MG',segment:'Varejo',commercial:{},financial:{},delivery:{}}),'fixture','fixture',now,now);
 const page=await createPage(env),{window,doc}=page,X=(await import('xlsx')).default;
 try{
  doc.querySelector('[data-view="settings"]').click();doc.querySelector('[data-settings-tab="imports"]').click();window.XLSX=X;
  const workbook=X.utils.book_new();X.utils.book_append_sheet(workbook,X.utils.aoa_to_sheet([['ID','Assunto','Tipo','Concluído','Organização','ID da organização','Negócio','Data de vencimento','Horário de vencimento','Nota','Atribuído a usuário'],['RAW-1','Ligar para Compras','Chamada','Para fazer','Cliente exportado','CLI-RAW','Projeto 2026','2026-10-20','09:30','<div>Histórico original</div>','Danielle'],['RAW-2','Enviar proposta','Tarefa','Concluído','Cliente exportado','CLI-RAW','Projeto 2026','2026-10-19','','Proposta enviada','Danielle']]),'activity list');const bytes=X.write(workbook,{type:'array',bookType:'xlsx'});
  Object.defineProperty(doc.getElementById('importFile'),'files',{configurable:true,value:[{name:'Atividade pendentes.xlsx',size:bytes.byteLength,arrayBuffer:async()=>new Uint8Array(bytes).buffer}]});doc.getElementById('importFile').dispatchEvent(new window.Event('change'));await until(()=>doc.getElementById('importStatus').textContent.includes('linhas lidas'));assert.match(doc.getElementById('importStatus').textContent,/Exportação de atividades do Pipedrive reconhecida/);assert.equal(doc.querySelector('#importMappings select').value,'Danielle');
  doc.getElementById('importPreview').click();await until(()=>doc.querySelector('#importResults tbody tr'));assert.equal(doc.querySelectorAll('#importResults tbody tr').length,2);assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM import_records WHERE kind='Atividades'").get().n,0);
  doc.getElementById('importApply').click();await until(()=>doc.getElementById('importStatus').textContent.includes('Importação concluída'));const imported=env.sqlite.prepare("SELECT payload FROM import_records WHERE kind='Atividades' ORDER BY source_key").all().map(r=>JSON.parse(r.payload));assert.equal(imported.length,2);assert.equal(imported[0].row.concluida,'NÃO');assert.equal(imported[1].row.concluida,'SIM');assert.equal(imported[0].row.nota,'<div>Histórico original</div>');assert.equal(imported[0].row.data_vencimento,'2026-10-20');
  doc.getElementById('importFile').dispatchEvent(new window.Event('change'));await until(()=>doc.getElementById('importStatus').textContent.includes('linhas lidas'));doc.getElementById('importPreview').click();await until(()=>doc.getElementById('importStatus').textContent.includes('Prévia concluída'));assert.equal(doc.getElementById('importApply').disabled,true);assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM import_records WHERE kind='Atividades'").get().n,2);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('CRM reset discards stale device activity caches and exposes protected recovery to the administrator',async()=>{
 const env=environment(),user='11111111-1111-4111-8111-111111111111';
 env.sqlite.prepare("INSERT INTO user_activities (user_id,payload,revision,updated_at,cache_key) VALUES (?,?,3,'2026-10-20','previous-key')").run(user,JSON.stringify([{id:123,subject:'Atividade anterior',client:'Cliente anterior',priority:'Normal',owner:'Danielle'}]));
 const {resetCrm}=await import('../server/crm-reset.mjs');await resetCrm(env,'fixture');const stale=[{id:456,subject:'Atividade do computador antigo',client:'Cliente antigo',priority:'Normal',owner:'Danielle'}];
 const page=await createPage(env,{'boreal-activities-v1':JSON.stringify(stale)},'fixture-admin-session','boreal-reset.test'),{doc,window}=page;
 try{
  doc.querySelector('[data-view="activities"]').click();assert.doesNotMatch(doc.getElementById('taskRows').textContent,/Atividade anterior|computador antigo/);assert.equal(window.localStorage.getItem('boreal-activities-v1'),null);await window.BorealFlushActivities();assert.equal(env.sqlite.prepare('SELECT payload FROM user_activities WHERE user_id=?').get(user).payload,'[]');
  doc.querySelector('[data-view="settings"]').click();doc.querySelector('[data-settings-tab="imports"]').click();await until(()=>doc.getElementById('crmRestoreApply'));assert.equal(doc.getElementById('crmRecoveryPanel').hidden,false);doc.getElementById('crmRestoreApply').click();assert.match(doc.getElementById('crmRestoreStatus').textContent,/Marque a confirmação/);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Client activity import previews pre-registrations, creates inactive consultants and opens completion inside an activity',async()=>{
 const env=environment();const {resetCrm}=await import('../server/crm-reset.mjs');await resetCrm(env,'fixture');const page=await createPage(env),{window,doc}=page,X=(await import('xlsx')).default;
 try{
  doc.querySelector('[data-view="settings"]').click();doc.querySelector('[data-settings-tab="imports"]').click();window.XLSX=X;const wb=X.utils.book_new();X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet([['ID','Assunto','Cliente','Organização','Concluído','Data de vencimento','Nota','Pessoa de contato','Atribuído a usuário'],['501','Ligar para Compras','Cliente escolhido','Não usar organização','Para fazer','2026-10-22 14:30:00','Histórico pendente','Compras','Danielle'],['502','Proposta enviada','Cliente escolhido','Outra organização','Concluído','2026-10-20','Histórico concluído','Financeiro','Leônidas']]),'activity list');const bytes=X.write(wb,{type:'array',bookType:'xlsx'});Object.defineProperty(doc.getElementById('importFile'),'files',{configurable:true,value:[{name:'Atualizada.xlsx',size:bytes.byteLength,arrayBuffer:async()=>new Uint8Array(bytes).buffer}]});doc.getElementById('importFile').dispatchEvent(new window.Event('change'));await until(()=>doc.getElementById('importStatus').textContent.includes('linhas lidas'));
  assert.match(doc.getElementById('importMappings').textContent,/Criar como consultor inativo/);doc.getElementById('importPreview').click();await until(()=>doc.getElementById('importStatus').textContent.includes('Prévia concluída')).catch(e=>{throw new Error(e.message+'; '+doc.getElementById('importStatus').textContent)});assert.match(doc.getElementById('importResults').textContent,/1 pré-cadastros novos/);assert.match(doc.getElementById('importResults').textContent,/1 atividades concluídas/);assert.match(doc.getElementById('importResults').textContent,/Leônidas/);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM client_profiles').get().n,0);
  doc.getElementById('importApply').click();await until(()=>doc.getElementById('importStatus').textContent.includes('Importação concluída'));assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM client_profiles').get().n,1);const inactive=env.sqlite.prepare("SELECT active FROM app_users WHERE consultant_name='Leônidas'").get();assert.equal(inactive.active,0);await until(()=>[...doc.getElementById('activityOwnerFilter').options].some(o=>o.value==='Leônidas'));doc.querySelector('[data-view="activities"]').click();doc.getElementById('activityOwnerFilter').value='Todos os responsáveis';doc.getElementById('activityOwnerFilter').dispatchEvent(new window.Event('change'));assert.ok([...doc.getElementById('activityOwnerFilter').options].some(o=>o.value==='Leônidas'));
  const id=env.sqlite.prepare("SELECT id FROM import_records WHERE kind='Atividades' AND source_key='501'").get().id;window.openActivityDetail(8000000000000+id);await until(()=>doc.getElementById('clientPreRegistrationBadge').textContent==='Cadastro a completar');assert.equal(doc.getElementById('clientPreRegistrationName').textContent,'Cliente escolhido');assert.equal(doc.getElementById('clientPreRegistrationForm').elements.namedItem('commercial.name'),null);doc.getElementById('completeClientRegistration').click();await until(()=>doc.getElementById('clientProfileModal').hidden===false);assert.equal(doc.getElementById('clientProfileForm').elements.legalName.value,'Cliente escolhido');assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Stock entry correction opens with existing values, saves balances and displays its audit history',async()=>{
 const env=environment();env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES ('edit-stock','EDIT','Bateria para corrigir','accessory','2026-10-21')").run();env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('edit-entry','edit-stock',10,'2026-10-20','entry',NULL,'{\"reference\":\"NF original\"}','Original',1,'fixture','2026-10-21')").run();
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();await window.BorealInventory.refresh();window.BorealInventory.openSection('movements');await until(()=>doc.querySelector('[data-correct-entry]'));doc.querySelector('[data-correct-entry]').click();await until(()=>doc.getElementById('inventoryCorrectionForm'));let form=doc.getElementById('inventoryCorrectionForm');assert.equal(form.elements.quantity.value,'10');assert.equal(form.elements.reference.value,'NF original');form.elements.quantity.value='7';form.elements.reference.value='NF conferida';form.elements.reason.value='Corrigida quantidade digitada';form.requestSubmit();await until(()=>!doc.getElementById('inventoryCorrectionOverlay'));assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='edit-stock'").get().balance,7);
  await until(()=>doc.querySelector('#inventoryMovements .inv-number')?.textContent.startsWith('+7'));doc.querySelector('[data-correct-entry]').click();await until(()=>doc.getElementById('inventoryCorrectionForm'));form=doc.getElementById('inventoryCorrectionForm');assert.equal(form.elements.quantity.value,'7');assert.match(doc.querySelector('.inv-correction-history').textContent,/Corrigida quantidade digitada/);assert.match(doc.querySelector('.inv-correction-history').textContent,/10 × Bateria/);assert.match(doc.querySelector('.inv-correction-history').textContent,/7 × Bateria/);doc.querySelector('[data-close-correction]').click();assert.equal(doc.getElementById('inventoryCorrectionOverlay'),null);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Stock dashboard filters update all cards, item rows and kits together and persist across inventory refresh',async()=>{
 const env=environment(),records=[['eu','XM7-40','equipment','used',232,'Bixolon'],['en','XM7-40','equipment','new',11,'Bixolon'],['bu','Bateria XM7-40','accessory','used',281,'Bixolon'],['bn','Bateria XM7-40','accessory','new',334,'Bixolon'],['cu','Carregador XM7-40','accessory','used',65,'Bixolon'],['cn','Carregador XM7-40','accessory','new',80,'Bixolon'],['pu','Capa XM7-40','accessory','used',4,'Bixolon'],['zb','Bateria XM7-40','accessory','used',99,'Zebra']];
 for(const [id,name,kind,condition,balance,manufacturer]of records)env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,kind,condition,balance,manufacturer,created_at) VALUES (?,?,?,?,?,?,?,?)').run(id,id,name,kind,condition,balance,manufacturer,'2026-10-21');env.sqlite.prepare('INSERT INTO inventory_kits VALUES (?,?,?,?)').run('dashboard-kit','XM7-40 Usada',JSON.stringify(['eu','bu','cu'].map(itemId=>({itemId,quantity:1}))),'2026-10-21');
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();await window.BorealInventory.refresh();window.BorealInventory.openSection('dashboard');
  const choose=(id,value)=>{const select=doc.getElementById(id);select.value=value;select.dispatchEvent(new window.Event('change'));},count=category=>doc.querySelector(`[data-stock-category="${category}"] strong`).textContent,rows=()=>[...doc.querySelectorAll('[data-balance-item]')].map(r=>r.dataset.balanceItem).sort();
  const model=[...doc.getElementById('inventoryModel').options].find(o=>o.textContent==='XM7-40').value;assert.equal([...doc.getElementById('inventoryModel').options].filter(o=>o.textContent==='XM7-40').length,1);
  choose('inventoryModel',model);choose('inventoryCondition','used');choose('inventoryManufacturer','bixolon');assert.equal(count('equipment'),'232');assert.equal(count('battery'),'281');assert.equal(count('charger'),'65');assert.equal(count('cover'),'4');assert.deepEqual(rows(),['bu','cu','eu','pu']);assert.match(doc.getElementById('inventoryDashboardResult').textContent,/Kits completos65/);
  choose('inventoryCondition','new');assert.equal(count('equipment'),'11');assert.equal(count('battery'),'334');assert.equal(count('charger'),'80');assert.equal(count('cover'),'0');assert.deepEqual(rows(),['bn','cn','en']);assert.doesNotMatch(doc.getElementById('inventoryDashboardResult').textContent,/Kits completos65/);assert.equal(doc.getElementById('inventoryManufacturer').value,'bixolon');
  const battery=[...doc.getElementById('inventoryModel').options].find(o=>o.textContent==='Bateria XM7-40').value;choose('inventoryModel',battery);assert.equal(count('battery'),'334');assert.equal(doc.querySelectorAll('[data-stock-category]').length,1);choose('inventoryManufacturer','zebra');assert.equal(count('battery'),'0');assert.ok(doc.querySelector('#inventoryBalances .inv-empty'));choose('inventoryCondition','used');assert.equal(count('battery'),'99');assert.deepEqual(rows(),['zb']);
  await window.BorealInventory.refresh();assert.equal(doc.getElementById('inventoryModel').value,battery);assert.equal(doc.getElementById('inventoryCondition').value,'used');assert.equal(doc.getElementById('inventoryManufacturer').value,'zebra');assert.equal(count('battery'),'99');doc.getElementById('inventoryClearFilters').click();assert.equal(doc.getElementById('inventoryModel').value,'');assert.equal(doc.getElementById('inventoryCondition').value,'');assert.equal(doc.getElementById('inventoryManufacturer').value,'');assert.equal(rows().length,8);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('CT-48 dashboard headline counts five standalone CLEMAL covers identified only by CAP-CT48 SKU',async()=>{
 const env=environment(),records=[['ct','CT-48','URO-COL','equipment','UROVO'],['bat','BATERIA CT-48','HB50DT48','accessory','UROVO'],['chg','CARREGADOR CT-48','URO-CARG','accessory','UROVO'],['cap','CAPA PROTETORA','CAP-CT48','accessory','CLEMAL'],['wrong','CAPA PROTETORA','CAP-CT480','accessory','CLEMAL']];
 for(const [id,name,sku,kind,maker]of records){env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,manufacturer,kind,condition,location,balance,minimum,created_at) VALUES (?,?,?,?,?,'new',?,0,0,'2026-11-03')").run(id,sku,name,maker,kind,['cap','wrong'].includes(id)?'Aurora':'Boreal');env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,5,'2026-11-03','entry','{}','Capas já estavam em estoque.',1,'fixture','2026-11-03')").run('entry:'+id,id);}
 const page=await createPage(env),{doc,window}=page;try{
  doc.querySelector('[data-view="stock"]').click();await window.BorealInventory.refresh();window.BorealInventory.openSection('dashboard');const model=doc.getElementById('inventoryModel');model.value=[...model.options].find(o=>o.textContent==='CT-48').value;model.dispatchEvent(new window.Event('change'));
  assert.equal(doc.querySelector('[data-stock-category="cover"] strong').textContent,'5');assert.match(doc.querySelector('[data-stock-category="cover"] small').textContent,/Saldo dos itens filtrados/);assert.deepEqual([...doc.querySelectorAll('[data-balance-item]')].map(r=>r.dataset.balanceItem).sort(),['bat','cap','chg','ct']);assert.match(doc.querySelector('[data-balance-item="cap"]').textContent,/AuroraCLEMALCAP-CT48/);assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='cap'").get().balance,5);
  await window.BorealInventory.refresh();assert.equal(doc.querySelector('[data-stock-category="cover"] strong').textContent,'5');assert.equal(doc.getElementById('inventoryLocation').value,'all');for(const [location,covers,equipment]of [['Boreal','0','5'],['Aurora','5','0'],['all','5','5']]){const select=doc.getElementById('inventoryLocation');select.value=location;select.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelector('[data-stock-category="cover"] strong').textContent,covers);assert.equal(doc.querySelector('[data-stock-category="equipment"] strong').textContent,equipment);}assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Order cancellation from Stock, Maintenance and Dispatch keeps shared cancelled tabs, reason and read-only history',async()=>{
 for(const [area,stage]of [['stock','awaiting_setup'],['maintenance','maintenance_in_progress'],['dispatch','dispatch_preparing']]){
  const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Projeto cancelar XM7-40',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',complement:'',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',brand:'Bixolon',description:'XM7-40',quantity:1}],notes:'Histórico original'};
  const initial=await worker.fetch(request('/api/client-orders?client=Cliente%20Cancelar&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(initial.status,201);env.sqlite.prepare('UPDATE client_orders SET status=? WHERE id=?').run(stage,id);
  const page=await createPage(env),{doc,window}=page;
  try{
   doc.querySelector(`[data-view="${area}"]`).click();await window.BorealOrderFlow.refresh();if(area==='stock')window.BorealInventory.openSection('orders');doc.querySelector(`#${area}Board [data-workflow-order="${id}"]`).click();assert.equal(doc.getElementById('workflowCancelOrder').hidden,false);doc.getElementById('workflowCancelOrder').click();assert.equal(doc.getElementById('workflowSubmit').textContent,'Confirmar cancelamento');const form=doc.getElementById('workflowForm');assert.equal(form.reportValidity(),false);form.elements.reason.value='Pedido duplicado <conferido>';form.elements.confirmed.checked=true;form.requestSubmit();await until(()=>doc.getElementById('workflowOverlay').hidden&&env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(id).status==='cancelled');assert.equal(doc.getElementById(area+'CancelledOrders').hidden,false);assert.equal(doc.querySelector(`#${area}Board [data-workflow-order="${id}"]`),null);
   for(const target of ['stock','maintenance','dispatch']){doc.querySelector(`[data-view="${target}"]`).click();await window.BorealOrderFlow.refresh();if(target==='stock')window.BorealInventory.openSection('cancelled');else doc.querySelector(`[data-order-area="${target}"][data-order-list="cancelled"]`).click();const panel=doc.getElementById(target+'CancelledOrders');assert.equal(panel.hidden,false);assert.equal(doc.getElementById(target+'Board').hidden,true);assert.match(panel.textContent,/Pedido duplicado <conferido>/);assert.match(panel.textContent,/Danielle de Faria Lopes/);assert.equal(panel.querySelector('conferido'),null);panel.querySelector('[data-workflow-order]').click();assert.equal(doc.getElementById('workflowSubmit').hidden,true);assert.equal(doc.getElementById('workflowCancelOrder').hidden,true);assert.match(doc.getElementById('workflowBody').textContent,/Cancelado/);doc.getElementById('workflowClose').click();}
   const filter=doc.querySelector('[data-cancelled-search="dispatch"]');filter.value='inexistente';filter.dispatchEvent(new window.Event('input'));assert.equal(doc.querySelector('#dispatchCancelledOrders [data-workflow-order]'),null);filter.value='Projeto cancelar';filter.dispatchEvent(new window.Event('input'));assert.ok(doc.querySelector('#dispatchCancelledOrders [data-workflow-order]'));
   const data=await (await worker.fetch(request('/api/client-orders?client=Cliente%20Cancelar&state=MG'),env)).json();const html=window.BorealOrders.events(data.orders)[0].html;assert.match(html,/Cancelado/);assert.match(html,/Ver pedido cancelado/);assert.doesNotMatch(html,/Pendente no Estoque/);assert.deepEqual(page.errors,[]);
  }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
 }
});
test('Account consultant remains separate from consultants on different customer projects and activity edits',async()=>{
 const {env,auth,baselineHash}=await noteFixture(),client=env.sqlite.prepare("SELECT id,payload FROM client_profiles WHERE json_extract(payload,'$.legalName')='Cebi'").get();
 env.sqlite.prepare("UPDATE client_profiles SET payload=json_set(payload,'$.consultant','Responsável da conta') WHERE id=?").run(client.id);
 const now='2026-10-26',uid='99999999-9999-4999-8999-999999999999';env.sqlite.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,'Nicholas','commercial','Nicholas','fixture',0,1,'fixture',?,?)").run(uid,'nicholas@example.test',now,now);
 await seedContactActivities(env,{format:'client-activities-v1',sourceHash:baselineHash,rows:[{kind:'Atividades',row:{importar:'SIM',atividade_id:'9999',cliente_nome:'Cebi',assunto:'Projeto Nicholas',negocio_titulo:'Projeto Nicholas',concluida:'NÃO',responsavel_original:'Nicholas',pre_cadastro:true}}]},auth);
 const page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{
  let records=JSON.parse(window.eval('JSON.stringify(activityRecords)')),selected=records.find(r=>r.client==='Cebi'&&r.owner==='Danielle'),other=records.find(r=>r.client==='Cebi'&&r.owner==='Nicholas');assert.ok(selected);assert.ok(other);
  window.openActivityDetail(selected.id);assert.equal(doc.getElementById('detailOwnerName').textContent,'Responsável da conta');assert.match(doc.querySelector('[data-focus-id="'+selected.id+'"] small').textContent,/Responsável pela atividade: Danielle/);
  doc.getElementById('changeDetailOwner').click();doc.getElementById('detailOwnerSelect').value='Nicholas';doc.getElementById('saveDetailOwner').click();await until(()=>doc.getElementById('detailOwnerName').textContent==='Nicholas'&&!doc.getElementById('saveDetailOwner').disabled);records=JSON.parse(window.eval('JSON.stringify(activityRecords)'));assert.equal(records.find(r=>r.id===selected.id).owner,'Danielle');assert.equal(records.find(r=>r.id===other.id).owner,'Nicholas');
  doc.getElementById('editSelectedClientProject').click();assert.equal(doc.getElementById('activityOwner').value,'Danielle');doc.getElementById('activityOwner').value='Nicholas';doc.querySelector('#activityEditorForm [type="submit"]').click();await window.BorealFlushActivities();await until(()=>JSON.parse(env.sqlite.prepare('SELECT payload FROM import_records WHERE id=?').get(selected.importRecordId).payload).owner==='Nicholas');
  assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_profiles WHERE id=?').get(client.id).payload).consultant,'Nicholas');assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM import_records WHERE id=?').get(other.importRecordId).payload).owner,'Nicholas');assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});
test('My activities includes imported and delegated work on another consultants account and persists completion after reload',async()=>{
 const {env}=await noteFixture(),uid='88888888-8888-4888-8888-888888888888',token='assigned-mural';env.sqlite.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,'Consultor A','commercial','Consultor A','fixture',0,1,'fixture','date','date')").run(uid,'consultora@example.test');env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),uid,Date.now()+60000);
 const client=env.sqlite.prepare("SELECT id FROM client_profiles WHERE json_extract(payload,'$.legalName')='Cebi'").get();env.sqlite.prepare("UPDATE client_profiles SET payload=json_set(payload,'$.consultant','Outro consultor') WHERE id=?").run(client.id);env.sqlite.prepare("UPDATE import_records SET payload=json_set(payload,'$.owner','Consultor A') WHERE client_id=? AND kind='Atividades'").run(client.id);
 const local={id:5678,subject:'Delegada para mim',client:'Cebi',clientProfileId:client.id,state:'',project:'Projeto delegado',projectExplicit:true,owner:'Consultor A',priority:'Normal',date:'2026-10-26',time:'09:00',endTime:'09:30',type:'Tarefa',completed:false,description:'Observação da tarefa',notes:[]};
 const response=await worker.fetch(request('/api/activities',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:0,records:[local]})}),env);assert.equal(response.status,200);
 for(let pass=0;pass<2;pass++){
  const page=await createPage(env,{},token,'boreal.example'),{doc,window}=page;
  try{
   doc.querySelector('[data-view="activities"]').click();doc.getElementById('myActivitiesButton').click();await until(()=>!doc.getElementById('myActivitiesButton').disabled);assert.equal(doc.getElementById('activityOwnerFilter').value,'Consultor A');let rows=[...doc.querySelectorAll('#taskRows .activity-table-row')];assert.equal(rows.length,pass?1:2);assert.ok(rows.every(r=>r.textContent.includes('Consultor A')));assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_profiles WHERE id=?').get(client.id).payload).consultant,'Outro consultor');
   if(!pass){const row=rows.find(r=>r.textContent.includes('Delegada para mim'));assert.ok(row);row.querySelector('[data-open-activity]').click();assert.equal(doc.getElementById('detailOwnerName').textContent,'Outro consultor');doc.querySelector('[data-complete-focus="'+row.dataset.activityId+'"]').click();await window.BorealFlushActivities();assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM user_activities WHERE user_id=?').get('11111111-1111-4111-8111-111111111111').payload)[0].completed,true);doc.getElementById('cancelActivityEditor').click();}
   else{doc.querySelector('[data-activity-date="Concluído"]').click();assert.match(doc.getElementById('taskRows').textContent,/Delegada para mim/);assert.equal(doc.querySelectorAll('#taskRows .activity-table-row').length,1);}
   assert.deepEqual(page.errors,[]);
  }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
 }
});
test('Sanepan saved address colors Porto Alegre do Norte and Zebra in-use filter without claiming a Boreal sale',async()=>{
 const env=environment(),id='sanepan-map',profile={legalName:'Sanepan -Saneamento de Porto Alegre do Norte',state:'MT',hasBought:'yes',borealCustomer:'yes',equipment:'ZQ-521',software:'Interativa',delivery:{city:'Porto Alegre do Norte',state:'MT'},commercial:{}};
 env.sqlite.prepare('INSERT INTO history_clients VALUES (?,?,?,?,?,?)').run(id,'sanepan|mt',profile.legalName,'MT','route-sanepan','date');env.sqlite.prepare('INSERT INTO client_profiles (id,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?)').run(id,JSON.stringify(profile),'fixture','fixture','date','date');
 const page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{
  doc.querySelector('[data-view="market-analysis"]').click();await until(()=>doc.querySelector('#marketMap [data-uf="MT"].market-covered'));const state=doc.getElementById('marketState');state.value='MT';state.dispatchEvent(new window.Event('change'));await until(()=>doc.querySelector('#marketMap [data-city="Porto Alegre do Norte"].market-covered'));
  const brand=doc.getElementById('marketBrand');brand.value='zebra';brand.dispatchEvent(new window.Event('change'));const city=doc.querySelector('#marketMap [data-city="Porto Alegre do Norte"]');assert.equal(city.classList.contains('market-brand-zebra'),true);city.dispatchEvent(new window.Event('click'));assert.match(doc.getElementById('marketDetail').textContent,/Sanepan/);assert.match(doc.getElementById('marketDetail').textContent,/Zebra · ZQ-521/);assert.match(doc.getElementById('marketDetail').textContent,/Equipamento em uso informado no cadastro/);assert.match(doc.getElementById('marketDetail').textContent,/Interativa/);
  const source=doc.getElementById('marketEquipmentSource');source.value='sold';source.dispatchEvent(new window.Event('change'));assert.equal(city.classList.contains('market-brand-zebra'),false);assert.equal(doc.getElementById('marketCoveredCount').textContent,'0');source.value='in-use';source.dispatchEvent(new window.Event('change'));assert.equal(city.classList.contains('market-brand-zebra'),true);assert.equal(doc.getElementById('marketCoveredCount').textContent,'1');assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Serial table is inside item and closed-kit forms and kit submission records the whole composition',async()=>{
 const env=environment();for(const [id,kind,name] of [['eq-manual','equipment','Impressora XM7-40'],['bat-manual','accessory','Bateria XM7-40'],['chg-manual','accessory','Fonte XM7-40'],['case-manual','accessory','Capa XM7-40']])env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,manufacturer,kind,condition,created_at) VALUES (?,?,?,?,?,?,?)').run(id,id,name,'Bixolon',kind,'new','2026-10-27');
 env.sqlite.prepare('INSERT INTO inventory_kits VALUES (?,?,?,?)').run('kit-manual','Kit XM7-40',JSON.stringify(['eq-manual','bat-manual','chg-manual','case-manual'].map(itemId=>({itemId,quantity:1}))),'date');
 const page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="entry"]').click();await until(()=>doc.getElementById('inventoryKitEntry')?.elements.kitId.querySelector('[value="kit-manual"]'));
  assert.equal(doc.getElementById('manualSerialOpen'),null);assert.ok(doc.querySelector('#inventoryEntry [data-entry-serial-open]'));const form=doc.getElementById('inventoryKitEntry');form.elements.location.value='Boreal';form.elements.kitId.value='kit-manual';form.elements.condition.value='new';form.elements.quantity.value='2';form.elements.reference.value='NF 88';form.querySelector('[data-entry-serial-open]').click();assert.equal(form.querySelectorAll('[data-entry-serial-rows] tr').length,2);assert.equal(form.querySelector('[data-entry-col="seal"]'),null);assert.doesNotMatch(form.querySelector('[data-entry-serial-overlay] thead').textContent,/LACRE/);
  const first=form.querySelector('[data-entry-row="0"][data-entry-col="equipment"]'),event=new window.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{getData:()=> 'EQ01\tBAT01\tFON01\nEQ02\tBAT02\tFON02\n'}});first.dispatchEvent(event);assert.equal(form.querySelector('[data-entry-row="1"][data-entry-col="charger"]').value,'FON02');form.querySelector('[data-entry-serial-check]').click();await until(()=>form.querySelector('[data-entry-serial-feedback]').textContent.includes('Seriais conferidos'));assert.equal(env.sqlite.prepare('SELECT count(*) n FROM inventory_movements').get().n,0);form.querySelector('[type="submit"]').click();await until(()=>env.sqlite.prepare('SELECT count(*) n FROM inventory_serial_units').get().n===6);assert.equal(env.sqlite.prepare('SELECT SUM(balance) n FROM inventory_items').get().n,8);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM inventory_movements').get().n,4);assert.equal(env.sqlite.prepare("SELECT seal FROM inventory_serial_units WHERE serial='EQ01'").get().seal,null);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Item entry requires rechecking serials after quantity changes and saves them with the entry',async()=>{
 const env=environment();env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,manufacturer,kind,condition,created_at) VALUES (?,?,?,?,?,?,?)').run('bat-one','BAT-ONE','Bateria XM7-40','Bixolon','accessory','new','date');const page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="entry"]').click();await until(()=>doc.getElementById('inventoryEntry')?.elements.itemId.querySelector('[value="bat-one"]'));const form=doc.getElementById('inventoryEntry');form.elements.location.value='Boreal';form.elements.itemId.value='bat-one';form.elements.quantity.value='1';form.elements.reference.value='NF 99';form.querySelector('[data-entry-serial-open]').click();form.querySelector('[data-entry-col="battery"]').value='BAT-001';form.querySelector('[data-entry-serial-check]').click();await until(()=>form.querySelector('[data-entry-serial-feedback]').textContent.includes('Seriais conferidos'));
 form.elements.quantity.value='2';form.elements.quantity.dispatchEvent(new window.Event('input',{bubbles:true}));form.querySelector('[type="submit"]').click();assert.equal(env.sqlite.prepare('SELECT count(*) n FROM inventory_movements').get().n,0);assert.match(form.querySelector('[data-entry-serial-feedback]').textContent,/Confira a tabela/);
 form.querySelector('[data-entry-serial-open]').click();assert.equal(form.querySelectorAll('[data-entry-serial-rows] tr').length,2);form.querySelector('[data-entry-row="1"][data-entry-col="battery"]').value='BAT-002';form.querySelector('[data-entry-serial-check]').click();await until(()=>form.querySelector('[data-entry-serial-feedback]').textContent.includes('Seriais conferidos'));form.querySelector('[type="submit"]').click();await until(()=>env.sqlite.prepare('SELECT count(*) n FROM inventory_serial_units').get().n===2);assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='bat-one'").get().balance,2);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM inventory_movements').get().n,1);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Closed-kit entry accepts 1,000 units and pastes a serial column at full length',async()=>{
 const env=environment();env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,manufacturer,kind,condition,created_at) VALUES (?,?,?,?,?,?,?)').run('eq300','XM740','Impressora XM7-40','Bixolon','equipment','new','date');env.sqlite.prepare('INSERT INTO inventory_kits VALUES (?,?,?,?)').run('kit300','XM7-40 Novo',JSON.stringify([{itemId:'eq300',quantity:1}]),'date');const page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="entry"]').click();await until(()=>doc.getElementById('inventoryKitEntry')?.elements.kitId.querySelector('[value="kit300"]'));const form=doc.getElementById('inventoryKitEntry');form.elements.location.value='Boreal';form.elements.kitId.value='kit300';form.elements.condition.value='new';form.elements.quantity.value='1000';form.elements.reference.value='NF 300';form.querySelector('[data-entry-serial-open]').click();assert.equal(form.querySelectorAll('[data-entry-serial-rows] tr').length,1000);const event=new window.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{getData:()=>Array.from({length:1000},(_,i)=>`XM7-${i}`).join('\n')}});form.querySelector('[data-entry-row="0"][data-entry-col="equipment"]').dispatchEvent(event);assert.equal(form.querySelector('[data-entry-row="999"][data-entry-col="equipment"]').value,'XM7-999');form.querySelector('[data-entry-serial-check]').click();await until(()=>form.querySelector('[data-entry-serial-feedback]').textContent.includes('Seriais conferidos'));form.querySelector('[type="submit"]').click();await until(()=>env.sqlite.prepare('SELECT count(*) n FROM inventory_serial_units').get().n===1000);assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='eq300'").get().balance,1000);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});
test('Stock reserves items on forwarding and dashboard shows available and reserved quantities',async()=>{
 const env=environment();env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,created_at) VALUES ('reserve-ui','XM7','XM7-40','equipment',200,'2026-10-27')").run();const id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Reserva teste',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',complement:'',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7-40',quantity:150}],notes:''};const res=await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(res.status,201,await res.clone().text());const page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));doc.querySelector('#stockBoard [data-workflow-order]').click();await until(()=>doc.querySelector('#reservationLines select'));const form=doc.getElementById('workflowForm');form.elements.namedItem('orderRef').value='TEST-001';form.elements.namedItem('warrantyMonths').value='0';form.elements.namedItem('saleAt').value='2026-10-27';const yes=doc.querySelector('input[name="available"][value="yes"]');yes.checked=true;yes.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(doc.querySelector('#reservationLines select').value,'reserve-ui');assert.equal(doc.querySelector('#reservationLines input').value,'150');doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowOverlay').hidden);const stored=JSON.parse(env.sqlite.prepare('SELECT workflow FROM client_orders WHERE id=?').get(id).workflow);assert.equal(stored.stockReservation.lines[0].quantity,150);doc.querySelector('[data-inv-tab="dashboard"]').click();await until(()=>doc.querySelector('[data-balance-item="reserve-ui"]')?.textContent.includes('150'));const row=doc.querySelector('[data-balance-item="reserve-ui"]');assert.match(row.textContent,/50/);assert.match(row.textContent,/150/);assert.match(row.textContent,/200/);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}
});
test('Legacy dispatch lets the user confirm a reservation while saving the preparation',async()=>{const env=environment();env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,created_at) VALUES ('old-ui','BATT','Bateria','accessory',20,'2026-10-20')").run();const id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Pedido anterior',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',complement:'',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'accessory',description:'Bateria',quantity:3}],notes:''};let r=await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(r.status,201);env.sqlite.prepare("UPDATE client_orders SET status='dispatch_preparing',created_at='2026-10-26T10:00:00.000Z',workflow=? WHERE id=?").run(JSON.stringify({warrantyMonths:0,saleAt:'2026-10-20',events:[]}),id);const page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="dispatch"]').click();await until(()=>doc.querySelector('#dispatchBoard [data-workflow-order]'));doc.querySelector('#dispatchBoard [data-workflow-order]').click();await until(()=>doc.querySelector('#dispatchStockLines select'));const f=doc.getElementById('workflowForm');assert.match(doc.getElementById('workflowFields').textContent,/Pedido anterior à reserva/);f.elements.namedItem('legacyReservationConfirmed').checked=true;f.elements.namedItem('documentType').value='declaration';f.elements.namedItem('documentType').dispatchEvent(new window.Event('change',{bubbles:true}));f.elements.namedItem('carrier').value='Interna';f.elements.namedItem('carrier').dispatchEvent(new window.Event('change',{bubbles:true}));f.elements.namedItem('volumeCount').value='1';doc.querySelector('input[name="serialChecked"][value="yes"]').checked=true;doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowOverlay').hidden);assert.equal(JSON.parse(env.sqlite.prepare('SELECT workflow FROM client_orders WHERE id=?').get(id).workflow).stockReservation.lines[0].quantity,3);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});
test('Correction of a shipped kit adds missing accessories from the movements screen',async()=>{const env=environment();for(const [id,kind,quantity] of [['p','equipment',1],['case','accessory',1],['battery','accessory',1],['charger','accessory',1]])env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,kind,balance,created_at) VALUES (?,?,?,?,?,?)').run(id,id,id,kind,quantity,'2026-10-27');const id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Kit',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',complement:'',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'Coletor',quantity:1}],notes:''};const res=await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(res.status,201);env.sqlite.prepare("UPDATE client_orders SET status='dispatched',order_ref='5946',workflow=? WHERE id=?").run(JSON.stringify({events:[],shipping:{stockLines:[]}}),id);for(const item of ['p','case'])env.sqlite.prepare("INSERT INTO inventory_movements VALUES (?,?,-1,'2026-10-27','dispatch',?,'{\"number\":\"5946\"}','',1,'fixture','2026-10-27')").run('out-'+item,item,id);const page=await createPage(env),{doc,window}=page;window.confirm=()=>true;try{doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('[data-inv-tab="movements"]'));doc.querySelector('[data-inv-tab="movements"]').click();await until(()=>doc.querySelector('[data-authorized-edit]'));const expand=doc.querySelector('[data-expand-movement]');assert.ok(expand);const subitem=doc.querySelector('[data-parent-movement]');assert.equal(subitem.hidden,true);expand.click();assert.equal(subitem.hidden,false);assert.match(subitem.textContent,/Acessório do equipamento acima/);expand.click();assert.equal(subitem.hidden,true);const menu=doc.querySelector('.inv-row-menu');assert.equal(menu.open,false);menu.querySelector('summary').click();await until(()=>menu.open);assert.deepEqual([...menu.querySelectorAll('button')].map(b=>b.textContent),['Corrigir saída']);doc.querySelector('[data-authorized-edit]').click();await until(()=>doc.querySelector('[data-correction-mode=accessories]'));assert.equal(doc.querySelector('.inv-correction-overlay h2').textContent,'Corrigir saída');doc.querySelector('[data-correction-mode=accessories]').click();await until(()=>doc.querySelector('#outboundCorrectionForm'));const form=doc.querySelector('#outboundCorrectionForm');form.querySelector('[data-item]').value='battery';form.elements.reason.value='Enviado no kit';form.elements.confirmed.checked=true;form.querySelector('[type="submit"]').click();await until(()=>!doc.querySelector('#outboundCorrectionOverlay'));assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='battery'").get().balance,0);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM inventory_movements WHERE order_id=?').get(id).n,3);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});
test('Goal dashboard counts only configured consultants in company and seller results',async()=>{const env=environment();env.sqlite.prepare('INSERT INTO goal_settings (year,payload,updated_by,updated_at) VALUES (2026,?,?,?)').run(JSON.stringify({year:2026,generalTarget:1000,superPercent:130,generalBonusPercent:100,superBonusPercent:200,annual:{Nicholas:500,Talita:500,'Felipe Henrique':0}}),'fixture','2026-10-28');for(const [name,value] of [['Nicholas',100],['Felipe Henrique',50],['Danielle',700]]){const id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Projeto '+name,consultant:name,value},movement:'Venda',orderValue:value,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',complement:'',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'accessory',description:'Item',quantity:1}],notes:''};const response=await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(response.status,201);}const page=await createPage(env),{doc}=page;try{await until(()=>doc.getElementById('goalDataStatus').textContent.includes('2 pedidos'));assert.match(doc.getElementById('goalRealized').textContent,/150/);assert.match(doc.getElementById('sellerGoals').textContent,/Nicholas/);assert.match(doc.getElementById('sellerGoals').textContent,/Felipe Henrique/);assert.doesNotMatch(doc.getElementById('sellerGoals').textContent,/Danielle/);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});
test('Rental order saves monthly price, term and warranty and shows warranty to stock',async()=>{const env=environment(),page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);const f=doc.getElementById('clientOrderForm');for(const [key,value] of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}))f.elements.namedItem(key).value=value;const movement=doc.getElementById('orderMovement');movement.value='Locação simples (CL100)';movement.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(doc.getElementById('rentalMonthsLabel').hidden,false);doc.getElementById('orderRentalMonths').value='24';doc.getElementById('orderRentalMonthly').value='3.900,00';doc.getElementById('orderRentalMonthly').dispatchEvent(new window.Event('input',{bubbles:true}));doc.getElementById('orderWarranty').value='36';doc.querySelector('.order-item.equipment [data-field="description"]').value='CT-48';doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden&&doc.querySelector('[data-open-order]'));const saved=JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload);assert.deepEqual(saved.rental,{months:24,unitMonthlyValue:3900,monthlyValue:3900});assert.equal(saved.warrantyMonths,36);assert.equal(saved.orderValue,93600);doc.querySelector('[data-open-order]').click();await until(()=>!doc.getElementById('orderFields').disabled);assert.equal(doc.getElementById('orderRentalMonths').value,'24');assert.match(doc.getElementById('orderRentalMonthly').value,/3\.900,00/);assert.equal(doc.getElementById('orderWarranty').value,'36');doc.getElementById('closeClientOrder').click();doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));doc.querySelector('#stockBoard [data-workflow-order]').click();assert.equal(doc.getElementById('workflowForm').elements.namedItem('warrantyMonths').value,'36');assert.match(doc.getElementById('workflowBody').textContent,/24 meses/);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});
test('Stock movement identifies Aurora and colors the corresponding order card',async()=>{const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Projeto Aurora',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'Modelo',quantity:1}],notes:''};const r=await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(r.status,201);env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,created_at) VALUES ('ui-company','ui-company','Modelo','equipment',2,'2026-10-28')").run();env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('ui-company-out','ui-company',-1,'2026-10-28','dispatch',?,'{}','',1,'fixture','2026-10-28')").run(id);const page=await createPage(env),{doc,window}=page;window.confirm=()=>true;try{doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('[data-inv-tab="movements"]'));doc.querySelector('[data-inv-tab="movements"]').click();await until(()=>doc.querySelector('[data-authorized-edit]'));doc.querySelector('[data-authorized-edit]').click();await until(()=>doc.querySelector('[data-correction-mode=company]'));doc.querySelector('[data-correction-mode=company]').click();await until(()=>doc.querySelector('form select[name=company]'));const form=doc.querySelector('form select[name=company]').form;form.elements.company.value='Aurora';form.elements.reason.value='Corrigir empresa do pedido';form.querySelector('[type=submit]').click();await until(()=>doc.querySelector('.inv-aurora-row'));assert.match(doc.querySelector('.inv-aurora-row').textContent,/Aurora/);await until(()=>doc.querySelector('#stockBoard .aurora-order'));assert.match(doc.querySelector('#stockBoard .aurora-order').textContent,/Aurora/);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});
test('Commercial chooses Aurora at order creation and the stock card shows it immediately',async()=>{const env=environment(),page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);const f=doc.getElementById('clientOrderForm');assert.equal(doc.getElementById('orderCompany').value,'');for(const [key,value] of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}))f.elements.namedItem(key).value=value;doc.getElementById('orderCompany').value='Aurora';doc.getElementById('orderMovement').value='Venda';doc.getElementById('orderValue').value='100,00';doc.querySelector('.order-item.equipment [data-field="description"]').value='CT-48';doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);const wf=JSON.parse(env.sqlite.prepare('SELECT workflow FROM client_orders').get().workflow);assert.equal(wf.company,'Aurora');doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard .aurora-order'));assert.match(doc.querySelector('#stockBoard .aurora-order').textContent,/Aurora/);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});
test('New workflow transitions show one alert per sector and open the order without repeated alerts',async()=>{const env=environment(),page=await createPage(env),{doc,window}=page;try{await window.BorealAuth.ready;await window.BorealOrderFlow.refresh();const id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Avisos',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'CT-48',quantity:1}],notes:''};const r=await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(r.status,201);await window.BorealOrderFlow.refresh();await until(()=>doc.querySelector('.workflow-alert'));assert.match(doc.querySelector('.workflow-alert').textContent,/Novo pedido · Estoque/);await window.BorealOrderFlow.refresh();assert.equal(doc.querySelectorAll('.workflow-alert').length,1);const now=new Date().toISOString(),events=[{action:'stock_intake',status:'maintenance',at:now,by:'fixture'},{action:'maintenance_finish',status:'dispatch_pending',at:now,by:'fixture'},{action:'dispatch',status:'dispatched',at:now,by:'fixture'}];env.sqlite.prepare("UPDATE client_orders SET status='dispatched',workflow=? WHERE id=?").run(JSON.stringify({events}),id);await window.BorealOrderFlow.refresh();assert.equal(doc.querySelectorAll('.workflow-alert').length,4);assert.match(doc.querySelector('.workflow-alerts').textContent,/Pedido para Manutenção/);assert.match(doc.querySelector('.workflow-alerts').textContent,/Pedido para Expedição/);assert.match(doc.querySelector('.workflow-alerts').textContent,/Pedido enviado · Estoque/);doc.querySelector('.workflow-alert-open').click();assert.equal(doc.getElementById('workflowOverlay').hidden,false);assert.equal(doc.querySelectorAll('.workflow-alert').length,3);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});
test('A stock user receives stock alerts rather than maintenance or dispatch alerts',async()=>{const env=environment(),page=await createPage(env),{doc,window}=page;try{await window.BorealAuth.ready;await window.BorealOrderFlow.refresh();window.BorealAuth.user.role='stock';const id=crypto.randomUUID(),p={id,revision:0,snapshot:{project:'Aviso setor',consultant:'Danielle',value:1},movement:'Venda',orderValue:1,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'CT-48',quantity:1}],notes:''};await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)}),env);const time=new Date().toISOString();env.sqlite.prepare("UPDATE client_orders SET status='dispatch_pending',workflow=? WHERE id=?").run(JSON.stringify({events:[{action:'stock_intake',status:'maintenance',at:time},{action:'maintenance_finish',status:'dispatch_pending',at:time}]}),id);await window.BorealOrderFlow.refresh();assert.equal(doc.querySelectorAll('.workflow-alert').length,1);assert.match(doc.querySelector('.workflow-alert').textContent,/Novo pedido · Estoque/);assert.doesNotMatch(doc.querySelector('.workflow-alerts').textContent,/Pedido para Manutenção|Pedido para Expedição/);}finally{page.dom.window.close();}});
test('Serial trace shows the receipt and a dispatched serial with client and project',async()=>{const env=environment();env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,created_at) VALUES ('trace-item','TRACE','XM7-40','equipment',1,'2026-10-27')").run();env.sqlite.prepare("INSERT INTO inventory_serial_receipts VALUES ('trace-receipt','NF 300','2026-10-27','entry','{}','fixture','2026-10-27')").run();env.sqlite.prepare("INSERT INTO inventory_serial_units (id,item_id,kind,serial,serial_key,status,receipt_id,payload,created_at) VALUES ('trace-unit','trace-item','equipment','SERIAL-123','SERIAL-123','dispatched','trace-receipt','{}','2026-10-27')").run();const id=crypto.randomUUID(),p={id,revision:0,snapshot:{project:'Projeto Azul',consultant:'Danielle',value:1},movement:'Venda',orderValue:1,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7-40',quantity:1}],notes:''};await worker.fetch(request('/api/client-orders?client=Cliente%20Real&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)}),env);env.sqlite.prepare("UPDATE client_orders SET order_ref='1234',status='completed',workflow=? WHERE id=?").run(JSON.stringify({dispatchAt:'2026-10-28',receivedAt:'2026-10-29',warrantyMonths:12,events:[]}),id);env.sqlite.prepare("UPDATE inventory_serial_units SET order_id=? WHERE id='trace-unit'").run(id);env.sqlite.prepare("INSERT INTO inventory_serial_events (id,unit_id,action,order_id,payload,author_id,created_at) VALUES ('trace-out','trace-unit','dispatch',?,'{}','fixture','2026-10-28T12:00:00Z')").run(id);const page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('[data-inv-tab="serials"]'));doc.querySelector('[data-inv-tab="serials"]').click();await until(()=>doc.querySelector('.serial-entry'));assert.match(doc.querySelector('.serial-entry').textContent,/NF 300/);doc.getElementById('serialEntrySearch').value='SERIAL-123';doc.getElementById('serialEntrySearchForm').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await until(()=>doc.querySelector('[data-search-trace="trace-unit"]'));assert.match(doc.getElementById('serialSearchResults').textContent,/Despachado/);assert.equal(doc.getElementById('serialStockTable'),null);const details=doc.querySelector('.serial-entry');details.open=true;details.dispatchEvent(new window.Event('toggle'));await until(()=>doc.querySelector('[data-trace="trace-unit"]'));assert.match(details.textContent,/Despachado/);doc.querySelector('[data-trace="trace-unit"]').click();await until(()=>doc.querySelector('#serialTraceHistory')?.textContent.includes('Cliente Real'));const h=doc.getElementById('serialTraceHistory').textContent;assert.match(h,/SERIAL-123/);assert.match(h,/27\/10\/2026/);assert.match(h,/28\/10\/2026/);assert.match(h,/Projeto Azul/);assert.match(h,/1234/);assert.match(h,/Garantia do pedido/);assert.match(h,/12 meses/);assert.match(h,/29\/10\/2027/);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});

test('Order SLA separates coverage, validity, repair deadline and notes and preserves them on reopening',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
  const form=doc.getElementById('clientOrderForm');for(const [key,value] of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}))form.elements.namedItem(key).value=value;
  doc.getElementById('orderCompany').value='Boreal';doc.getElementById('orderMovement').value='Venda';doc.getElementById('orderValue').value='100,00';doc.querySelector('.order-item.equipment [data-field="description"]').value='XM7';
  doc.getElementById('orderHasSla').value='yes';doc.getElementById('orderHasSla').dispatchEvent(new window.Event('change',{bubbles:true}));doc.getElementById('orderSlaPeriod').value='24 meses';doc.getElementById('orderMisuseSla').value='no';doc.getElementById('orderPickupReturn').value='yes';doc.getElementById('orderSlaResponseValue').value='2';doc.getElementById('orderSlaResponseUnit').value='days';doc.getElementById('orderSlaNotes').value='Dias úteis. Troca se não houver peça. <img src=x onerror=alert(1)>';
  doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden&&doc.querySelector('[data-open-order]'));
  const saved=JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload);assert.equal(saved.slaPeriod,'24 meses');assert.equal(saved.misuseSla,false);assert.deepEqual(saved.slaResponseTime,{value:2,unit:'days'});assert.match(doc.getElementById('detailClientOrdersList').textContent,/2 dias para reparo ou troca/);assert.equal(doc.querySelector('.order-coverage-summary img'),null);
  doc.querySelector('[data-open-order]').click();await until(()=>!doc.getElementById('orderFields').disabled);assert.equal(doc.getElementById('orderSlaPeriod').value,'24 meses');assert.equal(doc.getElementById('orderSlaResponseValue').value,'2');assert.equal(doc.getElementById('orderSlaResponseUnit').value,'days');assert.equal(doc.getElementById('orderMisuseSla').value,'no');assert.match(doc.getElementById('orderSlaNotes').value,/Dias úteis/);doc.getElementById('closeClientOrder').click();
  doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));doc.querySelector('#stockBoard [data-workflow-order]').click();const detail=doc.getElementById('workflowBody').textContent;assert.match(detail,/Período do SLA: 24 meses/);assert.match(detail,/Mau uso: Não/);assert.match(detail,/2 dias/);assert.match(detail,/Leva e Trás: Sim/);assert.match(detail,/Dias úteis/);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Order SLA selector opens on Yes and saves No with all agreement controls disabled',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
  const form=doc.getElementById('clientOrderForm'),select=doc.getElementById('orderHasSla'),section=doc.getElementById('orderSlaFields');assert.equal(section.hidden,true);assert.equal(select.required,true);
  select.value='yes';select.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(section.hidden,false);assert.equal(doc.getElementById('orderMisuseSla').required,true);assert.equal(select.getAttribute('aria-expanded'),'true');
  select.value='no';select.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(section.hidden,true);assert.equal(doc.getElementById('orderMisuseSla').required,false);assert.ok([...section.querySelectorAll('input,select,textarea')].every(e=>e.disabled));
  for(const [key,value] of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}))form.elements.namedItem(key).value=value;
  doc.getElementById('orderCompany').value='Boreal';doc.getElementById('orderMovement').value='Venda';doc.getElementById('orderValue').value='100,00';doc.querySelector('.order-item.equipment [data-field="description"]').value='XM7';doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden&&doc.querySelector('[data-open-order]'));
  assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload).hasSla,false);assert.match(doc.getElementById('detailClientOrdersList').textContent,/Possui SLA: Não/);
  doc.querySelector('[data-open-order]').click();await until(()=>!doc.getElementById('orderFields').disabled);assert.equal(select.value,'no');assert.equal(section.hidden,true);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Client Orders tab isolates orders from history, supports editing and creation and clears when switching clients',async()=>{
 const env=environment(),payload={id:crypto.randomUUID(),revision:0,snapshot:{project:'Locação 02 DT-40',consultant:'Danielle',value:100},company:'Boreal',movement:'Venda',orderValue:100,hasSla:false,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7',quantity:1}],notes:'Pedido na aba própria'};
 const result=await worker.fetch(request('/api/client-orders?client=Arte%20de%20Limpar%20Ltda&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(result.status,201);
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();await until(()=>doc.querySelector('#detailClientOrdersList [data-open-order]'));
  const tab=doc.getElementById('detailOrdersContentTab'),panel=doc.getElementById('detailOrdersContentPanel');assert.equal(panel.hidden,true);assert.equal(doc.getElementById('detailOrderCount').textContent,'1');assert.equal(doc.querySelector('#detailTimeline .history-order'),null);assert.ok(doc.querySelector('#detailTimeline .history-entry'));
  tab.click();assert.equal(panel.hidden,false);assert.equal(doc.getElementById('detailActivityContentPanel').hidden,true);assert.equal(tab.getAttribute('aria-selected'),'true');
  doc.querySelector('#detailClientOrdersList [data-open-order]').click();await until(()=>!doc.getElementById('orderFields').disabled);doc.getElementById('orderNotes').value='Atualizado dentro de Pedidos';doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden&&doc.getElementById('detailOrderCount').textContent==='1');assert.equal(panel.hidden,false);assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload).notes,'Atualizado dentro de Pedidos');
  doc.getElementById('detailGenerateOrder').click();await until(()=>!doc.getElementById('clientOrderModal').hidden&&!doc.getElementById('orderFields').disabled);assert.equal(doc.getElementById('saveClientOrder').textContent,'Salvar pedido');doc.getElementById('closeClientOrder').click();
  window.openActivityDetail(2);await until(()=>doc.getElementById('detailOrderCount').textContent==='0');assert.equal(panel.hidden,true);assert.equal(doc.querySelector('#detailClientOrdersList [data-open-order]'),null);doc.getElementById('detailActivityContentTab').dispatchEvent(new window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));assert.equal(panel.hidden,false);assert.match(panel.textContent,/Nenhum pedido para este cliente/);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Order warranty display uses confirmed delivery and stays pending before receipt',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Início da garantia',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7',quantity:1}],notes:''};
 assert.equal((await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env)).status,201);
 const workflow={saleAt:'2026-10-13',warrantyMonths:12,dispatchAt:'2026-10-20',events:[]};env.sqlite.prepare("UPDATE client_orders SET status='dispatched',workflow=? WHERE id=?").run(JSON.stringify(workflow),id);
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));doc.querySelector('#stockBoard [data-workflow-order]').click();assert.match(doc.getElementById('workflowBody').textContent,/Início pendente/);assert.doesNotMatch(doc.getElementById('workflowBody').textContent,/Venda: 13\/10\/2026/);assert.match(doc.getElementById('workflowFields').textContent,/início da garantia/);doc.getElementById('workflowClose').click();
  env.sqlite.prepare("UPDATE client_orders SET status='completed',workflow=? WHERE id=?").run(JSON.stringify({...workflow,receivedAt:'2026-10-29'}),id);await window.BorealOrderFlow.refresh();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));doc.querySelector('#stockBoard [data-workflow-order]').click();assert.match(doc.getElementById('workflowBody').textContent,/12 meses · Início na entrega: 29\/10\/2026/);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Contract central renews, alerts both sectors, records partial return red and final return green',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Contrato UI',consultant:'Danielle',value:24000},movement:'Locação simples (CL100)',orderValue:24000,rental:{months:12,monthlyValue:2000},delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7',quantity:2}],notes:''};
 assert.equal((await worker.fetch(request('/api/client-orders?client=Contrato%20Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env)).status,201);
 env.sqlite.prepare("UPDATE client_orders SET status='completed',workflow=? WHERE id=?").run(JSON.stringify({company:'Boreal',saleAt:'2025-10-01',receivedAt:'2025-10-30',dispatchAt:'2025-10-29',warrantyMonths:12,events:[],shipping:{equipmentSerials:[{itemIndex:0,serial:'UI1'},{itemIndex:0,serial:'UI2'}]}}),id);
 env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,condition,location,balance,created_at) VALUES ('contract-ui-item','UIXM7','XM7','equipment','new','Boreal',2,'2025-10-29')").run();env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('contract-ui-dispatch','contract-ui-item',-2,'2025-10-29','dispatch',?,'{}','',1,'fixture','2025-10-29')").run(id);
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('.sidebar [data-view="contracts"]').click();await until(()=>doc.querySelector('[data-open-contract]'));doc.querySelector('[data-open-contract]').click();await until(()=>doc.querySelector('[data-contract-action="renew"]'));doc.querySelector('[data-contract-action="renew"]').click();assert.match(doc.getElementById('contractRenewPreview').textContent,/30\/10\/2027/);doc.getElementById('contractSave').click();await until(()=>doc.getElementById('contractDetail').textContent.includes('30/10/2027'));assert.equal(doc.getElementById('contractDetail').textContent.match(/30\/10\/2027/g).length>=2,true);
  doc.querySelector('[data-contract-action="request_return"]').click();doc.getElementById('contractSave').click();await until(()=>doc.getElementById('contractDetail').textContent.includes('Devolução solicitada'));assert.equal(doc.getElementById('contractReturnAlert-stock').hidden,false);assert.equal(doc.getElementById('contractReturnAlert-dispatch').hidden,false);
  doc.querySelector('[data-contract-action="receive"]').click();const checks=doc.querySelectorAll('[data-return-serial]');checks[0].checked=true;checks[0].dispatchEvent(new window.Event('change',{bubbles:true}));const form=doc.getElementById('contractForm');form.elements.confirmed.checked=true;doc.getElementById('contractSave').click();await until(()=>doc.querySelector('.contract-row-partial_return'));await until(()=>doc.querySelector('[data-contract-action="receive"]'));assert.match(doc.getElementById('contractDetail').textContent,/1 pendente/);
  doc.querySelector('[data-contract-action="receive"]').click();const last=doc.querySelector('[data-return-serial]');last.checked=true;last.dispatchEvent(new window.Event('change',{bubbles:true}));form.elements.confirmed.checked=true;doc.getElementById('contractSave').click();await until(()=>doc.getElementById('contractDetail').textContent.includes('Contrato finalizado'));assert.equal(doc.getElementById('contractReturnAlert-stock').hidden,true);doc.getElementById('contractClose').click();const filter=doc.getElementById('contractFilter');filter.value='closed';filter.dispatchEvent(new window.Event('change'));assert.ok(doc.querySelector('.contract-row-closed'));assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='ret_contract-ui-item'").get().balance,2);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Loan order collects its contract period and appears awaiting delivery in the central',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);const form=doc.getElementById('clientOrderForm');for(const [key,value] of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}))form.elements.namedItem(key).value=value;
  doc.getElementById('orderCompany').value='Boreal';const movement=doc.getElementById('orderMovement');movement.value='Empréstimo';movement.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(doc.getElementById('loanMonthsLabel').hidden,false);doc.getElementById('orderLoanMonths').value='24';doc.getElementById('orderValue').value='0,00';doc.querySelector('.order-item.equipment [data-field="description"]').value='XM7';doc.getElementById('orderHasSla').value='no';doc.getElementById('orderHasSla').dispatchEvent(new window.Event('change',{bubbles:true}));doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload).contractMonths,24);doc.getElementById('closeActivityDetail').click();doc.querySelector('.sidebar [data-view="contracts"]').click();await until(()=>doc.querySelector('.contract-row-awaiting_delivery'));assert.match(doc.querySelector('.contract-row-awaiting_delivery').textContent,/24 meses/);await window.BorealGoals.refresh();await until(()=>!doc.getElementById('executiveGoalsTab').disabled);await window.BorealContracts.refresh();assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Activity editor saves Lost per project, survives reload and opens the order when selecting Won',async()=>{
 const env=environment();let page=await createPage(env);let {doc,window}=page;
 try{
  window.eval("activityRecords.push({...activityRecords[0],id:700,project:'Outro Projeto',subject:'Outro Projeto',projectExplicit:true,stage:'Proposta'});persistActivities();renderActivities();");await window.BorealFlushActivities();doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('editSelectedClientProject').click();assert.equal(doc.getElementById('activityProjectStage').value,'Contato');assert.equal(doc.getElementById('detailStages'),null);assert.equal(doc.querySelectorAll('[data-activity-stage-for]').length,2);assert.ok(doc.querySelector('.activity-editor-head [data-editor-project-stage="Contato"].active'));assert.equal(doc.getElementById('activityProjectStage').hidden,true);doc.querySelector('[data-editor-project-stage="Perdido"]').click();doc.querySelector('#activityEditorForm button[type="submit"]').click();await until(()=>!doc.getElementById('activityEditor').classList.contains('open'));await until(()=>doc.querySelector('[data-project-stage="Perdido"].active'));assert.equal(window.eval('activityRecords.find(r=>r.id===700).stage'),'Proposta');assert.equal(window.eval('activityRecords.find(r=>r.id===1).completed'),false);await window.BorealFlushActivities();assert.deepEqual(page.errors,[]);
 }finally{if(window.currentClientHistoryRecord){await window.BorealHistory.render(window.currentClientHistoryRecord);await until(()=>doc.getElementById('historyOrderStatus').hidden);}page.dom.window.close();}
 page=await createPage(env);({doc,window}=page);
 try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();await until(()=>doc.querySelector('[data-project-stage="Perdido"].active'));doc.getElementById('editSelectedClientProject').click();assert.equal(doc.getElementById('activityProjectStage').value,'Perdido');await window.BorealFlushActivities();doc.querySelector('[data-editor-project-stage="Aprovado"]').click();await until(()=>!doc.getElementById('clientOrderModal').hidden&&!doc.getElementById('orderFields').disabled);assert.equal(window.eval('activityRecords.find(r=>r.id===1).stage'),'Perdido');assert.equal(window.eval('activityRecords.find(r=>r.id===700).stage'),'Proposta');assert.equal(env.sqlite.prepare('SELECT count(*) n FROM client_orders').get().n,0);assert.equal(window.eval('activityRecords.find(r=>r.id===1).completed'),false);doc.getElementById('closeClientOrder').click();await window.BorealFlushActivities();assert.deepEqual(page.errors,[]);
 }finally{if(window.currentClientHistoryRecord){await window.BorealHistory.render(window.currentClientHistoryRecord);await until(()=>doc.getElementById('historyOrderStatus').hidden);}page.dom.window.close();}
});

test('Failed project phase update keeps the activity editor open and preserves the previous phase',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('editSelectedClientProject').click();const fetch=window.fetch;window.fetch=async(input,opts)=>String(input).startsWith('/api/project-stages?')&&opts?.method==='PUT'?new Response(JSON.stringify({error:'Falha simulada ao salvar o status'}),{status:503,headers:{'Content-Type':'application/json'}}):fetch(input,opts);doc.querySelector('[data-editor-project-stage="Perdido"]').click();doc.querySelector('#activityEditorForm button[type="submit"]').click();await until(()=>doc.getElementById('activityProjectStageError').textContent.includes('Falha simulada'));assert.equal(doc.getElementById('activityEditor').classList.contains('open'),true);assert.equal(window.eval('activityRecords.find(r=>r.id===1).stage'),'Contato');assert.equal(doc.querySelector('#activityEditorForm button[type="submit"]').disabled,false);assert.deepEqual(page.errors,[]);
 }finally{if(window.currentClientHistoryRecord){await window.BorealHistory.render(window.currentClientHistoryRecord);await until(()=>doc.getElementById('historyOrderStatus').hidden);}page.dom.window.close();}
});


test('Accounting tabs release pending billing to Dispatch, retain the red warning after delivery and regularize it with an invoice',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Projeto Contábil',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,items:[{kind:'accessory',description:'Cabo',quantity:2}],delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}};
 const created=await worker.fetch(request('/api/client-orders?client=Cliente Contábil&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(created.status,201);
 env.sqlite.prepare("UPDATE client_orders SET status='accounting',order_ref='CT-100',workflow=? WHERE id=?").run(JSON.stringify({flowVersion:2,batchItems:[2],warrantyMonths:12,saleAt:'2026-10-01',events:[]}),id);
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="accounting"]').click();await until(()=>doc.querySelector('#accountingBoard [data-workflow-order]'));
  doc.querySelector('#accountingBoard [data-workflow-order]').click();const form=doc.getElementById('workflowForm');assert.equal(doc.getElementById('workflowOverlay').dataset.action,'accounting_save');
  form.elements.namedItem('pendingBilling').value='yes';form.elements.namedItem('pendingBilling').dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(form.elements.namedItem('invoiceFile').disabled,true);assert.match(doc.querySelector('[data-billing-pending-warning]').textContent,/sem nota e sem contrato/);
  doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowOverlay').hidden);
  doc.querySelector('[data-accounting-list="pending"]').click();assert.match(doc.getElementById('accountingBoard').textContent,/PENDENTE FATURAMENTO/);assert.ok(doc.querySelector('#accountingBoard .billing-pending-ticket'));
  doc.querySelector('[data-view="dispatch"]').click();await until(()=>doc.querySelector('#dispatchBoard [data-workflow-order]'));doc.querySelector('#dispatchBoard [data-workflow-order]').click();assert.match(doc.getElementById('workflowBody').textContent,/PENDENTE FATURAMENTO/);doc.getElementById('workflowClose').click();
  const w=JSON.parse(env.sqlite.prepare('SELECT workflow FROM client_orders WHERE id=?').get(id).workflow);w.deliveries=[{number:1,quantities:[1],receivedAt:'2026-10-03',dispatchAt:'2026-10-02'}];w.receivedAt='2026-10-03';env.sqlite.prepare("UPDATE client_orders SET status='partial_delivery',workflow=? WHERE id=?").run(JSON.stringify(w),id);
  doc.querySelector('[data-view="stock"]').click();await window.BorealOrderFlow.refresh();doc.querySelector('#stockBoard [data-stage="partial_delivery"] [data-workflow-order]').click();assert.equal(doc.getElementById('workflowOverlay').dataset.action,'stock_next_delivery');const shipment=doc.querySelector('[data-shipment-item="0"]');assert.equal(shipment.max,'1');assert.equal(shipment.readOnly,true);const partial=doc.querySelector('[name="shipmentMode"][value="partial"]');partial.checked=true;partial.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(shipment.readOnly,false);shipment.value='0';shipment.dispatchEvent(new window.Event('input',{bubbles:true}));assert.match(doc.querySelector('[data-shipment-pending="0"]').textContent,/1$/);const total=doc.querySelector('[name="shipmentMode"][value="total"]');total.checked=true;total.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(shipment.value,'1');assert.equal(shipment.readOnly,true);assert.match(doc.getElementById('workflowBody').textContent,/1ª Entrega · recebimento em 03\/10\/2026/);assert.match(doc.getElementById('workflowBody').textContent,/Saldo pendente de entrega/);doc.getElementById('workflowClose').click();
  doc.querySelector('[data-view="accounting"]').click();await window.BorealOrderFlow.refresh();doc.querySelector('[data-accounting-list="pending"]').click();doc.querySelector('#accountingBoard [data-workflow-order]').click();
  const invoice=new window.File(['%PDF-1.4 Teste'],'nota.pdf',{type:'application/pdf'});Object.defineProperty(form.elements.namedItem('invoiceFile'),'files',{value:[invoice]});form.elements.namedItem('invoiceFile').required=false;form.elements.namedItem('invoiceNumber').value='NF-100';doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowOverlay').hidden);assert.equal(doc.querySelector('#accountingBoard [data-workflow-order]'),null);
  doc.querySelector('[data-accounting-list="completed"]').click();doc.querySelector('#accountingBoard [data-workflow-order]').click();assert.match(doc.getElementById('workflowBody').textContent,/NF NF-100/);assert.ok(doc.querySelector('#workflowBody a[href^="/api/orders/documents/"]'));assert.equal(doc.querySelector('#workflowBody [role="alert"]'),null);assert.equal(env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(id).status,'partial_delivery');
  assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Stock can choose accounting for an accessory shipment',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Capas',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,items:[{kind:'accessory',description:'Capa XM7-40',quantity:2}],delivery:{},notes:''};
 env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES ('cover','CAP','Capa XM7-40','accessory','2026-10-01')").run();env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('entry','cover',10,'2026-10-01','entry',NULL,'{}','',1,'fixture','2026-10-01')").run();
 assert.equal((await worker.fetch(request('/api/client-orders?client=Cliente&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env)).status,201);const page=await createPage(env),{doc,window}=page;
 try{doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));doc.querySelector('#stockBoard [data-workflow-order]').click();const form=doc.getElementById('workflowForm');assert.equal(form.elements.namedItem('nextSector').value,'accounting');assert.match(doc.getElementById('workflowFields').textContent,/Direto para o Contábil/);form.elements.namedItem('orderRef').value='CAP-TEST';form.elements.namedItem('warrantyMonths').value='0';form.querySelector('[name="available"][value="yes"]').checked=true;form.querySelector('[name="available"][value="yes"]').dispatchEvent(new window.Event('change',{bubbles:true}));await until(()=>doc.querySelector('#reservationLines select'));doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowOverlay').hidden);const row=env.sqlite.prepare('SELECT status,workflow FROM client_orders WHERE id=?').get(id);assert.equal(row.status,'accounting');assert.equal(JSON.parse(row.workflow).events.at(-1).nextSector,'accounting');assert.deepEqual(page.errors,[]);}finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Dispatch and accounting see the same order while preparation awaits release',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Paralelo',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,items:[{kind:'accessory',description:'Capa XM7-40',quantity:2}],delivery:{},notes:''};env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES ('cover','CAP','Capa XM7-40','accessory','2026-10-01')").run();env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('entry','cover',10,'2026-10-01','entry',NULL,'{}','',1,'fixture','2026-10-01')").run();assert.equal((await worker.fetch(request('/api/client-orders?client=Cliente&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env)).status,201);
 const body={action:'stock_intake',module:'stock',revision:1,available:true,orderRef:'PAR-UI',warrantyMonths:0,saleAt:'2026-10-15',stockLines:[{itemId:'cover',quantity:2}],nextSector:'accounting'};assert.equal((await worker.fetch(request('/api/orders/workflow/'+id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env)).status,200);
 const page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="accounting"]').click();await until(()=>doc.querySelector('#accountingBoard [data-workflow-order]'));doc.querySelector('[data-view="dispatch"]').click();await until(()=>doc.querySelector('#dispatchBoard [data-stage="dispatch_pending"] [data-workflow-order]'));doc.querySelector('#dispatchBoard [data-stage="dispatch_pending"] [data-workflow-order]').click();assert.equal(doc.getElementById('workflowOverlay').dataset.action,'dispatch_prepare');doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowOverlay').hidden);doc.querySelector('[data-view="accounting"]').click();await window.BorealOrderFlow.refresh();assert.ok(doc.querySelector('#accountingBoard [data-workflow-order]'));doc.querySelector('[data-view="dispatch"]').click();doc.querySelector('#dispatchBoard [data-stage="dispatch_preparing"] [data-workflow-order]').click();assert.equal(doc.getElementById('workflowOverlay').dataset.action,'dispatch_save');const form=doc.getElementById('workflowForm');assert.equal(form.elements.namedItem('documentType').value,'awaiting_accounting');assert.equal(doc.getElementById('workflowSend').hidden,true);await until(()=>doc.querySelector('#dispatchStockLines select'));form.elements.namedItem('carrier').value='Interna';form.elements.namedItem('carrier').dispatchEvent(new window.Event('change',{bubbles:true}));form.elements.namedItem('volumeCount').value='1';form.querySelector('[name="serialChecked"][value="yes"]').checked=true;doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowOverlay').hidden);const row=env.sqlite.prepare('SELECT status,workflow FROM client_orders WHERE id=?').get(id);assert.equal(row.status,'dispatch_preparing');assert.equal(JSON.parse(row.workflow).shipping.documentType,'awaiting_accounting');assert.deepEqual(page.errors,[]);}finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Client Orders tab displays cancelled legacy orders despite spacing and after renaming by stable ID',async()=>{
 const env=environment(),id=crypto.randomUUID(),name='57.475.324 THIAGO EVANGELISTA DE CASTRO';
 const payload={id,revision:0,snapshot:{project:'Projeto CT-48',consultant:'Danielle',value:0},company:'Boreal',movement:'Venda',orderValue:100,hasSla:false,delivery:{recipient:'Thiago',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'CT-48',quantity:1}],notes:''};
 assert.equal((await worker.fetch(request('/api/client-orders?'+new URLSearchParams({client:name,state:'MG'}),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env)).status,201);
 const client=env.sqlite.prepare('SELECT * FROM history_clients').get();
 env.sqlite.prepare("UPDATE client_orders SET status='cancelled',order_ref='5945' WHERE id=?").run(id);
 const page=await createPage(env),{doc,window}=page;
 try{
  const record=window.eval('activityRecords.find(r=>r.id===1)');record.client=name.replace('324 ','324');record.state='MG';record.clientProfileId=client.id;
  env.sqlite.prepare('UPDATE history_clients SET name=?,legacy_key=? WHERE id=?').run('Razão social atualizada','MG|razão social atualizada',client.id);
  window.openActivityDetail(1);await until(()=>doc.getElementById('detailOrderCount').textContent==='1');
  doc.getElementById('detailOrdersContentTab').click();assert.match(doc.getElementById('detailClientOrdersList').textContent,/5945/);assert.match(doc.getElementById('detailClientOrdersList').textContent,/Cancelado/);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Proposal PDF stays on one order after a failed upload retry and is available in client and sector views',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Locação 02 DT-40',consultant:'Danielle',value:100},company:'Boreal',movement:'Venda',orderValue:100,hasSla:false,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'BH',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'CT-48',quantity:1}],notes:''};
 assert.equal((await worker.fetch(request('/api/client-orders?client=Arte%20de%20Limpar%20Ltda&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env)).status,201);
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();await until(()=>doc.querySelector('#detailClientOrdersList [data-open-order]'));doc.getElementById('detailOrdersContentTab').click();doc.querySelector('#detailClientOrdersList [data-open-order]').click();await until(()=>!doc.getElementById('orderFields').disabled);
  const file=new File([Buffer.from('%PDF-1.4\nProposta UI\n%%EOF')],'Proposta comercial.pdf',{type:'application/pdf'});Object.defineProperty(doc.getElementById('orderProposalFile'),'files',{configurable:true,value:[file]});
  const fetch=window.fetch;let fail=true;window.fetch=async(input,options)=>{if(String(input).endsWith('/proposal')&&options?.method==='PUT'&&fail){fail=false;return Response.json({error:'Falha temporária de teste'},{status:503});}return fetch(input,options);};
  doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('orderFormStatus').textContent.includes('anexo não foi confirmado'));assert.equal(doc.getElementById('clientOrderModal').hidden,false);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM client_orders').get().n,1);assert.equal(env.objects.size,0);
  doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);assert.equal(env.objects.size,1);await until(()=>doc.querySelector('#detailClientOrdersList a[href$="/proposal"]'));assert.equal(doc.querySelector('#detailClientOrdersList a[href$="/proposal"]').getAttribute('href'),'/api/orders/'+id+'/proposal');
  doc.getElementById('closeActivityDetail').click();doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));doc.querySelector('#stockBoard [data-workflow-order]').click();assert.ok(doc.querySelector('#workflowBody a[href$="/proposal"]'));assert.equal(doc.querySelector('#workflowBody [data-proposal-upload]'),null);assert.match(doc.getElementById('workflowBody').textContent,/Proposta comercial.pdf/);await until(()=>doc.querySelector('#reservationLines [data-stock-item]'));assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Equipment supply choice is mandatory, saved as kit, reopened and visible to Stock',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);
  const form=doc.getElementById('clientOrderForm'),equipment=doc.querySelector('.order-item.equipment'),supply=equipment.querySelector('[data-field="supplyMode"]');assert.ok(supply.required);assert.equal(supply.value,'');
  for(const [name,value] of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}))form.elements.namedItem(name).value=value;
  doc.getElementById('orderCompany').value='Boreal';doc.getElementById('orderMovement').value='Venda';doc.getElementById('orderMovement').dispatchEvent(new window.Event('change',{bubbles:true}));doc.getElementById('orderValue').value='100,00';doc.getElementById('orderHasSla').value='no';doc.getElementById('orderHasSla').dispatchEvent(new window.Event('change',{bubbles:true}));equipment.querySelector('[data-field="description"]').value='CT-48';
  assert.equal(form.reportValidity(),false);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM client_orders').get().n,0);
  supply.value='kit';supply.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(form.reportValidity(),true);doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload).items[0].supplyMode,'kit');
  await until(()=>doc.querySelector('#detailClientOrdersList .order-supply-badge'));assert.match(doc.getElementById('detailClientOrdersList').textContent,/Kit completo/);doc.querySelector('#detailClientOrdersList [data-open-order]').click();await until(()=>!doc.getElementById('orderFields').disabled);assert.equal(doc.querySelector('.order-item [data-field="supplyMode"]').value,'kit');doc.getElementById('closeClientOrder').click();doc.getElementById('closeActivityDetail').click();doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));assert.match(doc.getElementById('stockBoard').textContent,/Kit completo/);doc.querySelector('#stockBoard [data-workflow-order]').click();assert.match(doc.getElementById('workflowBody').textContent,/Kit completo/);await until(()=>doc.querySelector('#reservationLines [data-stock-item]'));doc.getElementById('workflowClose').click();env.sqlite.prepare("UPDATE client_orders SET payload=json_remove(payload,'$.items[0].supplyMode')").run();await window.BorealOrderFlow.refresh();assert.match(doc.getElementById('stockBoard').textContent,/Fornecimento não definido/);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Saved lost project reaches dashboard and Kanban after reload with renamed client and old follow-up date',async()=>{
 const env=environment(),{applyImport}=await import('../server/imports.mjs');await applyImport(env,{filename:'perdas.xlsx',rows:[{kind:'Clientes',row:{importar:'SIM',cliente_id:'LOST',nome:'Cliente Perdido',estado:'MG',setor:'Varejo',consultor_destino:'Danielle'}},{kind:'Atividades',row:{importar:'SIM',atividade_id:'LOST-A',cliente_id:'LOST',assunto:'Projeto perdido',negocio_titulo:'Projeto perdido',consultor_destino:'Danielle',concluida:'NÃO',data_vencimento:'2020-01-01',hora_vencimento:'09:00'}}]},{role:'admin',authId:'fixture'});
 assert.equal((await worker.fetch(request('/api/project-stages?client=Cliente%20Perdido&state=MG',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({project:'Projeto perdido',stage:'Perdido'})}),env)).status,200);
 env.sqlite.prepare("UPDATE client_profiles SET payload=json_set(payload,'$.legalName','Cliente Perdido Renomeado') WHERE id=(SELECT client_id FROM project_stages WHERE stage='Perdido')").run();
 const page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{assert.equal(doc.getElementById('kpiLost').textContent,'1');assert.equal(window.eval("deals.filter(d=>d.project==='Projeto perdido').length"),1);doc.querySelector('[data-opportunity-list="lost"]').click();assert.match(doc.getElementById('opportunityBreakdownRows').textContent,/Projeto perdido/);doc.querySelector('[data-view="pipeline"]').click();const stage=doc.getElementById('pipelineStageFilter');stage.value='Perdido';stage.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelectorAll('#kanban .column').length,1);assert.match(doc.querySelector('#kanban .column').textContent,/Projeto perdido/);assert.match(doc.getElementById('pipelineTotal').textContent,/1 oportunidade/);doc.getElementById('pipelineOwnerFilter').value='Danielle';doc.getElementById('pipelineOwnerFilter').dispatchEvent(new window.Event('change'));assert.match(doc.getElementById('pipelineTotal').textContent,/1 oportunidade/);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}
});

test('Order serial window shows each shipment and avoids duplicating the latest delivery',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Teste de remessas',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'kit',brand:'Bixolon',description:'XM7-40',quantity:2}],notes:''};
 const response=await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env);assert.equal(response.status,201);
 const first={billingBatch:1,serialRows:[{itemIndex:0,equipment:'EQ-1',seal:'L-1',battery:'BAT-1',charger:'CAR-1'}]},second={billingBatch:2,equipmentSerials:[{itemIndex:0,serial:'EQ-2'}]};
 env.sqlite.prepare("UPDATE client_orders SET status='completed',order_ref='5946',workflow=? WHERE id=?").run(JSON.stringify({events:[],shipping:second,deliveries:[{number:1,quantities:[1],dispatchAt:'2026-10-01',receivedAt:'2026-10-02',shipping:first},{number:2,quantities:[1],dispatchAt:'2026-10-03',receivedAt:'2026-10-04',shipping:second}]}),id);
 const page=await createPage(env),{doc,window}=page;try{
  window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new window.Event('close'));};
  doc.querySelector('[data-view="stock"]').click();await window.BorealOrderFlow.refresh();doc.querySelector(`#stockBoard [data-workflow-order="${id}"]`).click();doc.getElementById('workflowSerials').click();
  const dialog=doc.querySelector('.order-serial-dialog');assert.ok(dialog.hasAttribute('open'));assert.equal(dialog.querySelectorAll('tbody tr').length,2);assert.match(dialog.textContent,/EQ-1/);assert.match(dialog.textContent,/BAT-1/);assert.match(dialog.textContent,/CAR-1/);assert.match(dialog.textContent,/EQ-2/);assert.equal(dialog.querySelectorAll('.order-serial-batch').length,2);dialog.querySelector('.order-serial-done').click();assert.equal(doc.querySelector('.order-serial-dialog'),null);assert.equal(doc.getElementById('workflowOverlay').hidden,false);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Catalog deletion confirms the named item, cancels safely, removes unused records and explains linked-item blocks',async()=>{
 const env=environment();for(const id of ['unused-delete','linked-delete'])env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,manufacturer,kind,balance,minimum,created_at,condition,location) VALUES (?,?,?,'Clemal','accessory',0,0,'2026-11-03','new','Boreal')").run(id,id,id==='unused-delete'?'Cadastro sem uso':'Componente de kit');env.sqlite.prepare("INSERT INTO inventory_kits (id,name,components,created_at) VALUES ('delete-test-kit','Kit teste',?,'2026-11-03')").run(JSON.stringify([{itemId:'linked-delete',quantity:1}]));
 const page=await createPage(env),{doc,window}=page;try{
  doc.querySelector('[data-view="stock"]').click();window.BorealInventory.openSection('entry');await until(()=>doc.querySelector('[data-delete-item="unused-delete"]'));
  doc.querySelector('[data-delete-item="unused-delete"]').click();let overlay=doc.getElementById('inventoryItemDeleteOverlay');assert.match(overlay.textContent,/Cadastro sem uso/);assert.match(overlay.textContent,/Boreal/);overlay.querySelector('[data-cancel]').click();assert.equal(doc.getElementById('inventoryItemDeleteOverlay'),null);assert.ok(env.sqlite.prepare("SELECT id FROM inventory_items WHERE id='unused-delete'").get());
  doc.querySelector('[data-delete-item="unused-delete"]').click();doc.querySelector('#inventoryItemDeleteOverlay [data-confirm-delete]').click();await until(()=>!doc.getElementById('inventoryItemDeleteOverlay')&&!doc.querySelector('[data-delete-item="unused-delete"]'));assert.equal(env.sqlite.prepare("SELECT id FROM inventory_items WHERE id='unused-delete'").get(),undefined);
  doc.querySelector('[data-delete-item="linked-delete"]').click();doc.querySelector('#inventoryItemDeleteOverlay [data-confirm-delete]').click();await until(()=>doc.querySelector('#inventoryItemDeleteOverlay [role="status"]').textContent.includes('kit'));assert.ok(env.sqlite.prepare("SELECT id FROM inventory_items WHERE id='linked-delete'").get());assert.equal(doc.querySelector('#inventoryItemDeleteOverlay [data-cancel]').disabled,false);doc.querySelector('#inventoryItemDeleteOverlay [data-cancel]').click();assert.equal(doc.getElementById('inventoryItemDeleteOverlay'),null);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Movement item options follow the selected stock unit and clear stale selections',async()=>{
 const env=environment();for(const [id,location] of [['boreal-model','Boreal'],['aurora-model','Aurora'],['es-model','Boreal Filial ES']])env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,location,created_at) VALUES (?,?,?,'equipment',?,'2026-10-16')").run(id,'XM7','Impressora XM7',location);
 const page=await createPage(env),{doc,window}=page;try{
  doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="movements"]').click();await until(()=>doc.querySelector('#inventoryFilters [name=itemId] option[value="boreal-model"]'));
  const f=doc.getElementById('inventoryFilters'),location=f.elements.namedItem('location'),items=f.elements.namedItem('itemId');assert.equal(items.options.length,4);assert.match(items.options[1].textContent,/Boreal|Aurora/);
  location.value='Boreal';location.dispatchEvent(new window.Event('change'));assert.deepEqual([...items.options].map(o=>o.value),['','boreal-model']);items.value='boreal-model';
  location.value='Aurora';location.dispatchEvent(new window.Event('change'));assert.deepEqual([...items.options].map(o=>o.value),['','aurora-model']);assert.equal(items.value,'');
  location.value='Boreal Filial ES';location.dispatchEvent(new window.Event('change'));assert.deepEqual([...items.options].map(o=>o.value),['','es-model']);
  location.value='';location.dispatchEvent(new window.Event('change'));assert.equal(items.options.length,4);assert.ok([...items.options].some(o=>o.textContent.includes('Aurora')));assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Individual inventory entry offers only items from the selected destination and clears a previous unit selection',async()=>{
 const env=environment();for(const [id,location] of [['boreal-entry','Boreal'],['aurora-entry','Aurora'],['es-entry','Boreal Filial ES']])env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,location,created_at) VALUES (?,?,?,'equipment',?,'2026-10-16')").run(id,'XM7','Impressora XM7',location);
 const page=await createPage(env),{doc,window}=page;try{
  doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="entry"]').click();await until(()=>doc.getElementById('inventoryCatalogList')?.textContent.includes('Impressora XM7'));
  const f=doc.getElementById('inventoryEntry'),location=f.elements.namedItem('location'),items=f.elements.namedItem('itemId');assert.equal(items.disabled,true);assert.equal(items.options.length,1);
  for(const [unit,id] of [['Boreal','boreal-entry'],['Aurora','aurora-entry'],['Boreal Filial ES','es-entry']]){location.value=unit;location.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(items.disabled,false);assert.deepEqual([...items.options].map(o=>o.value),['',id]);assert.equal(items.value,'');items.value=id;}
  assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Activity owner picker uses only active consultants, combines known aliases and defaults to the signed-in consultant',async()=>{
 const env=environment();env.sqlite.prepare("UPDATE app_users SET role='commercial',consultant_name='Nicholas Resende Penha' WHERE id='11111111-1111-4111-8111-111111111111'").run();
 for(const [id,name,active] of [['r','Rodrigo',1],['c','CEO',1],['n','Nicholas',1],['l','Leônidas',0]])env.sqlite.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,active,must_change_password,created_by,created_at,updated_at) VALUES (?,?,?,'commercial',?,?,0,'fixture','date','date')").run(id,id+'@boreal.test',name,name,active);
 const page=await createPage(env),{doc,window}=page;try{await until(()=>[...doc.getElementById('activityOwnerFilter').options].some(o=>o.value==='Nicholas'));const f=doc.getElementById('activityOwnerFilter');assert.deepEqual([...f.options].map(o=>o.value),['Todos os responsáveis','Nicholas','Rodrigo']);assert.equal(f.value,'Nicholas');
 const base={client:'Cliente',state:'MG',type:'Tarefa',date:'2026-11-06',time:'09:00',priority:'Normal',completed:false,subject:'FUP',project:'FUP',notes:[]};window.BorealApplyImportedActivities([{...base,id:9001,importRecordId:'x',owner:'Nicholas Penha'},{...base,id:9002,importRecordId:'y',owner:'Nicholas'},{...base,id:9003,importRecordId:'z',owner:'CEO'}]);assert.equal(doc.querySelectorAll('#taskRows [data-activity-id]').length,2);assert.equal([...f.options].some(o=>o.value==='CEO'),false);f.value='Rodrigo';f.dispatchEvent(new window.Event('change'));assert.equal(doc.querySelectorAll('#taskRows [data-activity-id]').length,1);assert.deepEqual(page.errors,[]);
 }finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Won action opens order directly and marks project won only after the order is saved',async()=>{const env=environment(),page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();assert.equal(doc.getElementById('generateOrderBtn').hidden,true);doc.querySelector('[data-activity-stage-for="1"] [data-project-stage="Aprovado"]').click();await until(()=>!doc.getElementById('clientOrderModal').hidden&&!doc.getElementById('orderFields').disabled);assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM project_stages WHERE stage='Aprovado'").get().n,0);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM client_orders').get().n,0);const form=doc.getElementById('clientOrderForm');for(const [key,value] of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}))form.elements.namedItem(key).value=value;doc.getElementById('orderCompany').value='Boreal';doc.getElementById('orderMovement').value='Venda';doc.getElementById('orderValue').value='100,00';doc.querySelector('.order-item.equipment [data-field="description"]').value='XM7';doc.getElementById('orderHasSla').value='no';doc.getElementById('orderHasSla').dispatchEvent(new window.Event('change',{bubbles:true}));doc.querySelector('.order-item.equipment [data-field="supplyMode"]').value='single';doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM client_orders').get().n,1);assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM project_stages WHERE stage='Aprovado'").get().n,1);assert.deepEqual(page.errors,[]);}finally{await window.BorealFlushActivities?.();page.dom.window.close();}});

test('Activity search matches only the client and deletion persists for local activities',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;window.confirm=()=>true;
 try{await window.BorealActivitiesReady;window.eval("activityRecords.push({...activityRecords[0],id:901,client:'Saneago',subject:'Retorno',project:'Projeto A',owner:'Felipe Henrique'},{...activityRecords[0],id:902,client:'Outro Cliente',subject:'Menciona Saneago',project:'Projeto Saneago',owner:'Felipe Henrique'});persistActivities();renderActivities()");await window.BorealFlushActivities();window.BorealSearchActivities('Saneago');assert.ok(doc.querySelector('[data-activity-id="901"]'));assert.equal(doc.querySelector('[data-activity-id="902"]'),null);doc.querySelector('[data-open-activity="901"]').click();assert.ok(doc.querySelector('[data-delete-focus="901"]'));doc.querySelector('[data-delete-focus="901"]').click();await until(()=>!window.eval('activityRecords.some(r=>r.id===901)'));await window.BorealFlushActivities();assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM user_activities').get().payload).some(r=>r.id===901),false);assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM user_activities').get().payload).some(r=>r.id===902),true);assert.deepEqual(page.errors,[]);}finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Order software is editable for the chosen project and saved in the order',async()=>{
 const env=environment(),page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="activities"]').click();doc.querySelector('[data-open-activity="1"]').click();doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);const software=doc.getElementById('orderSoftware');assert.equal(software.readOnly,false);assert.equal(software.value,'');software.value='Software específico do projeto';software.dispatchEvent(new window.Event('input',{bubbles:true}));for(const [name,value] of Object.entries({recipient:'Cliente',postalCode:'30100000',street:'Rua A',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'}))doc.getElementById('clientOrderForm').elements.namedItem(name).value=value;doc.getElementById('orderCompany').value='Boreal';doc.getElementById('orderMovement').value='Venda';doc.getElementById('orderMovement').dispatchEvent(new window.Event('change',{bubbles:true}));doc.getElementById('orderValue').value='100';doc.getElementById('orderHasSla').value='no';doc.getElementById('orderHasSla').dispatchEvent(new window.Event('change',{bubbles:true}));const item=doc.querySelector('.order-item.equipment');item.querySelector('[data-field="supplyMode"]').value='single';item.querySelector('[data-field="description"]').value='XM7-40';assert.equal(doc.getElementById('clientOrderForm').checkValidity(),true,[...doc.querySelectorAll('#clientOrderForm :invalid')].map(x=>x.outerHTML).join(' '));doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden).catch(e=>{throw new Error(doc.getElementById('orderFormStatus').textContent+' '+e.message)});const payload=JSON.parse(env.sqlite.prepare('SELECT payload FROM client_orders').get().payload);assert.equal(payload.snapshot.software,'Software específico do projeto');assert.deepEqual(page.errors,[]);}finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Contract opens linked backup and addendum forms with original contract and independent dates',async()=>{
 const env=environment(),id=crypto.randomUUID(),p={id,revision:0,snapshot:{project:'Locação Cagece',consultant:'Danielle',value:24000,software:'Sistema X'},movement:'Locação simples (CL100)',orderValue:24000,company:'Boreal',rental:{months:24,monthlyValue:1000,unitMonthlyValue:100},items:[{kind:'equipment',supplyMode:'single',description:'XM7-40',quantity:10}],delivery:{recipient:'Cagece',postalCode:'30100000',street:'Rua A',number:'1',district:'Centro',city:'BH',state:'MG'}};const r=await worker.fetch(request('/api/client-orders?client=Cagece&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)}),env);assert.equal(r.status,201,await r.clone().text());env.sqlite.prepare("UPDATE client_orders SET status='completed',order_ref='5000',workflow=? WHERE id=?").run(JSON.stringify({company:'Boreal',receivedAt:'2026-01-01',warrantyMonths:24}),id);
 const page=await createPage(env),{doc,window}=page;try{doc.querySelector('[data-view="contracts"]').click();await until(()=>doc.querySelector(`[data-open-contract="${id}"]`));doc.querySelector(`[data-open-contract="${id}"]`).click();await until(()=>doc.querySelector('[data-related-order="backup"]'));doc.querySelector('[data-related-order="backup"]').click();await until(()=>!doc.getElementById('clientOrderModal').hidden&&!doc.getElementById('orderFields').disabled);assert.equal(doc.getElementById('orderMovement').value,'Backup');assert.equal(doc.getElementById('orderContractParent').value,id);assert.equal(doc.getElementById('orderValue').value,'0,00');assert.equal(doc.getElementById('orderValue').readOnly,true);assert.equal(doc.getElementById('orderSoftware').value,'Sistema X');doc.getElementById('orderHasSla').value='no';doc.getElementById('orderHasSla').dispatchEvent(new window.Event('change',{bubbles:true}));const backupItem=doc.querySelector('.order-item.equipment');backupItem.querySelector('[data-field=description]').value='XM7-40';backupItem.querySelector('[data-field=supplyMode]').value='single';backupItem.querySelector('[data-field=quantity]').value='25';doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);let linked=env.sqlite.prepare("SELECT order_ref,payload FROM client_orders WHERE id!=?").all(id);assert.equal(linked[0].order_ref,'5000-1');assert.equal(JSON.parse(linked[0].payload).orderValue,0);assert.equal(JSON.parse(linked[0].payload).contractLink.type,'backup');doc.querySelector(`[data-open-contract="${id}"]`).click();await until(()=>doc.querySelector('[data-related-order="addendum"]'));doc.querySelector('[data-related-order="addendum"]').click();await until(()=>!doc.getElementById('clientOrderModal').hidden&&!doc.getElementById('orderFields').disabled);assert.equal(doc.getElementById('orderMovement').value,'Locação simples (CL100)');assert.equal(doc.getElementById('orderContractParent').value,id);assert.equal(doc.getElementById('orderSignature').required,true);assert.equal(doc.getElementById('orderRentalMonths').value,'');doc.getElementById('orderSignature').value='2026-10-01';doc.getElementById('orderRentalMonths').value='12';doc.getElementById('orderRentalMonthly').value='100';doc.getElementById('orderHasSla').value='no';doc.getElementById('orderHasSla').dispatchEvent(new window.Event('change',{bubbles:true}));const item=doc.querySelector('.order-item.equipment');item.querySelector('[data-field=description]').value='XM7-40';item.querySelector('[data-field=supplyMode]').value='single';item.querySelector('[data-field=quantity]').value='10';item.querySelector('[data-field=quantity]').dispatchEvent(new window.Event('input',{bubbles:true}));doc.getElementById('saveClientOrder').click();await until(()=>doc.getElementById('clientOrderModal').hidden);const saved=env.sqlite.prepare("SELECT order_ref,payload FROM client_orders WHERE id!=? AND order_ref='5000-2'").get(id);assert.equal(saved.order_ref,'5000-2');const savedPayload=JSON.parse(saved.payload);assert.equal(savedPayload.contractLink.signatureDate,'2026-10-01');assert.equal(savedPayload.orderValue,12000);assert.equal(savedPayload.rental.monthlyValue,1000);doc.querySelector('[data-view=contracts]').click();await window.BorealContracts.refresh();doc.querySelector(`[data-open-contract="${id}"]`).click();await until(()=>doc.getElementById('contractDetail').textContent.includes('5000-2'));assert.match(doc.getElementById('contractDetail').textContent,/5000-1/);assert.match(doc.getElementById('contractDetail').textContent,/2\.000,00/);doc.getElementById('contractClose').click();window.eval("activityRecords.push({id:986,client:'Cagece',state:'MG',subject:'Locação Cagece',project:'Locação Cagece',projectExplicit:true,owner:'Danielle',priority:'Normal',type:'Tarefa',date:'2026-11-10',time:'09:00',completed:false,stage:'Contato',notes:[]});renderActivities()");doc.querySelector('[data-view=activities]').click();window.openActivityDetail(986);doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('clientOrderModal').hidden&&!doc.getElementById('orderFields').disabled);const movement=doc.getElementById('orderMovement');movement.value='Backup';movement.dispatchEvent(new window.Event('change',{bubbles:true}));const parent=doc.getElementById('orderContractParent');assert.equal(doc.getElementById('orderContractParentLabel').hidden,false);assert.ok([...parent.options].some(o=>o.value===id));parent.value=id;parent.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(doc.getElementById('orderValue').value,'0,00');assert.equal(doc.getElementById('orderCompany').value,'Boreal');assert.deepEqual(page.errors,[]);}finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Dispatch can compare and restore the exact stock reservation before saving',async()=>{
 const env=environment(),id=crypto.randomUUID(),payload={id,revision:0,snapshot:{project:'Conferência',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,items:[{kind:'accessory',description:'Cabo',quantity:2}],delivery:{},notes:''};env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,created_at) VALUES ('cab','CAB','Cabo','accessory','2026-10-01')").run();env.sqlite.prepare("INSERT INTO inventory_movements VALUES ('entry-cab','cab',10,'2026-10-01','entry',NULL,'{}','',1,'fixture','2026-10-01')").run();assert.equal((await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),env)).status,201);const w={company:'Boreal',warrantyMonths:0,saleAt:'2026-10-01',flowVersion:2,batchItems:[2],stockReservation:{lines:[{itemId:'cab',quantity:2,name:'Cabo',sku:'CAB'}]},billings:[{batch:1,status:'pending'}],events:[]};env.sqlite.prepare("UPDATE client_orders SET status='dispatch_preparing',order_ref='5975',workflow=? WHERE id=?").run(JSON.stringify(w),id);const page=await createPage(env),{doc,window}=page;
 try{doc.querySelector('[data-view="dispatch"]').click();await until(()=>doc.querySelector(`#dispatchBoard [data-workflow-order="${id}"]`));doc.querySelector(`#dispatchBoard [data-workflow-order="${id}"]`).click();await until(()=>doc.querySelector('#dispatchRestoreReservation'));assert.match(doc.querySelector('.inv-reserved-reference').textContent,/2 × Cabo/);const form=doc.getElementById('workflowForm'),qty=doc.querySelector('#dispatchStockLines input');qty.value='1';qty.dispatchEvent(new window.Event('input',{bubbles:true}));form.elements.carrier.value='Interna';form.elements.carrier.dispatchEvent(new window.Event('change',{bubbles:true}));form.elements.volumeCount.value='1';form.querySelector('[name="serialChecked"][value="yes"]').checked=true;doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowError').textContent.includes('reservado 2, na Expedição 1'));assert.equal(env.sqlite.prepare('SELECT revision FROM client_orders WHERE id=?').get(id).revision,1);doc.getElementById('dispatchRestoreReservation').click();assert.equal(doc.querySelector('#dispatchStockLines input').value,'2');doc.getElementById('workflowSubmit').click();await until(()=>doc.getElementById('workflowOverlay').hidden);assert.equal(JSON.parse(env.sqlite.prepare('SELECT workflow FROM client_orders WHERE id=?').get(id).workflow).shipping.stockLines[0].quantity,2);assert.deepEqual(page.errors,[]);}finally{await window.BorealFlushActivities?.();page.dom.window.close();}
});

test('Entry correction accepts serials on an existing nonserialized receipt without adding stock',async()=>{
 const env=environment();env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,minimum,created_at) VALUES ('late-ui','LATE','XM7-40','equipment',0,0,'date')").run();env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES ('late-entry','late-ui',2,'2026-11-17','entry','{\"reference\":\"NF 12\"}','',1,'fixture','date')").run();
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();window.BorealInventory.openSection('movements');await until(()=>doc.querySelector('[data-authorized-edit="late-entry"]'));doc.querySelector('[data-authorized-edit="late-entry"]').click();await until(()=>doc.querySelector('.inv-correction-overlay form [name="serialMode"]'));let f=doc.querySelector('.inv-correction-overlay form');assert.equal(f.elements.serialMode.value,'identify');assert.match(f.textContent,/2 unidade\(s\) sem serial/);
  f.elements.serials.value='000UI1\n000UI2';f.elements.reason.value='Seriais não informados na entrada';f.elements.confirmed.checked=true;f.querySelector('[type=submit]').click();await until(()=>!doc.querySelector('.inv-correction-overlay'));assert.equal(env.sqlite.prepare('SELECT balance FROM inventory_items').get().balance,2);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM inventory_movements').get().n,1);assert.equal(env.sqlite.prepare('SELECT count(*) n FROM inventory_serial_units').get().n,2);
  doc.querySelector('[data-authorized-edit="late-entry"]').click();await until(()=>doc.querySelector('.inv-correction-overlay form [name="serialMode"]'));f=doc.querySelector('.inv-correction-overlay form');assert.equal(f.elements.serialMode.value,'quantity');assert.match(f.textContent,/000UI1/);assert.match(doc.querySelector('.inv-correction-history').textContent,/Seriais incluídos na entrada: 000UI1, 000UI2/);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Catalog item editor saves equipment or accessory type with the same item and balance',async()=>{
 const env=environment();env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,minimum,created_at) VALUES ('kind-ui','BAT-DT30','Bateria DT30','equipment',10,0,'date')").run();const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();window.BorealInventory.openSection('entry');await until(()=>doc.querySelector('[data-edit-item="kind-ui"]'));doc.querySelector('[data-edit-item="kind-ui"]').click();let f=doc.querySelector('#inventoryItemOverlay form');assert.equal(f.elements.kind.value,'equipment');f.elements.kind.value='accessory';f.querySelector('[type=submit]').click();await until(()=>!doc.getElementById('inventoryItemOverlay'));assert.equal(env.sqlite.prepare("SELECT kind FROM inventory_items WHERE id='kind-ui'").get().kind,'accessory');assert.equal(env.sqlite.prepare('SELECT balance FROM inventory_items').get().balance,10);doc.querySelector('[data-edit-item="kind-ui"]').click();f=doc.querySelector('#inventoryItemOverlay form');assert.equal(f.elements.kind.value,'accessory');assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Commercial users consult another consultants active and completed activities while landing on their own activities',async()=>{
 const env=environment(),{applyImport}=await import('../server/imports.mjs'),now='2026-11-17',uid='88888888-8888-4888-8888-888888888888',other='99999999-9999-4999-8999-999999999999',token='shared-consult-ui';
 for(const [id,name] of [[uid,'Nicholas'],[other,'Talita']])env.sqlite.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,?,'commercial',?,'fixture',0,1,'fixture',?,?)").run(id,name+'@example.test',name,name,now,now);
 env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),uid,Date.now()+60000);
 const rows=[{kind:'Clientes',row:{importar:'SIM',cliente_id:'N',nome:'Cliente Nicholas',estado:'MG',consultor_destino:'Nicholas'}},{kind:'Clientes',row:{importar:'SIM',cliente_id:'T',nome:'Cliente Talita',estado:'MG',consultor_destino:'Talita'}},...[[1,'N','Nicholas','Minha atividade','NÃO','Minha conversa'],[2,'T','Talita','Atendimento da Talita','NÃO','Proposta em acompanhamento'],[3,'T','Talita','Conversa concluída','SIM','Histórico para cobertura de ausência']].map(([id,client,owner,subject,done,note])=>({kind:'Atividades',row:{importar:'SIM',atividade_id:'SHARED-'+id,cliente_id:client,assunto:subject,consultor_destino:owner,concluida:done,data_vencimento:now,nota:note}}))];
 await applyImport(env,{filename:'shared.xlsx',rows},{role:'admin',authId:'fixture'});const before=env.sqlite.prepare("SELECT payload FROM client_profiles WHERE json_extract(payload,'$.legalName')='Cliente Talita'").get().payload;
 const page=await createPage(env,{},token,'boreal.example'),{doc,window}=page;
 try{
  assert.equal(doc.querySelector('.view.active').id,'activities');assert.equal(doc.getElementById('activityOwnerFilter').value,'Nicholas');assert.match(doc.getElementById('taskRows').textContent,/Minha atividade/);assert.doesNotMatch(doc.getElementById('taskRows').textContent,/Atendimento da Talita/);
  doc.getElementById('activityOwnerPickerButton').click();doc.querySelector('#activityOwnerMenu [data-owner="Talita"]').click();assert.match(doc.getElementById('taskRows').textContent,/Atendimento da Talita/);assert.doesNotMatch(doc.getElementById('taskRows').textContent,/Minha atividade/);assert.equal(doc.querySelector('#taskRows [data-complete-activity]').disabled,true);
  doc.getElementById('activityOwnerPickerButton').click();doc.querySelector('#activityOwnerMenu [data-owner="Todos os responsáveis"]').click();assert.match(doc.getElementById('taskRows').textContent,/Minha atividade/);assert.match(doc.getElementById('taskRows').textContent,/Atendimento da Talita/);
  const search=doc.getElementById('globalSearch');search.value='Cliente Talita';search.dispatchEvent(new window.Event('input',{bubbles:true}));assert.match(doc.getElementById('taskRows').textContent,/Conversa concluída/);
  doc.querySelector('#taskRows [data-open-activity]').click();await until(()=>!doc.getElementById('historyEmailStatus').textContent.includes('Carregando'));doc.querySelector('[data-client-filter="all"]').click();assert.match(doc.getElementById('detailFocus').textContent,/Histórico para cobertura de ausência/);assert.equal(doc.getElementById('editSelectedClientProject').disabled,true);assert.ok([...doc.querySelectorAll('#detailFocus [data-edit-focus]')].every(b=>b.hidden));assert.ok([...doc.querySelectorAll('#detailFocus [data-project-stage]')].every(b=>b.disabled));assert.equal(doc.getElementById('detailOwnerName').textContent,'Talita');
  doc.getElementById('closeActivityDetail').click();doc.getElementById('myActivitiesButton').click();await until(()=>!doc.getElementById('myActivitiesButton').disabled);assert.equal(doc.getElementById('activityOwnerFilter').value,'Nicholas');assert.match(doc.getElementById('taskRows').textContent,/Minha atividade/);assert.doesNotMatch(doc.getElementById('taskRows').textContent,/Atendimento da Talita/);await window.BorealFlushActivities();assert.equal(env.sqlite.prepare("SELECT payload FROM client_profiles WHERE json_extract(payload,'$.legalName')='Cliente Talita'").get().payload,before);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Commercial users open their own activities and may change the owner filter',async()=>{
 const env=environment();const {applyImport}=await import('../server/imports.mjs');
 await applyImport(env,{filename:'atividades.xlsx',rows:[{kind:'Clientes',row:{importar:'SIM',cliente_id:'START',nome:'Cliente Inicial',estado:'MG',consultor_destino:'Danielle'}},{kind:'Atividades',row:{importar:'SIM',atividade_id:'START-A',cliente_id:'START',assunto:'Atividade da Danielle',consultor_destino:'Danielle',concluida:'NÃO',data_vencimento:'2026-10-23'}}]},{role:'admin',authId:'fixture'});
 const page=await createPage(env,{},'fixture-admin-session','boreal.example');try{const {doc,window}=page;await window.BorealImportsReady;await until(()=>doc.getElementById('activityOwnerFilter').value==='Danielle');assert.equal(doc.querySelector('.view.active').id,'activities');assert.match(doc.getElementById('taskRows').textContent,/Atividade da Danielle/);const filter=doc.getElementById('activityOwnerFilter');filter.value='Todos os responsáveis';filter.dispatchEvent(new window.Event('change'));await window.BorealReloadActivityOwners();assert.equal(filter.value,'Todos os responsáveis');assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}
});

test('Camera kit entry opens camera charger and base columns and saves their serials',async()=>{
 const env=environment();for(const [id,kind,name] of [['cam-ui','equipment','Câmera MiuFly Body EH15'],['charger-ui','accessory','Carregador Camera EH15'],['base-ui','accessory','Base Carregador Camera EH15']])env.sqlite.prepare('INSERT INTO inventory_items (id,sku,name,manufacturer,kind,condition,created_at) VALUES (?,?,?,?,?,?,?)').run(id,id,name,'MiuFly',kind,'new','2026-11-13');env.sqlite.prepare('INSERT INTO inventory_kits VALUES (?,?,?,?)').run('kit-camera','Câmera MiuFly Body EH15',JSON.stringify(['cam-ui','charger-ui','base-ui'].map(itemId=>({itemId,quantity:1}))),'date');const page=await createPage(env,{},'fixture-admin-session','boreal.example'),{doc,window}=page;
 try{doc.querySelector('[data-view="stock"]').click();doc.querySelector('[data-inv-tab="entry"]').click();await until(()=>doc.getElementById('inventoryKitEntry')?.elements.kitId.querySelector('[value="kit-camera"]'));const form=doc.getElementById('inventoryKitEntry');form.elements.location.value='Boreal';form.elements.kitId.value='kit-camera';form.elements.condition.value='new';form.elements.quantity.value='1';form.elements.reference.value='NF CAMERA';form.querySelector('[data-entry-serial-open]').click();assert.match(form.querySelector('[data-entry-serial-head]').textContent,/BASE DE CARREGADOR/);assert.doesNotMatch(form.querySelector('[data-entry-serial-head]').textContent,/BATERIA/);for(const [kind,value] of [['equipment','CAM1'],['charger','CHG1'],['base','BASE1']])form.querySelector(`[data-entry-col="${kind}"]`).value=value;form.querySelector('[data-entry-serial-check]').click();await until(()=>form.querySelector('[data-entry-serial-feedback]').textContent.includes('Seriais conferidos'));form.querySelector('[type="submit"]').click();await until(()=>env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_serial_units').get().n===3);assert.equal(env.sqlite.prepare("SELECT kind FROM inventory_serial_units WHERE serial='BASE1'").get().kind,'base');assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}
});

test('Camera dispatch table uses the base serial instead of a battery or seal',async()=>{
 const page=await createPage(environment()),{doc,window}=page;try{const target=doc.createElement('div');doc.body.append(target);await window.BorealSerialStock.attachDispatch(target,{id:'camera',items:[{kind:'equipment',brand:'MiuFly',description:'Câmera Body EH15',quantity:1}],workflow:{shipping:{}}});assert.ok(target.querySelector('[data-serial-column="base"]'));assert.equal(target.querySelector('[data-serial-column="battery"]'),null);assert.equal(target.querySelector('[data-serial-column="seal"]'),null);const head=target.querySelector('thead').textContent;assert.match(head,/BASE DE CARREGADOR/);assert.doesNotMatch(head,/BATERIA|LACRE/);const input=target.querySelector('[data-serial-column="equipment"]'),event=new window.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{getData:()=> 'CAM-1\tFONTE-1\tBASE-1'}});input.dispatchEvent(event);assert.equal(target.querySelector('[data-serial-column="charger"]').value,'FONTE-1');assert.equal(target.querySelector('[data-serial-column="base"]').value,'BASE-1');assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}
});

test('Commercial user transfers another consultants account and sees who made the change',async()=>{
 const {env}=await noteFixture(),now='2026-11-16',uid='88888888-8888-4888-8888-888888888888',target='99999999-9999-4999-8999-999999999999',token='transfer-ui';for(const [id,name] of [[uid,'Talita'],[target,'Nicholas']])env.sqlite.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,?,'commercial',?,'fixture',0,1,'fixture',?,?)").run(id,name+'@example.test',name,name,now,now);env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),uid,Date.now()+60000);
 const client=env.sqlite.prepare("SELECT id FROM client_profiles WHERE json_extract(payload,'$.legalName')='Cebi'").get();env.sqlite.prepare("UPDATE client_profiles SET payload=json_set(payload,'$.consultant','Danielle') WHERE id=?").run(client.id);env.sqlite.prepare("UPDATE import_records SET payload=json_set(payload,'$.owner','Talita') WHERE client_id=? AND kind='Atividades'").run(client.id);
 const page=await createPage(env,{},token,'boreal.example'),{doc,window}=page;try{const record=window.eval("activityRecords.find(r=>r.client==='Cebi')");window.openActivityDetail(record.id);assert.equal(doc.getElementById('detailOwnerName').textContent,'Danielle');assert.equal(doc.getElementById('changeDetailOwner').hidden,false);doc.getElementById('changeDetailOwner').click();doc.getElementById('detailOwnerSelect').value='Nicholas';doc.getElementById('saveDetailOwner').click();await until(()=>doc.getElementById('detailOwnerName').textContent==='Nicholas');await until(()=>doc.getElementById('detailTimeline').textContent.includes('Alterado por Talita'));assert.match(doc.getElementById('detailTimeline').textContent,/Danielle → Nicholas/);assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}
});

test('Commercial user can locate and transfer an account outside their current client list',async()=>{
 const {env}=await noteFixture(),now='2026-11-16',uid='88888888-8888-4888-8888-888888888888',token='directory-ui';env.sqlite.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,'Talita','commercial','Talita','fixture',0,1,'fixture',?,?)").run(uid,'talita@example.test',now,now);env.sqlite.prepare('INSERT INTO app_sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'),uid,Date.now()+60000);const client=env.sqlite.prepare("SELECT id FROM client_profiles WHERE json_extract(payload,'$.legalName')='Outra empresa'").get();
 const page=await createPage(env,{},token,'boreal.example'),{doc,window}=page;try{assert.ok(window.BorealClients.getById(client.id));const panel=doc.querySelector('.client-transfer-panel'),form=panel.querySelector('form');form.elements.query.value='Outra empresa';form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await until(()=>panel.querySelector('[data-choice="0"]'));panel.querySelector('[data-choice="0"]').value='Talita';panel.querySelector('[data-transfer="0"]').click();await until(()=>panel.querySelector('[data-result="0"]').textContent.includes('registrado'));assert.equal(JSON.parse(env.sqlite.prepare('SELECT payload FROM client_profiles WHERE id=?').get(client.id).payload).consultant,'Talita');assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}
});
test('Commercial order offers optional Trade-in with multiple models',async()=>{const page=await createPage(environment()),{doc,window}=page;try{doc.querySelector('[data-view="activities"]').click();window.openActivityDetail(window.eval('activityRecords[0].id'));doc.getElementById('generateOrderBtn').click();await until(()=>!doc.getElementById('orderFields').disabled);const select=doc.getElementById('orderTradeIn');assert.equal(select.value,'no');assert.equal(doc.getElementById('orderTradeFields').hidden,true);select.value='yes';select.dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(doc.getElementById('orderTradeFields').hidden,false);doc.getElementById('orderTradeAdd').click();assert.equal(doc.querySelectorAll('[data-trade-model]').length,2);assert.ok([...doc.querySelectorAll('[data-trade-model]')].every(input=>input.required));select.value='no';select.dispatchEvent(new window.Event('change',{bubbles:true}));assert.ok([...doc.querySelectorAll('[data-trade-model]')].every(input=>!input.required&&input.disabled));assert.deepEqual(page.errors,[]);}finally{page.dom.window.close();}});
test('Stock records tracking before delivery and displays saved tracking and receiver when reopening the order',async()=>{
 const env=environment(),id=crypto.randomUUID(),p={id,revision:0,snapshot:{project:'Rastreio',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7',quantity:1}],notes:''};
 assert.equal((await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)}),env)).status,201);
 env.sqlite.prepare("UPDATE client_orders SET status='dispatched',workflow=? WHERE id=?").run(JSON.stringify({saleAt:'2026-10-13',warrantyMonths:12,dispatchAt:'2026-10-20',events:[],shipping:{}}),id);
 const page=await createPage(env),{doc,window}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector('#stockBoard [data-workflow-order]'));doc.querySelector('#stockBoard [data-workflow-order]').click();
  const f=doc.getElementById('workflowForm');f.elements.confirmedBy.value='Maria';f.elements.receivedAt.value='2026-10-21';f.elements.trackingCode.value='TRACK-123';doc.getElementById('stockSaveTracking').click();await until(()=>doc.getElementById('stockTrackingStatus').textContent.includes('salvo'));
  let row=env.sqlite.prepare('SELECT status,workflow FROM client_orders WHERE id=?').get(id);assert.equal(row.status,'dispatched');assert.equal(JSON.parse(row.workflow).tracking.code,'TRACK-123');
  assert.match(doc.querySelector('#workflowBody .workflow-events').textContent,/TRACK-123/);assert.match(doc.getElementById('workflowDeliverySummary').textContent,/TRACK-123/);assert.equal(f.elements.confirmedBy.value,'Maria');assert.equal(f.elements.receivedAt.value,'2026-10-21');
  doc.getElementById('workflowSubmit').click();await until(()=>env.sqlite.prepare('SELECT status FROM client_orders WHERE id=?').get(id).status==='completed');row=env.sqlite.prepare('SELECT workflow FROM client_orders WHERE id=?').get(id);assert.equal(JSON.parse(row.workflow).deliveries[0].confirmedBy,'Maria');await until(()=>doc.getElementById('workflowOverlay').hidden);
  await window.BorealOrderFlow.refresh();doc.querySelector(`#stockBoard [data-stage="completed"] [data-workflow-order="${id}"]`).click();
  const summary=doc.getElementById('workflowDeliverySummary').textContent;assert.match(summary,/TRACK-123/);assert.match(summary,/Maria/);assert.match(summary,/21\/10\/2026/);
  const history=[...doc.querySelectorAll('#workflowBody .workflow-events li')];assert.match(history.find(n=>n.textContent.includes('Rastreamento registrado')).textContent,/TRACK-123/);const delivery=history.find(n=>n.textContent.includes('Entrega confirmada'));assert.match(delivery.textContent,/TRACK-123/);assert.match(delivery.textContent,/Maria/);assert.match(delivery.textContent,/21\/10\/2026/);
  assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});

test('Historical delivery events keep each shipment tracking and receiver distinct and escape displayed values',async()=>{
 const env=environment(),id=crypto.randomUUID(),p={id,revision:0,snapshot:{project:'Remessas',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7',quantity:2}],notes:''};
 assert.equal((await worker.fetch(request('/api/client-orders?client=Teste&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)}),env)).status,201);
 const deliveries=[{number:1,quantities:[1],dispatchAt:'2026-10-20',receivedAt:'2026-10-21',tracking:{code:'FIRST-123'},confirmedBy:'Ana'},{number:2,quantities:[1],dispatchAt:'2026-10-23',receivedAt:'2026-10-24',tracking:{code:'SECOND-456 <b>code</b>'},confirmedBy:'João <b>Silva</b>'}],events=[{action:'created',label:'Pedido gerado',at:'2026-10-19T12:00:00Z'},...deliveries.map(d=>({action:'stock_complete',label:'Entrega confirmada no cliente',at:d.receivedAt+'T12:00:00Z',receivedAt:d.receivedAt,trackingCode:d.tracking.code,confirmedBy:d.confirmedBy,deliveryNumber:d.number}))];
 env.sqlite.prepare("UPDATE client_orders SET status='completed',workflow=? WHERE id=?").run(JSON.stringify({saleAt:'2026-10-13',receivedAt:'2026-10-21',events,deliveries}),id);
 const page=await createPage(env),{doc}=page;
 try{
  doc.querySelector('[data-view="stock"]').click();await until(()=>doc.querySelector(`#stockBoard [data-workflow-order="${id}"]`));doc.querySelector(`#stockBoard [data-workflow-order="${id}"]`).click();
  const history=doc.querySelectorAll('#workflowBody .workflow-events li');assert.match(history[1].textContent,/FIRST-123.*Ana/);assert.doesNotMatch(history[1].textContent,/SECOND|João/);assert.match(history[2].textContent,/SECOND-456 <b>code<\/b>.*João <b>Silva<\/b>/);assert.doesNotMatch(history[2].textContent,/FIRST|Ana/);assert.equal(history[2].querySelector('b'),null);
  const summary=doc.getElementById('workflowDeliverySummary');assert.match(summary.textContent,/SECOND-456 <b>code<\/b>/);assert.match(summary.textContent,/João <b>Silva<\/b>/);assert.equal(summary.querySelector('p b'),null);assert.deepEqual(page.errors,[]);
 }finally{page.dom.window.close();}
});
