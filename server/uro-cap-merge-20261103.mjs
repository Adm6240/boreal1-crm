import {UserError,limitedBody} from './email.mjs';

// Owner-requested correction of the two exact records marked in the screenshot.
// This is not a general merge API; targets and eligible ledger rows are fixed.
const sourceId='0c055e36-ec89-409c-8af0-ab8acfb3e343';
const targetId='018dac8f-a7e2-463f-95cb-336466066c92';
const entryId='6b84c909-676d-4e5f-96be-6bb172eb7339:'+sourceId;
const auditAction='inventory_merge_urocap_20261103';
const itemFields=['id','sku','name','kind','balance','minimum','created_at','condition','manufacturer','location'];
const movementFields=['id','item_id','delta','date','kind','order_id','context','note','revision','author_id','created_at'];
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
const fail=message=>{throw new UserError(message,409);};
const all=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results||[];
// Immutable audit snapshots retain the old identity. Active references may not.
const references=[
 "EXISTS(SELECT 1 FROM inventory_kits k,json_tree(k.components) j WHERE j.atom=?)",
 "EXISTS(SELECT 1 FROM client_orders o,json_tree(o.workflow) j WHERE j.atom=?)",
 "EXISTS(SELECT 1 FROM client_orders o,json_tree(o.payload) j WHERE j.atom=?)",
 "EXISTS(SELECT 1 FROM inventory_serial_units WHERE item_id=?)",
 "EXISTS(SELECT 1 FROM inventory_serial_units u,json_tree(u.payload) j WHERE j.atom=?)",
 "EXISTS(SELECT 1 FROM inventory_serial_receipts r,json_tree(r.payload) j WHERE j.atom=?)",
 "EXISTS(SELECT 1 FROM inventory_serial_events e,json_tree(e.payload) j WHERE j.atom=?)",
 "EXISTS(SELECT 1 FROM inventory_import_items WHERE item_id=?)",
 "EXISTS(SELECT 1 FROM inventory_import_lines WHERE item_id=?)",
 "EXISTS(SELECT 1 FROM inventory_import_trash_rows r,json_tree(r.payload) j WHERE j.atom=?)",
 "EXISTS(SELECT 1 FROM rental_contracts c,json_tree(c.payload) j WHERE j.atom=? OR j.key=?)",
 "EXISTS(SELECT 1 FROM inventory_edit_requests r WHERE r.status IN ('pending','approved') AND (r.target IN (?,?) OR EXISTS(SELECT 1 FROM json_tree(r.payload) j WHERE j.atom=?)))",
];
const refArgs=[...Array(10).fill(sourceId),sourceId,sourceId,entryId,'delete:'+entryId,sourceId];
const noReferences='NOT ('+references.join(' OR ')+')';
async function status(env){
 const record=await env.DB.prepare('SELECT target FROM security_events WHERE action=? LIMIT 1').bind(auditAction).first();
 return {done:!!record,sourceExists:!!await env.DB.prepare('SELECT id FROM inventory_items WHERE id=?').bind(sourceId).first(),targetBalance:(await env.DB.prepare('SELECT balance FROM inventory_items WHERE id=?').bind(targetId).first())?.balance??null,sourceMovements:(await env.DB.prepare('SELECT COUNT(*) n FROM inventory_movements WHERE item_id=?').bind(sourceId).first()).n,migratedMovements:(await env.DB.prepare('SELECT COUNT(*) n FROM inventory_movements WHERE item_id=? AND id IN (?,?)').bind(targetId,entryId,'delete:'+entryId).first()).n};
}
async function plan(env){
 const source=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(sourceId).first(),target=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(targetId).first();
 for(const [item,location,created] of [[source,'Aurora','2026-10-29T11:27:14.160Z'],[target,'Boreal','2026-10-28T12:04:25.857Z']]){
  if(!item||item.sku!=='URO-CAP'||item.name!=='CAPA PROTETORA COLETOR CT-48'||item.kind!=='accessory'||item.condition!=='new'||item.manufacturer!=='Clemal'||item.location!==location||item.created_at!==created||item.balance!==0)fail('Os cadastros ou saldos mudaram. Nenhuma correção foi realizada.');
 }
 const movements=await all(env,'SELECT * FROM inventory_movements WHERE item_id=? ORDER BY id',sourceId);
 if(movements.length!==2)fail('As movimentações do cadastro de origem mudaram.');
 const entry=movements.find(m=>m.id===entryId),reversal=movements.find(m=>m.id==='delete:'+entryId);
 if(!entry||!reversal||entry.delta!==5||reversal.delta!==-5||entry.kind!=='entry'||reversal.kind!=='entry_cancel'||entry.order_id!==null||reversal.order_id!==null||!JSON.parse(entry.context).deleted||!JSON.parse(reversal.context).deleted||JSON.parse(reversal.context).originalEntry!==entryId)fail('A entrada e seu estorno não correspondem à correção autorizada.');
 const check=await env.DB.prepare(`SELECT ${noReferences} AS clear`).bind(...refArgs).first();if(!check.clear)fail('O item possui outros vínculos que precisam ser avaliados antes da consolidação.');
 const snapshot={source,target,movements};return {...snapshot,fingerprint:await hash(JSON.stringify(snapshot))};
}
const matches=(table,fields)=>`EXISTS(SELECT 1 FROM ${table} WHERE ${fields.map(f=>`${f} IS ?`).join(' AND ')})`;
export async function mergeRequestedUroCap(request,env){
 const token=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],expiry=Date.parse(env.BOREAL_UROCAP_MERGE_EXPIRES_AT||'');
 if(request.method!=='POST'||!token||!env.BOREAL_UROCAP_MERGE_TOKEN_SHA256||!Number.isFinite(expiry)||expiry<Date.now()||await hash(token)!==env.BOREAL_UROCAP_MERGE_TOKEN_SHA256)throw new UserError('Operação indisponível.',403);
 let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,2048)));}catch{throw new UserError('Dados inválidos.');}
 if(body.action==='verify')return status(env);
 if(!['preview','merge'].includes(body.action))throw new UserError('Operação não autorizada.',403);
 const prior=await status(env);if(prior.done)return {...prior,alreadyApplied:true};
 const p=await plan(env);
 if(body.action==='preview')return {source:p.source,target:p.target,movements:p.movements,fingerprint:p.fingerprint};
 if(body.confirmation!=='MIGRAR URO-CAP AURORA PARA BOREAL'||body.fingerprint!==p.fingerprint)fail('Confira novamente os registros antes de executar a correção.');
 const now=new Date().toISOString(),guards=[matches('inventory_items',itemFields),matches('inventory_items',itemFields),'(SELECT COUNT(*) FROM inventory_movements WHERE item_id=?)=2',...p.movements.map(()=>matches('inventory_movements',movementFields)),noReferences,'NOT EXISTS(SELECT 1 FROM security_events WHERE action=?)'];
 const args=[...itemFields.map(f=>p.source[f]),...itemFields.map(f=>p.target[f]),sourceId,...p.movements.flatMap(m=>movementFields.map(f=>m[f])),...refArgs,auditAction];
 const provenance={action:auditAction,sourceItemId:sourceId,sourceLocation:'Aurora',targetItemId:targetId,at:now};
 const audit={reason:'Cadastro duplicado: migrar as movimentações do URO-CAP da Aurora para o URO-CAP da Boreal, conforme solicitação da proprietária.',source:p.source,target:p.target,movementsBefore:p.movements,movedIds:p.movements.map(m=>m.id),resultingBalance:0};
 try{await env.DB.batch([
  env.DB.prepare(`SELECT CASE WHEN ${guards.join(' AND ')} THEN 1 ELSE json('urocap_merge_conflict') END`).bind(...args),
  env.DB.prepare('UPDATE inventory_movements SET item_id=?,context=json_set(context,\'$.catalogMerge\',json(?)),revision=revision+1 WHERE item_id=? AND id IN (?,?)').bind(targetId,JSON.stringify(provenance),sourceId,entryId,'delete:'+entryId),
  env.DB.prepare("SELECT CASE WHEN changes()=2 THEN 1 ELSE json('urocap_merge_conflict') END"),
  env.DB.prepare('DELETE FROM inventory_items WHERE id=? AND balance=0').bind(sourceId),
  env.DB.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE json('urocap_merge_conflict') END"),
  env.DB.prepare('INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,?,?,?)').bind('site-owner-maintenance',auditAction,JSON.stringify(audit),now),
 ]);}catch(error){if((await status(env)).done)return {...await status(env),alreadyApplied:true};if(/malformed JSON|urocap_merge_conflict|FOREIGN KEY/.test(String(error)))fail('Os registros mudaram. A transação foi desfeita; nenhuma correção parcial foi aplicada.');throw error;}
 return {...await status(env),alreadyApplied:false};
}
