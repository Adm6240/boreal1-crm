(()=>{
 const tab=document.getElementById('executiveGoalsTab'),form=document.getElementById('executiveGoalForm'),status=document.getElementById('executiveGoalStatus');
 let goals=null,loadingYear=null,version=0;
 const allowed=()=>['admin','ceo','executive-director'].includes(window.BorealAuth.user?.role);
 window.BorealExecutiveGoals={get:()=>goals,refresh:()=>load(true)};
 async function load(force=false){
  if(!allowed())return;
  const year=window.getSalesGoals().year;
  if(loadingYear===year||(!force&&goals?.year===year))return;
  loadingYear=year;const current=++version;tab.hidden=false;tab.disabled=true;
  form.hidden=window.BorealAuth.user.role!=='admin';form.querySelector('button').disabled=true;
  status.textContent='Carregando metas da Diretoria…';
  try{
   const response=await fetch('/api/goals/executive?year='+year),data=await response.json();
   if(!response.ok)throw new Error(data.error||'Não foi possível carregar a Diretoria.');if(current!==version)return;
   goals=data;tab.disabled=false;form.elements.ceo.value=data.ceo;form.elements.director.value=data.director;
   document.getElementById('executiveSettingsYear').textContent='Ano de referência: '+year;
   status.textContent='';window.BorealGoals.render();
  }catch(error){
   status.textContent=error.message;tab.title=error.message;
   if(window.BorealGoals.isExecutive()){document.getElementById('goalDataStatus').textContent=error.message;document.getElementById('retryGoalActuals').hidden=false;}
   const retry=document.createElement('button');retry.type='button';retry.textContent='Tentar novamente';retry.onclick=()=>load(true);status.append(' ',retry);
  }finally{if(current===version){loadingYear=null;form.querySelector('button').disabled=false;}}
 }
 form.onsubmit=async event=>{
  event.preventDefault();if(!goals||window.BorealAuth.user?.role!=='admin')return;
  const button=form.querySelector('button');button.disabled=true;status.textContent='Salvando…';
  try{
   const response=await fetch('/api/goals/executive',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({year:goals.year,ceo:Number(form.elements.ceo.value),director:Number(form.elements.director.value)})}),data=await response.json();
   if(!response.ok)throw new Error(data.error||'Não foi possível salvar.');goals={...goals,...data};window.BorealGoals.render();status.textContent='Metas da Diretoria salvas.';
  }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
 };
 document.querySelectorAll('[data-executive-owner]').forEach(button=>button.addEventListener('click',()=>{
  const select=document.getElementById('executiveGoalOwner');select.value=button.dataset.executiveOwner;select.dispatchEvent(new Event('change'));
 }));
 function syncOwnerButtons(){
  const selected=document.getElementById('executiveGoalOwner').value;
  document.querySelectorAll('[data-executive-owner]').forEach(button=>{const active=button.dataset.executiveOwner===selected;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));});
 }
 window.addEventListener('boreal-goals-rendered',()=>{syncOwnerButtons();load();});
 document.getElementById('retryGoalActuals').addEventListener('click',()=>{if(window.BorealGoals.isExecutive())load(true);});
 window.BorealGoalsReady.then(()=>load());
})();
