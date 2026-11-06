(() => {
 'use strict';
 const el=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const day=v=>v?String(v).slice(0,10).split('-').reverse().join('/'):'—';
 const panel=el('finalizationPanel'),tab=el('finalizationTab'),list=el('finalizationList'),status=el('finalizationStatus');if(!panel||!tab)return;
 let entries=[];
 function show(){panel.hidden=false;el('accountingBoard').hidden=true;el('accountingStatus').hidden=true;tab.setAttribute('aria-pressed','true');document.querySelectorAll('[data-accounting-list]').forEach(b=>b.setAttribute('aria-pressed','false'));load();}
 tab.addEventListener('click',show);
 document.querySelectorAll('[data-accounting-list]').forEach(b=>b.addEventListener('click',()=>{panel.hidden=true;el('accountingBoard').hidden=false;el('accountingStatus').hidden=false;tab.setAttribute('aria-pressed','false');}));
 el('finalizationRefresh').onclick=load;
 window.BorealAuth?.ready.then(user=>{tab.hidden=!['admin','executive-director'].includes(user?.role);if(user?.role==='executive-director'){document.querySelectorAll('[data-accounting-list]').forEach(b=>b.hidden=true);show();}});
 async function load(){status.textContent='Carregando conferência…';try{const r=await fetch('/api/orders/finalization',{credentials:'same-origin'}),data=await r.json();if(!r.ok)throw new Error(data.error||'Não foi possível consultar os pedidos.');entries=data.orders;render();}catch(e){status.textContent=e.message;}}
 const mark=(ok,yes,no)=>'<span class="finalization-mark '+(ok?'ok':'pending')+'">'+(ok?yes:no)+'</span>';
 const link=(order,doc)=>doc?'<a href="/api/orders/documents/'+encodeURIComponent(order.id)+'/'+encodeURIComponent(doc.id)+'" target="_blank" rel="noopener">Ver '+esc(doc.name)+'</a>':'';
 function form(order,deliveries,rental,ready){
  return '<form data-finalization-order="'+esc(order.id)+'"><h3>Conferência final</h3><p>Confira as saídas, os documentos e a situação da baixa informada pelo Contábil.</p>'+
   (rental?deliveries.map(d=>'<fieldset data-contract-batch="'+d.number+'" data-contract-number="'+esc(d.contractNumber)+'"><legend>Contrato '+esc(d.contractNumber)+' · '+d.number+'ª remessa</legend><label>Data de assinatura confirmada<input name="signedAt" type="date" required></label></fieldset>').join(''):'')+
   '<label>Observações da conferência<textarea name="notes" maxlength="2000" rows="3"></textarea></label><label class="finalization-confirm"><input name="confirmed" type="checkbox" required> Conferi a saída de estoque, a NF'+(rental?', o contrato assinado':'')+' e a situação da baixa contábil.</label>'+
   '<button type="submit" class="primary" '+(ready?'':'disabled')+'>Fechar pedido após conferência</button>'+(ready?'':'<p class="finalization-warning">Há saída de estoque, NF ou contrato não identificado. Confira os registros antes de fechar.</p>')+'<p role="alert" class="finalization-error"></p></form>';
 }
 function render(){
  const waiting=entries.filter(e=>!e.order.workflow.executiveReview?.closedAt).length;status.textContent=waiting+' aguardando conferência · '+(entries.length-waiting)+' fechado(s)';
  list.innerHTML=entries.length?entries.map(e=>{
   const {order,stock,stockDate,documents,rental,legacy,deliveries,ready}=e,review=order.workflow.executiveReview,closed=!!review?.closedAt;
   const stocks=deliveries.map(d=>{const record=(order.workflow.accountingStockByBatch||[]).find(x=>x.batch===d.number);return {number:d.number,confirmed:record?record.confirmed:!!review?.accountingStock?.confirmed,date:record?.date||review?.accountingStock?.date};}),stockConfirmed=stocks.length>0&&stocks.every(x=>x.confirmed);
   const invoice=deliveries.map(d=>d.invoiceNumber?'NF '+esc(d.invoiceNumber):'NF não registrada').join(' · ');
   const contract=deliveries.map(d=>d.contractNumber?'Contrato '+esc(d.contractNumber):'Contrato não registrado').join(' · ');
   return '<article class="finalization-card"><details><summary><span><strong>Pedido '+esc(order.orderRef||order.number)+' · '+esc(order.snapshot.client)+'</strong><small>'+esc(order.snapshot.project)+' · '+esc(order.workflow.company||'Boreal')+' · '+(legacy?'registro histórico':deliveries.length+' remessa(s)')+'</small></span>'+mark(closed&&stockConfirmed,closed?'Fechado': 'Aguardando conferência',closed?'Fechado · baixa contábil pendente':(!stockConfirmed?'Baixa contábil pendente':ready?'Aguardando conferência':'Com pendência'))+'</summary><div class="finalization-detail">'+
    '<p>Entrega confirmada pelo Estoque em '+day(order.workflow.receivedAt)+'. Movimentação: '+esc(order.movement)+'.</p><div class="finalization-checks">'+
    '<div>'+mark(stock,'Sim','Não identificado')+'<p><b>Pedido baixado no estoque?</b> '+(stock?'Sim · saída registrada em '+day(stockDate):'Não foi encontrada saída vinculada ao pedido.')+'</p></div>'+
    '<div>'+mark(documents,'Registrado','Pendente')+'<p><b>Documento fiscal?</b> '+invoice+'.</p></div>'+
    '<div>'+mark(stockConfirmed,'Registrada','Pendente')+'<p><b>Baixa no estoque contábil?</b> '+(stockConfirmed?stocks.map(x=>x.number+'ª remessa: sim · '+day(x.date)).join(' · '):'Pendente no Contábil · '+stocks.filter(x=>!x.confirmed).map(x=>x.number+'ª remessa').join(', '))+'</p></div>'+
    (rental?'<div>'+mark(deliveries.every(d=>d.contractNumber),'Registrado','Pendente')+'<p><b>Contrato de locação?</b> '+contract+(review?.signedContracts?.length?' · assinado em '+review.signedContracts.map(c=>day(c.signedAt)).join(', '):' · assinatura a conferir')+'.</p></div>':'')+'</div>'+
    deliveries.map(d=>'<section class="finalization-batch"><h3>'+(legacy?'Dados do pedido histórico':d.number+'ª remessa · recebida em '+day(d.receivedAt))+'</h3><p>Saída de estoque: '+(d.stockMovements.length?d.stockMovements.map(m=>Math.abs(m.delta)+' × '+esc(m.name||m.item_id)+' · '+day(m.date)).join(' · '):'Não identificada')+'</p><p>Baixa no estoque contábil: '+(stocks.find(x=>x.number===d.number)?.confirmed?'Sim · '+day(stocks.find(x=>x.number===d.number).date):'Pendente')+'</p><p>Documento fiscal: '+(d.invoiceNumber?'NF '+esc(d.invoiceNumber):'Não registrado')+' '+link(order,d.billing?.invoiceFile)+(rental?' · Contrato: '+(d.contractNumber?esc(d.contractNumber):'Não registrado')+' '+link(order,d.billing?.contractFile):'')+'</p></section>').join('')+
    (closed?'<div class="finalization-closed"><strong>Fechado em '+day(review.closedAt)+' por '+esc(review.by)+'</strong><p>Baixa contábil: '+(stockConfirmed?'confirmada':'pendente no Contábil')+'.</p>'+(review.signedContracts||[]).map(c=>'<p>Contrato '+esc(c.number)+' assinado em '+day(c.signedAt)+'.</p>').join('')+(review.notes?'<p>'+esc(review.notes)+'</p>':'')+'</div>':form(order,deliveries,rental,ready))+'</div></details></article>';
  }).join(''):'<p class="workflow-empty">Nenhum pedido com entrega confirmada pelo Estoque.</p>';
 }
 list.addEventListener('submit',async event=>{
  const form=event.target.closest('[data-finalization-order]');if(!form)return;event.preventDefault();if(!form.reportValidity())return;
  const order=entries.find(e=>e.order.id===form.dataset.finalizationOrder)?.order;if(!order)return;
  const button=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');button.disabled=true;error.textContent='';
  const signedContracts=[...form.querySelectorAll('[data-contract-batch]')].map(f=>({batch:Number(f.dataset.contractBatch),number:f.dataset.contractNumber,signedAt:f.querySelector('[name=signedAt]').value}));
  const body={revision:order.revision,confirmed:form.elements.confirmed.checked,signedContracts,notes:form.elements.notes.value};
  try{const r=await fetch('/api/orders/finalization/'+encodeURIComponent(order.id),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),data=await r.json();if(!r.ok)throw new Error(data.error||'Não foi possível fechar o pedido.');await load();}
  catch(e){error.textContent=e.message;button.disabled=false;}
 });
})();
