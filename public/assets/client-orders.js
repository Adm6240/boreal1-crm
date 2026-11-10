(() => {
  'use strict';
  const escape=value=>String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const normalize=value=>String(value||'').normalize('NFC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
  const sameClient=(a,b)=>normalize(a.client)===normalize(b.client) && a.state===b.state;
  const query=r=>new URLSearchParams({client:r.client,state:r.state,...((r.clientProfileId||window.BorealClients?.get?.(r.client,r.state)?.id)?{clientId:r.clientProfileId||window.BorealClients.get(r.client,r.state).id}:{})}).toString();
  const date=value=>new Date(value).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'});
  const supplyLabel=item=>item.supplyMode==='kit'?'Kit completo':item.supplyMode==='single'?'Equipamento avulso':'Fornecimento não definido · confirmar com o Comercial';
  const money=value=>Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  function parseOrderValue(raw){
    const value=String(raw||'').trim().replace(/^R\$\s*/i,'').replace(/\s/g,'');
    const normalized=value.replace(/\./g,'');
    if(!/^\d+(?:,\d{1,2})?$/.test(normalized))return null;
    const [whole,cents='']=normalized.split(','),amount=Number(whole)+Number(cents.padEnd(2,'0'))/100;
    return Number.isFinite(amount)&&amount<=1e12?Math.round(amount*100)/100:null;
  }
  const states='AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
  const deliveryNames=['recipient','postalCode','street','number','complement','district','city','state'];
  const overlay=document.createElement('div');overlay.id='clientOrderModal';overlay.className='client-order-overlay';overlay.hidden=true;
  overlay.innerHTML=`<section class="client-order-dialog" role="dialog" aria-modal="true" aria-labelledby="orderTitle" tabindex="-1">
    <header class="order-head"><div><p class="eyebrow">PROJETO GANHO · PEDIDO</p><h2 id="orderTitle">Preparar pedido</h2><p id="orderSubtitle"></p></div><button type="button" id="closeClientOrder" class="order-close" aria-label="Fechar pedido">×</button></header>
    <form id="clientOrderForm">
      <div class="order-scroll">
        <div class="order-pending"><b>Fluxo de atendimento</b><p>Ao salvar, o pedido aparece em Pedidos pendentes no Estoque para receber o número do pedido e seguir entre os setores.</p></div>
        <p id="orderFormStatus" class="order-status" role="status" aria-live="polite"></p><p class="order-help">Antes do despacho, alterações nos itens, valores ou empresa enviam o pedido ao Estoque para nova reserva e conferência. O faturamento anterior será preservado no histórico.</p>
        <div id="orderReload" hidden><p>Carregar o pedido salvo substitui as alterações deste formulário.</p><button type="button" class="secondary" id="reloadClientOrder">Carregar pedido salvo</button></div>
        <fieldset id="orderFields" class="order-fields">
          <section class="order-section"><h3>Dados do projeto</h3><p class="order-help">Confira os dados do projeto e informe o software utilizado neste pedido.</p>
            <label class="order-label">Projeto<select id="orderProject" required></select></label>
            <dl id="orderAutoFields" class="order-auto"></dl>
            <label class="order-label">Software do projeto <input id="orderSoftware" maxlength="200" aria-describedby="orderSoftwareHelp" placeholder="Informe o software deste projeto"></label><p id="orderSoftwareHelp" class="order-help"></p>
          </section>
          <fieldset class="order-section"><legend>Endereço de entrega <span class="order-optional">Pode informar depois</span></legend><p class="order-help">O pedido pode seguir até a Expedição sem endereço. O preenchimento completo será obrigatório antes do despacho.</p><div class="order-address-grid">
            <label class="order-label order-wide">Destinatário<input name="recipient" maxlength="180" autocomplete="shipping organization"></label>
            <label class="order-label">CEP<input name="postalCode" inputmode="numeric" pattern="[0-9]{5}-?[0-9]{3}" maxlength="9" placeholder="00000-000" autocomplete="shipping postal-code" title="Informe os 8 dígitos do CEP."></label>
            <p id="orderCepStatus" class="cep-status" role="status" aria-live="polite"></p>
            <label class="order-label order-street">Logradouro<input name="street" maxlength="200" autocomplete="shipping address-line1" placeholder="Rua, avenida…"></label>
            <label class="order-label">Número<input name="number" maxlength="30" placeholder="Número ou S/N"></label>
            <label class="order-label order-half">Complemento <span class="order-optional">Opcional</span><input name="complement" maxlength="160" autocomplete="shipping address-line2"></label>
            <label class="order-label order-half">Bairro<input name="district" maxlength="120"></label>
            <label class="order-label order-city">Município<input name="city" maxlength="120" autocomplete="shipping address-level2"></label>
            <label class="order-label">UF<select name="state" autocomplete="shipping address-level1"><option value="">Selecione</option>${states.map(uf=>`<option>${uf}</option>`).join('')}</select></label>
          </div></fieldset>
          <section class="order-section"><div class="order-section-head"><h3>Equipamentos</h3><button type="button" class="order-add" id="orderAddEquipment">＋ Adicionar equipamento</button></div><p class="order-help">Defina o fornecimento de cada modelo. Para kit completo, informe os acessórios incluídos na seção Acessórios.</p><div id="orderEquipmentList"></div></section>
          <section class="order-section"><div class="order-section-head"><h3>Acessórios <span class="order-optional">Opcional</span></h3><button type="button" class="order-add" id="orderAddAccessory">＋ Adicionar acessório</button></div><p class="order-help" id="orderNoAccessories">Nenhum acessório adicionado.</p><div id="orderAccessoryList"></div></section>
          <section class="order-section"><h3>Dados do pedido</h3><div class="order-commercial-grid"><label class="order-label">Empresa do pedido<select id="orderCompany" required><option value="">Selecione a empresa</option><option value="Boreal">Boreal</option><option value="Aurora">Aurora</option><option value="Boreal Filial ES">Boreal Filial ES</option></select></label>
            <label class="order-label">Movimentação<select id="orderMovement" required><option value="">Selecione a movimentação</option><option>Venda</option><option>Locação simples (CL100)</option><option>Locação com compras (CL200)</option><option>Empréstimo</option><option>Doação</option><option>Substituição</option></select></label>
            <label class="order-label">Valor total fechado do pedido (R$)<input id="orderValue" type="text" inputmode="decimal" autocomplete="off" required placeholder="Ex.: 42.000,00" aria-describedby="orderValueHelp"></label>
          <label class="order-label" id="rentalMonthsLabel" hidden>Período da locação (meses)<input id="orderRentalMonths" type="number" min="1" max="1200" step="1" inputmode="numeric"></label><label class="order-label" id="rentalMonthlyLabel" hidden>Valor mensal por equipamento (R$)<input id="orderRentalMonthly" type="text" inputmode="decimal" autocomplete="off" placeholder="Ex.: 3.900,00"></label><label class="order-label" id="rentalTotalMonthlyLabel" hidden>Valor mensal total (R$)<input id="orderRentalTotalMonthly" readonly></label><label class="order-label" id="loanMonthsLabel" hidden>Prazo do empréstimo (meses)<input id="orderLoanMonths" type="number" min="1" max="1200" step="1" placeholder="Ex.: 12" disabled></label><label class="order-label">Garantia (meses) <span class="order-optional">Opcional</span><input id="orderWarranty" type="number" min="0" max="120" step="1" placeholder="Informe o prazo em meses"></label><label class="order-label">Possui SLA?<select id="orderHasSla" required aria-controls="orderSlaFields" aria-expanded="false"><option value="">Selecione</option><option value="yes">Sim</option><option value="no">Não</option></select></label></div><div class="order-sla-fields" id="orderSlaFields" hidden><div class="order-sla-heading"><h4>Acordo de nível de serviço · SLA</h4><p>Registre as condições contratadas para orientar o reparo ou a troca de equipamentos.</p></div><div class="order-grid"><label class="order-label">Período do SLA<input id="orderSlaPeriod" maxlength="120" placeholder="Ex.: 12 meses ou de 01/11/2026 a 31/10/2027"></label><label class="order-label">Mau uso coberto pelo SLA?<select id="orderMisuseSla" required><option value="">Selecione</option><option value="yes">Sim</option><option value="no">Não</option></select></label><label class="order-label">Prazo de atendimento · reparo ou troca<input id="orderSlaResponseValue" type="number" min="0.01" max="100000" step="0.01" placeholder="Ex.: 48"></label><label class="order-label">Unidade do prazo<select id="orderSlaResponseUnit"><option value="hours">Horas</option><option value="days">Dias</option></select></label><label class="order-label">Leva e Trás<select id="orderPickupReturn" required><option value="">Selecione</option><option value="yes">Sim</option><option value="no">Não</option></select></label><label class="order-label order-sla-notes">Observações do SLA <span class="order-optional">Opcional</span><textarea id="orderSlaNotes" rows="3" maxlength="2000" placeholder="Exceções, horários de atendimento, dias úteis ou corridos, condições de troca e outras especificações"></textarea></label></div><p id="orderSlaLegacyPeriod" class="order-help" hidden></p></div><p id="orderValueHelp" class="order-help">Informe o valor total fechado do pedido; use 0,00 quando não houver cobrança. Na locação, o total é calculado pela quantidade de equipamentos, valor mensal unitário e prazo.</p></section>
          <section class="order-section order-proposal"><h3>Proposta PDF</h3><div id="orderProposalSummary"></div><label class="order-label" id="orderProposalUploadLabel">Anexar proposta PDF <span class="order-optional">Opcional</span><input id="orderProposalFile" type="file" accept=".pdf,application/pdf"></label><p class="order-help">Um PDF de até 10 MB. Ao salvar, a proposta ficará preservada no pedido e disponível para os setores autorizados.</p></section>
          <label class="order-label order-notes">Observações <span class="order-optional">Opcional</span><textarea id="orderNotes" maxlength="3000" rows="3" placeholder="Informações para preparar este pedido"></textarea></label>
        </fieldset>
      </div>
      <div id="orderDiscard" class="order-discard" hidden role="alert"><span>Há alterações não salvas neste pedido.</span><button type="button" class="secondary" id="orderKeepEditing">Continuar preenchendo</button><button type="button" class="secondary" id="orderDiscardChanges">Descartar e fechar</button></div>
      <footer class="order-footer"><span id="orderSaveHint">Salvo no histórico do cliente</span><button type="button" class="secondary" id="cancelClientOrder">Fechar</button><button type="submit" class="primary order-save" id="saveClientOrder">Concluir pedido</button></footer>
    </form>
  </section>`;
  document.body.appendChild(overlay);
  const el=id=>document.getElementById(id),form=el('clientOrderForm'),projectSelect=el('orderProject'),fields=el('orderFields'),status=el('orderFormStatus');
  const resetPostalLookup=window.BorealPostalCode.attach(form,{status:el('orderCepStatus')});
  let context=null,projects=[],orders=[],current=null,snapshot=null,dirty=false,busy=false,previousFocus=null,loadVersion=0;
  let inertNodes=[];
  async function api(url,options={}){
    const response=await fetch(url,{credentials:'same-origin',...options});let data;
    try{data=await response.json();}catch{throw new Error('Não foi possível acessar o pedido. Entre novamente no Boreal.');}
    if(!response.ok){const error=new Error(data.error || 'Não foi possível salvar o pedido.');error.status=response.status;throw error;}return data;
  }
  function showStatus(message,error=false){status.textContent=message;status.classList.toggle('error',error);}
  function setBusy(value){busy=value;fields.disabled=value;['saveClientOrder','closeClientOrder','cancelClientOrder','reloadClientOrder'].forEach(id=>el(id).disabled=value);form.setAttribute('aria-busy',String(value));}
  function projectForRecord(record){
    if(typeof activityProjectName==='function')return activityProjectName(record);
    const subject=String(record.subject||'').trim();
    // Some activities inherited another project's label when they were created.
    // A distinct project title in the activity identifies its opportunity.
    return /^projeto\b/i.test(subject) && normalize(subject)!==normalize(record.project) && normalize(subject)!==normalize(`Projeto ${record.project}`)?subject:record.project;
  }
  function getProjects(record){
    const records=[record,...(typeof activityRecords==='undefined'?[]:activityRecords.filter(r=>sameClient(r,record))),...(typeof deals==='undefined'?[]:deals.filter(r=>sameClient(r,record)))];
    const found=new Map();
    for(const r of records){
      const candidate={...r,project:projectForRecord(r)};
      if(!candidate.project || r.project==='Histórico do cliente')continue;
      const k=normalize(candidate.project);if(!found.has(k))found.set(k,candidate);
    }
    for(const order of orders){const k=normalize(order.snapshot.project);if(!found.has(k))found.set(k,{...order.snapshot,owner:order.snapshot.consultant});}
    return [...found.values()];
  }
  function linkedClient(record){return window.BorealClients?.getById(record?.clientProfileId||context.clientProfileId)||window.BorealClients?.get(context.client,context.state)}
  function snapshotFor(record){const client=linkedClient(record),user=window.BorealAuth?.user,activityOwner=record.ownerName || (record.owner==='FH'?'Felipe Henrique':record.owner==='DF'?'Danielle':record.owner) || '',consultant=user?.role==='commercial'?(user.consultantName||user.name):activityOwner;return {client:context.client,state:client?.state||context.state,project:record.project,consultant,contact:client?.commercial?.name || record.contact || '',email:client?.commercial?.email || record.email || '',phone:client?.commercial?.phone || record.phone || '',value:Number(record.value || 0),software:null};}
  function renderAuto(){
    const values=[['Cliente',snapshot.client],['Consultor',snapshot.consultant || 'Não cadastrado'],['Contato',snapshot.contact || 'Não informado'],['E-mail',snapshot.email || 'Não informado'],['Telefone',snapshot.phone || 'Não informado'],['Valor do projeto',money(snapshot.value)]];
    el('orderAutoFields').innerHTML=values.map(([label,value])=>`<div><dt>${label}</dt><dd>${escape(value)}</dd></div>`).join('');
    el('orderSoftware').value=snapshot.software || '';el('orderSoftwareHelp').textContent='Confira ou informe o software usado neste projeto. Ele será salvo no pedido.';
  }
  function updateItems(){
    const equipment=[...el('orderEquipmentList').children];equipment.forEach((row,i)=>{const button=row.querySelector('button');button.disabled=false;button.setAttribute('aria-label',`Remover equipamento ${i+1}`);});
    [...el('orderAccessoryList').children].forEach((row,i)=>row.querySelector('button').setAttribute('aria-label',`Remover acessório ${i+1}`));
    el('orderNoAccessories').hidden=!!el('orderAccessoryList').children.length;
  }
  function addItem(kind,item={}){
    if(overlay.querySelectorAll('.order-item').length>=50){showStatus('O pedido pode ter até 50 itens.',true);return;}
    const row=document.createElement('div');row.className='order-item '+kind;row.dataset.kind=kind;
    row.innerHTML=`${kind==='equipment'?'<label class="order-label">Marca <span class="order-optional">Opcional</span><input data-field="brand" maxlength="100" placeholder="Marca"></label><label class="order-label order-supply-label">Fornecimento<select data-field="supplyMode" required><option value="">Selecione kit ou avulso</option><option value="kit">Kit completo</option><option value="single">Equipamento avulso</option></select></label><label class="order-label">Tipo <span class="order-optional">Opcional</span><select data-field="category"><option value="">Sem classificação</option><option>Impressora móvel</option><option>Impressora de mesa</option><option>Coletor de dados</option><option>Outro equipamento</option></select></label>':''}<label class="order-label">${kind==='equipment'?'Equipamento / modelo':'Acessório'}<input data-field="description" maxlength="200" required placeholder="${kind==='equipment'?'Informe o modelo':'Descreva o acessório'}"></label><label class="order-label">Quantidade<input data-field="quantity" type="number" min="1" max="100000" step="1" required value="1" inputmode="numeric"></label><button type="button" class="order-remove" title="Remover item">×</button>`;
    for(const name of ['brand','supplyMode','category','description','quantity'])if(row.querySelector(`[data-field="${name}"]`) && item[name]!=null)row.querySelector(`[data-field="${name}"]`).value=item[name];
    row.querySelector('button').onclick=()=>{row.remove();dirty=true;updateItems();calculateRental();};
    el(kind==='equipment'?'orderEquipmentList':'orderAccessoryList').appendChild(row);updateItems();return row;
  }
  function updateRentalFields(){const loan=el('orderMovement').value==='Empréstimo';el('loanMonthsLabel').hidden=!loan;el('orderLoanMonths').disabled=!loan;el('orderLoanMonths').required=loan;const rental=el('orderMovement').value.startsWith('Locação');for(const [label,input] of [['rentalMonthsLabel','orderRentalMonths'],['rentalMonthlyLabel','orderRentalMonthly']]){el(label).hidden=!rental;el(input).disabled=!rental;el(input).required=rental;}el('rentalTotalMonthlyLabel').hidden=!rental;el('orderValue').readOnly=rental;if(rental)calculateRental();}
  function calculateRental(){if(!el('orderMovement').value.startsWith('Locação'))return;const unit=parseOrderValue(el('orderRentalMonthly').value),months=Number(el('orderRentalMonths').value),quantity=[...el('orderEquipmentList').querySelectorAll('[data-field="quantity"]')].reduce((n,input)=>n+(Number(input.value)||0),0);const cents=unit==null?null:Math.round(unit*100)*quantity;if(cents==null||!quantity||!Number.isSafeInteger(cents)||!Number.isSafeInteger(cents*months)||months<1){el('orderRentalTotalMonthly').value='';el('orderValue').value='';return;}el('orderRentalTotalMonthly').value=money(cents/100);el('orderValue').value=money(cents*months/100);}
  function selectProject(index,orderId=null){
    const record=projects[index];if(!record)return;
    const saved=orderId?orders.find(o=>o.id===orderId&&normalize(o.snapshot.project)===normalize(record.project)):null;
    current=saved || {id:crypto.randomUUID(),revision:0};snapshot=saved?{...saved.snapshot,client:context.client,state:context.state}:{...snapshotFor(record),software:orders.find(o=>normalize(o.snapshot.project)===normalize(record.project)&&o.snapshot.software)?.snapshot.software||null};
    el('orderProposalFile').value='';el('orderProposalUploadLabel').hidden=!!saved?.workflow?.proposal;el('orderProposalSummary').innerHTML=window.BorealProposal.summary(saved);
    projectSelect.disabled=!!saved;renderAuto();el('orderTitle').textContent=saved?`Pedido ${saved.number}`:'Preparar pedido';
    el('orderSubtitle').textContent=context.client;el('orderSaveHint').textContent=saved?'Atualização no histórico do cliente':'Salvo no histórico do cliente';
    const client=linkedClient(record);
    const delivery=saved?.delivery || client?.delivery || {recipient:record.contact || context.client,state:context.state};
    for(const name of deliveryNames)form.elements.namedItem(name).value=delivery[name] || '';
    el('orderCompany').value=saved?(saved.workflow?.company||'Boreal'):'';
    el('orderMovement').value=saved?.movement || '';el('orderValue').value=saved?.orderValue!=null?money(saved.orderValue):'';el('orderValue').setCustomValidity('');
    el('orderLoanMonths').value=saved?.contractMonths??'';el('orderRentalMonths').value=saved?.rental?.months??'';el('orderRentalMonthly').value=saved?.rental?.unitMonthlyValue!=null?money(saved.rental.unitMonthlyValue):'';el('orderWarranty').value=saved?.workflow?.warrantyMonths??saved?.warrantyMonths??'';el('orderWarranty').disabled=false;el('orderMisuseSla').value=typeof saved?.misuseSla==='boolean'?(saved.misuseSla?'yes':'no'):'';el('orderSlaPeriod').value=saved?.slaPeriod||'';el('orderSlaResponseValue').value=saved?.slaResponseTime?.value??'';el('orderSlaResponseUnit').value=saved?.slaResponseTime?.unit||'hours';el('orderSlaNotes').value=saved?.slaNotes||'';el('orderSlaLegacyPeriod').hidden=!saved?.misuseSlaPeriod;el('orderSlaLegacyPeriod').textContent=saved?.misuseSlaPeriod?'Registro anterior de período de mau uso: '+saved.misuseSlaPeriod:'';el('orderPickupReturn').value=typeof saved?.pickupReturn==='boolean'?(saved.pickupReturn?'yes':'no'):'';const hasSla=window.BorealOrderCoverage.hasSla(saved||{});el('orderHasSla').value=hasSla===true?'yes':hasSla===false?'no':'';updateSlaFields();updateRentalFields();
    el('orderEquipmentList').replaceChildren();el('orderAccessoryList').replaceChildren();
    for(const item of saved?.items || [{kind:'equipment',quantity:1}])addItem(item.kind,item);
    updateItems();calculateRental();el('orderNotes').value=saved?.notes || '';dirty=false;el('orderDiscard').hidden=true;el('orderReload').hidden=true;
    let deliverySummary=el('orderDeliverySummary');if(!deliverySummary){deliverySummary=document.createElement('section');deliverySummary.id='orderDeliverySummary';deliverySummary.className='order-sla-fields';fields.before(deliverySummary);}deliverySummary.hidden=!saved?.workflow?.deliveries?.length&&!saved?.workflow?.billings?.some(b=>b.status==='pending');deliverySummary.innerHTML=saved?deliveryHistory(saved):'';
    const priorCount=orders.filter(o=>normalize(o.snapshot.project)===normalize(record.project)).length;showStatus(saved?`Pedido salvo em ${date(saved.updatedAt)}. Você pode atualizar os dados.`:priorCount?`${priorCount} pedido(s) já registrado(s) neste projeto. Este formulário cria um novo pedido.`:'');
    el('saveClientOrder').textContent=saved?'Salvar alterações':'Concluir pedido';
    if(saved&&(['dispatched','completed','partial_delivery'].includes(saved.status)||saved.workflow?.deliveries?.length)){fields.disabled=true;el('saveClientOrder').disabled=true;showStatus('Pedido já enviado. Consulte abaixo as entregas e acompanhe o saldo pelo Estoque.');}
    if(saved?.status==='cancelled'){fields.disabled=true;el('saveClientOrder').disabled=true;showStatus('Pedido cancelado. Consulta do histórico; para uma nova solicitação, gere outro pedido.');}
    if(!snapshot.consultant){showStatus('Defina o consultor responsável no cadastro do projeto para salvar o pedido.',true);el('saveClientOrder').disabled=true;}
  }
  async function load(orderId,selectedProject){
    const version=++loadVersion;setBusy(true);showStatus('Carregando dados do pedido…');el('orderReload').hidden=true;
    try{
      const data=await api(`/api/client-orders?${query(context)}`);if(version!==loadVersion || overlay.hidden)return;
      orders=data.orders;projects=getProjects(context);projectSelect.innerHTML=projects.map((r,i)=>`<option value="${i}">${escape(r.project)}</option>`).join('');
      if(!projects.length){setBusy(false);fields.disabled=true;el('saveClientOrder').disabled=true;showStatus('Cadastre um projeto neste cliente para preparar o pedido.',true);return;}
      const selected=orders.find(o=>o.id===orderId)?.snapshot.project || selectedProject || projectForRecord(context);
      const index=Math.max(0,projects.findIndex(r=>normalize(r.project)===normalize(selected)));projectSelect.value=String(index);setBusy(false);selectProject(index,orderId);
    }catch(error){if(version!==loadVersion || overlay.hidden)return;setBusy(false);fields.disabled=true;el('saveClientOrder').disabled=true;showStatus(error.message,true);el('orderReload').hidden=false;}
  }
  async function open(orderId){
    const record=window.currentClientHistoryRecord;if(!record || !overlay.hidden)return;
    current=null;snapshot=null;projects=[];orders=[];dirty=false;resetPostalLookup();form.reset();el('orderAutoFields').replaceChildren();el('orderEquipmentList').replaceChildren();el('orderAccessoryList').replaceChildren();el('orderDiscard').hidden=true;
    previousFocus=document.activeElement;inertNodes=[...document.body.children].filter(node=>node!==overlay && node.tagName!=='SCRIPT').map(node=>[node,node.inert]);for(const [node] of inertNodes)node.inert=true;
    overlay.hidden=false;setBusy(true);showStatus('Carregando dados do cliente…');el('orderTitle').textContent='Preparar pedido';el('orderSubtitle').textContent=record.client;overlay.querySelector('[role="dialog"]').focus();let ready=await window.BorealClients?.ready;if(ready===false)ready=await window.BorealClients.reload();if(ready===false){setBusy(false);fields.disabled=true;el('saveClientOrder').disabled=true;showStatus('Não foi possível carregar o cadastro do cliente. Feche o pedido e tente novamente.',true);return;}const latest=window.currentClientHistoryRecord,profile=window.BorealClients?.getById(latest.clientProfileId)||window.BorealClients?.get(latest.client,latest.state);context={...latest,clientProfileId:profile?.id||latest.clientProfileId,client:profile?.legalName||latest.client,state:profile?.state||latest.state};if(!states.includes(context.state)){setBusy(false);fields.disabled=true;el('saveClientOrder').disabled=true;showStatus('Salve o pré-cadastro e informe a UF do cliente antes de gerar o pedido.',true);return;}await load(orderId);
  }
  function close(force=false){
    if(busy)return;if(dirty && !force){el('orderDiscard').hidden=false;el('orderKeepEditing').focus();return;}
    ++loadVersion;overlay.hidden=true;for(const [node,wasInert] of inertNodes)node.inert=wasInert;inertNodes=[];dirty=false;previousFocus?.focus();
  }
  function updateSlaFields(){const enabled=el('orderHasSla').value==='yes',section=el('orderSlaFields');section.hidden=!enabled;el('orderHasSla').setAttribute('aria-expanded',String(enabled));section.querySelectorAll('input,select,textarea').forEach(input=>input.disabled=!enabled);el('orderMisuseSla').required=enabled;el('orderPickupReturn').required=enabled;}
  el('orderHasSla').addEventListener('change',updateSlaFields);
  function collect(){return {hasSla:el('orderHasSla').value==='yes',...(el('orderHasSla').value==='yes'?{misuseSla:el('orderMisuseSla').value==='yes',slaPeriod:el('orderSlaPeriod').value.trim(),slaResponseTime:el('orderSlaResponseValue').value===''?null:{value:Number(el('orderSlaResponseValue').value),unit:el('orderSlaResponseUnit').value},slaNotes:el('orderSlaNotes').value.trim(),pickupReturn:el('orderPickupReturn').value==='yes'}:{}),...(el('orderMovement').value==='Empréstimo'?{contractMonths:Number(el('orderLoanMonths').value)}:{}),id:current.id,revision:current.revision,snapshot:{...snapshot,software:el('orderSoftware').value.trim()||null},company:el('orderCompany').value,movement:el('orderMovement').value,orderValue:parseOrderValue(el('orderValue').value),...(el('orderMovement').value.startsWith('Locação')?{rental:{months:Number(el('orderRentalMonths').value),unitMonthlyValue:parseOrderValue(el('orderRentalMonthly').value),monthlyValue:parseOrderValue(el('orderRentalTotalMonthly').value)}}:{}),...(!el('orderWarranty').disabled?{warrantyMonths:el('orderWarranty').value===''?null:Number(el('orderWarranty').value)}:{}),delivery:Object.fromEntries(deliveryNames.map(name=>[name,form.elements.namedItem(name).value.trim()])),items:[...overlay.querySelectorAll('.order-item')].map(row=>({kind:row.dataset.kind,...(row.dataset.kind==='equipment'?{supplyMode:row.querySelector('[data-field="supplyMode"]').value}:{}),brand:row.querySelector('[data-field="brand"]')?.value.trim() || '',category:row.querySelector('[data-field="category"]')?.value || '',description:row.querySelector('[data-field="description"]').value.trim(),quantity:Number(row.querySelector('[data-field="quantity"]').value)})),notes:el('orderNotes').value.trim()};}
  form.addEventListener('input',()=>{calculateRental();dirty=true;el('orderDiscard').hidden=true;});
  form.addEventListener('change',event=>{if(event.target!==projectSelect){dirty=true;el('orderDiscard').hidden=true;}});
  projectSelect.addEventListener('change',()=>{selectProject(Number(projectSelect.value));});
  // Lock the chosen project once delivery/items are edited, so switching cannot erase a draft.
  form.addEventListener('input',event=>{if(event.target!==projectSelect)projectSelect.disabled=true;});
  el('orderAddEquipment').onclick=()=>{const row=addItem('equipment');calculateRental();if(row){dirty=true;projectSelect.disabled=true;row.querySelector('[data-field="description"]').focus();}};
  el('orderAddAccessory').onclick=()=>{const row=addItem('accessory');if(row){dirty=true;projectSelect.disabled=true;row.querySelector('[data-field="description"]').focus();}};
  el('orderMovement').addEventListener('change',updateRentalFields);
  for(const moneyInput of [el('orderValue'),el('orderRentalMonthly')])moneyInput.addEventListener('input',event=>{const input=event.target;input.setCustomValidity('');const raw=input.value,position=input.selectionStart??raw.length,value=parseOrderValue(raw);if(value==null||!raw.trim())return;const tokens=raw.slice(0,position).replace(/[^0-9,]/g,'').length;input.value=money(value);let count=0,caret=input.value.indexOf(' ')+1;for(let i=0;i<input.value.length;i++){if(/[0-9,]/.test(input.value[i]))count++;if(count===tokens&&tokens>0){caret=i+1;break;}}input.setSelectionRange(caret,caret);});
  for(const moneyInput of [el('orderValue'),el('orderRentalMonthly')])moneyInput.addEventListener('blur',event=>{const value=parseOrderValue(event.target.value);if(value!=null)event.target.value=money(value);});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy || !current || !snapshot || !form.reportValidity())return;
    const proposalFile=el('orderProposalFile').files[0];if(proposalFile){try{window.BorealProposal.validate(proposalFile);}catch(error){showStatus(error.message,true);return;}}let orderSaved=false;
    const payload=collect();if(payload.rental&&(payload.rental.unitMonthlyValue==null||payload.rental.monthlyValue==null)){el('orderRentalMonthly').setCustomValidity('Informe um valor mensal válido.');el('orderRentalMonthly').reportValidity();return;}if(payload.orderValue==null){el('orderValue').setCustomValidity('Informe um valor válido em reais, com até duas casas decimais.');el('orderValue').reportValidity();return;}setBusy(true);showStatus('Salvando pedido…');el('orderReload').hidden=true;
    try{
      const result=await api(`/api/client-orders?${query(context)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      current=result.order;orderSaved=true;if(proposalFile){showStatus('Pedido salvo. Enviando proposta PDF…');result.order=await window.BorealProposal.upload(current,proposalFile);current=result.order;el('orderProposalFile').value='';el('orderProposalUploadLabel').hidden=true;el('orderProposalSummary').innerHTML=window.BorealProposal.summary(current);}
      dirty=false;setBusy(false);if(previousFocus?.closest('#detailClientOrdersList'))previousFocus=el('generateOrderBtn');close(true);
      window.BorealGoals?.refresh();
      window.BorealOrderFlow?.refresh();window.BorealContracts?.refresh();
      window.BorealGeo?.refresh();
      window.BorealProjectStages?.apply(context.client,context.state,result.order.snapshot.project,'Aprovado',result.projectValue??result.order.orderValue);
      if(window.currentClientHistoryRecord && sameClient(context,window.currentClientHistoryRecord)){window.BorealHistory.render(window.currentClientHistoryRecord);window.BorealHistory.showOrders();}
      toast(result.requiresStockReview?`${result.order.number} alterado e enviado ao Estoque para nova reserva e conferência.`:`${result.order.number} salvo.`);
    }catch(error){setBusy(false);showStatus((orderSaved?'O pedido foi salvo, mas o anexo não foi confirmado. ':'')+error.message,true);el('orderReload').hidden=error.status!==409;}
  });
  el('reloadClientOrder').onclick=()=>load(current?.revision?current.id:null,snapshot?.project);
  el('closeClientOrder').onclick=()=>close();el('cancelClientOrder').onclick=()=>close();
  el('orderDiscardChanges').onclick=()=>close(true);el('orderKeepEditing').onclick=()=>{el('orderDiscard').hidden=true;el('saveClientOrder').focus();};
  document.addEventListener('keydown',event=>{
    if(overlay.hidden)return;
    if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();close();}
    if(event.key==='Tab'){
      const focusable=[...overlay.querySelectorAll('button,input,select,textarea,a[href]')].filter(node=>!node.matches(':disabled') && !node.closest('[hidden]'));
      if(!focusable.length){event.preventDefault();return;}const first=focusable[0],last=focusable.at(-1);
      if(event.shiftKey && (document.activeElement===first || document.activeElement===overlay.querySelector('[role="dialog"]'))){event.preventDefault();last.focus();}else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
    }
  },true);
  el('generateOrderBtn').onclick=()=>open();
  el('detailClientOrdersList').addEventListener('click',event=>{const button=event.target.closest('[data-open-order]');if(button)open(button.dataset.openOrder);});
  function deliveryHistory(order){const deliveries=order.workflow?.deliveries||[],pending=(order.workflow?.billings||[]).some(b=>b.status==='pending');return `${pending?'<p class="billing-warning"><b>PENDENTE FATURAMENTO</b> · regularização em aberto no Contábil.</p>':''}${deliveries.length?'<h4>Entregas ao cliente</h4>'+deliveries.map(d=>'<p><b>'+d.number+'ª Entrega · recebimento em '+escape(String(d.receivedAt||'').slice(0,10).split('-').reverse().join('/'))+'</b><br>'+order.items.map((item,i)=>d.quantities?.[i]?d.quantities[i]+' × '+escape(item.description):'').filter(Boolean).join(' · ')+'</p>').join('')+'<p>Saldo pendente: '+order.items.map((item,i)=>({name:item.description,quantity:Math.max(0,item.quantity-deliveries.reduce((n,d)=>n+(d.quantities?.[i]||0),0))})).filter(item=>item.quantity>0).map(item=>item.quantity+' × '+escape(item.name)).join(' · ').replace(/^$/,'Nenhum item pendente')+'</p>':''}`;}
  function events(list){const names={awaiting_setup:'Pendente no Estoque',awaiting_goods:'Aguardando mercadoria',maintenance:'Em manutenção · aguardando configuração',maintenance_in_progress:'Em manutenção',accounting:'No Contábil',partial_delivery:'Entrega parcial',dispatch_pending:'Disponível para Expedição',dispatch_preparing:'Em preparo',dispatched:'Enviado',completed:'Concluído',cancelled:'Cancelado'};return list.map(order=>({date:order.createdAt,html:`<article class="history-entry history-order"><span class="history-symbol" aria-hidden="true">▣</span><div class="history-card"><header><b>Pedido ${escape(order.number)}</b><time>${escape(date(order.createdAt))}</time></header><p><b>${escape(order.snapshot.project)}</b></p><p class="order-history-meta">Movimentação: <b>${escape(order.movement || 'Não informada')}</b> · Valor do pedido: <b>${order.orderValue!=null?escape(money(order.orderValue)):'Não informado'}</b>${order.rental?`<br>Locação: ${order.rental.months} meses · ${escape(money(order.rental.monthlyValue))} por mês`:''}${order.workflow?.warrantyMonths!=null||order.warrantyMonths!=null?`<br>Garantia: ${order.workflow?.warrantyMonths??order.warrantyMonths} meses`:''}</p>${window.BorealOrderCoverage.html(order)}<ul class="order-history-items">${order.items.map(item=>`<li>${item.quantity.toLocaleString('pt-BR')} × ${escape([item.brand,item.description].filter(Boolean).join(' '))}${item.kind==='accessory'?' <span>· acessório</span>':` <span class="order-supply-badge ${item.supplyMode?'':'order-supply-unknown'}">${supplyLabel(item)}</span>`}</li>`).join('')}</ul><p class="order-history-meta">Entrega: ${escape(order.delivery.city)} / ${escape(order.delivery.state)} · ${escape(order.snapshot.consultant)}<br>Software: ${escape(order.snapshot.software || 'Não cadastrado')}${order.workflow?.technicians?.length?`<br>Técnicos: ${escape(order.workflow.technicians.join(', '))}`:''}</p>${order.workflow?.cancellation?`<p class="order-history-cancelled"><b>Cancelado no setor ${escape(order.workflow.cancellation.sector)}</b><br>${escape(order.workflow.cancellation.byName||order.workflow.cancellation.by)} · ${escape(date(order.workflow.cancellation.at))}<br>Motivo: ${escape(order.workflow.cancellation.reason)}</p>`:''}${order.workflow?.proposal?`<h4>Proposta PDF</h4>${window.BorealProposal.summary(order)}`:''}${order.workflow?.maintenancePeriods?.length?`<h4>Histórico da manutenção</h4>${order.workflow.maintenancePeriods.map(period=>`<p class="order-history-meta">${escape(period.technician)} · Início: ${escape(date(period.startAt))}${period.finishAt?` · Conclusão: ${escape(date(period.finishAt))}`:' · Em andamento'}</p>`).join('')}`:''}${deliveryHistory(order)}<div class="order-history-footer"><span class="order-pending-label">${escape(names[order.status]||'Pendente no Estoque')}</span><button type="button" data-open-order="${escape(order.id)}">${order.status==='cancelled'?'Ver pedido cancelado':'Ver / editar pedido'}</button></div>${order.revision>1?`<small>Atualizado em ${escape(date(order.updatedAt))}</small>`:''}</div></article>`}));}
  window.BorealOrders={events};
})();
