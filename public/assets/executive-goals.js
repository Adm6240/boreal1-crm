(()=>{
 const panel=document.getElementById('executiveGoalsPanel'),form=document.getElementById('executiveGoalForm'),status=document.getElementById('executiveGoalStatus');
 const money=value=>Number(value).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 let goals=null,loadingYear=null,version=0;
 async function load(){
  if(!['admin','ceo','executive-director'].includes(window.BorealAuth.user?.role))return;
  const year=window.getSalesGoals().year;if(loadingYear===year||goals?.year===year){render();return;}
  loadingYear=year;const current=++version;goals=null;panel.hidden=false;form.hidden=true;status.textContent='Carregando metas executivas…';
  document.getElementById('executiveGoalCards').replaceChildren();
  try{const response=await fetch('/api/goals/executive?year='+year),data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível carregar as metas.');if(current!==version)return;goals=data;status.textContent='';render();}
  catch(error){status.textContent=error.message;const retry=document.createElement('button');retry.type='button';retry.textContent='Tentar novamente';retry.onclick=()=>{loadingYear=null;load()};status.append(' ',retry);}
  finally{if(current===version)loadingYear=null;}
 }
 function render(){
  if(!goals)return;
  document.getElementById('executiveGoalContext').textContent='Metas anuais de '+goals.year+' · valores anuais em reais.';
  document.getElementById('executiveGoalCards').innerHTML=[['ceo','CEO'],['director','Diretora executiva']].map(([key,title])=>`<article><h4>${title}</h4><span>Meta anual de faturamento</span><strong>${goals[key]?money(goals[key]):'Não definida'}</strong></article>`).join('');
  form.hidden=window.BorealAuth.user?.role!=='admin';
  form.elements.ceo.value=goals.ceo;form.elements.director.value=goals.director;
 }
 form.onsubmit=async event=>{
  event.preventDefault();if(!goals||window.BorealAuth.user?.role!=='admin')return;
  const button=form.querySelector('button');button.disabled=true;status.textContent='Salvando…';
  try{const response=await fetch('/api/goals/executive',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({year:goals.year,ceo:Number(form.elements.ceo.value),director:Number(form.elements.director.value)})}),data=await response.json();if(!response.ok)throw new Error(data.error||'Não foi possível salvar.');goals=data;render();status.textContent='Metas executivas salvas.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}
 };
 window.addEventListener('boreal-goals-rendered',load);
 window.BorealGoalsReady.then(load);
})();
