import {UserError,limitedBody} from './email.mjs';
import {orderData} from './orders.mjs';

const steps={
  stock_intake:{module:'stock',from:'awaiting_setup',to:body=>body.available?'maintenance':'awaiting_goods',label:'Estoque recebeu o pedido'},
  stock_arrived:{module:'stock',from:'awaiting_goods',to:'maintenance',label:'Mercadoria disponível no estoque'},
  maintenance_start:{module:'maintenance',from:'maintenance',to:'maintenance_in_progress',label:'Manutenção iniciada'},
  maintenance_finish:{module:'maintenance',from:'maintenance_in_progress',to:'dispatch_pending',label:'Configuração concluída; enviado à expedição'},
  dispatch:{module:'dispatch',from:'dispatch_pending',to:'dispatched',label:'Despachado pela expedição'},
  stock_complete:{module:'stock',from:'dispatched',to:'completed',label:'Entrega confirmada no cliente'}
};
const technicians=new Set(['Daniel','Felipe M.','Vitor']);
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
function date(value,label){if(typeof value!=='string'||!datePattern.test(value)||Number.isNaN(Date.parse(value+'T12:00:00Z'))||new Date(value+'T12:00:00Z').toISOString().slice(0,10)!==value)throw new UserError(`Informe a ${label} válida.`);return value;}

export async function listWorkflowOrders(env){
  const rows=await env.DB.prepare('SELECT * FROM client_orders ORDER BY created_at DESC').all();
  return {orders:(rows.results||[]).map(orderData)};
}

export async function advanceWorkflow(request,env,id,user){
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new UserError('Formato inválido.',415);
  let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,8192)));}catch(error){if(error instanceof UserError)throw error;throw new UserError('Dados da movimentação inválidos.');}
  if(!body||typeof body!=='object'||!Number.isSafeInteger(body.revision))throw new UserError('Reabra o pedido antes de movimentá-lo.');
  const step=steps[body.action];if(!step||body.module!==step.module)throw new UserError('Ação indisponível para este setor.',403);
  const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id = ?').bind(id).first();
  if(!row)throw new UserError('Pedido não encontrado.',404);
  if(row.status!==step.from||row.revision!==body.revision)throw new UserError('O pedido mudou de etapa. Atualize a tela antes de continuar.',409);
  const workflow=JSON.parse(row.workflow||'{}'),now=new Date().toISOString();let orderRef=row.order_ref,details={};
  if(body.action==='stock_intake'){
    if(typeof body.available!=='boolean')throw new UserError('Informe se há mercadoria disponível.');
    orderRef=String(body.orderRef||'').trim();
    if(!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,79}$/u.test(orderRef))throw new UserError('Informe o número do pedido (até 80 caracteres).');
    const duplicate=await env.DB.prepare('SELECT id FROM client_orders WHERE order_ref = ? AND id != ?').bind(orderRef,id).first();
    if(duplicate)throw new UserError('Este número já pertence a outro pedido.',409);
    details={available:body.available,orderRef};
  }
  if(body.action==='maintenance_start'){
    if(!Array.isArray(body.technicians)||body.technicians.length<1||body.technicians.length>technicians.size||new Set(body.technicians).size!==body.technicians.length||body.technicians.some(name=>!technicians.has(name)))throw new UserError('Selecione um ou mais técnicos da Manutenção.');
    workflow.technicians=[...body.technicians];details={technicians:workflow.technicians};
  }
  if(body.action==='maintenance_finish'){
    if(!Array.isArray(workflow.technicians)||!workflow.technicians.length)throw new UserError('Defina os técnicos antes de concluir a manutenção.');
    const notes=typeof body.configurationNotes==='string'?body.configurationNotes.trim():'';
    if(!notes||notes.length>2000)throw new UserError('Descreva a configuração realizada (até 2.000 caracteres).');
    workflow.configurationNotes=notes;details={configurationNotes:notes};
  }
  if(body.action==='dispatch'){
    if(body.approved!==true)throw new UserError('Confirme o despacho do pedido.');
    workflow.dispatchAt=date(body.dispatchAt,'data de despacho');details={dispatchAt:workflow.dispatchAt};
  }
  if(body.action==='stock_complete'){
    workflow.receivedAt=date(body.receivedAt,'data de recebimento');
    if(workflow.receivedAt<workflow.dispatchAt)throw new UserError('O recebimento não pode ser anterior ao despacho.');
    details={receivedAt:workflow.receivedAt};
  }
  const status=typeof step.to==='function'?step.to(body):step.to;
  workflow.events=[...(workflow.events||[]),{action:body.action,label:step.label,status,at:now,by:user,...details}];
  let updated;
  try{updated=await env.DB.prepare('UPDATE client_orders SET status = ?, order_ref = ?, workflow = ?, revision = revision + 1, updated_by = ?, updated_at = ? WHERE id = ? AND status = ? AND revision = ? RETURNING *').bind(status,orderRef,JSON.stringify(workflow),user,now,id,row.status,row.revision).first();}
  catch(error){if(String(error).includes('UNIQUE'))throw new UserError('Este número já pertence a outro pedido.',409);throw error;}
  if(!updated)throw new UserError('O pedido mudou de etapa. Atualize a tela antes de continuar.',409);
  return {order:orderData(updated)};
}
