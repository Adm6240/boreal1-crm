(() => {
 'use strict';
 const root=document.getElementById('maintenanceTeamManager'),shortcut=document.getElementById('maintenanceSettingsShortcut');
 if(!root)return;
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const allowed=()=>window.BorealAuth?.user?.role==='admin'||window.BorealAuth?.user?.profileRole==='technical-director';
 let busy=false,loaded=false;
 async function api(path,body,method='POST'){
  const response=await fetch(path,{credentials:'same-origin',...(body?{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})}),data=await response.json();
  if(!response.ok)throw Error(data.error||'Não foi possível concluir a operação.');
  return data;
 }
 async function load(message=''){
  if(shortcut)shortcut.hidden=!allowed();
  if(!allowed()){root.hidden=true;return;}
  root.hidden=false;
  try{
   const data=await api('/api/maintenance-team');
   if(!data.canManage){root.hidden=true;return;}
   root.innerHTML=`<div class="settings-section-head"><div><p class="eyebrow">MANUTENÇÃO</p><h2>Equipe técnica e acesso</h2><p>Adicione ou remova técnicos e redefina a senha do ID da Manutenção.</p></div></div><div class="mt-manager"><section><h3>Técnicos disponíveis</h3><p>Cadastre os nomes usados na atribuição de técnicos aos pedidos e na entrega de itens. Excluir retira o nome de novas seleções e preserva o histórico. Este cadastro não altera o banco Access.</p><form data-mt-add class="mt-form"><label>Nome do técnico<input name="name" maxlength="100" required autocomplete="off"></label><button class="primary" type="submit">Adicionar técnico</button></form><ul class="mt-list">${data.technicians.map(t=>`<li><span>${esc(t.name)}</span><button class="secondary" type="button" data-mt-remove="${esc(t.name)}" aria-label="Excluir técnico ${esc(t.name)}">Excluir</button></li>`).join('')||'<li>Nenhum técnico cadastrado.</li>'}</ul></section><section><h3>Redefinir senha da Manutenção</h3><p>Defina uma senha temporária individual. As sessões da conta serão encerradas e uma senha pessoal será exigida no próximo acesso.</p><form data-mt-password class="mt-form"><label>Conta da Manutenção<select name="id" required><option value="">Selecione a conta</option>${data.accounts.map(u=>`<option value="${esc(u.id)}">${esc(u.name)} · ${esc(u.userCode||u.id)}${u.active?'':' · desativada'}</option>`).join('')}</select></label><label>Senha temporária<input name="password" type="password" required minlength="11" maxlength="72" autocomplete="new-password"></label><label>Confirmar senha temporária<input name="confirmation" type="password" required minlength="11" maxlength="72" autocomplete="new-password"></label><button class="primary" type="submit" ${data.accounts.length?'':'disabled'}>Redefinir senha</button></form>${data.accounts.length?'':'<p>Nenhuma conta da Manutenção cadastrada.</p>'}</section></div><p data-mt-status role="status" aria-live="polite"></p>`;
   loaded=true;root.querySelector('[data-mt-status]').textContent=message;
   root.querySelector('[data-mt-add]').onsubmit=event=>run(event,async form=>{
    await api('/api/maintenance-team',{name:form.elements.name.value});
    await load('Técnico adicionado.');window.dispatchEvent(new Event('boreal:maintenance-team-changed'));
   });
   root.querySelectorAll('[data-mt-remove]').forEach(button=>button.onclick=event=>{
    if(busy||!confirm('Excluir '+button.dataset.mtRemove+' das novas seleções de técnicos? O histórico será preservado.'))return;
    run(event,async()=>{await api('/api/maintenance-team',{name:button.dataset.mtRemove},'DELETE');await load('Técnico excluído das novas seleções. Histórico preservado.');window.dispatchEvent(new Event('boreal:maintenance-team-changed'));});
   });
   root.querySelector('[data-mt-password]').onsubmit=event=>run(event,async form=>{
    if(form.elements.password.value!==form.elements.confirmation.value)throw Error('As senhas não coincidem.');
    await api('/api/users/'+encodeURIComponent(form.elements.id.value)+'/password',{password:form.elements.password.value});
    form.reset();root.querySelector('[data-mt-status]').textContent='Senha redefinida. A conta deverá criar uma senha pessoal no próximo acesso.';
   });
  }catch(error){root.innerHTML='<h2>Equipe técnica e acesso</h2><p role="alert"></p><button type="button" class="secondary">Tentar novamente</button>';root.querySelector('[role="alert"]').textContent=error.message;root.querySelector('button').onclick=()=>load();loaded=false;}
 }
 async function run(event,task){
  event.preventDefault();if(busy)return;
  const form=event.currentTarget;
  if(form.tagName==='FORM'&&!form.reportValidity())return;
  busy=true;root.querySelectorAll('button').forEach(b=>b.disabled=true);
  root.querySelector('[data-mt-status]').textContent='Salvando…';
  try{await task(form);}catch(error){root.querySelector('[data-mt-status]').textContent=error.message;}
  finally{busy=false;root.querySelectorAll('button').forEach(b=>b.disabled=b.type==='submit'&&b.closest('[data-mt-password]')&&!b.form.elements.id.options[1]);}
 }
 window.BorealAuth?.ready.then(()=>load());
 document.addEventListener('boreal:view',event=>{if(event.detail==='settings'&&!busy&&!loaded)load();});
 document.addEventListener('boreal:settings-tab',event=>{if(event.detail==='maintenance-team'&&!busy&&!loaded)load();});
 if(shortcut)shortcut.onclick=()=>{document.querySelector('.sidebar [data-view="settings"]').click();document.querySelector('[data-settings-tab="maintenance-team"]').click();};
})();
