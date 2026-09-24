const salesGoals={
  year:2026,
  annual:{'Felipe Henrique':2160000,'Danielle':1440000},
  monthly:{
    'Felipe Henrique':[110000,140000,170000,145000,160000,180000,190000,205000,225000,0,0,0],
    'Danielle':[80000,95000,105000,110000,130000,135000,145000,150000,165000,0,0,0]
  }
};
const goalMonths=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
const goalCurrentMonth=8;
const sumValues=values=>values.reduce((sum,value)=>sum+value,0);
const goalMoney=value=>value.toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
function goalOwners(){const selected=document.getElementById('ownerFilter').value;return selected==='Todos os consultores'?Object.keys(salesGoals.annual):[selected]}
function goalPeriod(){const selected=document.getElementById('periodFilter').value;if(selected==='Este mês')return{label:'Visão do mês',months:[goalCurrentMonth],context:'Setembro de 2026'};if(selected==='Este trimestre')return{label:'Visão do trimestre',months:[6,7,8],context:'3º trimestre de 2026'};return{label:'Visão do ano',months:Array.from({length:goalCurrentMonth+1},(_,i)=>i),context:'Acumulado de janeiro a setembro'} }
function renderGoals(){
  const owners=goalOwners(),period=goalPeriod(),annualTarget=sumValues(owners.map(owner=>salesGoals.annual[owner])),annualActual=sumValues(owners.map(owner=>sumValues(salesGoals.monthly[owner].slice(0,goalCurrentMonth+1)))),elapsedMonths=goalCurrentMonth+1,projection=annualActual/elapsedMonths*12,annualPercent=annualTarget?annualActual/annualTarget*100:0,expectedPercent=elapsedMonths/12*100,paceDiff=annualPercent-expectedPercent;
  document.getElementById('goalsPeriodLabel').textContent=period.label;
  document.getElementById('goalAnnual').textContent=goalMoney(annualTarget);
  document.getElementById('goalRealized').textContent=goalMoney(annualActual);
  document.getElementById('goalRemaining').textContent=goalMoney(Math.max(annualTarget-annualActual,0));
  document.getElementById('goalProjection').textContent=goalMoney(projection);
  document.getElementById('goalPercent').textContent=annualPercent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';
  document.getElementById('goalRing').style.setProperty('--progress',Math.min(annualPercent,100)*3.6+'deg');
  const pace=document.getElementById('goalPaceStatus');pace.classList.toggle('ahead',paceDiff>=0);pace.textContent=paceDiff>=0?Math.abs(paceDiff).toLocaleString('pt-BR',{maximumFractionDigits:1})+' p.p. acima do ritmo esperado':Math.abs(paceDiff).toLocaleString('pt-BR',{maximumFractionDigits:1})+' p.p. abaixo do ritmo esperado';
  const periodActual=sumValues(owners.flatMap(owner=>period.months.map(month=>salesGoals.monthly[owner][month]))),periodTarget=sumValues(owners.map(owner=>salesGoals.annual[owner]/12*period.months.length)),periodPercent=periodTarget?periodActual/periodTarget*100:0;
  document.getElementById('periodRealized').textContent=goalMoney(periodActual);document.getElementById('periodPercent').textContent=periodPercent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';document.getElementById('periodTarget').textContent='Meta proporcional: '+goalMoney(periodTarget);document.getElementById('periodBar').style.width=Math.min(periodPercent,100)+'%';document.getElementById('periodHint').textContent=period.context+' · '+(periodPercent>=100?'meta superada em '+(periodPercent-100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%':'faltam '+goalMoney(Math.max(periodTarget-periodActual,0))+' para a meta do período');
  document.getElementById('sellerContext').textContent='Acumulado do ano até setembro';document.getElementById('sellerCount').textContent=owners.length+(owners.length===1?' vendedor':' vendedores');
  document.getElementById('sellerGoals').innerHTML=owners.map(owner=>{const target=salesGoals.annual[owner],actual=sumValues(salesGoals.monthly[owner].slice(0,goalCurrentMonth+1)),percent=actual/target*100,initials=owner.split(' ').map(part=>part[0]).slice(0,2).join('');return `<article class="seller-card"><div class="seller-top"><div class="seller-avatar">${initials}</div><div class="seller-name"><b>${owner}</b><span>${goalMoney(actual)} realizados</span></div><strong class="seller-percent">${percent.toLocaleString('pt-BR',{maximumFractionDigits:1})}%</strong></div><div class="seller-progress"><i style="width:${Math.min(percent,100)}%"></i></div><div class="seller-stats"><span>Meta anual <b>${goalMoney(target)}</b></span><span>Faltam <b>${goalMoney(Math.max(target-actual,0))}</b></span></div></article>`}).join('');
  const monthlyTotals=goalMonths.map((_,month)=>sumValues(owners.map(owner=>salesGoals.monthly[owner][month]))),monthlyTarget=annualTarget/12,chartMax=Math.max(monthlyTarget,...monthlyTotals)*1.18;
  document.getElementById('monthlyGoals').innerHTML=goalMonths.map((month,index)=>{const actual=monthlyTotals[index],future=index>goalCurrentMonth,focus=period.months.includes(index);return `<div class="month-column${focus?' focus':''}"><div class="month-bars"><i class="month-target" style="--target:${monthlyTarget/chartMax*100}%"></i><div class="month-actual${actual>=monthlyTarget?' met':''}${future?' future':''}" style="--actual:${future?1:actual/chartMax*100}%"><span>${future?'Sem resultado lançado':goalMoney(actual)}</span></div></div><span>${month}</span></div>`}).join('');
}
['ownerFilter','periodFilter'].forEach(id=>document.getElementById(id).addEventListener('change',renderGoals));document.getElementById('clearFilters').addEventListener('click',()=>setTimeout(renderGoals));renderGoals();
