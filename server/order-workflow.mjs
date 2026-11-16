import {maintenanceTeam} from './maintenance-team.mjs';
import {validateKitOutbound} from './kit-composition.mjs';
import {remainingItems,shipmentItems,selectShipment,accountingDocument,stagedAccountingDocument} from './order-deliveries.mjs';
import {reservationGuard,sameReservedLines,reservationMismatch} from './inventory-reservations.mjs';
import {cancelOrder} from './order-cancellation.mjs';
import {validateSerialDispatch,serialDispatchStatements,serialReconciliationPlan} from './inventory-serials.mjs';
import {UserError,limitedBody} from './email.mjs';
import {orderData,normalizeDelivery} from './orders.mjs';
import {normalizeSerial, validateSerials, equipmentStatements} from './maintenance.mjs';
import {validateStockLines,stockDispatchStatements} from './inventory.mjs';
import {setProjectStage} from './project-stages.mjs';

const steps={
  stock_intake:{module:'stock',from:'awaiting_setup',to:body=>body.available?'maintenance':'awaiting_goods',label:'Estoque recebeu o pedido'},
  stock_arrived:{module:'stock',from:'awaiting_goods',to:'maintenance',label:'Mercadoria disponível no estoque'},
  stock_reserve:{module:'stock',from:null,to:null,label:'Reserva registrada pelo Estoque'},
  maintenance_start:{module:'maintenance',from:'maintenance',to:'maintenance_in_progress',label:'Técnico designado; equipamento em manutenção'},
  maintenance_finish:{module:'maintenance',from:'maintenance_in_progress',to:'accounting',label:'Configuração concluída; enviado ao Contábil e à Expedição'},
  accounting_save:{module:'accounting',from:null,to:null,label:'Contábil atualizou o faturamento'},
  accounting_stock:{module:'accounting',from:null,to:null,label:'Contábil atualizou a baixa no estoque contábil'},
  stock_next_delivery:{module:'stock',from:'partial_delivery',to:'maintenance',label:'Nova remessa encaminhada para configuração'},
  stock_direct_accounting:{module:'stock',from:'maintenance',to:'accounting',label:'Estoque encaminhou acessórios diretamente ao Contábil'},
  dispatch_prepare:{module:'dispatch',from:null,to:'dispatch_preparing',label:'Expedição iniciou o preparo'},
  dispatch_save:{module:'dispatch',from:'dispatch_preparing',to:'dispatch_preparing',label:'Dados da expedição salvos'},
  dispatch:{module:'dispatch',from:'dispatch_preparing',to:'dispatched',label:'Enviado pela expedição'},
  stock_tracking:{module:'stock',from:'dispatched',to:'dispatched',label:'Rastreamento registrado pelo Estoque'},
  stock_complete:{module:'stock',from:'dispatched',to:'completed',label:'Entrega confirmada no cliente'}
};
const carriers=new Set(['Correios','Latam','Interna','Transportadora']);
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
function date(value,label){if(typeof value!=='string'||!datePattern.test(value)||Number.isNaN(Date.parse(value+'T12:00:00Z'))||new Date(value+'T12:00:00Z').toISOString().slice(0,10)!==value)throw new UserError(`Informe a ${label} válida.`);return value;}
export function serialRequiredItems(items, indexes) {
  if (indexes === undefined) indexes = [];
  if (!Array.isArray(indexes) || new Set(indexes).size !== indexes.length || indexes.some(i => !Number.isSafeInteger(i) || items[i]?.kind !== 'equipment' || items[i].quantity < 1)) throw new UserError('Confira os itens sem número de série.');
  return items.map((item,i) => indexes.includes(i) ? {...item, kind:'non_serial'} : item);
}
function validateSerialRows(value,items,equipmentSerials){
  if(value===undefined)return null;
  if(!Array.isArray(value)||value.length>2000)throw new UserError('Confira a tabela de seriais.');
  const clean=(v,label)=>{if(typeof v!=='string'||!v.trim()||v.length>120||/[\x00-\x1f]/.test(v))throw new UserError(`Informe ${label} em todas as linhas da tabela.`);return v.trim();};
  const rows=value.map((row,index)=>{if(!row||typeof row!=='object'||!Number.isSafeInteger(row.itemIndex)||items[row.itemIndex]?.kind!=='equipment'||!Number.isSafeInteger(row.unitIndex)||row.unitIndex<0)throw new UserError('Linha inválida na tabela de seriais.');const camera=/miufly/i.test([items[row.itemIndex].brand,items[row.itemIndex].description].join(' '))&&/eh[\s-]*15/i.test(items[row.itemIndex].description||'');return {itemIndex:row.itemIndex,unitIndex:row.unitIndex,equipment:clean(row.equipment,'o S/N do equipamento'),seal:camera?'':clean(row.seal,'o lacre'),...(camera?{base:clean(row.base,'o S/N da base')}:{battery:clean(row.battery,'o S/N da bateria')}),charger:clean(row.charger,'o S/N do carregador')};});
  items.forEach((item,itemIndex)=>{if(item.kind!=='equipment')return;const expected=Array.from({length:item.quantity},(_,unitIndex)=>`${itemIndex}:${unitIndex}`),actual=rows.filter(row=>row.itemIndex===itemIndex).map(row=>`${row.itemIndex}:${row.unitIndex}`);if(actual.length!==expected.length||expected.some(key=>!actual.includes(key)))throw new UserError(`Preencha uma linha completa por unidade de ${item.description}.`);});
  for(const field of ['equipment','seal','battery','charger','base']){const seen=new Set();for(const row of rows){if(!row[field])continue;const key=normalizeSerial(row[field]);if(seen.has(key))throw new UserError(`${field==='seal'?'Lacre':'Número de série'} repetido na tabela: ${row[field]}`);seen.add(key);}}
  if(rows.some(row=>!equipmentSerials.some(entry=>entry.itemIndex===row.itemIndex&&normalizeSerial(entry.serial)===normalizeSerial(row.equipment))))throw new UserError('Os números de série da tabela não correspondem aos equipamentos do pedido.');
  return rows;
}

