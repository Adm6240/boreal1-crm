import {UserError,limitedBody} from './email.mjs';
// Owner-approved removal of exactly the receipt shown in the 21/10 screenshot.
// No caller-selected target, SQL, user session or broader maintenance authority.
const movementId='5f5c5682-17fa-4dba-b855-73773ec2a077',itemId='92b50e4e-1068-4f38-8cb0-adb4560f4f5c',auditId='remove-entry-20261021-'+movementId;
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
async function status(env){return {removed:!!await env.DB.prepare('SELECT id FROM inventory_entry_corrections WHERE id=?').bind(auditId).first(),remainingMovements:(await env.DB.prepare('SELECT COUNT(*) n FROM inventory_movements WHERE id=?').bind(movementId).first()).n,balance:(await env.DB.prepare('SELECT balance FROM inventory_items WHERE id=?').bind(itemId).first())?.balance};}
export async function removeRequestedInventoryEntry(request,env){
 const token=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],expiry=Date.parse(env.BOREAL_ENTRY_REMOVAL_EXPIRES_AT||'');
 if(request.method!=='POST'||!token||!env.BOREAL_ENTRY_REMOVAL_TOKEN_SHA256||!Number.isFinite(expiry)||expiry<Date.now()||await hash(token)!==env.BOREAL_ENTRY_REMOVAL_TOKEN_SHA256)throw new UserError('Operação indisponível.',403);
 let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,2048)));}catch{throw new UserError('Dados inválidos.');}
 if(body.action==='verify')return status(env);
 if(body.action!=='remove'||body.movementId!==movementId||body.confirmation!=='EXCLUIR ENTRADA XM7-40 NOVO')throw new UserError('Operação não autorizada.',403);
 if((await status(env)).removed)return {...await status(env),alreadyRemoved:true};
 const row=await env.DB.prepare('SELECT * FROM inventory_movements WHERE id=?').bind(movementId).first();
 if(!row||row.item_id!==itemId||row.kind!=='entry'||row.order_id!==null||row.delta!==1||row.date!=='2026-10-21'||row.context!=='{"reference":"0000"}'||row.note!=='Equipamento em estoque.'||row.revision!==1||row.created_at!=='2026-10-21T18:11:04.751Z')throw new UserError('A entrada mudou. Confira o registro antes de excluir.',409);
 const now=new Date().toISOString();
 const before=[{id:row.id,itemId:row.item_id,quantity:row.delta,date:row.date,context:JSON.parse(row.context),note:row.note,revision:row.revision,original:row}];
 try{await env.DB.batch([
  env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_movements WHERE id=? AND item_id=? AND delta=1 AND kind='entry' AND order_id IS NULL AND revision=1 AND context=? AND note=? AND date=? AND created_at=?) AND NOT EXISTS(SELECT 1 FROM inventory_serial_receipts WHERE id||':'||?=?) THEN 1 ELSE json('entry_removal_conflict') END").bind(movementId,itemId,row.context,row.note,row.date,row.created_at,itemId,movementId),
  env.DB.prepare('INSERT INTO inventory_entry_corrections (id,entry_id,payload,before,after,reason,author_id,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(auditId,movementId,JSON.stringify({action:'delete',movementId}),JSON.stringify(before),'[]','Exclusão solicitada pela administradora: entrada registrada por engano.','site-owner-maintenance',now),
  env.DB.prepare('UPDATE inventory_items SET balance=balance-1 WHERE id=?').bind(itemId),
  env.DB.prepare('DELETE FROM inventory_movements WHERE id=? AND revision=1').bind(movementId),
  env.DB.prepare("INSERT INTO security_events (actor_id,action,target,created_at) VALUES ('site-owner-maintenance','inventory_entry_removed',?,?)").bind(movementId,now)
 ]);}catch(error){if((await status(env)).removed)return {...await status(env),alreadyRemoved:true};if(/inventory_nonnegative|serial_balance/.test(error.message))throw new UserError('A unidade já foi utilizada ou está vinculada a um serial. Exclusão não realizada.',409);if(/malformed JSON/.test(error.message))throw new UserError('A entrada mudou. Exclusão não realizada.',409);throw error;}
 return {...await status(env),alreadyRemoved:false};
}
