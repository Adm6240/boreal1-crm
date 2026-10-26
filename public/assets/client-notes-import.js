(() => {
 'use strict';
 const el=id=>document.getElementById(id),mode=el('importMode');if(!mode)return;
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 mode.add(new Option('Notas dos clientes · Pipedrive','client-notes'));
 const panel=document.createElement('div');panel.id='clientNotesImportPanel';panel.hidden=true;el('pipedriveImportPanel').before(panel);
 panel.innerHTML='<section class="settings-card"><h3>Importar notas dos clientes</h3><p>Selecione a exportação de Notas do Pipedrive. As notas serão vinculadas apenas aos clientes da última base importada. Autor, datas, formatação e marcação de nota fixada são preservados.</p><label>Planilha de notas · Excel ou CSV, até 20 MB<input id="notesImportFile" type="file" accept=".xlsx,.xls,.csv"></label><div class="notes-import-actions"><button type="button" class="secondary" id="notesImportPreview" disabled>Conferir notas e clientes</button><button type="button" class="primary" id="notesImportApply" disabled>Importar notas conferidas</button></div><label class="notes-import-confirm"><input id="notesImportConfirmed" type="checkbox"> Conferi os vínculos das notas com os clientes.</label><p id="notesImportStatus" class="notes-import-status" role="status" aria-live="polite"></p><div id="notesImportResults"></div></section>';
 let busy=false,prepared=null,filename='',sourceHash='',data=[];
 const status=value=>el('notesImportStatus').textContent=value;
 function lock(value){busy=value;for(const id of ['notesImportFile','notesImportPreview','notesImportConfirmed','notesImportApply'])el(id).disabled=value;el('notesImportPreview').disabled=value||!data.length;el('notesImportApply').disabled=value||!prepared?.some(batch=>batch.counts.ready)||!el('notesImportConfirmed').checked;}
 function invalidate(){prepared=null;el('notesImportConfirmed').checked=false;el('notesImportResults').replaceChildren();lock(false);}
 async function api(path,body){const response=await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw new Error(result.error||'Não foi possível importar as notas.');return result;}
 async function reader(){if(window.XLSX)return;await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='assets/xlsx.min.js';script.onload=resolve;script.onerror=()=>{script.remove();reject(new Error('Não foi possível carregar o leitor Excel.'));};document.body.append(script);});}
 const base=rows=>({format:'pipedrive-client-notes-v1',filename,sourceHash,rows});
 el('notesImportFile').addEventListener('change',async()=>{
  if(busy)return;data=[];invalidate();const file=el('notesImportFile').files?.[0];if(!file)return;
  if(file.size>20*1024*1024){status('O limite é 20 MB por arquivo.');return;}
  lock(true);status('Lendo a planilha de notas…');
  try{await reader();const bytes=await file.arrayBuffer(),book=XLSX.read(bytes,{cellDates:false,dateNF:'yyyy-mm-dd hh:mm:ss'});data=BorealNotesParser.parse(XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{defval:'',raw:false}));filename=file.name;sourceHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(byte=>byte.toString(16).padStart(2,'0')).join('');status(`${data.length.toLocaleString('pt-BR')} notas lidas. Clique em Conferir notas e clientes.`);}catch(error){data=[];status(error.message);}finally{lock(false);}
 });
 function show(results){
  const counts={selected:0,ready:0,duplicates:0,excluded:0},valid=[],issues=[];
  for(const batch of results){for(const key of Object.keys(counts))counts[key]+=batch.counts[key]||0;valid.push(...batch.ready);issues.push(...batch.issues);}
  el('notesImportResults').innerHTML=`<div class="import-summary">${[[counts.selected,'Lidas'],[counts.ready,'Prontas'],[counts.duplicates,'Já importadas'],[counts.excluded,'Fora da importação']].map(([count,label])=>`<div><b>${count.toLocaleString('pt-BR')}</b><span>${label}</span></div>`).join('')}</div><h4>Prévia · até 50 notas</h4><div class="notes-import-table"><table><thead><tr><th>ID</th><th>Cliente</th><th>Autor</th><th>Data original</th><th>Vínculo confirmado por</th></tr></thead><tbody>${valid.slice(0,50).map(note=>`<tr><td>${escape(note.id)}</td><td>${escape(note.client)}</td><td>${escape(note.author)}</td><td>${escape(note.addedAt)}</td><td>${escape(note.method)}</td></tr>`).join('')||'<tr><td colspan="5">Nenhuma nota nova com vínculo confirmado.</td></tr>'}</tbody></table></div>${issues.length?`<h4>Notas não importadas · até 50 registros</h4><div class="notes-import-table"><table><thead><tr><th>Linha / ID</th><th>Referência do cliente</th><th>Motivo</th></tr></thead><tbody>${issues.slice(0,50).map(issue=>`<tr><td>${escape(issue.line)} / ${escape(issue.id)}</td><td>${escape(issue.client)}</td><td>${escape(issue.message)}</td></tr>`).join('')}</tbody></table></div><button type="button" class="secondary" id="notesImportIssues">Baixar lista completa de pendências</button>`:''}`;
  if(issues.length)el('notesImportIssues').onclick=()=>{const cell=value=>'"'+String(value??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"',csv='\ufeff'+[['Linha','ID da nota','Cliente','Motivo'],...issues.map(issue=>[issue.line,issue.id,issue.client,issue.message])].map(row=>row.map(cell).join(';')).join('\r\n'),url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='Notas_Pendencias_Boreal.csv';link.click();URL.revokeObjectURL(url);};
  return counts;
 }
 el('notesImportPreview').onclick=async()=>{
  if(busy||!data.length)return;invalidate();lock(true);const results=[];
  try{for(let start=0;start<data.length;start+=100){status(`Conferindo ${Math.min(start+100,data.length)} de ${data.length} notas…`);results.push(await api('/api/imports/notes/preview',base(data.slice(start,start+100))));}prepared=results;const counts=show(results);status(`Conferência concluída: ${counts.ready} notas novas com vínculo confirmado. Marque a conferência para importar.`);}catch(error){prepared=null;status(error.message);}finally{lock(false);}
 };
 el('notesImportConfirmed').onchange=()=>lock(false);
 el('notesImportApply').onclick=async()=>{
  if(busy||!prepared||!el('notesImportConfirmed').checked)return;lock(true);let imported=0;
  try{for(let index=0;index<prepared.length;index++){const preview=prepared[index];if(!preview.counts.ready)continue;status(`Importando lote ${index+1} de ${prepared.length}…`);const result=await api('/api/imports/notes/apply',{...base(data.slice(index*100,index*100+100)),previewId:preview.previewId,baselineHash:preview.baselineHash,epoch:preview.epoch});imported+=result.counts.ready;}prepared=null;el('notesImportConfirmed').checked=false;status(`Importação concluída: ${imported} notas gravadas. Elas aparecem no histórico do cliente e podem ser expandidas ou recolhidas.`);if(window.currentClientHistoryRecord)window.BorealHistory?.render(window.currentClientHistoryRecord);}catch(error){prepared=null;status(`${imported} notas gravadas. ${error.message} Confira novamente o mesmo arquivo para retomar; as notas já importadas serão ignoradas.`);}finally{lock(false);}
 };
 function select(){panel.hidden=mode.value!=='client-notes'||window.BorealAuth?.user?.role!=='admin';}
 mode.addEventListener('change',select);window.BorealAuth.ready.then(select);
})();
