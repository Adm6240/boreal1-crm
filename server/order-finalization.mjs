import {UserError,limitedBody} from './email.mjs';
import {orderData} from './orders.mjs';

const allowed=new Set(['admin','executive-director']);
function checkRole(actor){if(!allowed.has(actor?.role))throw new UserError('Somente a diretora executiva e administradores podem conferir pedidos finalizados.',403);}
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;

async function evidence(env,row){
  const order=orderData(row),deliveries=order.workflow.deliveries||[],billings=order.workflow.billings||[],legacy=deliveries.length===0;
  const movements=(await env.DB.prepare("SELECT m.item_id,m.delta,m.date,i.name FROM inventory_movements m LEFT JOIN inventory_items i ON i.id=m.item_id WHERE m.order_id=? OR (m.order_id IS NULL AND m.kind='dispatch' AND json_extract(m.context,'$.number')=?) ORDER BY m.date").bind(row.id,order.orderRef||'').all()).results||[];
  const debits=movements.filter(m=>m.delta<0),shipments=legacy&&row.status==='completed'?[{number:1,receivedAt:order.workflow.receivedAt,shipping:order.workflow.shipping||{}}]:deliveries;
  const expected=new Map(),actual=new Map();
  for(const delivery of deliveries)for(const line of delivery.shipping?.stockLines||[])expected.set(line.itemId,(expected.get(line.itemId)||0)+line.quantity);
  for(const line of movements)actual.set(line.item_id,(actual.get(line.item_id)||0)-line.delta);
  const quantities=order.items.map((item,i)=>deliveries.reduce((sum,d)=>sum+(d.quantities?.[i]||0),0)===item.quantity);
  const stock=row.status==='completed'&&(legacy?debits.length>0:quantities.every(Boolean)&&expected.size>0&&expected.size===actual.size&&[...expected].every(([id,quantity])=>actual.get(id)===quantity));
  const rental=/CL100|CL200/.test(order.movement);
  const records=shipments.map(d=>{
    const billing=billings.find(b=>b.batch===d.number)||null;
    return {number:d.number,receivedAt:d.receivedAt,stockLines:d.shipping?.stockLines||[],billing,
      invoiceNumber:billing?.invoiceNumber||d.shipping?.invoiceNumber||'',
      contractNumber:billing?.contractNumber||d.shipping?.contractNumber||'',
      stockMovements:debits.filter(m=>legacy||d.shipping?.stockLines?.some(line=>line.itemId===m.item_id))};
  });
  const documents=records.length>0&&records.every(d=>d.invoiceNumber&&(!rental||d.contractNumber));
  return {order,stock,stockDate:debits.at(-1)?.date||null,documents,rental,legacy,deliveries:records,ready:stock&&documents};
}

export async function listFinalization(env,actor){
  checkRole(actor);
  const rows=(await env.DB.prepare("SELECT * FROM client_orders WHERE status='completed' ORDER BY updated_at DESC").all()).results||[];
  return {orders:await Promise.all(rows.map(row=>evidence(env,row)))};
}

export async function closeFinalization(request,env,id,actor){
  checkRole(actor);
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new UserError('Formato inválido.',415);
  let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,16384)));}catch(error){if(error instanceof UserError)throw error;throw new UserError('Dados da conferência inválidos.');}
  const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(id).first();if(!row)throw new UserError('Pedido não encontrado.',404);
  if(row.status!=='completed')throw new UserError('Aguarde a confirmação de entrega de todos os itens pelo Estoque.',409);
  if(row.revision!==body?.revision)throw new UserError('O pedido foi alterado. Atualize a conferência.',409);
  const report=await evidence(env,row),review=report.order.workflow.executiveReview;
  if(review?.closedAt)throw new UserError('Este pedido já foi fechado pela conferência executiva.',409);
  if(!report.ready)throw new UserError('Ainda há baixa de estoque operacional ou documento fiscal/contrato pendente.',409);
  if(body.confirmed!==true||body.accountingStockConfirmed!==true||!validDate(body.accountingStockDate))throw new UserError('Confirme a baixa no estoque contábil e informe a data da conferência.');
  const signedContracts=body.signedContracts||[];
  if(!Array.isArray(signedContracts)||signedContracts.length!==(report.rental?report.deliveries.length:0)||signedContracts.some((entry,i)=>entry?.batch!==report.deliveries[i].number||entry?.number!==report.deliveries[i].contractNumber||!validDate(entry.signedAt)))throw new UserError('Confirme a assinatura e a data de cada contrato de locação.');
  const notes=typeof body.notes==='string'?body.notes.trim():'';if(notes.length>2000)throw new UserError('As observações podem ter até 2.000 caracteres.');
  const now=new Date().toISOString(),workflow=report.order.workflow;
  workflow.executiveReview={closedAt:now,by:actor.name||actor.email||actor.id,accountingStock:{confirmed:true,date:body.accountingStockDate},signedContracts,notes};
  workflow.events=[...(workflow.events||[]),{action:'executive_close',label:'Conferência executiva concluída; pedido fechado',status:'completed',at:now,by:actor.authId||actor.id}];
  const updated=await env.DB.prepare("UPDATE client_orders SET workflow=?,revision=revision+1,updated_by=?,updated_at=? WHERE id=? AND revision=? AND status='completed' RETURNING *").bind(JSON.stringify(workflow),actor.authId||actor.id,now,id,row.revision).first();
  if(!updated)throw new UserError('O pedido mudou. Atualize a conferência antes de fechar.',409);
  return evidence(env,updated);
}
