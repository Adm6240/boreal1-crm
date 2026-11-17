import {allReservationsGuard} from './inventory-reservations.mjs';
import {UserError} from './email.mjs';

// A kit receipt keeps its original component ratios even if the kit catalog changes.
async function receipt(env,id){
 const first=await env.DB.prepare('SELECT * FROM inventory_movements WHERE id=?').bind(id).first();
 if(!first)throw new UserError('Entrada não encontrada.',404);
 if(first.kind!=='entry'||first.order_id)throw new UserError('Somente entradas manuais podem ser corrigidas por esta opção.',409);
 if(await env.DB.prepare("SELECT id FROM inventory_serial_receipts WHERE id||':'||?=?").bind(first.item_id,id).first()||await env.DB.prepare("SELECT id FROM inventory_serial_units WHERE item_id=? AND status<>'voided' AND json_extract(payload,'$.lateIdentification.sourceMovementId')=? LIMIT 1").bind(first.item_id,id).first())throw new UserError('Esta entrada possui seriais vinculados. A correção deve considerar os seriais recebidos.',409);
 const context=JSON.parse(first.context);if(context.cancelled||context.deleted)throw new UserError('Esta entrada já foi cancelada.',409);const kit=!!context.kitId,entryId=kit?(context.entryId||id.slice(0,-first.item_id.length-1)):id;
 const rows=kit?(await env.DB.prepare("SELECT * FROM inventory_movements WHERE kind='entry' AND COALESCE(json_extract(context,'$.deleted'),0)=0 AND COALESCE(json_extract(context,'$.cancelled'),0)=0 AND json_extract(context,'$.kitId')=? AND COALESCE(json_extract(context,'$.entryId'),substr(id,1,length(id)-length(item_id)-1))=? ORDER BY id").bind(context.kitId,entryId).all()).results:[first];
 if(!rows?.length||rows.length>100)throw new UserError('Não foi possível conferir os componentes desta entrada.',409);
 if(await env.DB.prepare("SELECT u.id FROM inventory_serial_units u JOIN json_each(?) j ON u.item_id=json_extract(j.value,'$.item_id') WHERE u.status<>'voided' AND (u.receipt_id||':'||u.item_id=json_extract(j.value,'$.id') OR json_extract(u.payload,'$.lateIdentification.sourceMovementId')=json_extract(j.value,'$.id')) LIMIT 1").bind(JSON.stringify(rows.map(r=>({id:r.id,item_id:r.item_id})))).first())throw new UserError('Esta entrada possui seriais vinculados. Corrija cada componente pela opção Corrigir entrada.',409);
 return {entryId,kit,rows,context};
}
const snapshot=rows=>rows.map(r=>({id:r.id,itemId:r.item_id,quantity:r.delta,date:r.date,context:JSON.parse(r.context),note:r.note,revision:r.revision}));

