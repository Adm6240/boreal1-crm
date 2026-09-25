(() => {
  'use strict';
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const stages=[['awaiting_setup','Pedidos pendentes'],['awaiting_goods','Aguardando mercadoria'],['maintenance','Aguardando Manutenção'],['maintenance_in_progress','Em Manutenção'],['dispatch_pending','Em expedição'],['dispatched','Despachado'],['completed','Concluído']];
  const maintenanceStages=[['maintenance','Aguardando Manutenção'],['maintenance_in_progress','Em Manutenção'],['maintenance_done','Concluído']];
  const areas=new Set(['stock','maintenance','dispatch']);
  const el=id=>document.getElementById(id);
  const date=value=>value?String(value).slice(0,10).split('-').reverse().join('/'):'—';
  const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let orders=[],loadVersion=0,selected=null,previousFocus=null,saving=false;
  const overlay=document.createElement('div');overlay.className='workflow-overlay';overlay.id='workflowOverlay';overlay.hidden=true;
  overlay.innerHTML=`<section class="workflow-dialog" role="dialog" aria-modal="true" aria-labelledby="workflowTitle" tabindex="-1"><header class="workflow-head"><div><p class="eyebrow">GERENCIAMENTO DE PEDIDOS</p><h2 id="workflowTitle">Pedido</h2></div><button type="button" id="workflowClose" aria-label="Fechar">×</button></header><div class="workflow-body" id="workflowBody"></div><form id="workflowForm"><div id="workflowFields"></div><p class="workflow-error" id="workflowError" role="alert"></p><footer><button type="button" class="secondary" id="workflowCancel">Fechar</button><button type="submit" class="primary" id="workflowSubmit">Avançar pedido</button></footer></form></section>`;
  document.body.appendChild(overlay);
  const form=el('workflowForm');
  const equipment=order=>order.items.filter(item=>item.kind==='equipment').map(item=>`${item.quantity} × ${[item.brand,item.description].filter(Boolean).join(' ')}`).join(', ');
  const statusLabel=order=>stages.find(([status])=>status===order.status)?.[1]||'Pedidos pendentes';
  function ticket(order){
    const heading=order.status==='awaiting_setup'?'Pedido sem número':order.number;
    const when=order.status==='dispatched'?`Despacho: ${date(order.workflow.dispatchAt)}`:order.status==='completed'?`Recebido: ${date(order.workflow.receivedAt)}`:'';
    const team=order.workflow?.technicians?.length?`<small>Técnicos: ${escape(order.workflow.technicians.join(', '))}</small>`:'';
    return `<button type="button" class="order-ticket" data-workflow-order="${escape(order.id)}"><span class="order-ticket-ref">${escape(heading)}</span><strong>${escape(order.snapshot.client)}</strong><span class="order-ticket-items">${escape(equipment(order))}</span>${team}${when?`<small>${escape(when)}</small>`:''}</button>`;
  }
  function render(){
    el('stockBoard').innerHTML=stages.map(([status,label])=>{
      const list=orders.filter(order=>order.status===status);
      return `<section class="column order-column" data-stage="${status}"><div class="column-head"><b>${label} <span>${list.length}</span></b></div>${list.length?list.map(ticket).join(''):'<div class="pipeline-empty"><b>Nenhum pedido</b><span>Os pedidos desta etapa aparecerão aqui.</span></div>'}</section>`;
    }).join('');
    el('maintenanceBoard').innerHTML=maintenanceStages.map(([status,label])=>{
      const list=orders.filter(order=>status==='maintenance_done'?['dispatch_pending','dispatched','completed'].includes(order.status):order.status===status);
      return `<section class="column order-column" data-stage="${status}"><div class="column-head"><b>${label} <span>${list.length}</span></b></div>${list.length?list.map(ticket).join(''):'<div class="pipeline-empty"><b>Nenhum pedido</b><span>Os pedidos desta etapa aparecerão aqui.</span></div>'}</section>`;
    }).join('');
    const waiting=orders.filter(order=>order.status==='maintenance').length,progress=orders.filter(order=>order.status==='maintenance_in_progress').length;
    el('maintenanceStatus').textContent=`${waiting} ${waiting===1?'pedido aguardando':'pedidos aguardando'} · ${progress} em execução`;
    const dispatch=orders.filter(order=>order.status==='dispatch_pending');
    el('dispatchQueue').innerHTML=dispatch.length?dispatch.map(ticket).join(''):'<div class="panel workflow-empty"><b>Nenhum pedido em expedição</b><p>Quando a Manutenção concluir um pedido, ele aparecerá aqui.</p></div>';
    el('dispatchStatus').textContent=`${dispatch.length} ${dispatch.length===1?'pedido':'pedidos'} aguardando expedição`;
    el('stockStatus').textContent=`${orders.length} ${orders.length===1?'pedido acompanhado':'pedidos acompanhados'} · atualização automática`;
  }
  async function refresh(){
    const version=++loadVersion;
    try{
      const response=await fetch('/api/orders/workflow',{credentials:'same-origin'});if(!response.ok)throw new Error();
      const data=await response.json();if(version!==loadVersion||!window.document)return;
      orders=data.orders;render();
    }catch{if(version!==loadVersion||!window.document)return;orders=[];render();for(const area of areas)el(area+'Status').textContent='Não foi possível carregar os pedidos. Abra esta área novamente para tentar.';}
  }
  function stepFor(order,area){
    if(area==='stock')return {awaiting_setup:'stock_intake',awaiting_goods:'stock_arrived',dispatched:'stock_complete'}[order.status]||null;
    if(area==='maintenance')return {maintenance:'maintenance_start',maintenance_in_progress:'maintenance_finish'}[order.status]||null;
    if(area==='dispatch'&&order.status==='dispatch_pending')return 'dispatch';
    return null;
  }
  const labels={stock_intake:'Receber no Estoque',stock_arrived:'Encaminhar à Manutenção',maintenance_start:'Iniciar Manutenção',maintenance_finish:'Concluir e enviar à Expedição',dispatch:'Confirmar despacho',stock_complete:'Concluir pedido'};
  function fields(action){
    if(action==='stock_intake')return `<label>Número do pedido<input name="orderRef" required maxlength="80" autocomplete="off" placeholder="Ex.: 1234/2026"></label><fieldset><legend>Mercadoria disponível?</legend><label class="workflow-radio"><input type="radio" name="available" value="yes" required> Sim, encaminhar à Manutenção</label><label class="workflow-radio"><input type="radio" name="available" value="no"> Não, aguardar mercadoria</label></fieldset>`;
    if(action==='stock_arrived')return `<p>A mercadoria chegou ao Estoque? Encaminhe este pedido à Manutenção.</p>`;
    if(action==='maintenance_start')return `<fieldset class="workflow-technicians"><legend>Técnicos responsáveis pela configuração</legend><p>Selecione todos os técnicos que atuarão neste pedido.</p>${['Daniel','Felipe M.','Vitor'].map(name=>`<label class="workflow-radio"><input type="checkbox" name="technicians" value="${name}"> ${name}</label>`).join('')}</fieldset>`;
    if(action==='maintenance_finish')return `<label>Configuração realizada<textarea name="configurationNotes" required maxlength="2000" rows="4" placeholder="Descreva o que foi configurado"></textarea></label>`;
    if(action==='dispatch')return `<label>Data de despacho<input type="date" name="dispatchAt" required value="${today()}"></label><label class="workflow-radio"><input type="checkbox" name="approved" required> Conferi o pedido e autorizo o despacho</label>`;
    if(action==='stock_complete')return `<label>Data de recebimento pelo cliente<input type="date" name="receivedAt" required min="${escape(selected.workflow.dispatchAt||'')}" value="${today()}"></label>`;
    return '';
  }
  function open(id){
    const order=orders.find(item=>item.id===id);if(!order)return;
    selected=order;previousFocus=document.activeElement;
    const area=document.querySelector('.order-area.active')?.id,action=stepFor(order,area);
    overlay.dataset.action=action||'';overlay.dataset.module=area||'';overlay.hidden=false;
    el('workflowTitle').textContent=`Pedido ${order.orderRef||'pendente de numeração'}`;
    const address=order.delivery;
    el('workflowBody').innerHTML=`<div class="workflow-summary"><div><span>Cliente</span><b>${escape(order.snapshot.client)}</b></div><div><span>Projeto</span><b>${escape(order.snapshot.project)}</b></div><div><span>Consultor</span><b>${escape(order.snapshot.consultant)}</b></div><div><span>Movimentação</span><b>${escape(order.movement)}</b></div><div><span>Software</span><b>${escape(order.snapshot.software||'Não cadastrado')}</b></div><div><span>Etapa</span><b>${escape(statusLabel(order))}</b></div>${order.workflow.technicians?.length?`<div class="workflow-team"><span>Técnicos responsáveis</span><b>${escape(order.workflow.technicians.join(', '))}</b></div>`:''}</div><h3>Equipamentos e acessórios</h3><ul>${order.items.map(item=>`<li>${item.quantity} × ${escape([item.brand,item.description].filter(Boolean).join(' '))}${item.kind==='accessory'?' · acessório':''}</li>`).join('')}</ul><h3>Entrega</h3><p>${escape(address.recipient)} · ${escape(address.street)}, ${escape(address.number)}${address.complement?', '+escape(address.complement):''}<br>${escape(address.district)} · ${escape(address.city)}/${escape(address.state)} · CEP ${escape(address.postalCode)}</p>${order.notes?`<h3>Observações do comercial</h3><p>${escape(order.notes)}</p>`:''}${order.workflow.configurationNotes?`<h3>Configuração realizada</h3><p>${escape(order.workflow.configurationNotes)}</p>`:''}<h3>Histórico do pedido</h3><ol class="workflow-events">${(order.workflow.events||[]).map(item=>`<li>${escape(item.label)}${item.technicians?.length?` · ${escape(item.technicians.join(', '))}`:''} · ${escape(new Date(item.at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}))}</li>`).join('')||'<li>Pedido gerado pelo comercial</li>'}</ol>`;
    el('workflowFields').innerHTML=action?fields(action):'';
    el('workflowSubmit').hidden=!action;el('workflowSubmit').textContent=labels[action]||'';
    el('workflowError').textContent='';overlay.querySelector('[role="dialog"]').focus();
  }
  function close(){if(saving)return;overlay.hidden=true;selected=null;previousFocus?.focus();}
  document.addEventListener('click',event=>{const button=event.target.closest('[data-workflow-order]');if(button)open(button.dataset.workflowOrder);});
  el('workflowClose').onclick=close;el('workflowCancel').onclick=close;
  overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
  document.addEventListener('keydown',event=>{if(!overlay.hidden&&event.key==='Escape'){event.preventDefault();close();}});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(saving||!selected||!form.reportValidity())return;
    const action=overlay.dataset.action,module=overlay.dataset.module,body={action,module,revision:selected.revision};
    if(action==='stock_intake'){body.orderRef=form.elements.namedItem('orderRef').value;body.available=form.elements.namedItem('available').value==='yes';}
    if(action==='maintenance_start'){
      body.technicians=[...form.querySelectorAll('input[name="technicians"]:checked')].map(input=>input.value);
      if(!body.technicians.length){el('workflowError').textContent='Selecione pelo menos um técnico responsável.';return;}
    }
    if(action==='maintenance_finish')body.configurationNotes=form.elements.namedItem('configurationNotes').value;
    if(action==='dispatch'){body.dispatchAt=form.elements.namedItem('dispatchAt').value;body.approved=form.elements.namedItem('approved').checked;}
    if(action==='stock_complete')body.receivedAt=form.elements.namedItem('receivedAt').value;
    saving=true;el('workflowSubmit').disabled=true;el('workflowError').textContent='';
    try{
      const response=await fetch(`/api/orders/workflow/${encodeURIComponent(selected.id)}`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível movimentar o pedido.');
      orders=orders.map(order=>order.id===data.order.id?data.order:order);saving=false;el('workflowSubmit').disabled=false;close();render();
    }catch(error){saving=false;el('workflowSubmit').disabled=false;el('workflowError').textContent=error.message;}
  });
  document.addEventListener('boreal:view',event=>{if(areas.has(event.detail))refresh();});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&document.querySelector('.order-area.active'))refresh();});
  setInterval(()=>{if(window.document&&document.visibilityState==='visible'&&document.querySelector('.order-area.active')&&!saving)refresh();},10000);
  window.BorealOrderFlow={refresh};
})();
