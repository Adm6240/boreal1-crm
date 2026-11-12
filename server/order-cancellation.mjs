import {sameConsultant} from './consultant-identity.mjs';
import {UserError} from './email.mjs';
import {orderData} from './orders.mjs';
import {listProjectStages} from './project-stages.mjs';
const stages={commercial:['awaiting_setup','awaiting_goods','maintenance','maintenance_in_progress','accounting','dispatch_pending','dispatch_preparing'],stock:['awaiting_setup','awaiting_goods'],maintenance:['maintenance','maintenance_in_progress'],dispatch:['dispatch_pending','dispatch_preparing'],accounting:['accounting']};
const sectors={commercial:'Comercial',stock:'Estoque',maintenance:'Manutenção',dispatch:'Expedição',accounting:'Contábil'};
export async function cancelOrder(env,row,body,user,actor){
 if(!stages[body.module])throw new UserError('Setor de cancelamento inválido.',403);
 if(body.module==='commercial'&&(actor?.role!=='commercial'||!sameConsultant(JSON.parse(row.payload).snapshot?.consultant||'',actor.consultantName||'')))throw new UserError('Você só pode cancelar pedidos da sua carteira.',403);
 if(typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>2000)throw new UserError('Informe o motivo do cancelamento (até 2.000 caracteres).');
 if(body.confirmed!==true)throw new UserError('Confirme o cancelamento do pedido.');
 const reason=body.reason.trim(),workflow=JSON.parse(row.workflow||'{}'),prior=workflow.cancellation;
 if(workflow.stockReservation&&row.status!=='cancelled'&&body.returned!==true)throw new UserError('Confirme que os itens reservados retornaram e foram conferidos no Estoque.',400);
 const result=async(order,alreadyCancelled)=>({order:orderData(order),alreadyCancelled,project:(await listProjectStages(env,{id:row.client_id})).find(p=>p.project.normalize('NFC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' ')===row.project_key)||null});
 if(row.status==='cancelled'){
  if(prior?.revision===body.revision&&prior.reason===reason&&prior.module===body.module&&prior.by===user)return result(row,true);
  throw new UserError('Este pedido já foi cancelado. Atualize a tela para consultar o histórico.',409);
 }
 if(['dispatched','completed'].includes(row.status))throw new UserError('Pedido já despachado. O cancelamento está disponível somente antes do despacho.',409);
 if(row.revision!==body.revision)throw new UserError('O pedido mudou. Atualize a tela antes de cancelar.',409);
 if(!stages[body.module].includes(row.status))throw new UserError('Cancele o pedido no setor responsável pela etapa atual.',409);
 const now=new Date().toISOString();workflow.mutationKey=crypto.randomUUID();
 workflow.cancellation={reason,module:body.module,sector:sectors[body.module],fromStatus:row.status,by:user,byName:actor?.name||user,at:now,revision:body.revision};
 workflow.events=[...(workflow.events||[]),{action:'cancel',label:'Pedido cancelado no setor '+sectors[body.module],status:'cancelled',...workflow.cancellation}];
 // Stock and serials are debited only at dispatch. Refuse inconsistent old records
 // rather than silently crediting goods that may already have left the company.
 const noShipment=`NOT EXISTS(SELECT 1 FROM inventory_movements WHERE order_id=?) AND NOT EXISTS(SELECT 1 FROM inventory_serial_units WHERE order_id=?) AND NOT EXISTS(SELECT 1 FROM service_equipment WHERE order_id=?)`;
 const guard=env.DB.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM client_orders WHERE id=? AND status=? AND revision=?) AND ${noShipment} THEN 1 ELSE json('order_cancel_conflict') END`).bind(row.id,row.status,row.revision,row.id,row.id,row.id);
 const update=env.DB.prepare("UPDATE client_orders SET status='cancelled',workflow=?,revision=revision+1,updated_by=?,updated_at=? WHERE id=? AND status=? AND revision=? RETURNING *").bind(JSON.stringify(workflow),user,now,row.id,row.status,row.revision);
 // Recompute the project from the remaining live orders in the same transaction.
 const pending="EXISTS(SELECT 1 FROM client_orders o WHERE o.client_id=project_stages.client_id AND o.project_key=project_stages.project_key AND o.status NOT IN ('cancelled','completed'))",completed="EXISTS(SELECT 1 FROM client_orders o WHERE o.client_id=project_stages.client_id AND o.project_key=project_stages.project_key AND o.status='completed')";
 try{
  const results=await env.DB.batch([guard,update,
   env.DB.prepare(`UPDATE project_stages SET stage=CASE WHEN ${pending} THEN 'Aprovado' WHEN ${completed} THEN 'Concluído' ELSE 'Projeto' END,source='cancellation',revision=revision+1,updated_by=?,updated_at=? WHERE client_id=? AND project_key=? AND source!='manual'`).bind(user,now,row.client_id,row.project_key),
   env.DB.prepare("INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,'order_cancelled',?,?)").bind(user,row.id,now)
  ]);
  const updated=results[1].results?.[0];if(!updated)throw new UserError('O pedido mudou. Atualize a tela antes de cancelar.',409);
  return result(updated,false);
 }catch(error){
  if(/malformed JSON|order_cancel_conflict/.test(String(error))){const fresh=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(row.id).first();if(fresh?.status==='cancelled'){const saved=JSON.parse(fresh.workflow).cancellation;if(saved?.by===user&&saved?.revision===body.revision&&saved?.reason===reason&&saved?.module===body.module)return result(fresh,true);}throw new UserError('O pedido mudou ou já possui uma saída de estoque. Atualize antes de cancelar.',409);}
  throw error;
 }
}
