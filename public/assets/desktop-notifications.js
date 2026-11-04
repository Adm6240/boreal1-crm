(() => {
 'use strict';
 const button=document.getElementById('desktopNotifications');if(!button)return;
 const supported=()=>typeof window.Notification==='function';
 const enabled=()=>supported()&&window.Notification.permission==='granted';
 function update(){
  const label=!supported()?'Notificações do computador indisponíveis':enabled()?'Notificações do computador ativadas':window.Notification.permission==='denied'?'Notificações bloqueadas no navegador':'Ativar notificações do computador';
  button.title=label;button.setAttribute('aria-label',label);
 }
 button.addEventListener('click',async()=>{
  if(!supported()){window.alert('Este navegador não oferece notificações do computador.');return;}
  if(enabled()){window.alert('Notificações de pedidos ativadas neste navegador. Mantenha o Workstation aberto e conectado para receber os avisos.');return;}
  if(window.Notification.permission==='denied'){window.alert('As notificações estão bloqueadas. Permita notificações para este site nas configurações do navegador e do computador.');return;}
  try{const result=await window.Notification.requestPermission();update();if(result==='granted')window.alert('Notificações de pedidos ativadas. Mantenha o Workstation aberto e conectado para receber os avisos.');}
  catch{window.alert('Não foi possível ativar as notificações neste navegador.');}
 });
 function show(title,body,tag,onOpen){
  if(!enabled()||document.visibilityState==='visible'&&document.hasFocus())return;
  try{const notice=new window.Notification(title,{body,tag,icon:'assets/boreal-logo.png'});notice.onclick=()=>{window.focus();notice.close();onOpen();};}
  catch{}
 }
 window.BorealDesktopAlerts={enabled,show};update();
})();
