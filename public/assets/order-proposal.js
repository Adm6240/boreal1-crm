(() => {
 'use strict';
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const url=order=>'/api/orders/'+encodeURIComponent(order.id)+'/proposal';
 function validate(file){if(!file||!file.name.toLowerCase().endsWith('.pdf'))throw new Error('Selecione a proposta em PDF.');if(!file.size||file.size>15*1024*1024)throw new Error('A proposta PDF deve ter até 15 MB.');if(file.name.length>180)throw new Error('O nome do PDF deve ter até 180 caracteres.');}
 async function upload(order,file){
  validate(file);
  const response=await fetch(url(order),{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/pdf','X-File-Name':encodeURIComponent(file.name),'X-Order-Revision':String(order.revision)},body:file});
  let data;try{data=await response.json();}catch{throw new Error('Não foi possível confirmar o envio da proposta. Reabra o pedido para conferir antes de tentar novamente.');}
  if(!response.ok)throw new Error(data.error||'Não foi possível anexar a proposta.');return data.order;
 }
 function summary(order){const p=order?.workflow?.proposal;return p?`<p><a href="${url(order)}" target="_blank" rel="noopener">Baixar proposta PDF · ${esc(p.name)}</a></p><p class="order-help">${(p.size/1024/1024).toLocaleString('pt-BR',{maximumFractionDigits:2})} MB · Anexada em ${esc(new Date(p.uploadedAt).toLocaleString('pt-BR'))} por ${esc(p.uploadedBy)}. Arquivo preservado neste pedido.</p>`:'<p class="order-help">Nenhuma proposta PDF anexada.</p>';}
 function mount(host,order,onUploaded){
  const editable=['admin','coordinator','commercial','ceo'].includes(window.BorealAuth?.user?.role)&&!order.workflow?.proposal;
  host.innerHTML=`<section class="order-proposal"><h3>Proposta PDF</h3>${summary(order)}${editable?'<label class="order-label">Anexar proposta PDF<input type="file" accept=".pdf,application/pdf" data-proposal-file></label><p class="order-help">Um PDF de até 15 MB, compartilhado entre os setores. Após anexado, o arquivo será preservado.</p><button type="button" class="secondary" data-proposal-upload>Anexar proposta</button><p role="status" aria-live="polite" data-proposal-status></p>':''}</section>`;
  if(!editable)return;
  host.querySelector('[data-proposal-upload]').onclick=async()=>{
   const button=host.querySelector('[data-proposal-upload]'),input=host.querySelector('[data-proposal-file]'),status=host.querySelector('[data-proposal-status]');
   try{validate(input.files[0]);button.disabled=true;input.disabled=true;status.textContent='Enviando proposta…';const saved=await upload(order,input.files[0]);onUploaded(saved);mount(host,saved,onUploaded);}
   catch(error){status.textContent=error.message;button.disabled=false;input.disabled=false;}
  };
 }
 window.BorealProposal={upload,validate,summary,mount};
})();
