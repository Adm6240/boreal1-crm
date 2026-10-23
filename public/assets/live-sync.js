(() => {
 'use strict';
 const intervalMs=5000,versions=new Map();let running=false,started=false,timer=null;
 const crmViews=new Set(['overview','pipeline','activities','clients']);
 const currentView=()=>document.querySelector('main > .view.active')?.id;
 const visible=node=>!!node&&!node.closest('[hidden],[aria-hidden="true"]')&&(!node.closest('dialog')||node.closest('dialog').open);
 function safe(){
  if(document.hidden||navigator.onLine===false)return false;
  if(window.BorealImportedBusy?.()||window.BorealLocalActivitiesBusy?.())return false;
  if(document.querySelector('#activityEditor.open,#activityDetail.open,dialog[open]'))return false;
  if([...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].some(visible))return false;
  if(document.querySelector('.inv-note-editor.editing,.inventory-note-editor.editing'))return false;
  if([...document.querySelectorAll('[data-serial-refill] select')].some(select=>select.value))return false;
  if(currentView()==='stock'&&window.BorealInventory?.currentSection()==='entry')return false;
  return !document.activeElement?.matches('textarea,[contenteditable="true"]');
 }
 function status(state,message){const element=document.getElementById('liveSyncStatus');if(!element)return;element.dataset.state=state;element.title=message;element.querySelector('.sync-full').textContent=message;document.querySelector('.sidebar-version')?.setAttribute('data-sync-state',state);}
 async function refresh(group){
  if(!safe())return false;
  const options={background:true};
  if(group==='crm'){
   if(await window.BorealClients.reload(options)===false)return false;
   if(!safe())return false;
   return window.BorealReloadImported(options);
  }
  if(group==='personal')return window.BorealReloadPersonalActivities?.();
  if(group==='goals')return window.BorealGoals.sync?.(options);
  if(group==='workflow')return window.BorealOrderFlow.refresh(options);
  if(group==='inventory')return window.BorealInventory.refresh(options);
  if(group==='service')return window.BorealMaintenance.refresh(options);
 }
 function groups(){const view=currentView();return [...(crmViews.has(view)?['personal','crm']:[]),...(view==='overview'?['goals']:[]),...(['stock','maintenance','dispatch'].includes(view)?['workflow']:[]),...(view==='stock'?['inventory']:[]),...(['maintenance-aftersales','dispatch-aftersales'].includes(view)?['service']:[])];}
 async function check(){
  if(!started||running||document.hidden||!window.BorealAuth.user||window.BorealAuth.expired)return;
  if(navigator.onLine===false){status('offline','Sem conexão · aguardando retorno');return;}
  running=true;
  try{
   const response=await fetch('/api/sync',{credentials:'same-origin',cache:'no-store'});if(!response.ok)throw Error('sync');const data=await response.json();let deferred=false;
   for(const group of groups()){
    if(!Object.hasOwn(data.versions,group)||versions.get(group)===data.versions[group])continue;
    if(!safe()||await refresh(group)===false){deferred=true;continue;}
    versions.set(group,data.versions[group]);
   }
   if(document.hidden)return;
   const time=new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
   status(deferred?'pending':'online',deferred?'Atualização aguardando edição local':`Verificado às ${time} · a cada 5 s`);
  }catch{if(window.document)status('error','Falha na atualização · tentando novamente');}
  finally{running=false;}
 }
 window.BorealSyncSafe=safe;
 window.BorealLiveSync={check,intervalMs,stop(){started=false;clearInterval(timer);}};
 const ready=[window.BorealAuth.ready,window.BorealActivitiesReady,window.BorealImportsReady,window.BorealGoalsReady];
 window.BorealLiveSync.ready=Promise.all(ready).then(()=>{started=true;timer=setInterval(check,intervalMs);return check();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)check();});
 window.addEventListener('online',check);window.addEventListener('focus',check);
 window.addEventListener('offline',()=>status('offline','Sem conexão · aguardando retorno'));
 document.addEventListener('boreal:view',()=>queueMicrotask(check));
})();
