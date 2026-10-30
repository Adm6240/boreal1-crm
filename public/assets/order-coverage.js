(()=>{
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const yesNo=value=>value===true?'Sim':value===false?'Não':'Não informado';
 const deadline=order=>order.slaResponseTime?Number(order.slaResponseTime.value).toLocaleString('pt-BR')+' '+(order.slaResponseTime.unit==='days'?(order.slaResponseTime.value===1?'dia':'dias'):(order.slaResponseTime.value===1?'hora':'horas'))+' para reparo ou troca':'Não informado';
 window.BorealOrderCoverage={deadline,html:(order={})=>`<div class="order-coverage-summary"><p><b>SLA · Condições de atendimento</b><br><b>Período do SLA:</b> ${escape(order.slaPeriod||'Não informado')}<br><b>Mau uso:</b> ${yesNo(order.misuseSla)}<br><b>Prazo de atendimento:</b> ${escape(deadline(order))}<br><b>Leva e Trás:</b> ${yesNo(order.pickupReturn)}</p>${order.slaNotes?`<p class="order-sla-observation"><b>Observações do SLA:</b><br>${escape(order.slaNotes)}</p>`:''}${order.misuseSlaPeriod?`<p><small>Registro anterior de período de mau uso: ${escape(order.misuseSlaPeriod)}</small></p>`:''}</div>`};
})();
