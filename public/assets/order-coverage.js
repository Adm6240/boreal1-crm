(()=>{
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const yesNo=value=>value===true?'Sim':value===false?'Não':'Não informado';
 window.BorealOrderCoverage={html:(order={})=>`<div class="order-coverage-summary"><p><b>SLA de Mau uso:</b> ${yesNo(order.misuseSla)}${order.misuseSla===true?` · Período: ${escape(order.misuseSlaPeriod||'Não informado')}`:''}<br><b>Leva e Trás:</b> ${yesNo(order.pickupReturn)}</p></div>`};
})();