async function validateEquipmentReservation(env,items,lines){
 const requested=items.filter(i=>i.kind==='equipment'&&i.quantity>0);
 let actual=0;const catalog=[];for(const line of lines){const item=await env.DB.prepare('SELECT kind,name,sku FROM inventory_items WHERE id=?').bind(line.itemId).first();catalog.push({...line,...item});if(item.kind==='equipment')actual+=line.quantity;}
 const expected=requested.reduce((n,i)=>n+i.quantity,0);if(actual===expected)return;
 // Older cover orders can be classified as a single equipment in the commercial form.
 if(requested.length===1&&items.filter(i=>i.quantity>0).length===1&&requested[0].supplyMode==='single'&&catalog.length===1&&catalog[0].kind==='accessory'&&catalog[0].quantity===expected){
  const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();const source=norm([requested[0].brand,requested[0].description].join(' ')),dest=norm([catalog[0].name,catalog[0].sku].join(' '));const model=source.match(/\b[a-z]{1,5}\d[\w-]*/g)||[];
  if(/\bcapas?\b/.test(source)&&/\bcapas?\b/.test(dest)&&model.some(m=>dest.includes(m)))return;
 }
 throw new UserError('A quantidade de equipamentos reservada deve corresponder à quantidade do pedido.',409);
}

export async function listWorkflowOrders(env){
  const rows=await env.DB.prepare('SELECT * FROM client_orders ORDER BY created_at DESC').all();
  return {orders:(rows.results||[]).map(orderData),technicians:await maintenanceTeam(env)};
}

