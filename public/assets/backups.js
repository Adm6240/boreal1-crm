(() => {
 'use strict';
 const labels={syncing:'Enviando cópia ao Centro',capturing:'Criando cópia consistente dos dados',database:'Copiando os dados',inventory:'Identificando arquivos',files:'Copiando arquivos',verify:'Verificando integridade',complete:'Concluído e verificado',failed:'Falhou',busy:'Já existe uma execução em andamento',deleting:'Removendo cópia vencida'};
 BorealAuth.ready.then(user=>{
  if(user.role!=='admin')return;
  const host=document.querySelector('[data-settings-pane="users"]');if(!host)return;
  const section=document.createElement('section');section.className='user-form';section.innerHTML='<h3 class="wide">Backup do Boreal</h3><p class="wide">Cópias privadas dos dados e arquivos. Rotina diária às 03h de Brasília, com retenção de 30 dias. O computador pode ficar desligado. O agendamento só estará ativo após a conexão e confirmação da rotina na nuvem.</p><div class="wide"><button type="button" class="primary" id="backupRun">Fazer backup agora</button> <button type="button" class="secondary" id="backupRefresh">Atualizar lista</button></div><p class="wide" id="backupStatus" role="status" aria-live="polite"></p><div class="wide" id="backupList"></div><p class="wide">O arquivo baixado contém dados confidenciais. Guarde-o em um local protegido. A restauração deve ser validada numa base separada antes de substituir os dados do sistema.</p>';
  host.append(section);const el=id=>section.querySelector('#'+id),escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));let running=false;
  async function api(path,data){const r=await fetch('/api/admin/backups'+path,{method:data?'POST':'GET',...(data?{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Não foi possível acessar os backups.');return d;}
  async function load(){const d=await api('');el('backupList').innerHTML=d.backups.length?d.backups.map(b=>`<article class="user-row"><div><b>${escape(new Date(b.createdAt).toLocaleString('pt-BR'))}</b><small>${escape(labels[b.status]||b.status)}</small><small>${Number(b.rows||0).toLocaleString('pt-BR')} registros · ${Number(b.files||0).toLocaleString('pt-BR')} arquivos</small>${b.error?`<small>${escape(b.error)}</small>`:''}</div>${b.status==='complete'?`<div>${Array.from({length:b.volumes||1},(_,i)=>`<a class="secondary" href="/api/admin/backups/${encodeURIComponent(b.id)}/download?volume=${i+1}" download>Baixar${b.volumes>1?' volume '+(i+1):' cópia'}</a>`).join(' ')}</div>`:''}</article>`).join(''):'<p>Nenhuma cópia concluída ainda.</p>';}
  el('backupRefresh').onclick=()=>load().catch(e=>el('backupStatus').textContent=e.message);
  el('backupRun').onclick=async()=>{
   if(running)return;running=true;el('backupRun').disabled=true;let runId;const requestId=crypto.randomUUID();
   try{for(let i=0;i<600;i++){
    const r=await api('/run',{requestId,...(runId?{runId}:{})});if(r.id)runId=r.id;
    el('backupStatus').textContent=(labels[r.status]||r.status)+(r.progress?` · ${r.progress.rows} registros · ${r.progress.files} arquivos`:'');
    if(r.status==='failed')throw new Error(r.error||'O backup falhou. As cópias anteriores foram preservadas.');
    if(r.status==='syncing'&&r.remoteSync?.error)throw new Error('Backup local concluído. Envio ao Centro pendente: '+r.remoteSync.error);
    if(r.status==='complete'&&!r.cleanupPending){el('backupStatus').textContent=r.remoteSync?.complete?'Backup verificado no Workstation e recebido pelo Centro.':'Backup local concluído. '+(r.remoteSync?.error||'Envio ao Centro não confirmado.');break;}
    if(r.remoteSync&&!r.remoteSync.complete&&r.remoteSync.total)el('backupStatus').textContent=`Enviando ao Centro: ${r.remoteSync.received}/${r.remoteSync.total} volumes confirmados`;
    if(i===599)throw new Error('A execução está demorando. Atualize a lista para verificar o estado.');
    await new Promise(resolve=>setTimeout(resolve,r.status==='busy'?10000:1000));
   }await load();}catch(e){el('backupStatus').textContent=e.message;await load().catch(()=>{});}finally{running=false;el('backupRun').disabled=false;}
  };
  load().catch(e=>el('backupStatus').textContent=e.message);
 });
})();