export async function inventoryEntryCorrection(request,env,id,user,h){
 const {entryId,kit,rows,context}=await receipt(env,id);
 if(request.method==='GET'){
  const history=(await env.DB.prepare('SELECT c.*,COALESCE(u.name,c.author_id) author FROM inventory_entry_corrections c LEFT JOIN app_users u ON u.id=c.author_id WHERE entry_id=? ORDER BY created_at DESC,id DESC').bind(entryId).all()).results||[];
  return {entryId,kit,kitName:context.kitName||'',quantity:kit?context.kitQuantity:rows[0].delta,itemId:rows[0].item_id,date:rows[0].date,reference:context.reference||'',note:rows[0].note,condition:context.condition||'',revisions:rows.map(r=>({id:r.id,revision:r.revision})),lines:snapshot(rows),history:history.map(c=>({id:c.id,reason:c.reason,author:c.author,createdAt:c.created_at,before:JSON.parse(c.before),after:JSON.parse(c.after)}))};
 }
 const b=await h.body(request),operationId=h.key(b.id),quantity=h.qty(b.quantity),date=h.inventoryDate(b.date),reference=h.txt(b.reference,'origem / documento',200),note=h.txt(b.note??'','observação',3000,false),reason=h.txt(b.reason,'motivo da correção',1000),itemId=kit?rows[0].item_id:h.key(b.itemId);
 const condition=kit?b.condition:undefined;
 if(kit&&!['new','used','refurbished'].includes(condition))throw new UserError('Informe a condição do kit.');
 if(!Array.isArray(b.revisions)||b.revisions.length!==rows.length||b.revisions.some(r=>!r||!Number.isSafeInteger(r.revision)||r.revision<1))throw new UserError('Atualize a entrada antes de corrigir.',409);
 const payload=JSON.stringify({entryId,quantity,date,reference,note,reason,itemId,condition,revisions:b.revisions});
 const prior=()=>env.DB.prepare('SELECT entry_id,payload FROM inventory_entry_corrections WHERE id=?').bind(operationId).first();
 const retry=await prior();if(retry){if(retry.entry_id===entryId&&retry.payload===payload)return {saved:true,alreadySaved:true};throw new UserError('Identificador de correção já utilizado.',409);}
 if(rows.some(r=>!b.revisions.some(v=>v.id===r.id&&v.revision===r.revision)))throw new UserError('A entrada mudou em outra sessão. Feche e abra novamente a correção.',409);
 const before=snapshot(rows),after=before.map(r=>({...r,itemId:kit?r.itemId:itemId,quantity:kit?h.qty(r.quantity/context.kitQuantity*quantity):quantity,date,note,revision:r.revision+1,context:{...r.context,reference,...(kit?{kitQuantity:quantity,condition}:{})}}));
 if(kit&&(!Number.isSafeInteger(context.kitQuantity)||context.kitQuantity<1||rows.some(r=>r.delta%context.kitQuantity)))throw new UserError('A composição desta entrada precisa ser conferida antes da correção.',409);
 const changes=new Map();for(let i=0;i<before.length;i++){const a=before[i],z=after[i];changes.set(a.itemId,(changes.get(a.itemId)||0)-a.quantity);changes.set(z.itemId,(changes.get(z.itemId)||0)+z.quantity);}
 for(const item of changes.keys()){
  if(!await env.DB.prepare('SELECT id FROM inventory_items WHERE id=?').bind(item).first())throw new UserError('Item de estoque não encontrado.');
  if(await env.DB.prepare("SELECT item_id FROM inventory_import_items WHERE item_id=? AND status='pending'").bind(item).first())throw new UserError('Este item está aguardando conferência de estoque.',409);
 }
 const statements=[env.DB.prepare('INSERT INTO inventory_entry_corrections (id,entry_id,payload,before,after,reason,author_id,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(operationId,entryId,payload,JSON.stringify(before),JSON.stringify(after),reason,user,h.now)];
 for(const r of rows)statements.push(env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_movements WHERE id=? AND revision=?) THEN 1 ELSE json('entry_revision_conflict') END").bind(r.id,r.revision));
 for(const [item,delta]of changes)if(delta)statements.push(env.DB.prepare('UPDATE inventory_items SET balance=balance+? WHERE id=?').bind(delta,item));
 for(const r of after)statements.push(env.DB.prepare('UPDATE inventory_movements SET item_id=?,delta=?,date=?,context=?,note=?,revision=? WHERE id=?').bind(r.itemId,r.quantity,r.date,JSON.stringify(r.context),r.note,r.revision,r.id));
 statements.push(allReservationsGuard(env));
 try{await env.DB.batch(statements);}catch(error){
  const saved=await prior();if(saved?.entry_id===entryId&&saved.payload===payload)return {saved:true,alreadySaved:true};
  if(/inventory_nonnegative|serial_balance|stock_reservation_conflict|malformed JSON/i.test(error.message))throw new UserError('A correção retiraria itens já utilizados ou vinculados a seriais. Confira o saldo disponível antes de reduzir a entrada ou trocar o item.',409);
  if(/malformed JSON|entry_revision_conflict/i.test(error.message))throw new UserError('A entrada mudou em outra sessão. Feche e abra novamente a correção.',409);
  throw error;
 }
 return {saved:true,alreadySaved:false};
}

export async function cancelInventoryEntry(request,env,id,user,h){
 const {entryId,kit,rows}=await receipt(env,id),b=await h.body(request),reason=h.txt(b.reason,'motivo do cancelamento',1000),operation=h.key(b.id);
 if(!Array.isArray(b.revisions)||b.revisions.length!==rows.length||rows.some(r=>!b.revisions.some(v=>v.id===r.id&&v.revision===r.revision)))throw new UserError('A entrada mudou. Atualize as movimentações e tente novamente.',409);
 const before=snapshot(rows),payload=JSON.stringify({action:'cancel',entryId,reason}),statements=[];
 statements.push(env.DB.prepare('INSERT INTO inventory_entry_corrections (id,entry_id,payload,before,after,reason,author_id,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(operation,entryId,payload,JSON.stringify(before),'[]',reason,user,h.now));
 for(const r of rows)statements.push(env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_movements WHERE id=? AND revision=? AND COALESCE(json_extract(context,'$.cancelled'),0)=0) THEN 1 ELSE json('entry_revision_conflict') END").bind(r.id,r.revision));
 for(const r of rows){const context={...JSON.parse(r.context),cancelled:true,cancelReason:reason,cancelledAt:h.now,cancelledBy:user};statements.push(env.DB.prepare('UPDATE inventory_movements SET context=?,revision=revision+1 WHERE id=?').bind(JSON.stringify(context),r.id));statements.push(env.DB.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,?,?,'entry_cancel',?,?,1,?,?)").bind('cancel:'+r.id,r.item_id,-r.delta,h.now.slice(0,10),JSON.stringify({reference:context.reference,originalEntry:r.id,kitId:context.kitId,entryId:'cancel:'+entryId,model:'Estorno de entrada'}),reason,user,h.now));}
 statements.push(allReservationsGuard(env));
 try{await env.DB.batch(statements);}catch(e){if(/inventory_nonnegative|serial_balance|stock_reservation_conflict|malformed JSON/i.test(String(e)))throw new UserError('Não é possível cancelar: o saldo disponível é insuficiente ou está vinculado a seriais. Confira as movimentações antes de continuar.',409);if(/UNIQUE|malformed JSON|entry_revision_conflict/i.test(String(e)))throw new UserError('A entrada já foi cancelada ou mudou. Atualize as movimentações.',409);throw e;}
 return {cancelled:true,kit};
}
