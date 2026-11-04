(() => {
  'use strict';
  const el=id=>document.getElementById(id),escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const day=value=>value?String(value).slice(0,10).split('-').reverse().join('/'):'—';
  const panel=el('finalizationPanel'),tab=el('finalizationTab'),list=el('finalizationList'),status=el('finalizationStatus');
  if(!panel||!tab)return;
  let entries=[];
  function show(){
    panel.hidden=false;el('accountingBoard').hidden=true;el('accountingStatus').hidden=true;tab.setAttribute('aria-pressed','true');
    document.querySelectorAll('[data-accounting-list]').forEach(button=>button.setAttribute('aria-pressed','false'));
    load();
  }
  tab.addEventListener('click',show);
  document.querySelectorAll('[data-accounting-list]').forEach(button=>button.addEventListener('click',()=>{
    panel.hidden=true;el('accountingBoard').hidden=false;el('accountingStatus').hidden=false;tab.setAttribute('aria-pressed','false');
  }));
  el('finalizationRefresh').onclick=load;
  window.BorealAuth?.ready.then(user=>{
    const permitted=['admin','executive-director'].includes(user?.role);tab.hidden=!permitted;
    if(user?.role==='executive-director'){
      document.querySelectorAll('[data-accounting-list]').forEach(button=>button.hidden=true);
      show();
    }
  });
  async function load(){
    status.textContent='Carregando conferência…';
    try{const response=await fetch('/api/orders/finalization',{credentials:'same-origin'}),data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível consultar os pedidos.');entries=data.orders;render();}
    catch(error){status.textContent=error.message;}
  }
  const mark=(ok,yes,no)=>`<span class="finalization-mark ${ok?'ok':'pending'}">${ok?yes:no}</span>`;
  function render(){
    const waiting=entries.filter(entry=>!entry.order.workflow.executiveReview?.closedAt).length;
    status.textContent=`${waiting} aguardando conferência · ${entries.length-waiting} fechado(s)`;
    list.innerHTML=entries.length?entries.map(entry=>{
      const {order,stock,documents,rental,deliveries,ready}=entry,review=order.workflow.executiveReview,closed=!!review?.closedAt;
      return `<article class="finalization-card"><details><summary><span><strong>Pedido ${escape(order.orderRef||order.number)} · ${escape(order.snapshot.client)}</strong><small>${escape(order.snapshot.project)} · ${escape(order.workflow.company||'Boreal')} · ${deliveries.length} remessa(s)</small></span>${mark(closed,'Fechado',ready?'Aguardando conferência':'Com pendência')}</summary>
        <div class="finalization-detail"><p>Entrega confirmada pelo Estoque em ${day(order.workflow.receivedAt)}. Movimentação: ${escape(order.movement)}. Valor do pedido: ${money(order.orderValue)}.</p>
        <div class="finalization-checks"><div>${mark(stock,'Baixa confirmada','Baixa pendente ou divergente')}<p>O sistema compara as quantidades despachadas com os lançamentos de saída do estoque e as entregas confirmadas.</p></div><div>${mark(documents,'Contábil completo','Documentos pendentes')}<p>NF e arquivo por remessa${rental?'; contrato CL100/CL200 e arquivo por remessa':''}.</p></div><div>${mark(closed,'Lançamentos conferidos','Lançamentos a conferir')}<p>Referência, data e valor informados na conferência executiva; não há integração com um financeiro externo.</p></div></div>
        ${deliveries.map(d=>`<section class="finalization-batch"><h3>${d.number}ª remessa · recebida em ${day(d.receivedAt)}</h3><p>Saída: ${d.stockLines.length?d.stockLines.map(line=>`${line.quantity} × ${escape(line.name||line.sku||line.itemId)}`).join(' · '):'Sem saída vinculada'}</p><p>Contábil: ${d.billing?.status==='completed'?'Concluído':'Pendente'} · ${d.billing?.invoiceNumber?`NF ${escape(d.billing.invoiceNumber)} ${documentLink(order,d.billing.invoiceFile)}`:'NF pendente'}${rental?` · ${d.billing?.contractNumber?`Contrato ${escape(d.billing.contractNumber)} ${documentLink(order,d.billing.contractFile)}`:'Contrato pendente'}`:''}</p></section>`).join('')}
        ${closed?`<div class="finalization-closed"><strong>Fechado em ${day(review.closedAt)} por ${escape(review.by)}</strong><ul>${review.financialEntries.map(item=>`<li>${item.batch}ª remessa · ${escape(item.reference)} · ${day(item.date)} · ${money(item.amount)}</li>`).join('')}</ul>${review.notes?`<p>${escape(review.notes)}</p>`:''}</div>`:form(order,deliveries,ready)}
        </div></details></article>`;
    }).join(''):'<p class="workflow-empty">Nenhum pedido com entrega integral confirmada pelo Estoque.</p>';
  }
  function documentLink(order,doc){return doc?`<a href="/api/orders/documents/${encodeURIComponent(order.id)}/${encodeURIComponent(doc.id)}" target="_blank" rel="noopener">Ver ${escape(doc.name)}</a>`:'';}
  function form(order,deliveries,ready){return `<form data-finalization-order="${escape(order.id)}"><h3>Conferência dos lançamentos financeiros</h3><p>Informe os registros existentes no financeiro para cada remessa. Esta referência é registrada na conferência e não cria um lançamento financeiro.</p>${deliveries.map(d=>`<fieldset data-batch="${d.number}"><legend>${d.number}ª remessa</legend><label>Referência do lançamento<input name="reference" required maxlength="160" placeholder="Ex.: título ou número no financeiro"></label><label>Data do lançamento<input name="date" type="date" required></label><label>Valor lançado (R$)<input name="amount" type="number" min="${['Venda','Locação simples (CL100)','Locação com compras (CL200)'].includes(order.movement)?'0.01':'0'}" max="1000000000000" step="0.01" required></label></fieldset>`).join('')}<label>Observações da conferência<textarea name="notes" maxlength="2000" rows="3"></textarea></label><label class="finalization-confirm"><input name="confirmed" type="checkbox" required> Conferi as baixas, os documentos e os lançamentos financeiros apresentados.</label><button type="submit" class="primary" ${ready?'':'disabled'}>Fechar pedido após conferência</button>${ready?'':'<p class="finalization-warning">Regularize a baixa de estoque e o faturamento antes de fechar.</p>'}<p role="alert" class="finalization-error"></p></form>`;}
  list.addEventListener('submit',async event=>{
    const form=event.target.closest('[data-finalization-order]');if(!form)return;event.preventDefault();if(!form.reportValidity())return;
    const order=entries.find(entry=>entry.order.id===form.dataset.finalizationOrder)?.order;if(!order)return;
    const button=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');button.disabled=true;error.textContent='';
    const financialEntries=[...form.querySelectorAll('[data-batch]')].map(fieldset=>({batch:Number(fieldset.dataset.batch),reference:fieldset.querySelector('[name=reference]').value,date:fieldset.querySelector('[name=date]').value,amount:Number(fieldset.querySelector('[name=amount]').value)}));
    try{const response=await fetch('/api/orders/finalization/'+encodeURIComponent(order.id),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:order.revision,financialEntries,confirmed:form.elements.confirmed.checked,notes:form.elements.notes.value})}),data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível fechar o pedido.');await load();}
    catch(e){error.textContent=e.message;button.disabled=false;}
  });
})();
