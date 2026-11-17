import {UserError,limitedBody} from './email.mjs';
import {allReservationsGuard} from './inventory-reservations.mjs';
import {entryIdentificationPlan,entrySerialInfo,entryUnitLink} from './inventory-entry-serials.mjs';
const norm=v=>String(v||'').normalize('NFKC').replace(/\s+/g,'').toUpperCase();
const text=(v,max=200)=>{if(typeof v!=='string'||v.length>max)throw new UserError('Confira os campos da correção.');return v.trim();};
export async function movementEdit(request,env,id,actor,{deleting=false}={}){
 const row=await env.DB.prepare('SELECT * FROM inventory_movements WHERE id=?').bind(id).first();
 if(!row||!['entry','dispatch'].includes(row.kind))throw new UserError('Esta opção corrige entradas e saídas efetivas do estoque.',409);
 const context=JSON.parse(row.context);if(context.cancelled||context.deleted&&request.method!=='GET')throw new UserError('A entrada já foi cancelada ou excluída.',409);
 if(deleting&&row.kind!=='entry')throw new UserError('Somente entradas podem ser excluídas por esta opção.',409);
 const receipt=await env.DB.prepare('SELECT id FROM inventory_serial_receipts WHERE id||\':\'||?=?').bind(row.item_id,row.id).first();
 const tracked=await env.DB.prepare('SELECT * FROM inventory_serial_units WHERE item_id=? LIMIT 1').bind(row.item_id).first();
 if(request.method==='GET'){
  const units=tracked?(await env.DB.prepare("SELECT id,serial,status,receipt_id,order_id,parent_id FROM inventory_serial_units WHERE item_id=? AND ((receipt_id=? AND status='available') OR (order_id=? AND status='dispatched') OR (status='available' AND parent_id IS NULL)) ORDER BY serial LIMIT 2000").bind(row.item_id,receipt?.id||'',row.order_id||'').all()).results:[];
  const history=(await env.DB.prepare('SELECT c.*,COALESCE(u.name,c.author_id) author,COALESCE(a.name,e.created_by) approver FROM inventory_movement_corrections c LEFT JOIN app_users u ON u.id=c.author_id LEFT JOIN inventory_edit_codes e ON e.id=c.approval_id LEFT JOIN app_users a ON a.id=e.created_by WHERE c.movement_id=? ORDER BY c.created_at DESC').bind(id).all()).results;
  const serialEntry=row.kind==='entry'?await entrySerialInfo(env,row):null;
  const entryUnits=serialEntry?(await env.DB.prepare(`SELECT id,serial,status,receipt_id,order_id,parent_id FROM inventory_serial_units u WHERE u.item_id=? AND u.status<>'voided' AND ${entryUnitLink} ORDER BY serial LIMIT 2000`).bind(row.item_id,row.id,row.id).all()).results:[];
  return {movement:row,context,tracked:!!tracked,units,history,serialEntry:serialEntry?{kind:serialEntry.kind,identified:serialEntry.identified,missing:serialEntry.missing,units:entryUnits}:null};
 }
 const b=JSON.parse(new TextDecoder().decode(await limitedBody(request,65536)));
 if(typeof b.id!=='string'||!/^[a-f0-9-]{36}$/i.test(b.id)||!Number.isSafeInteger(b.quantity)||b.quantity<0||b.quantity>1000000||b.confirmed!==true)throw new UserError('Confira a quantidade e confirme a correção física.');
 if(!deleting&&b.quantity===0)throw new UserError('Para retirar toda a entrada, use Excluir entrada. Informe uma quantidade maior que zero para corrigir.');
 const reason=text(b.reason,1000);if(!reason)throw new UserError('Informe o motivo da correção.');
 const after={quantity:b.quantity,date:text(b.date,10),note:text(b.note,3000),context:{...context}};
 if(b.serialMode!==undefined&&!['quantity','identify'].includes(b.serialMode))throw new UserError('Confira a opção de seriais.');
 if(Array.isArray(b.serials)&&b.serials.length)Object.assign(after,{serials:b.serials,serialMode:b.serialMode||'quantity'});
 if(deleting){if(b.quantity!==0)throw new UserError('A exclusão deve estornar toda a quantidade desta entrada.');Object.assign(after.context,{deleted:true,deletedQuantity:row.delta,deletedAt:new Date().toISOString(),deletionReason:reason,deletionRequestId:b.authorizationRequestId||null});}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(after.date)||!Number.isFinite(Date.parse(after.date+'T12:00:00Z'))||new Date(after.date+'T12:00:00Z').toISOString().slice(0,10)!==after.date)throw new UserError('Informe uma data válida.');
 for(const field of ['reference','client','model','number','project','contact','consultant'])if(b.context?.[field]!==undefined)after.context[field]=text(b.context[field]);
 const prior=await env.DB.prepare('SELECT * FROM inventory_movement_corrections WHERE id=?').bind(b.id).first();
 if(prior){if(prior.movement_id===id&&prior.after===JSON.stringify(after)&&prior.reason===reason)return {saved:true,alreadySaved:true};throw new UserError('Identificador da correção já utilizado.',409);}
 if(b.revision!==row.revision)throw new UserError('A movimentação mudou. Reabra a correção.',409);
 const delta=(row.kind==='entry'?1:-1)*b.quantity,difference=delta-row.delta,now=new Date().toISOString(),statements=[],serialStatements=[];
 const serials=Array.isArray(b.serials)?b.serials:[];
 if(serials.length>1000||serials.some(s=>typeof s!=='string'||!norm(s)||s.length>120)||new Set(serials.map(norm)).size!==serials.length)throw new UserError('Confira os seriais, sem repetições.');
 if(b.serialMode==='identify'&&serials.length){
  if(deleting||row.kind!=='entry'||difference)throw new UserError('Para complementar os seriais, mantenha a quantidade original da entrada.');
  const plan=await entryIdentificationPlan(env,row,serials,{operationId:b.id,actor:actor.id,now,date:after.date,reference:after.context.reference||''});serialStatements.push(...plan.statements);
 }else if(tracked&&difference){
  if(serials.length!==Math.abs(difference)||serials.length>1000)throw new UserError('Informe exatamente um serial para cada unidade acrescentada ou retirada (até 1.000 por correção).');
  for(const serial of serials){
   let unit=await env.DB.prepare("SELECT * FROM inventory_serial_units WHERE item_id=? AND serial_key=? ORDER BY CASE WHEN status <> 'voided' THEN 0 WHEN receipt_id=? THEN 1 ELSE 2 END LIMIT 1").bind(row.item_id,norm(serial),receipt?.id||'').first();
   if(row.kind==='entry'&&difference>0){
    if(!receipt)throw new UserError('Registre os novos seriais pela entrada de mercadoria com seriais.',409);
    if(unit){if(unit.status!=='voided'||unit.receipt_id!==receipt.id)throw new UserError('Este serial já está cadastrado: '+serial,409);serialStatements.push(env.DB.prepare("UPDATE inventory_serial_units SET status='available',revision=revision+1 WHERE id=?").bind(unit.id));}
    else{const unitId=crypto.randomUUID();serialStatements.push(env.DB.prepare("INSERT INTO inventory_serial_units (id,item_id,kind,serial,serial_key,status,receipt_id,payload,created_at) VALUES (?,?,?,?,?,'available',?,'{}',?)").bind(unitId,row.item_id,tracked.kind,serial.trim(),norm(serial),receipt.id,now));unit={id:unitId};}
   }else{
    const expected=difference<0?'available':'dispatched';
    if(!unit||unit.status!==expected||row.kind==='entry'&&!(unit.receipt_id===receipt?.id||JSON.parse(unit.payload||'{}').lateIdentification?.sourceMovementId===row.id)||row.kind==='dispatch'&&difference>0&&unit.order_id!==row.order_id)throw new UserError('O serial não está disponível para esta correção: '+serial,409);
    if(difference<0&&await env.DB.prepare("SELECT o.id FROM client_orders o,json_each(o.workflow,'$.shipping.serialStock.unitIds') j WHERE j.value=? AND o.id<>? AND o.status NOT IN ('completed','cancelled','dispatched') LIMIT 1").bind(unit.id,row.order_id||'').first())throw new UserError('O serial está separado para outro pedido.',409);
    if(difference<0&&unit.parent_id)throw new UserError('O serial está vinculado a outro componente do kit. Confira e corrija primeiro a composição física.',409);
    const status=row.kind==='entry'?'voided':difference>0?'available':'dispatched';
    const change=env.DB.prepare('UPDATE inventory_serial_units SET status=?,order_id=?,revision=revision+1 WHERE id=?').bind(status,status==='dispatched'?row.order_id:null,unit.id);
    (difference<0?statements:serialStatements).push(env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_serial_units WHERE id=? AND revision=? AND status=?) THEN 1 ELSE json('serial_changed') END").bind(unit.id,unit.revision,expected),change);
    if(row.kind==='entry'){const children=(await env.DB.prepare("SELECT id,revision FROM inventory_serial_units WHERE parent_id=? AND status='available'").bind(unit.id).all()).results;for(const child of children){statements.push(env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_serial_units WHERE id=? AND revision=? AND parent_id=? AND status='available') THEN 1 ELSE json('serial_changed') END").bind(child.id,child.revision,unit.id),env.DB.prepare("INSERT INTO inventory_serial_events (id,unit_id,action,payload,author_id,created_at) VALUES (?,?,'authorized_detach',?,?,?)").bind(crypto.randomUUID(),child.id,JSON.stringify({previousParent:unit.id,correctionId:b.id,reason}),actor.id,now));}statements.push(env.DB.prepare("UPDATE inventory_serial_units SET parent_id=NULL,revision=revision+1 WHERE parent_id=? AND status='available'").bind(unit.id));}
   }
   serialStatements.push(env.DB.prepare('INSERT INTO inventory_serial_events (id,unit_id,action,order_id,payload,author_id,created_at) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),unit.id,'authorized_correction',row.order_id,JSON.stringify({movementId:id,operationId:b.id,difference,reason}),actor.authId||actor.id,now));
  }
 }else if(serials.length)throw new UserError('Seriais só devem ser informados quando a quantidade de um item controlado mudar.');
 statements.unshift(env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_movements WHERE id=? AND revision=?) THEN 1 ELSE json('movement_changed') END").bind(id,row.revision));
 if(difference&&!deleting)statements.push(env.DB.prepare('UPDATE inventory_items SET balance=balance+? WHERE id=?').bind(difference,row.item_id));
 statements.push(...serialStatements,env.DB.prepare('UPDATE inventory_movements SET delta=?,date=?,context=?,note=?,revision=revision+1 WHERE id=?').bind(deleting?row.delta:delta,after.date,JSON.stringify(after.context),after.note,id));
 if(deleting)statements.push(env.DB.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,?,?,'entry_cancel',?,?,1,?,?)").bind('delete:'+id,row.item_id,-row.delta,now.slice(0,10),JSON.stringify({originalEntry:id,reference:context.reference,model:'Exclusão de entrada',deleted:true,deletionRequestId:b.authorizationRequestId}),reason,actor.id,now));
 statements.push(env.DB.prepare('INSERT INTO inventory_movement_corrections (id,movement_id,before,after,reason,author_id,approval_id,created_at) VALUES (?,?,?,?,?,?,?,?)').bind(b.id,id,JSON.stringify(row),JSON.stringify(after),reason,actor.id,env.approvalId,now));
 if(row.order_id)statements.push(env.DB.prepare("UPDATE client_orders SET workflow=json_insert(workflow,'$.events[#]',json(?)),revision=revision+1,updated_by=?,updated_at=? WHERE id=?").bind(JSON.stringify({action:'authorized_stock_correction',label:'Correção autorizada de movimentação: '+reason,at:now,by:actor.id,movementId:id,correctionId:b.id}),actor.id,now,row.order_id));
 statements.push(allReservationsGuard(env));
 try{await env.DB.batch(statements);}catch(error){if(/serial|inventory_nonnegative|stock_reservation|movement_changed|malformed JSON|UNIQUE/.test(String(error)))throw new UserError('Saldo, reserva ou seriais incompatíveis com a correção. Nenhuma alteração foi aplicada; confira os dados.',409);throw error;}
 return {saved:true};
}
