import {UserError,limitedBody} from './email.mjs';
import {orderData} from './orders.mjs';

const allowed=new Set(['admin','executive-director']);
function checkRole(actor){if(!allowed.has(actor?.role))throw new UserError('Somente a diretora executiva e administradores podem conferir pedidos finalizados.',403);}

async function evidence(env,row){
  const order=orderData(row),deliveries=order.workflow.deliveries||[],billings=order.workflow.billings||[];
  const expected=new Map();
  for(const delivery of deliveries)for(const line of delivery.shipping?.stockLines||[])expected.set(line.itemId,(expected.get(line.itemId)||0)+line.quantity);
  const actual=new Map((await env.DB.prepare("SELECT item_id, -SUM(delta) AS quantity FROM inventory_movements WHERE order_id=? AND kind='dispatch' GROUP BY item_id").bind(row.id).all()).results.map(line=>[line.item_id,line.quantity]));
  const quantities=order.items.map((item,i)=>(deliveries.reduce((sum,d)=>sum+(d.quantities?.[i]||0),0)===item.quantity));
  const stock=order.status==='completed'&&deliveries.length>0&&quantities.every(Boolean)&&expected.size>0&&expected.size===actual.size&&[...expected].every(([id,quantity])=>actual.get(id)===quantity);
  const rental=/CL100|CL200/.test(order.movement);
  const documents=deliveries.length>0&&deliveries.every(d=>{const billing=billings.find(b=>b.batch===d.number);return billing?.status==='completed'&&billing.invoiceNumber&&billing.invoiceFile&&(!rental||billing.contractNumber&&billing.contractFile);});
  return {order,stock,documents,rental,deliveries:deliveries.map(d=>({number:d.number,receivedAt:d.receivedAt,stockLines:d.shipping?.stockLines||[],billing:billings.find(b=>b.batch===d.number)||null})),ready:stock&&documents};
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
  if(!report.ready)throw new UserError('Ainda há baixa de estoque ou documentos contábeis pendentes.',409);
  if(!Array.isArray(body.financialEntries)||body.financialEntries.length!==report.deliveries.length||body.confirmed!==true)throw new UserError('Confira os lançamentos financeiros de todas as remessas.');
  const chargeable=['Venda','Locação simples (CL100)','Locação com compras (CL200)'].includes(report.order.movement);
  const seen=new Set(),financialEntries=body.financialEntries.map(entry=>{
    const batch=entry?.batch,reference=typeof entry?.reference==='string'?entry.reference.trim():'',date=entry?.date,amount=entry?.amount;
    if(!Number.isSafeInteger(batch)||!report.deliveries.some(d=>d.number===batch)||seen.has(batch)||!reference||reference.length>160||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date))||new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date||typeof amount!=='number'||!Number.isFinite(amount)||amount<0||chargeable&&amount===0||amount>1e12||Math.abs(amount*100-Math.round(amount*100))>1e-6)throw new UserError('Informe referência, data e valor válidos para cada lançamento financeiro.');
    seen.add(batch);return {batch,reference,date,amount};
  });
  const notes=typeof body.notes==='string'?body.notes.trim():'';if(notes.length>2000)throw new UserError('As observações podem ter até 2.000 caracteres.');
  const now=new Date().toISOString(),workflow=report.order.workflow;
  workflow.executiveReview={closedAt:now,by:actor.name||actor.email||actor.id,financialEntries,notes};
  workflow.events=[...(workflow.events||[]),{action:'executive_close',label:'Conferência executiva concluída; pedido fechado',status:'completed',at:now,by:actor.authId||actor.id}];
  const updated=await env.DB.prepare("UPDATE client_orders SET workflow=?,revision=revision+1,updated_by=?,updated_at=? WHERE id=? AND revision=? AND status='completed' RETURNING *").bind(JSON.stringify(workflow),actor.authId||actor.id,now,id,row.revision).first();
  if(!updated)throw new UserError('O pedido mudou. Atualize a conferência antes de fechar.',409);
  return evidence(env,updated);
}
