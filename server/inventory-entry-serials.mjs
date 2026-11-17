import {UserError} from './email.mjs';
export const entryUnitLink="(u.receipt_id||':'||u.item_id=? OR json_extract(u.payload,'$.lateIdentification.sourceMovementId')=?)";
const key=v=>v.normalize('NFKC').replace(/\s+/g,'').toUpperCase();
const fail=message=>{throw new UserError(message,409);};
export function entrySerialKind(item){
 const name=(item.name+' '+item.sku).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 return item.kind==='equipment'?'equipment':/base|berco|dock/.test(name)?'base':/bateria|battery/.test(name)?'battery':/carregador|charger|fonte/.test(name)?'charger':null;
}
export async function entrySerialInfo(env,row){
 const item=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(row.item_id).first();
 const kinds=(await env.DB.prepare('SELECT DISTINCT kind FROM inventory_serial_units WHERE item_id=?').bind(row.item_id).all()).results||[];
 const kind=kinds.length===1?kinds[0].kind:entrySerialKind(item);
 const identified=(await env.DB.prepare(`SELECT COUNT(*) n FROM inventory_serial_units u WHERE u.item_id=? AND u.status<>'voided' AND ${entryUnitLink}`).bind(row.item_id,row.id,row.id).first()).n;
 return {item,kind,identified,missing:Math.max(0,row.delta-identified)};
}
export async function entryIdentificationPlan(env,row,serials,{operationId,actor,now,date,reference}){
 if(row.kind!=='entry'||row.order_id)fail('A inclusão de seriais está disponível nas entradas de mercadoria.');
 const {item,kind,identified}=await entrySerialInfo(env,row);if(!kind)fail('Este item não possui tipo de serial configurado.');
 if(await env.DB.prepare("SELECT item_id FROM inventory_import_items WHERE item_id=? AND status='pending'").bind(row.item_id).first())fail('Este item está aguardando conferência de estoque.');
 if(serials.some(s=>s.length>100||/[\x00-\x1f]/.test(s)||/^[+-]?\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(s)))throw new UserError('Informe os seriais completos como texto, sem notação científica.');
 if(serials.length>row.delta-identified)fail('Há mais seriais do que unidades sem identificação nesta entrada.');
 const duplicate=await env.DB.prepare("SELECT serial FROM inventory_serial_units WHERE kind=? AND serial_key IN (SELECT value FROM json_each(?)) AND status<>'voided' LIMIT 1").bind(kind,JSON.stringify(serials.map(key))).first();if(duplicate)fail('Serial já cadastrado: '+duplicate.serial+'. Informe somente os seriais ainda não registrados.');
 const receiptId='ec-'+operationId,identification={method:'entry_correction',operationId,sourceMovementId:row.id,sourceDate:date,sourceReference:reference,at:now},units=serials.map((serial,i)=>({id:receiptId+':'+i,serial:serial.trim(),key:key(serial),payload:JSON.stringify({lateIdentification:identification,condition:item.condition,location:item.location})}));
 const statements=[env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_items WHERE id=? AND kind=?) THEN 1 ELSE json('serial_item_changed') END").bind(item.id,item.kind),
  env.DB.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_movements m WHERE m.id=? AND m.revision=? AND m.delta-(SELECT COUNT(*) FROM inventory_serial_units u WHERE u.item_id=m.item_id AND u.status<>'voided' AND ${entryUnitLink})>=?) THEN 1 ELSE json('serial_entry_capacity') END`).bind(row.id,row.revision,row.id,row.id,serials.length),
  env.DB.prepare('INSERT INTO inventory_serial_receipts (id,filename,date,mode,payload,author_id,created_at) VALUES (?,?,?,?,?,?,?)').bind(receiptId,'Complemento de seriais · '+(reference||row.id),date,'identify',JSON.stringify({mapping:{[kind]:item.id},identification}),actor,now),
  env.DB.prepare("INSERT INTO inventory_serial_units (id,item_id,kind,serial,serial_key,receipt_id,payload,created_at) SELECT json_extract(value,'$.id'),?,?,json_extract(value,'$.serial'),json_extract(value,'$.key'),?,json_extract(value,'$.payload'),? FROM json_each(?)").bind(item.id,kind,receiptId,now,JSON.stringify(units)),
  env.DB.prepare("INSERT INTO inventory_serial_events (id,unit_id,action,payload,author_id,created_at) SELECT ?||json_extract(value,'$.id'),json_extract(value,'$.id'),'identify',json_extract(value,'$.payload'),?,? FROM json_each(?)").bind('identify:',actor,now,JSON.stringify(units))];
 return {statements,kind};
}
