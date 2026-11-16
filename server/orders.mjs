import {defaultDeadline,canSetDeadline} from './order-deadline.mjs';
import {sameConsultant} from './consultant-identity.mjs';
import {validateOrderCoverage} from './order-coverage.mjs';
import {goalOwnersForYear} from './goals-settings.mjs';
import {salesNameKey} from './sales-history.mjs';
import {UserError,limitedBody} from './email.mjs';
import {setProjectStage} from './project-stages.mjs';
import {nextLinkedReference,linkedDates,linkedCharge} from './contract-linked.mjs';

const states=new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const movements=new Set(['Venda','Locação simples (CL100)','Locação com compras (CL200)','Empréstimo','Doação','Substituição','Backup']);
const revenueMovements=new Set(['Venda','Locação simples (CL100)','Locação com compras (CL200)']);
const brazilMonth=new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'});
const brazilDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
function orderDateValue(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v||v>brazilDate.format(new Date()))throw new UserError('Informe uma data de lançamento válida, não futura.');return v;}
const normalize=value=>value.normalize('NFC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function text(value,label,max=200,required=false){
  if(value==null)value='';
  if(typeof value!=='string' || value.length>max)throw new UserError(`${label}: informe um texto de até ${max} caracteres.`);
  value=value.trim();if(required && !value)throw new UserError(`Preencha ${label.toLocaleLowerCase('pt-BR')}.`);return value;
}
function object(value){return value && typeof value==='object' && !Array.isArray(value);}
export function normalizeDelivery(value,{required=false,allowPartial=false}={}){
  if(!object(value)){if(required)throw new UserError('Informe o endereço completo de entrega antes de despachar o pedido.');throw new UserError('Preencha os dados do pedido.');}
  const delivery={recipient:text(value.recipient,'Destinatário',180),postalCode:text(value.postalCode,'CEP',9).replace(/-/g,''),street:text(value.street,'Logradouro',200),number:text(value.number,'Número',30),complement:text(value.complement,'Complemento',160),district:text(value.district,'Bairro',120),city:text(value.city,'Município',120),state:text(value.state,'UF de entrega',2).toUpperCase()};
  const fields=['recipient','postalCode','street','number','district','city','state'];
  const started=fields.some(field=>delivery[field]);
  if(!started){if(required)throw new UserError('Informe o endereço completo de entrega antes de despachar o pedido.');return delivery;}
  if(fields.some(field=>!delivery[field])&&!allowPartial)throw new UserError('Complete o endereço de entrega antes de salvar.');
  if(delivery.postalCode&&!/^\d{8}$/.test(delivery.postalCode))throw new UserError('Informe um CEP com 8 dígitos.');
  if(delivery.state&&!states.has(delivery.state))throw new UserError('Selecione a UF de entrega.');
  return delivery;
}
function validate(body,client,previousItems=[],actor=null){
  if(!object(body) || !uuid.test(body.id) || !Number.isSafeInteger(body.revision) || body.revision<0)throw new UserError('Reabra o pedido e tente novamente.');
  if(!object(body.snapshot) || !object(body.delivery) || !Array.isArray(body.items))throw new UserError('Preencha os dados do pedido.');
  if(!states.has(client.state))throw new UserError('O estado do cliente é inválido.');
  const s=body.snapshot,d=body.delivery;
  const snapshot={client:client.name,state:client.state,project:text(s.project,'Projeto',200,true),consultant:text(s.consultant,'Consultor',160,true),contact:text(s.contact,'Contato',180),email:text(s.email,'E-mail',254),phone:text(s.phone,'Telefone',60),value:s.value,software:text(s.software,'Software',200)||null};
  if(typeof snapshot.value!=='number' || !Number.isFinite(snapshot.value) || snapshot.value<0 || snapshot.value>1e12)throw new UserError('O valor do projeto é inválido.');
  const movement=text(body.movement,'Movimentação',50,true);let orderValue=body.orderValue;
  if(!movements.has(movement))throw new UserError('Selecione uma movimentação válida.');
  if(typeof orderValue!=='number' || !Number.isFinite(orderValue) || orderValue<0 || orderValue>1e12 || Math.abs(orderValue*100-Math.round(orderValue*100))>1e-6)throw new UserError('Informe o valor do pedido em reais, com até duas casas decimais.');
  if(movement==='Backup'&&orderValue!==0)throw new UserError('O backup não pode ter cobrança.');
  const isRental=movement==='Locação simples (CL100)'||movement==='Locação com compras (CL200)';let rental;
  if(body.rental!=null){if(!isRental||!object(body.rental)||!Number.isSafeInteger(body.rental.months)||body.rental.months<1||body.rental.months>1200||typeof body.rental.monthlyValue!=='number'||!Number.isFinite(body.rental.monthlyValue)||body.rental.monthlyValue<0||body.rental.monthlyValue>1e12||Math.abs(body.rental.monthlyValue*100-Math.round(body.rental.monthlyValue*100))>1e-6)throw new UserError('Confira o prazo e o valor mensal da locação.');rental={months:body.rental.months,monthlyValue:body.rental.monthlyValue};}
  const contractMonths=body.contractMonths;if(contractMonths!==undefined&&(movement!=='Empréstimo'||!Number.isSafeInteger(contractMonths)||contractMonths<1||contractMonths>1200))throw new UserError('Informe o prazo do empréstimo de 1 a 1.200 meses.');
  const warrantyMonths=body.warrantyMonths;if(warrantyMonths!=null&&(!Number.isSafeInteger(warrantyMonths)||warrantyMonths<0||warrantyMonths>120))throw new UserError('Informe a garantia em meses, de 0 a 120.');
  const delivery=normalizeDelivery(d,{required:!canSetDeadline(actor),allowPartial:canSetDeadline(actor)});
  if(!body.items.length || body.items.length>50)throw new UserError('Informe de 1 a 50 itens no pedido.');
  const items=body.items.map((item,index)=>{
    if(!object(item) || !['equipment','accessory'].includes(item.kind))throw new UserError('Tipo de item inválido.');
    if(!Number.isSafeInteger(item.quantity) || item.quantity<1 || item.quantity>100000)throw new UserError('Cada quantidade deve ser um número inteiro entre 1 e 100.000.');
    const category=item.kind==='equipment'?text(item.category,'Tipo de equipamento',40):'';
    if(category && !['Impressora móvel','Impressora de mesa','Coletor de dados','Outro equipamento'].includes(category))throw new UserError('Selecione um tipo de equipamento válido.');
    const clean={kind:item.kind,brand:text(item.brand,'Marca',100),description:text(item.description,item.kind==='equipment'?'Equipamento / modelo':'Acessório',200,true),category,quantity:item.quantity};
    if(item.kind==='equipment'){
      const previous=previousItems[index],unchanged=previous&&['kind','brand','description','category','quantity'].every(key=>(previous[key]??'')===clean[key]);
      const supplyMode=item.supplyMode===undefined&&unchanged?previous.supplyMode:item.supplyMode;
      if(!['kit','single'].includes(supplyMode)&&!(supplyMode===undefined&&unchanged&&!previous.supplyMode))throw new UserError('Defina o fornecimento de cada equipamento: kit completo ou equipamento avulso.');
      if(supplyMode)clean.supplyMode=supplyMode;
    }else if(item.supplyMode!==undefined)throw new UserError('A definição de kit ou avulso pertence ao equipamento, não ao acessório.');
    return clean;
  });
  if(rental&&body.rental.unitMonthlyValue!==undefined){const unit=body.rental.unitMonthlyValue;if(typeof unit!=='number'||!Number.isFinite(unit)||unit<0||unit>1e12||Math.abs(unit*100-Math.round(unit*100))>1e-6)throw new UserError('Confira o valor mensal por equipamento.');const quantity=items.filter(item=>item.kind==='equipment').reduce((sum,item)=>sum+item.quantity,0),monthlyCents=Math.round(unit*100)*quantity,totalCents=monthlyCents*rental.months;if(!quantity||!Number.isSafeInteger(monthlyCents)||!Number.isSafeInteger(totalCents)||totalCents>1e14)throw new UserError('Confira os valores e quantidades da locação.');rental={months:rental.months,unitMonthlyValue:unit,monthlyValue:monthlyCents/100};orderValue=totalCents/100;}
  let tradeIn;if(body.tradeIn!==undefined&&body.tradeIn!==null){if(!object(body.tradeIn)||!Array.isArray(body.tradeIn.items)||body.tradeIn.items.length<1||body.tradeIn.items.length>50)throw new UserError('Informe os equipamentos do Trade-in.');tradeIn={items:body.tradeIn.items.map(i=>{if(!object(i)||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>100000)throw new UserError('Informe uma quantidade válida no Trade-in.');return {description:text(i.description,'modelo do Trade-in',200,true),quantity:i.quantity};})};}
  return {snapshot,movement,orderValue,...(tradeIn?{tradeIn}:{}),...(contractMonths!==undefined?{contractMonths}:{}),...validateOrderCoverage(body),...(rental?{rental}:{}),...(warrantyMonths!=null?{warrantyMonths}:{}),delivery,items,notes:text(body.notes,'Observações',3000)};
}
export function orderData(row){return {id:row.id,number:row.order_ref||'PED-'+row.id.slice(0,8).toUpperCase(),orderRef:row.order_ref||null,workflow:JSON.parse(row.workflow||'{}'),...JSON.parse(row.payload),status:row.status,revision:row.revision,createdAt:row.created_at,updatedAt:row.updated_at};}
export async function updateOrderDate(request,env,id,actor){
 if(!['admin','coordinator','commercial'].includes(actor?.role))throw new UserError('Sem permissão para alterar a data.',403);
 let input;try{input=JSON.parse(new TextDecoder().decode(await limitedBody(request,8192)));}catch{throw new UserError('Dados inválidos.');}
 const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(id).first();if(!row)throw new UserError('Pedido não encontrado.',404);
 const payload=JSON.parse(row.payload),workflow=JSON.parse(row.workflow||'{}');if(actor.role==='commercial'&&!sameConsultant(payload.snapshot.consultant,actor.consultantName))throw new UserError('Você só pode editar pedidos da sua carteira.',403);
 if(row.status==='cancelled')throw new UserError('Pedido cancelado não pode ser alterado.',409);if(!Number.isSafeInteger(input.revision)||row.revision!==input.revision)throw new UserError('O pedido foi atualizado. Abra novamente.',409);
 const value=orderDateValue(input.orderDate),previous=payload.orderDate||brazilDate.format(new Date(row.created_at));if(value===previous)return {order:orderData(row)};
 payload.orderDate=value;const now=new Date().toISOString(),user=actor.authId||actor.id;workflow.events=[...(workflow.events||[]),{action:'order_date_changed',label:'Data de lançamento do pedido alterada',previousDate:previous,orderDate:value,at:now,by:user,status:row.status}];
 const updated=await env.DB.prepare('UPDATE client_orders SET payload=?,workflow=?,revision=revision+1,updated_by=?,updated_at=? WHERE id=? AND revision=? RETURNING *').bind(JSON.stringify(payload),JSON.stringify(workflow),user,now,id,row.revision).first();if(!updated)throw new UserError('O pedido foi atualizado. Abra novamente.',409);return {order:orderData(updated)};
}
export async function listOrders(env,client){
  if(!client)return [];
  const rows=await env.DB.prepare('SELECT * FROM client_orders WHERE client_id = ? ORDER BY created_at DESC, id DESC').bind(client.id).all();
  return (rows.results||[]).map(orderData);
}
export async function listGoalActuals(env,year,owners=null){
  // Include UTC boundary days; assign the sale to its calendar month in Brazil.
  const start=new Date(Date.UTC(year-1,11,31)).toISOString();
  const end=new Date(Date.UTC(year+1,0,2)).toISOString();
  const rows=await env.DB.prepare("SELECT id,payload,created_at FROM client_orders WHERE status!='cancelled' AND ((json_extract(payload,'$.orderDate')>=? AND json_extract(payload,'$.orderDate')<?) OR (json_extract(payload,'$.orderDate') IS NULL AND created_at>=? AND created_at<?))").bind(`${year}-01-01`,`${year+1}-01-01`,start,end).all();
  const eligibleNames=new Map((owners??await goalOwnersForYear(env,year)).map(name=>[salesNameKey(name),name]));
  const centsByConsultant=Object.create(null);
  const historical=(await env.DB.prepare('SELECT consultant,month,amount_cents,filename FROM sales_history WHERE year=?').bind(year).all()).results||[];
  const covered=new Set(),additiveMonths=new Set(),canonicalNames=new Map();
  let historicalMonthCount=0;
  for(const row of historical){const key=salesNameKey(row.consultant),name=eligibleNames.get(key);if(!name)continue;
    // The 2026 Directorate base explicitly excludes orders already entered in Workstation.
    // Other imported history may overlap system orders, so retain its replacement rule.
    if(year===2026&&['danielle','rodrigo'].includes(key)&&row.filename==='Markdown colado.md · 2026-11-06')additiveMonths.add(key+'|'+row.month);
    else covered.add(key+'|'+row.month);
    canonicalNames.set(key,name);(centsByConsultant[name] ||= Array(12).fill(0))[row.month-1]=row.amount_cents;historicalMonthCount++;}
  let orderCount=0,coveredOrderCount=0;
  for(const row of rows.results||[]){
    let order;try{order=JSON.parse(row.payload);}catch{continue;}
    const consultant=order?.snapshot?.consultant?.trim(),value=order?.orderValue;
    if(!consultant || !eligibleNames.has(salesNameKey(consultant)) || !revenueMovements.has(order.movement) || typeof value!=='number' || !Number.isFinite(value) || value<=0)continue;
    const date=new Date(row.created_at);if(Number.isNaN(date.getTime()))continue;
    const parts=order.orderDate?{year:order.orderDate.slice(0,4),month:order.orderDate.slice(5,7)}:Object.fromEntries(brazilMonth.formatToParts(date).map(part=>[part.type,part.value]));
    if(Number(parts.year)!==year)continue;
    const month=Number(parts.month)-1;
    const period=salesNameKey(consultant)+'|'+(month+1);
    // Firehouse 5974 (R$ 42.270) remains in the pasted Directorate base and was
    // also entered in Workstation on 04/11; retain only the source value.
    if(covered.has(period)||(row.id==='3c011b2a-8f7e-465b-8b80-3aa443da974a'&&additiveMonths.has(period))){coveredOrderCount++;continue;}
    const name=canonicalNames.get(salesNameKey(consultant))||eligibleNames.get(salesNameKey(consultant));
    (centsByConsultant[name] ||= Array(12).fill(0))[month]+=Math.round(value*100);
    orderCount++;
  }
  const monthly=Object.fromEntries(Object.entries(centsByConsultant).map(([name,months])=>[name,months.map(cents=>cents/100)]));
  return {year,monthly,orderCount,historicalMonthCount,coveredOrderCount};
}
export async function saveOrder(request,env,context,ensureClient,user,actor=null){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new UserError('Formato do pedido inválido.',415);
  let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,64*1024)));}catch(error){if(error instanceof UserError)throw error;throw new UserError('Os dados do pedido são inválidos.');}
  if(!object(body)||!uuid.test(body.id))throw new UserError('Reabra o pedido e tente novamente.');
  if(body.company!==undefined&&!['Boreal','Aurora','Boreal Filial ES'].includes(body.company))throw new UserError('Selecione a empresa do pedido.');
  const previous=await env.DB.prepare('SELECT payload FROM client_orders WHERE id=? AND client_id IN (SELECT id FROM history_clients WHERE legacy_key=?)').bind(body.id,context.key).first();
  const payload=validate(body,context,previous?JSON.parse(previous.payload).items:[],actor);
  if(actor?.role==='commercial')payload.snapshot.consultant=actor.consultantName;
  let serialized=JSON.stringify(payload);const projectKey=normalize(payload.snapshot.project),client=await ensureClient(env,context);
  const find=()=>env.DB.prepare('SELECT * FROM client_orders WHERE client_id = ? AND id = ?').bind(client.id,body.id).first();
  const projectValue=async()=>{const total=await env.DB.prepare("SELECT SUM(CAST(ROUND(json_extract(payload,'$.orderValue')*100) AS INTEGER)) AS cents FROM client_orders WHERE client_id=? AND project_key=? AND status!='cancelled'").bind(client.id,projectKey).first();return (Number(total?.cents)||0)/100;};
  let row=await find();
  if(body.orderDate!==undefined)payload.orderDate=orderDateValue(body.orderDate);else if(row&&JSON.parse(row.payload).orderDate)payload.orderDate=JSON.parse(row.payload).orderDate;serialized=JSON.stringify(payload);
  let linkedParentRevision=null;const oldLink=row?JSON.parse(row.payload).contractLink:null,requestedLink=body.contractLink||oldLink;
  if(requestedLink){
    if(!object(requestedLink)||!uuid.test(requestedLink.parentId||'')||!['backup','addendum'].includes(requestedLink.type)||requestedLink.parentId===body.id)throw new UserError('Confira o contrato original.');
    if(oldLink&&(oldLink.parentId!==requestedLink.parentId||oldLink.type!==requestedLink.type))throw new UserError('A movimentação já está vinculada a outro contrato.',409);
    const parent=await env.DB.prepare('SELECT o.*,c.payload contract_payload FROM client_orders o LEFT JOIN rental_contracts c ON c.order_id=o.id WHERE o.id=? AND o.client_id=?').bind(requestedLink.parentId,client.id).first();
    if(!parent||parent.status==='cancelled')throw new UserError('Contrato original não encontrado para este cliente.',404);
    const original=JSON.parse(parent.payload),parentWorkflow=JSON.parse(parent.workflow||'{}'),contract=parent.contract_payload?JSON.parse(parent.contract_payload):{state:'active'};
    if(original.movement!=='Locação simples (CL100)'||original.contractLink||contract.state!=='active'||!parentWorkflow.receivedAt)throw new UserError('A movimentação exige um contrato CL100 em acompanhamento e com entrega confirmada.',409);
    if(!parent.order_ref)throw new UserError('O pedido original precisa estar numerado.',409);linkedParentRevision=parent.revision;
    if(actor?.role==='commercial'&&!sameConsultant(original.snapshot.consultant,actor.consultantName))throw new UserError('Você só pode movimentar contratos da sua carteira.',403);
    if(normalize(original.snapshot.project)!==projectKey||body.company!==(parentWorkflow.company||'Boreal'))throw new UserError('Mantenha o projeto e a empresa do contrato original.');
    if(requestedLink.type==='backup'&&payload.movement!=='Backup'||requestedLink.type==='addendum'&&(payload.movement!=='Locação simples (CL100)'||!payload.rental))throw new UserError('Confira o tipo e os valores da movimentação.');
    if(requestedLink.type==='addendum'&&payload.rental.unitMonthlyValue===undefined)throw new UserError('Informe o valor mensal por equipamento do aditivo.');
    if(requestedLink.type==='addendum'){const quantity=payload.items.filter(item=>item.kind==='equipment').reduce((sum,item)=>sum+item.quantity,0),charge=linkedCharge('addendum',quantity,payload.rental.unitMonthlyValue,payload.rental.months);if(charge.monthly!==payload.rental.monthlyValue||charge.total!==payload.orderValue)throw new UserError('Confira os valores e quantidades do aditivo.');}
    const signatureDate=requestedLink.type==='addendum'?linkedDates('addendum',requestedLink.signatureDate,null,0).effectiveAt:null;
    if(signatureDate&&signatureDate<parentWorkflow.receivedAt)throw new UserError('A assinatura do aditivo não pode ser anterior ao início do contrato.');
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());if(signatureDate&&signatureDate>today)throw new UserError('A data de assinatura não pode estar no futuro.');
    payload.contractLink={parentId:parent.id,parentNumber:parent.order_ref,type:requestedLink.type,...(signatureDate?{signatureDate}:{})};serialized=JSON.stringify(payload);
  }else if(payload.movement==='Backup')throw new UserError('Selecione o contrato CL100 original para este backup.');
  if(row&&body.tradeIn===undefined&&JSON.parse(row.payload).tradeIn)payload.tradeIn=JSON.parse(row.payload).tradeIn;
  if(row){const old=JSON.parse(row.payload),wf=JSON.parse(row.workflow||'{}');if((body.hasSla===false||body.misuseSla===undefined)&&old.misuseSla!==undefined){payload.misuseSla=old.misuseSla;payload.misuseSlaPeriod=old.misuseSlaPeriod||'';}if((body.hasSla===false||body.pickupReturn===undefined)&&old.pickupReturn!==undefined)payload.pickupReturn=old.pickupReturn;for(const key of ['hasSla','slaPeriod','slaResponseTime','slaNotes'])if((body[key]===undefined||(body.hasSla===false&&key!=='hasSla'))&&old[key]!==undefined)payload[key]=old[key];if(body.misuseSlaPeriod===undefined&&old.misuseSlaPeriod!==undefined&&payload.misuseSla!==false)payload.misuseSlaPeriod=old.misuseSlaPeriod;if(body.warrantyMonths===undefined&&old.warrantyMonths!=null)payload.warrantyMonths=old.warrantyMonths;if(body.rental===undefined&&old.rental&&payload.movement===old.movement)payload.rental=old.rental;if(body.contractMonths===undefined&&old.contractMonths&&payload.movement===old.movement)payload.contractMonths=old.contractMonths;if(wf.warrantyMonths!=null&&body.warrantyMonths===undefined)payload.warrantyMonths=wf.warrantyMonths;serialized=JSON.stringify(payload);}
  if(row&&actor?.role==='commercial'&&!sameConsultant(JSON.parse(row.payload).snapshot.consultant,actor.consultantName))throw new UserError('Você só pode editar seus próprios pedidos.',403);
  if(!row){
    if(body.revision!==0)throw new UserError('Pedido não encontrado. Reabra o formulário.',409);
    const now=new Date().toISOString();
    // Independent orders share a project; retrying the same UUID stays idempotent.
    if(payload.contractLink){
      for(let attempt=0;attempt<8&&!row;attempt++){const refs=await env.DB.prepare('SELECT order_ref FROM client_orders WHERE order_ref IS NOT NULL').all();const ref=nextLinkedReference(payload.contractLink.parentNumber,(refs.results||[]).map(r=>r.order_ref));if(ref.length>80)throw new UserError('Número do pedido original é longo demais para criar o sufixo.');await env.DB.prepare("INSERT INTO client_orders (id,client_id,project_key,payload,status,revision,author_id,updated_by,created_at,updated_at,workflow,order_ref) SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM client_orders o LEFT JOIN rental_contracts c ON c.order_id=o.id WHERE o.id=? AND o.revision=? AND o.status!='cancelled' AND COALESCE(json_extract(c.payload,'$.state'),'active')='active') ON CONFLICT DO NOTHING").bind(body.id,client.id,projectKey,serialized,'awaiting_setup',1,user,user,now,now,JSON.stringify({company:body.company||'Boreal',dispatchDeadline:defaultDeadline()}),ref,payload.contractLink.parentId,linkedParentRevision).run();row=await find();}
    }else await env.DB.prepare('INSERT INTO client_orders (id,client_id,project_key,payload,status,revision,author_id,updated_by,created_at,updated_at,workflow) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(body.id,client.id,projectKey,serialized,'awaiting_setup',1,user,user,now,now,JSON.stringify({company:body.company||'Boreal',dispatchDeadline:defaultDeadline()})).run();
    row=await find();
    if(row?.id===body.id && row.payload===serialized && (!body.company||JSON.parse(row.workflow||'{}').company===body.company)){await setProjectStage(env,client.id,payload.snapshot.project,'Aprovado',user,'order_new');return {order:orderData(row),created:true,projectValue:await projectValue()};}
  }
  if(!row || row.id!==body.id)throw new UserError('Não foi possível identificar este pedido. Reabra o formulário.',409);
  if(row.status==='cancelled')throw new UserError('Pedido cancelado. O histórico está disponível somente para consulta.',409);
  const workflow=JSON.parse(row.workflow||'{}'),previousCompany=workflow.company||'Boreal',nextCompany=body.company||previousCompany;
  if(row.payload===serialized&&previousCompany===nextCompany){await setProjectStage(env,client.id,payload.snapshot.project,'Aprovado',user,'order');return {order:orderData(row),created:false,projectValue:await projectValue()};}
  if(['dispatched','completed','partial_delivery'].includes(row.status)||JSON.parse(row.workflow||'{}').deliveries?.length)throw new UserError('Pedido já despachado. Os dados da saída estão preservados no histórico.',409);
  if(row.revision!==body.revision)throw new UserError('Este pedido foi atualizado em outra sessão. Carregue o pedido salvo antes de editar novamente.',409);
  const original=JSON.parse(row.payload);if(JSON.stringify(original.tradeIn||null)!==JSON.stringify(payload.tradeIn||null)||(original.tradeIn&&previousCompany!==nextCompany)){const tracked=await env.DB.prepare("SELECT id FROM purchase_orders WHERE id=? AND json_extract(payload,'$.type')='trade_in'").bind(row.id).first();if(tracked)throw new UserError('Este Trade-in já está em acompanhamento pelo Estoque. Consulte o Estoque antes de alterar os itens.',409);}if(body.orderDate!==undefined&&payload.orderDate!==(original.orderDate||brazilDate.format(new Date(row.created_at))))workflow.events=[...(workflow.events||[]),{action:'order_date_changed',label:'Data de lançamento do pedido alterada',previousDate:original.orderDate||brazilDate.format(new Date(row.created_at)),orderDate:payload.orderDate,at:new Date().toISOString(),by:user,status:row.status}];
  const changedFields=['items','movement','orderValue','rental','contractMonths'].filter(key=>JSON.stringify(original[key]??null)!==JSON.stringify(payload[key]??null));
  const requiresStockReview=(changedFields.length>0||previousCompany!==nextCompany)&&(!['awaiting_setup','awaiting_goods'].includes(row.status)||!!workflow.stockReservation);
  let nextStatus=row.status;
  if(requiresStockReview){
    const now=new Date().toISOString();
    workflow.amendments=[...(workflow.amendments||[]),{at:now,by:user,previousItems:original.items,changedFields,reservation:workflow.stockReservation||null,shipping:workflow.shipping||null,billings:workflow.billings||[]}];
    delete workflow.stockReservation;delete workflow.batchItems;delete workflow.shipping;delete workflow.billings;delete workflow.dispatchAt;
    workflow.stockReviewRequired=true;nextStatus='awaiting_goods';
    workflow.events=[...(workflow.events||[]),{action:'order_amended',label:'Pedido alterado antes do despacho; encaminhado ao Estoque para nova reserva e conferência',status:nextStatus,at:now,by:user}];
  }
  if(workflow.warrantyMonths!=null&&body.warrantyMonths!==undefined){if(body.warrantyMonths===null)throw new UserError('Informe a garantia do projeto em meses.',400);workflow.warrantyMonths=payload.warrantyMonths;}
  if(previousCompany!==nextCompany){workflow.company=nextCompany;workflow.events=[...(workflow.events||[]),{action:'company_label',label:'Empresa identificada: '+nextCompany,status:row.status,at:new Date().toISOString(),by:user}];}
  const updated=await env.DB.prepare('UPDATE client_orders SET payload = ?, project_key = ?, workflow = ?, status = ?, revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND client_id = ? AND revision = ? RETURNING *').bind(serialized,projectKey,JSON.stringify(workflow),nextStatus,user,new Date().toISOString(),row.id,client.id,body.revision).first();
  if(!updated)throw new UserError('Este pedido foi atualizado em outra sessão. Carregue o pedido salvo antes de editar novamente.',409);
  await setProjectStage(env,client.id,payload.snapshot.project,'Aprovado',user,'order');
  return {order:orderData(updated),created:false,requiresStockReview,projectValue:await projectValue()};
}
