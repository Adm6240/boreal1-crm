const defaultSalesGoals={year:2026,generalTarget:3600000,superPercent:130,generalBonusPercent:100,superBonusPercent:200,annual:{},monthly:{}};
function readSalesGoals(){try{const saved=JSON.parse(localStorage.getItem('boreal-goals-settings-v1'));if(!saved||!saved.annual)return structuredClone(defaultSalesGoals);const {monthly:_oldExamples,...settings}=saved;return{...structuredClone(defaultSalesGoals),...settings,annual:{...saved.annual},monthly:{}}}catch{return structuredClone(defaultSalesGoals)}}
const salesGoals=structuredClone(defaultSalesGoals);
let goalLoadVersion=0;
let executiveViewMode='target';
let commercialGoalStatus='Carregando vendas anteriores e pedidos…';
let goalTargetMode=(()=>{try{return localStorage.getItem('boreal-goal-target-view-v1')==='general'?'general':'super'}catch{return 'super'}})();
const goalMonths=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
const goalCurrentMonth=new Date().getMonth();
const sumValues=values=>values.reduce((sum,value)=>sum+(Number(value)||0),0);
const goalMoney=value=>(Number(value)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
const goalMoneyExact=value=>(Number(value)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const salaryRule=percent=>{const amount=percent/100;return percent+'% do salário-base · '+amount.toLocaleString('pt-BR',{maximumFractionDigits:1})+' '+(amount===1?'salário':'salários')};
const allGoalOwners=()=>Object.keys(salesGoals.annual);
const escapeGoal=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function syncGoalOwnerFilter(){const select=document.getElementById('ownerFilter'),selected=select.value,names=allGoalOwners();names.forEach(owner=>{if(![...select.options].some(option=>option.value===owner))select.add(new Option(owner,owner))});[...select.options].filter(option=>option.value!=='Todos os consultores'&&!names.includes(option.value)).forEach(option=>option.remove());select.value=[...select.options].some(option=>option.value===selected)?selected:'Todos os consultores'}
function goalOwners(){const selected=document.getElementById('ownerFilter').value;return selected==='Todos os consultores'?allGoalOwners():[selected]}
async function refreshGoalActuals(){
  await window.BorealAuth.ready;if(!['admin','coordinator','commercial','ceo','executive-director'].includes(window.BorealAuth.user.role))return;
  const version=++goalLoadVersion,year=salesGoals.year,status=document.getElementById('goalDataStatus'),retry=document.getElementById('retryGoalActuals');
  status.textContent='Carregando vendas anteriores e pedidos…';retry.hidden=true;
  try{
    const response=await fetch(`/api/goals/actuals?year=${encodeURIComponent(year)}`,{credentials:'same-origin'});
    if(!response.ok)throw new Error('Não foi possível consultar os pedidos.');
    const data=await response.json();if(version!==goalLoadVersion || year!==salesGoals.year)return;
    salesGoals.monthly=data.monthly;salesGoals.companyMonthly=data.companyMonthly||null;commercialGoalStatus=`${data.historicalMonthCount||0} valores mensais homologados + ${data.orderCount} ${data.orderCount===1?'pedido':'pedidos'} gerados · vendas e locações`;renderGoals();retry.hidden=true;window.BorealExecutiveGoals?.refresh();
  }catch{if(version!==goalLoadVersion)return;salesGoals.monthly={};salesGoals.companyMonthly=null;commercialGoalStatus='Não foi possível carregar os pedidos. Os valores realizados estão indisponíveis.';renderGoals();retry.hidden=false;}
}
function renderBonus(companyActual){const percent=salesGoals.generalTarget?companyActual/salesGoals.generalTarget*100:0,superValue=salesGoals.generalTarget*salesGoals.superPercent/100,status=document.getElementById('bonusStatus'),detail=document.getElementById('bonusStatusDetail');document.getElementById('bonusGeneralValue').textContent=goalMoney(salesGoals.generalTarget);document.getElementById('bonusSuperValue').textContent=goalMoney(superValue);document.getElementById('bonusGeneralRule').textContent=salaryRule(salesGoals.generalBonusPercent);document.getElementById('bonusSuperRule').textContent=salaryRule(salesGoals.superBonusPercent);document.getElementById('generalMarker').style.left=100/salesGoals.superPercent*100+'%';document.getElementById('superMarker').style.left='100%';document.getElementById('generalMarker').querySelector('b').textContent='100%';document.getElementById('superMarker').querySelector('b').textContent=salesGoals.superPercent+'%';document.getElementById('generalMarker').querySelector('small').textContent=(salesGoals.generalBonusPercent/100).toLocaleString('pt-BR',{maximumFractionDigits:1})+' salário';document.getElementById('superMarker').querySelector('small').textContent=(salesGoals.superBonusPercent/100).toLocaleString('pt-BR',{maximumFractionDigits:1})+' salários';document.getElementById('bonusProgress').style.width=Math.min(percent/salesGoals.superPercent*100,100)+'%';if(percent>=salesGoals.superPercent){status.textContent='Supermeta atingida';detail.textContent='Toda a empresa recebe '+salesGoals.superBonusPercent+'% do salário-base: '+(salesGoals.superBonusPercent/100).toLocaleString('pt-BR',{maximumFractionDigits:1})+' salários.'}else if(percent>=100){status.textContent='Meta geral atingida';detail.textContent='Toda a empresa recebe '+salesGoals.generalBonusPercent+'% do salário-base: '+(salesGoals.generalBonusPercent/100).toLocaleString('pt-BR',{maximumFractionDigits:1})+' salário.'}else{status.textContent='Meta ainda não atingida';detail.textContent='Faltam '+goalMoney(Math.max(salesGoals.generalTarget-companyActual,0))+' para liberar a primeira faixa de bônus.'}}
function renderGoals(){
  const executive=goalTargetMode==='executive'&&['admin','ceo','executive-director'].includes(window.BorealAuth.user?.role),data=window.BorealExecutiveGoals?.get();
  if(executive&&!data)return;
  const general=executive&&executiveViewMode==='general',selected=document.getElementById('executiveGoalOwner').value;
  const selectedExecutive=selected==='director'?'Diretora executiva':selected==='ceo'?'CEO':'Toda a Diretoria';
  const executiveTarget=executive?data.ceo+data.director:0;
  const viewGoals=executive?{...salesGoals,annual:{CEO:data.ceo,'Diretora executiva':data.director},monthly:data.monthly||{},generalTarget:general?salesGoals.generalTarget+executiveTarget:executiveTarget,companyMonthly:general?data.generalMonthly:data.executiveMonthly}:salesGoals;
  document.getElementById('executiveGoalSelector').hidden=!executive;
  document.getElementById('executiveOwnerLabel').hidden=general;
  document.querySelector('.bonus-ladder').hidden=executive;
  document.querySelector('.seller-section').hidden=general;
  document.querySelector('.seller-section h3').textContent=executive?'Resultado por cargo':'Meta por vendedor';
  document.querySelector('#goalsTitle').previousElementSibling.textContent=executive?'METAS DA DIRETORIA':'METAS COMERCIAIS';
  document.querySelectorAll('[data-executive-view]').forEach(button=>{const active=button.dataset.executiveView===executiveViewMode;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));});
  if(!executive)syncGoalOwnerFilter();
  const owners=executive?(selected==='all'||general?Object.keys(viewGoals.annual):[selectedExecutive]):goalOwners(),allOwners=executive?Object.keys(viewGoals.annual):allGoalOwners(),isTeam=executive?(selected==='all'||general):document.getElementById('ownerFilter').value==='Todos os consultores';
  const generalAnnualTarget=isTeam?viewGoals.generalTarget:sumValues(owners.map(owner=>viewGoals.annual[owner]));
  const targetMultiplier=goalTargetMode==='super'?viewGoals.superPercent/100:1;
  const selectedAnnualTarget=generalAnnualTarget*targetMultiplier;
  const selectedLabel=goalTargetMode==='super'?'supermeta':'meta';
  const selectedTitle=goalTargetMode==='super'?'Supermeta':'Meta';
  const annualActual=isTeam&&viewGoals.companyMonthly?sumValues(viewGoals.companyMonthly.slice(0,goalCurrentMonth+1)):sumValues(owners.map(owner=>sumValues((viewGoals.monthly[owner]||Array(12).fill(0)).slice(0,goalCurrentMonth+1))));
  const companyActual=viewGoals.companyMonthly?sumValues(viewGoals.companyMonthly.slice(0,goalCurrentMonth+1)):sumValues(allOwners.map(owner=>sumValues((viewGoals.monthly[owner]||Array(12).fill(0)).slice(0,goalCurrentMonth+1))));
  const elapsedMonths=goalCurrentMonth+1,projection=annualActual/elapsedMonths*12,annualPercent=selectedAnnualTarget?annualActual/selectedAnnualTarget*100:0,expectedPercent=elapsedMonths/12*100,paceDiff=annualPercent-expectedPercent;
  const monthName=new Intl.DateTimeFormat('pt-BR',{month:'long'}).format(new Date(viewGoals.year,goalCurrentMonth,1));
  document.querySelectorAll('[data-goal-target]').forEach(button=>{const active=button.dataset.goalTarget===goalTargetMode;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active))});
  document.getElementById('goalsTitle').textContent=(general?'Faturamento Geral em ':executive?'Desempenho da Diretoria em ':'Desempenho da equipe em ')+viewGoals.year;
  document.getElementById('goalViewDescription').textContent=executive?(general?'Diretoria + Comercial · faturamento e metas somados':selectedExecutive+' · meta anual, ritmo acumulado e resultado mensal'):selectedTitle+' anual, ritmo acumulado e resultado por vendedor';
  document.getElementById('goalsPeriodLabel').textContent='Acompanhamento mensal';
  document.getElementById('goalUpdatedAt').textContent='Referência: '+monthName+' de '+viewGoals.year;
  document.getElementById('goalActualThrough').textContent=monthName;
  document.getElementById('goalAnnualLabel').textContent=goalTargetMode==='super'?'SUPERMETA ANUAL · '+viewGoals.superPercent+'%':'META ANUAL · 100%';
  document.getElementById('goalAnnual').textContent=goalMoney(selectedAnnualTarget);
  document.getElementById('goalRealized').textContent=goalMoney(annualActual);
  document.getElementById('goalRemaining').textContent=goalMoney(Math.max(selectedAnnualTarget-annualActual,0));
  document.getElementById('goalRemainingLabel').textContent='Falta para a '+selectedLabel;
  document.getElementById('goalProjection').textContent=goalMoney(projection);
  document.getElementById('executiveMonthlyAverage').hidden=!executive;
  document.getElementById('goalMonthlyAverage').textContent=goalMoneyExact(annualActual/elapsedMonths);
  document.getElementById('goalAveragePeriod').textContent='(jan–'+goalMonths[goalCurrentMonth].toLowerCase()+')';
  document.getElementById('goalPercent').textContent=annualPercent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';
  document.getElementById('goalRing').style.setProperty('--progress',Math.min(annualPercent,100)*3.6+'deg');
  if(executive&&!selectedAnnualTarget){document.getElementById('goalAnnual').textContent='Não definida';document.getElementById('goalPercent').textContent='—';}
  if(executive&&!selectedAnnualTarget){document.getElementById('goalPaceStatus').textContent='Defina a meta em Configurações → Metas';}
  document.getElementById('goalRingLabel').textContent='da '+selectedLabel+' anual';
  document.getElementById('goalAnnualScore').setAttribute('aria-label',selectedTitle+' anual');
  const pace=document.getElementById('goalPaceStatus');pace.classList.toggle('ahead',paceDiff>=0);pace.textContent=paceDiff>=0?Math.abs(paceDiff).toLocaleString('pt-BR',{maximumFractionDigits:1})+' p.p. acima do ritmo esperado':Math.abs(paceDiff).toLocaleString('pt-BR',{maximumFractionDigits:1})+' p.p. abaixo do ritmo esperado';
  const periodActual=isTeam&&viewGoals.companyMonthly?viewGoals.companyMonthly[goalCurrentMonth]:sumValues(owners.map(owner=>(viewGoals.monthly[owner]||[])[goalCurrentMonth])),periodTarget=selectedAnnualTarget/12,periodPercent=periodTarget?periodActual/periodTarget*100:0;
  document.getElementById('periodRealized').textContent=goalMoney(periodActual);
  document.getElementById('periodPercent').textContent=periodPercent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';
  document.getElementById('periodTarget').textContent=goalTargetMode==='super'?'Meta mensal ('+viewGoals.superPercent+'% da anual ÷ 12): '+goalMoneyExact(periodTarget):'Meta mensal (100% da anual ÷ 12): '+goalMoneyExact(periodTarget);
  document.getElementById('periodBar').style.width=Math.min(periodPercent,100)+'%';
  document.getElementById('periodHint').textContent=monthName+' de '+viewGoals.year+' · '+(periodPercent>=100?selectedLabel+' mensal superada em '+(periodPercent-100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%':'faltam '+goalMoneyExact(Math.max(periodTarget-periodActual,0))+' para a '+selectedLabel+' mensal');
  document.getElementById('goalPeriodScore').setAttribute('aria-label','Acompanhamento da '+selectedLabel+' mensal');
  document.getElementById('sellerContext').textContent=selectedTitle+' acumulada até '+monthName;
  document.getElementById('sellerCount').textContent=executive?'2 cargos':owners.length+(owners.length===1?' vendedor':' vendedores');
  document.getElementById('sellerGoals').innerHTML=(executive?allOwners:owners).map(owner=>{const generalTarget=viewGoals.annual[owner]||0,target=generalTarget*targetMultiplier,actual=sumValues((viewGoals.monthly[owner]||[]).slice(0,goalCurrentMonth+1)),percent=target?actual/target*100:0,initials=owner.split(' ').map(part=>part[0]).slice(0,2).join('');return `<article class="seller-card"><div class="seller-top"><div class="seller-avatar">${escapeGoal(initials)}</div><div class="seller-name"><b>${escapeGoal(owner)}</b><span>${goalMoney(actual)} realizados</span></div><strong class="seller-percent">${target?percent.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%':'Sem meta'}</strong></div><div class="seller-progress"><i style="width:${Math.min(percent,100)}%"></i></div><div class="seller-stats"><span>${selectedTitle} anual <b>${target?goalMoney(target):'Não definida'}</b></span><span>Faltam <b>${target?goalMoney(Math.max(target-actual,0)):'—'}</b></span></div></article>`}).join('');
  const monthlyTotals=isTeam&&viewGoals.companyMonthly?viewGoals.companyMonthly:goalMonths.map((_,month)=>sumValues(owners.map(owner=>(viewGoals.monthly[owner]||[])[month]))),monthlyTarget=periodTarget,chartMax=Math.max(monthlyTarget,...monthlyTotals,1)*1.18;
  document.getElementById('monthlyGoalDescription').textContent='Realizado x '+selectedLabel+' mensal';
  document.getElementById('monthlyGoalLegend').textContent=goalTargetMode==='super'?'Super Meta '+viewGoals.superPercent+'%':'Meta 100%';
  document.getElementById('monthlyGoals').innerHTML=goalMonths.map((month,index)=>{const actual=monthlyTotals[index],future=index>goalCurrentMonth,focus=index===goalCurrentMonth;return `<div class="month-column${focus?' focus':''}"><div class="month-bars"><i class="month-target" style="--target:${monthlyTarget/chartMax*100}%"></i><div class="month-actual${actual>=monthlyTarget?' met':''}${future?' future':''}" style="--actual:${future?1:actual/chartMax*100}%"><span>${future?'Sem resultado lançado':goalMoney(actual)}</span></div></div><span>${month}</span></div>`}).join('');
  if(executive){
    const missing=[!data.linked?.ceo?'CEO':null,!data.linked?.director?'Diretora executiva':null].filter(Boolean);
    document.getElementById('goalDataStatus').textContent=missing.length?'Vincule o consultor no cadastro dos perfis: '+missing.join(' e ')+'.':general?'Diretoria + Comercial · vendas e locações, sem duplicidade':'Vendas e locações vinculadas ao CEO e à diretora executiva';
    document.getElementById('goalAnnualLabel').textContent=general?'META ANUAL · DIRETORIA + COMERCIAL':'META ANUAL · DIRETORIA';
    if(missing.length){document.getElementById('goalDataStatus').textContent+=' Os resultados estão parciais.';}
  }else{document.getElementById('goalDataStatus').textContent=commercialGoalStatus;renderBonus(companyActual);} window.dispatchEvent(new Event('boreal-goals-rendered'));
}
window.getSalesGoals=()=>structuredClone(salesGoals);
window.applySalesGoals=async next=>{const response=await fetch('/api/goals/config',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(next)}),data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível salvar as metas.');Object.assign(salesGoals,data.settings);localStorage.removeItem('boreal-goals-settings-v1');renderGoals();await refreshGoalActuals();};
window.BorealGoalsReady=window.BorealAuth.ready.then(async user=>{
 if(!['admin','coordinator','commercial','ceo','executive-director'].includes(user.role))return;
 try{const response=await fetch('/api/goals/config');const data=await response.json();if(!response.ok)throw new Error(data.error);
 if(!data.stored&&user.role==='admin'&&localStorage.getItem('boreal-goals-settings-v1'))await window.applySalesGoals(readSalesGoals());
 else Object.assign(salesGoals,data.settings,{monthly:{},companyMonthly:null});
 if(user.role==='commercial'){const companyOption=[...document.getElementById('ownerFilter').options].find(option=>option.value==='Todos os consultores');companyOption.value='Todos os consultores';companyOption.textContent='Visão geral da empresa';}
 if(user.role==='admin')localStorage.removeItem('boreal-goals-settings-v1');
 renderGoals();await refreshGoalActuals();if(typeof populateGoalSettings==='function'&&['admin','coordinator'].includes(user.role))populateGoalSettings();
 }catch(error){document.getElementById('goalDataStatus').textContent='Não foi possível carregar as metas. Atualize a página para tentar novamente.';}
});
window.BorealGoals={refresh:refreshGoalActuals,render:renderGoals,isExecutive:()=>goalTargetMode==='executive'};
document.getElementById('retryGoalActuals').addEventListener('click',refreshGoalActuals);
document.querySelectorAll('[data-goal-target]').forEach(button=>button.addEventListener('click',()=>{if(button.dataset.goalTarget==='executive'&&(!['admin','ceo','executive-director'].includes(window.BorealAuth.user?.role)||!window.BorealExecutiveGoals?.get()))return;goalTargetMode=button.dataset.goalTarget;try{localStorage.setItem('boreal-goal-target-view-v1',goalTargetMode)}catch{}renderGoals()}));
document.getElementById('ownerFilter').addEventListener('change',renderGoals);document.getElementById('clearFilters').addEventListener('click',()=>setTimeout(renderGoals));

document.getElementById('executiveGoalOwner').addEventListener('change',renderGoals);

document.querySelectorAll('[data-executive-view]').forEach(button=>button.addEventListener('click',()=>{executiveViewMode=button.dataset.executiveView;renderGoals();}));