export async function advanceWorkflow(request,env,id,user,actor=null){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new UserError('Formato inválido.',415);
  let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,43*1024*1024)));}catch(error){if(error instanceof UserError)throw error;throw new UserError('Dados da movimentação inválidos.');}
  if(!body||typeof body!=='object'||!Number.isSafeInteger(body.revision))throw new UserError('Reabra o pedido antes de movimentá-lo.');
  if(body.action==='cancel'){const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(id).first();if(!row)throw new UserError('Pedido não encontrado.',404);return cancelOrder(env,row,body,user,actor);}
  const step=body.action==='stock_warranty'?{module:'stock',from:null,to:null,label:'Garantia e data de venda cadastradas'}:steps[body.action];if(!step||body.module!==step.module)throw new UserError('Ação indisponível para este setor.',403);
  const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id = ?').bind(id).first();
  if(!row)throw new UserError('Pedido não encontrado.',404);
  if(row.status==='cancelled')throw new UserError('Pedido cancelado. Consulte o histórico de cancelamento.',409);
  if((step.from&&row.status!==step.from)||row.revision!==body.revision)throw new UserError('O pedido mudou de etapa. Atualize a tela antes de continuar.',409);
  const workflow=JSON.parse(row.workflow||'{}'),payload=JSON.parse(row.payload),now=new Date().toISOString();let serialPlan=null;let orderRef=row.order_ref,details={},uploaded=[];let statusOverride=null;
  if(body.action==='dispatch_prepare'&&!['accounting','dispatch_pending'].includes(row.status))throw new UserError('Este pedido ainda não está disponível para preparo.',409);
  if(body.action==='dispatch_prepare'&&row.status==='accounting')workflow.flowVersion=2;
  if(body.action==='stock_intake'){
    if(typeof body.available!=='boolean')throw new UserError('Informe se há mercadoria disponível.');
    orderRef=String(body.orderRef||'').trim();
    if(!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,79}$/u.test(orderRef))throw new UserError('Informe o número do pedido (até 80 caracteres).');
    if(payload.contractLink&&row.order_ref!==orderRef)throw new UserError('Mantenha o número gerado para esta movimentação vinculada ao contrato.',409);
    const duplicate=await env.DB.prepare('SELECT id FROM client_orders WHERE order_ref = ? AND id != ?').bind(orderRef,id).first();
    if(duplicate)throw new UserError('Este número já pertence a outro pedido.',409);
    if(!Number.isSafeInteger(body.warrantyMonths)||body.warrantyMonths<0||body.warrantyMonths>120)throw new UserError('Informe a garantia do projeto de 0 a 120 meses.');
    workflow.warrantyMonths=body.warrantyMonths;workflow.saleAt=date(body.saleAt,'data de venda');
    details={available:body.available,orderRef,warrantyMonths:workflow.warrantyMonths,saleAt:workflow.saleAt};
  }
  let reserveLines=null;
  if(body.action==='stock_direct_accounting'){
    const lines=workflow.stockReservation?.lines;if(!Array.isArray(lines)||!lines.length)throw new UserError('A remessa precisa ter uma reserva de estoque antes de seguir ao Contábil.',409);
    for(const line of lines){const item=await env.DB.prepare('SELECT kind FROM inventory_items WHERE id=?').bind(line.itemId).first();if(item?.kind!=='accessory')throw new UserError('O envio direto ao Contábil está disponível somente para remessas compostas por acessórios.',409);}
    workflow.flowVersion=2;details={nextSector:'accounting'};
  }
  if(body.action==='stock_reserve'&&(!['maintenance','maintenance_in_progress','accounting','dispatch_pending','dispatch_preparing'].includes(row.status)||workflow.stockReservation))throw new UserError('Esta reserva não está disponível para o pedido.',409);
  if(body.action==='stock_reserve'||body.action==='stock_arrived'||body.action==='stock_next_delivery'||body.action==='stock_intake'&&body.available===true){
    if(body.action==='stock_next_delivery'){delete workflow.shipping;delete workflow.stockReservation;delete workflow.dispatchAt;delete workflow.technicians;delete workflow.configurationNotes;delete workflow.maintenanceStartedAt;delete workflow.maintenanceFinishedAt;}
    workflow.batchItems=selectShipment(payload,workflow,body.quantities);if(body.action!=='stock_reserve')workflow.flowVersion=2;delete workflow.stockReviewRequired;
    reserveLines=await validateStockLines(env,body.stockLines,workflow.company||'Boreal');await validateKitOutbound(env,shipmentItems(payload,workflow),reserveLines,workflow.company||'Boreal');
    await validateEquipmentReservation(env,shipmentItems(payload,workflow),reserveLines);
    workflow.stockReservation={lines:reserveLines,at:now,by:user};details={...details,reserved:true};
    if(body.action!=='stock_reserve'&&body.nextSector!==undefined){
      if(!['maintenance','accounting'].includes(body.nextSector))throw new UserError('Selecione a próxima etapa da remessa.');
      if(body.nextSector==='accounting')for(const line of reserveLines){const item=await env.DB.prepare('SELECT kind FROM inventory_items WHERE id=?').bind(line.itemId).first();if(item?.kind!=='accessory')throw new UserError('O envio direto ao Contábil está disponível somente para remessas compostas por acessórios. Equipamentos devem seguir para a Manutenção.',409);}
      statusOverride=body.nextSector;details.nextSector=body.nextSector;
    }
  }
  if(body.action==='stock_warranty'){
    if(['dispatched','completed'].includes(row.status))throw new UserError('Pedido já enviado; dados históricos exigem revisão administrativa.');
    if(workflow.warrantyMonths!=null)throw new UserError('Garantia já cadastrada.');
    if(!Number.isSafeInteger(body.warrantyMonths)||body.warrantyMonths<0||body.warrantyMonths>120)throw new UserError('Informe garantia de 0 a 120 meses.');
    workflow.warrantyMonths=body.warrantyMonths;workflow.saleAt=date(body.saleAt,'data de venda');details={warrantyMonths:workflow.warrantyMonths,saleAt:workflow.saleAt};
  }
  if(body.action==='maintenance_start'){
    const technicians=new Set((await maintenanceTeam(env)).map(t=>t.name));
    if(!Array.isArray(body.technicians)||body.technicians.length<1||body.technicians.length>technicians.size||new Set(body.technicians).size!==body.technicians.length||body.technicians.some(name=>!technicians.has(name)))throw new UserError('Selecione um ou mais técnicos responsáveis pela Manutenção, sem repetições.');
    const team=[...body.technicians];workflow.technicians=team;workflow.maintenanceStartedAt=now;delete workflow.maintenanceFinishedAt;
    workflow.maintenancePeriods=[...(workflow.maintenancePeriods||[]),{technicians:team,technician:team.join(', '),startAt:now,finishAt:null}];
    details={technicians:team,maintenanceStartedAt:now};
  }
  if(body.action==='maintenance_finish'){
    if(!Array.isArray(workflow.technicians)||!workflow.technicians.length)throw new UserError('Defina os técnicos antes de concluir a manutenção.');
    const notes=typeof body.configurationNotes==='string'?body.configurationNotes.trim():'';
    if(!notes||notes.length>2000)throw new UserError('Descreva a configuração realizada (até 2.000 caracteres).');
    workflow.configurationNotes=notes;workflow.flowVersion=2;workflow.maintenanceFinishedAt=now;
    const lastPeriod=workflow.maintenancePeriods?.at(-1);if(lastPeriod&&!lastPeriod.finishAt)lastPeriod.finishAt=now;
    details={configurationNotes:notes,maintenanceFinishedAt:now};
  }
  if(body.action==='accounting_save'){
    const batch=body.billingBatch??((workflow.deliveries||[]).length+1),existing=(workflow.billings||[]).find(b=>b.batch===batch);
    if(!Number.isSafeInteger(batch)||batch<1||!(['accounting','dispatch_preparing'].includes(row.status)&&!existing&&batch===(workflow.deliveries||[]).length+1||existing?.status==='pending'))throw new UserError('Não há faturamento disponível para esta remessa.',409);
    if(typeof body.pendingBilling!=='boolean')throw new UserError('Informe se o faturamento ficará pendente.');
    if(existing?.status==='pending'&&body.pendingBilling)throw new UserError('Preencha os documentos para regularizar o faturamento pendente.');
    const invoiceNumber=String(body.invoiceNumber||'').trim(),contractNumber=String(body.contractNumber||'').trim(),notes=String(body.accountingNotes||'').trim();
    if(invoiceNumber.length>80||contractNumber.length>160||notes.length>2000)throw new UserError('Confira o número da nota, contrato e observações.');
    if(!body.pendingBilling&&(!invoiceNumber||!body.invoiceFile&&!existing?.invoiceFile))throw new UserError('Informe a nota fiscal e anexe o documento.');
    if(!body.pendingBilling&&/CL100|CL200/.test(payload.movement)&&(!contractNumber||!body.contractFile&&!existing?.contractFile))throw new UserError('Informe e anexe o contrato da locação CL100 ou CL200.');
    if(body.pendingBilling&&(invoiceNumber||contractNumber||body.invoiceFile||body.contractFile))throw new UserError('Um pedido pendente de faturamento deve ser liberado sem nota e sem contrato.');
    if(body.accountingStockConfirmed!==undefined&&typeof body.accountingStockConfirmed!=='boolean')throw new UserError('Informe a situação da baixa contábil.');
    const previousStock=(workflow.accountingStockByBatch||[]).find(x=>x.batch===batch);
    const accountingStock=body.accountingStockConfirmed===undefined?previousStock:body.accountingStockConfirmed?{batch,confirmed:true,date:date(body.accountingStockDate,'data da baixa contábil'),by:user,at:now}:{batch,confirmed:false,date:null,by:user,at:now};
    if(accountingStock)workflow.accountingStockByBatch=[...(workflow.accountingStockByBatch||[]).filter(x=>x.batch!==batch),accountingStock];
    let invoiceFile=existing?.invoiceFile||null,contractFile=existing?.contractFile||null;
    try{if(body.invoiceFile){invoiceFile=body.invoiceFile.stagedId?await stagedAccountingDocument(env,id,body.invoiceFile.stagedId,'invoice',body.revision,actor):await accountingDocument(env,id,body.invoiceFile,'invoice');uploaded.push(invoiceFile.key);}if(body.contractFile){contractFile=body.contractFile.stagedId?await stagedAccountingDocument(env,id,body.contractFile.stagedId,'contract',body.revision,actor):await accountingDocument(env,id,body.contractFile,'contract');uploaded.push(contractFile.key);}}catch(error){if(uploaded.length)await env.BUCKET.delete(uploaded);throw error;}
    const billing={batch,status:body.pendingBilling?'pending':'completed',invoiceNumber:body.pendingBilling?null:invoiceNumber,contractNumber:body.pendingBilling?null:contractNumber,invoiceFile:body.pendingBilling?null:invoiceFile,contractFile:body.pendingBilling?null:contractFile,notes,at:now,by:user};
    workflow.billings=[...(workflow.billings||[]).filter(b=>b.batch!==batch),billing];
    if(workflow.shipping?.billingBatch===batch){workflow.shipping.documentType=body.pendingBilling?'pending':'invoice';workflow.shipping.invoiceNumber=body.pendingBilling?null:invoiceNumber;}if(!body.pendingBilling)for(const delivery of workflow.deliveries||[])if(delivery.number===batch&&delivery.shipping){delivery.shipping.documentType='invoice';delivery.shipping.invoiceNumber=invoiceNumber;}
    statusOverride=row.status==='accounting'?'dispatch_pending':row.status;
    details={billingBatch:batch,pendingBilling:body.pendingBilling};
  }
  if(body.action==='accounting_stock'){
    const batch=body.billingBatch;if(!Number.isSafeInteger(batch)||!((workflow.billings||[]).some(b=>b.batch===batch)||(workflow.deliveries||[]).some(d=>d.number===batch)||batch===1&&row.status==='completed'&&workflow.shipping))throw new UserError('Remessa não encontrada.',409);
    if(typeof body.accountingStockConfirmed!=='boolean')throw new UserError('Informe a situação da baixa contábil.');
    const accountingStock={batch,confirmed:body.accountingStockConfirmed,date:body.accountingStockConfirmed?date(body.accountingStockDate,'data da baixa contábil'):null,by:user,at:now};
    workflow.accountingStockByBatch=[...(workflow.accountingStockByBatch||[]).filter(x=>x.batch!==batch),accountingStock];details={billingBatch:batch,accountingStockConfirmed:accountingStock.confirmed,accountingStockDate:accountingStock.date};
  }
  if(body.action==='dispatch_save'){
    const serialException=body.serialException===true;
    if(serialException&&!['5975','5972'].includes(row.order_ref))throw new UserError('Esta liberação de teste é exclusiva dos pedidos 5972 e 5975.',403);
    const serialExceptionReason=serialException?String(body.serialExceptionReason||'').trim():'';
    if(serialException&&(serialExceptionReason.length<8||serialExceptionReason.length>1000))throw new UserError('Descreva a divergência dos seriais para conciliação.');
    const billing=(workflow.billings||[]).find(b=>b.batch===(workflow.deliveries||[]).length+1);
    const awaitingAccounting=workflow.flowVersion===2&&!billing;
    const documentType=awaitingAccounting?'awaiting_accounting':billing?.status==='pending'?'pending':billing?.invoiceNumber?'invoice':body.documentType;
    if(!['invoice','declaration'].includes(documentType)&&!(documentType==='pending'&&billing?.status==='pending')&&documentType!=='awaiting_accounting')throw new UserError('Selecione nota fiscal ou declaração de conteúdo.');
    const invoiceNumber=billing?.invoiceNumber||(typeof body.invoiceNumber==='string'?body.invoiceNumber.trim():'');
    if(invoiceNumber.length>80 || documentType==='invoice'&&!invoiceNumber)throw new UserError('Informe o número da nota fiscal.');
    if(!carriers.has(body.carrier))throw new UserError('Selecione a forma de transporte.');
    const carrierName=typeof body.carrierName==='string'?body.carrierName.trim():'';
    if(carrierName.length>160 || body.carrier==='Transportadora'&&!carrierName)throw new UserError('Informe o nome da transportadora.');
    if(!Number.isSafeInteger(body.volumeCount)||body.volumeCount<1||body.volumeCount>100000)throw new UserError('Informe a quantidade de volumes/caixas.');
    if(typeof body.serialChecked!=='boolean')throw new UserError('Informe se os números de série foram retirados e conferidos.');
    const serialNotes=typeof body.serialNotes==='string'?body.serialNotes.trim():'';
    if(serialNotes.length>3000)throw new UserError('As observações de número de série podem ter até 3.000 caracteres.');
    const items=shipmentItems(payload,workflow), serialItems=serialRequiredItems(items,body.noSerialItems), equipmentSerials=validateSerials(body.equipmentSerials,serialItems),serialRows=validateSerialRows(body.serialRows,serialItems,equipmentSerials);
    for(const entry of equipmentSerials){const key=normalizeSerial(entry.serial),prior=await env.DB.prepare('SELECT order_id FROM service_equipment WHERE serial_key=?').bind(key).first();if(prior){const manual='manual:'+String(entry.serial).normalize('NFC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' '),returned=await env.DB.prepare("SELECT 1 AS ok FROM service_equipment se LEFT JOIN client_orders origin ON origin.id=se.order_id JOIN rental_contracts c ON c.order_id=COALESCE(json_extract(origin.payload,'$.contractLink.parentId'),se.order_id) JOIN json_each(c.payload,'$.returnedSerials') r WHERE se.serial_key=? AND (r.value=? OR r.value IN (SELECT 'unit:'||id FROM inventory_serial_units WHERE kind='equipment' AND serial_key=?)) LIMIT 1").bind(key,manual,key.replace(/\s+/g,'')).first();if(!returned)throw new UserError('Número de série já registrado em outro pedido: '+entry.serial,409);}}
    const stockLines=await validateStockLines(env,body.stockLines,workflow.company||'Boreal');await validateKitOutbound(env,shipmentItems(payload,workflow),stockLines,workflow.company||'Boreal');
    if(!workflow.stockReservation){
      if(!row.created_at||row.created_at>='2026-10-27T20:15:17.442Z')throw new UserError('O Estoque precisa registrar a reserva deste pedido antes da expedição.',409);
      if(body.legacyReservationConfirmed!==true)throw new UserError('Confirme a reserva dos itens para este pedido anterior.',400);
      await validateEquipmentReservation(env,items,stockLines);
      reserveLines=stockLines;workflow.stockReservation={lines:stockLines,at:now,by:user,legacy:true};
    }
    let addedAccessories=[];
    if(workflow.stockReservation&&!sameReservedLines(workflow.stockReservation.lines,stockLines)){
      const original=workflow.stockReservation.lines;
      if(original.some(line=>!stockLines.some(next=>next.itemId===line.itemId&&next.quantity>=line.quantity)))throw new UserError(reservationMismatch(original,stockLines),409);
      for(const line of stockLines){const previous=original.find(item=>item.itemId===line.itemId)?.quantity||0;if(line.quantity>previous){const item=await env.DB.prepare('SELECT kind FROM inventory_items WHERE id=?').bind(line.itemId).first();if(item?.kind!=='accessory')throw new UserError('A Expedição pode acrescentar acessórios. Para alterar equipamentos reservados, solicite a correção ao Estoque.',409);addedAccessories.push({...line,quantity:line.quantity-previous});}}
      if(!addedAccessories.length)throw new UserError(reservationMismatch(original,stockLines),409);
      await validateEquipmentReservation(env,items,stockLines);
      reserveLines=stockLines;workflow.stockReservation={...workflow.stockReservation,lines:stockLines,updatedAt:now,updatedBy:user};
    }
    serialPlan=serialException?await serialReconciliationPlan(env,stockLines):await validateSerialDispatch(env,stockLines,body.serialStock,equipmentSerials);
    workflow.shipping={billingBatch:(workflow.deliveries||[]).length+1,serialStock:!serialException&&serialPlan.units.length?{unitIds:serialPlan.units.map(u=>u.id),fingerprint:serialPlan.fingerprint,allowKitBreak:body.serialStock?.allowKitBreak===true}:null,...(serialException?{serialException:{reason:serialExceptionReason,by:user,at:now,status:'pending'}}:{}),stockLines,equipmentSerials,noSerialItems:body.noSerialItems||[],...(serialRows?{serialRows}:{}),documentType,invoiceNumber:documentType==='invoice'?invoiceNumber:null,carrier:body.carrier,carrierName:body.carrier==='Transportadora'?carrierName:null,volumeCount:body.volumeCount,serialChecked:body.serialChecked,serialNotes};
    details={documentType,carrier:body.carrier,volumeCount:body.volumeCount,serialChecked:body.serialChecked,...(serialException?{serialException:'pending',serialExceptionReason}:{}),...(addedAccessories.length?{addedAccessories}:reserveLines?{reserved:true,legacy:true}:{})};
  }
  if(body.action==='dispatch'){
    if(!workflow.stockReservation)throw new UserError('O Estoque precisa registrar a reserva deste pedido antes do despacho.',409);
    if(!workflow.shipping?.documentType||!workflow.shipping?.carrier||!workflow.shipping?.volumeCount||workflow.shipping?.serialChecked!==true)throw new UserError('Complete o preparo e confirme os números de série antes do envio.');
    if(body.approved!==true)throw new UserError('Confirme o despacho do pedido.');
    validateSerials(workflow.shipping.equipmentSerials,serialRequiredItems(shipmentItems(payload,workflow),workflow.shipping.noSerialItems));
    if(workflow.flowVersion===2&&!(workflow.billings||[]).some(b=>b.batch===(workflow.deliveries||[]).length+1))throw new UserError('Aguarde a liberação do Contábil.',409);
    if(!Number.isSafeInteger(workflow.warrantyMonths)||!workflow.saleAt)throw new UserError('Este pedido antigo não tem garantia e data de venda. Cadastre esses dados antes do envio.');
    payload.delivery=normalizeDelivery(body.delivery,{required:true});
    workflow.shipping.stockLines=await validateStockLines(env,workflow.shipping.stockLines,workflow.company||'Boreal');await validateKitOutbound(env,shipmentItems(payload,workflow),workflow.shipping.stockLines,workflow.company||'Boreal');
    if(workflow.stockReservation&&!sameReservedLines(workflow.stockReservation.lines,workflow.shipping.stockLines))throw new UserError('Os itens não correspondem à reserva deste pedido.',409);
    if(workflow.shipping.serialException){if(!['5975','5972'].includes(row.order_ref))throw new UserError('Esta liberação de teste é exclusiva dos pedidos 5972 e 5975.',403);serialPlan=await serialReconciliationPlan(env,workflow.shipping.stockLines);workflow.shipping.serialException.heldSerials=serialPlan.touched.filter(u=>u.action==='reconcile_pending').map(u=>({id:u.id,serial:u.serial,itemId:u.itemId}));}
    else serialPlan=await validateSerialDispatch(env,workflow.shipping.stockLines,workflow.shipping.serialStock,workflow.shipping.equipmentSerials);
    delete workflow.tracking;workflow.dispatchAt=date(body.dispatchAt,'data de despacho');if(workflow.dispatchAt<workflow.saleAt)throw new UserError('Despacho anterior à venda.');details={dispatchAt:workflow.dispatchAt};
  }
  if(body.action==='stock_tracking'){
    const code=String(body.trackingCode||'').trim();if(!code||code.length>200||/[\x00-\x1f]/.test(code))throw new UserError('Informe o código de rastreamento (até 200 caracteres).');workflow.tracking={code,at:now,by:user};details={trackingCode:code};
  }
  if(body.action==='stock_complete'){
    const confirmedBy=String(body.confirmedBy||'').trim();if(!confirmedBy||confirmedBy.length>180||/[\x00-\x1f]/.test(confirmedBy))throw new UserError('Informe quem confirmou a entrega da carga.');if(!workflow.tracking?.code)throw new UserError('Registre o código de rastreamento antes de confirmar a entrega.');
    const receivedAt=date(body.receivedAt,'data de recebimento');
    if(receivedAt<workflow.dispatchAt)throw new UserError('O recebimento não pode ser anterior ao despacho.');
    if(receivedAt>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()))throw new UserError('A confirmação de recebimento não pode estar no futuro.');
    const quantities=workflow.batchItems||payload.items.map(item=>item.quantity);
    workflow.deliveries=[...(workflow.deliveries||[]),{number:(workflow.deliveries||[]).length+1,quantities:[...quantities],dispatchAt:workflow.dispatchAt,receivedAt,confirmedBy,tracking:workflow.tracking,shipping:workflow.shipping,at:now,by:user}];
    workflow.receivedAt=workflow.receivedAt||receivedAt;
    statusOverride=remainingItems(payload,workflow).some(item=>item.quantity>0)?'partial_delivery':'completed';
    delete workflow.stockReservation;
    details={receivedAt,confirmedBy,trackingCode:workflow.tracking.code,deliveryNumber:workflow.deliveries.length,quantities};
  }
  let status=statusOverride||(typeof step.to==='function'?step.to(body):(step.to||row.status));if(status==='maintenance'&&body.nextSector===undefined&&!shipmentItems(payload,workflow).some(item=>item.kind==='equipment'&&item.quantity>0)){status='accounting';workflow.flowVersion=2;}workflow.mutationKey=crypto.randomUUID();
  workflow.events=[...(workflow.events||[]),{action:body.action,label:body.action==='accounting_save'?(body.pendingBilling?'Liberado à Expedição · PENDENTE FATURAMENTO':'Faturamento concluído no Contábil'):status==='partial_delivery'?'Entrega parcial confirmada · saldo de mercadoria pendente':status==='accounting'&&step.module==='stock'?'Mercadoria disponível; enviado ao Contábil':step.label,status,at:now,by:user,...details}];
  let updated;
  try{const update=env.DB.prepare('UPDATE client_orders SET payload = ?, status = ?, order_ref = ?, workflow = ?, revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND status = ? AND revision = ? RETURNING *').bind(JSON.stringify(payload),status,orderRef,JSON.stringify(workflow),user,now,id,row.status,row.revision);
    if(body.action==='dispatch'){const results=await env.DB.batch([...reservationGuard(env,workflow.shipping.stockLines,row.id),update,...serialDispatchStatements(env,row,workflow,serialPlan,now),...stockDispatchStatements(env,row,workflow,now),...equipmentStatements(env,row,workflow,now)]);updated=results[workflow.shipping.stockLines.length].results?.[0];}else if(reserveLines){const results=await env.DB.batch([...reservationGuard(env,reserveLines,row.id),update]);updated=results[reserveLines.length].results?.[0];}else updated=await update.first();}
  catch(error){if(uploaded.length)await env.BUCKET.delete(uploaded);if(/stock_reservation_conflict|malformed JSON/.test(String(error)))throw new UserError('Saldo disponível insuficiente: parte dos itens já está reservada. Atualize o estoque e confira as quantidades.',409);if(/serial_revision|serial_balance|idx_serial_kit_slot|idx_serial_shortage/.test(String(error)))throw new UserError('O estoque por seriais mudou. Atualize a separação antes de despachar.',409);if(String(error).includes('inventory_nonnegative'))throw new UserError('Saldo insuficiente para o despacho. Revise os itens ou registre a entrada da mercadoria.',409);if(String(error).includes('UNIQUE'))throw new UserError('Este número já pertence a outro pedido.',409);throw error;}
  if(!updated){if(uploaded.length)await env.BUCKET.delete(uploaded);throw new UserError('O pedido mudou de etapa. Atualize a tela antes de continuar.',409);}
  if(status==='completed'){
    const project=JSON.parse(updated.payload)?.snapshot?.project;
    if(project){const pending=await env.DB.prepare("SELECT COUNT(*) AS n FROM client_orders WHERE client_id=? AND project_key=? AND status NOT IN ('completed','cancelled')").bind(updated.client_id,updated.project_key).first();await setProjectStage(env,updated.client_id,project,pending.n?'Aprovado':'Concluído',user,'workflow');}
  }
  return {order:orderData(updated)};
}
