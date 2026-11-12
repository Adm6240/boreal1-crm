import {UserError,limitedBody} from './email.mjs';
import {orderData} from './orders.mjs';
export const canSetDeadline=actor=>actor?.role==='ceo'||String(actor?.email||'').trim().toLowerCase()==='danielle.faria@borealtech.com.br';
export const brazilToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function standardDeadline(createdDate){const d=new Date(createdDate+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+4);return d.toISOString().slice(0,10);}
export const defaultDeadline=()=>({mode:'standard',date:standardDeadline(brazilToday())});
export async function setOrderDeadline(request,env,id,actor){
 if(!canSetDeadline(actor))throw new UserError('Somente Danielle ou Rodrigo podem definir prazo especial.',403);
 let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,8192)));}catch{throw new UserError('Dados inválidos.');}
 const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(id).first();if(!row)throw new UserError('Pedido não encontrado.',404);
 if(row.revision!==body.revision)throw new UserError('O pedido foi atualizado. Abra-o novamente.',409);
 if(['dispatched','completed','cancelled'].includes(row.status))throw new UserError('Pedido finalizado não pode ter prazo alterado.',409);
 if(!['standard','urgent','scheduled'].includes(body.mode))throw new UserError('Selecione o prazo de despacho.');
 let deadline=body.mode==='urgent'?brazilToday():body.mode==='standard'?standardDeadline(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(row.created_at))):body.date;
 if(typeof deadline!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(deadline)||!Number.isFinite(Date.parse(deadline+'T00:00:00Z'))||new Date(deadline+'T00:00:00Z').toISOString().slice(0,10)!==deadline)throw new UserError('Informe uma data válida para despacho.');
 if(body.mode==='scheduled'&&deadline<brazilToday())throw new UserError('A data de despacho não pode estar no passado.');
 const now=new Date().toISOString(),workflow=JSON.parse(row.workflow||'{}');workflow.dispatchDeadline={mode:body.mode,date:deadline,by:actor.authId||actor.id,at:now};workflow.events=[...(workflow.events||[]),{action:'dispatch_deadline',label:body.mode==='urgent'?'Carga urgente · despacho imediato':body.mode==='scheduled'?'Prazo de despacho definido':'Prazo padrão de despacho',deadline,at:now,by:actor.authId||actor.id,status:row.status}];
 const updated=await env.DB.prepare('UPDATE client_orders SET workflow=?,revision=revision+1,updated_by=?,updated_at=? WHERE id=? AND revision=? RETURNING *').bind(JSON.stringify(workflow),actor.authId||actor.id,now,id,row.revision).first();if(!updated)throw new UserError('O pedido foi atualizado. Abra novamente.',409);return {order:orderData(updated)};
}
