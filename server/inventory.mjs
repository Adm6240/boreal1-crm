import {issueEditCode,approvedInventoryEnv} from './inventory-edit-approval.mjs';
import {deleteInventoryItem} from './inventory-item-deletion.mjs';
import {movementEdit} from './inventory-movement-edit.mjs';
import {editRequestsApi} from './inventory-edit-requests.mjs';
import {defineKit,entryKitParts} from './kit-composition.mjs';
import {stockLocation,itemAtLocation,linesAtLocation} from './inventory-locations.mjs';
import {outboundCorrection} from './inventory-outbound-corrections.mjs';
import {reservedForItem} from './inventory-reservations.mjs';
import {inventoryEntryCorrection,cancelInventoryEntry} from './inventory-entry-corrections.mjs';
import {listInventoryMovements} from './inventory-movements.mjs';
import {UserError,limitedBody} from './email.mjs';
const txt=(v,label,max=200,required=true)=>{if(typeof v!=='string'||v.length>max||required&&!v.trim())throw new UserError('Preencha '+label+' (até '+max+' caracteres).');return v.trim();};
const qty=(v,min=1)=>{if(!Number.isSafeInteger(v)||v<min||v>1000000)throw new UserError('Quantidade inválida. Use um número inteiro de '+min+' a 1.000.000.');return v;};
const key=v=>txt(v,'identificador',80);
const kitSignature=components=>components.map(({itemId,quantity})=>[itemId,quantity]).sort((a,b)=>a[0].localeCompare(b[0])).map(pair=>pair.join(':')).join('|');
export function inventoryDate(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T12:00:00Z'))||new Date(v+'T12:00:00Z').toISOString().slice(0,10)!==v)throw new UserError('Informe uma data válida.');return v;}
async function body(request){try{return JSON.parse(new TextDecoder().decode(await limitedBody(request,65536)));}catch(e){if(e instanceof UserError)throw e;throw new UserError('Dados inválidos.');}}
function role(auth,...roles){if(!['admin',...roles].includes(auth.role))throw new UserError('Seu perfil não permite esta operação.',403);}
export async function validateStockLines(env,lines,location=null){
 if(!Array.isArray(lines)||!lines.length||lines.length>100)throw new UserError('Selecione de 1 a 100 itens de estoque para este envio.');
 const seen=new Set(),result=[];
 for(const line of lines){const itemId=key(line.itemId),quantity=qty(line.quantity);if(seen.has(itemId))throw new UserError('Agrupe as quantidades do mesmo item em uma única linha.');seen.add(itemId);const item=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(itemId).first();if(!item)throw new UserError('Item de estoque não encontrado.');if(location&&(item.location||'Boreal')!==location)throw new UserError('Os itens selecionados devem pertencer ao estoque '+location+' deste pedido.',409);if(await env.DB.prepare("SELECT item_id FROM inventory_import_items WHERE item_id=? AND status='pending'").bind(itemId).first())throw new UserError('Este item está aguardando conferência de estoque.',409);result.push({itemId,quantity,name:item.name,sku:item.sku});}
 return result;
}
export function stockDispatchStatements(env,row,workflow,now){
 const p=JSON.parse(row.payload),context=JSON.stringify({client:p.snapshot.client,model:p.movement,number:row.order_ref||'PED-'+row.id.slice(0,8).toUpperCase(),project:p.snapshot.project,contact:p.snapshot.contact||'',consultant:p.snapshot.consultant});
 return workflow.shipping.stockLines.map(line=>env.DB.prepare(`INSERT INTO inventory_movements (id,item_id,delta,date,kind,order_id,context,note,revision,author_id,created_at) SELECT ?,?,?,?,'dispatch',?,?,?,1,?,? FROM client_orders WHERE id=? AND json_extract(workflow,'$.mutationKey')=?`).bind(crypto.randomUUID(),line.itemId,-line.quantity,workflow.dispatchAt,row.id,context,'',workflow.events.at(-1).by,now,row.id,workflow.mutationKey));
}
export async function inventoryApi(request,env,url,auth,user){
 const path=url.pathname,now=new Date().toISOString();
 const commercialRead=auth.role==='commercial'&&request.method==='GET'&&['/api/inventory','/api/inventory/movements'].includes(path);
 if(!commercialRead)role(auth,'stock','dispatch','coordinator');
 if(path.startsWith('/api/inventory/edit-requests'))return editRequestsApi(request,env,auth,next=>inventoryApi(next,env,new URL(next.url),auth,user));
 if(path==='/api/inventory/edit-codes'&&request.method==='POST')return issueEditCode(request,env,auth);
 const generic=path.match(/^\/api\/inventory\/movements\/([^/]+)\/authorized-edit$/);
 const correction=path.match(/^\/api\/inventory\/(entries|movements)\/([^/]+)(?:\/(cancel|outbound-correction|authorized-edit|authorized-delete))?$/);
 if(correction&&['POST','PATCH'].includes(request.method)){role(auth,'stock');env=await approvedInventoryEnv(request,env,decodeURIComponent(correction[2]),auth);}
 if(generic&&['GET','PATCH'].includes(request.method))return movementEdit(request,env,decodeURIComponent(generic[1]),auth);
 const deletion=path.match(/^\/api\/inventory\/movements\/([^/]+)\/authorized-delete$/);
 if(deletion&&request.method==='POST')return movementEdit(request,env,decodeURIComponent(deletion[1]),auth,{deleting:true});

 const companyMatch=path.match(/^\/api\/inventory\/order-company\/([^/]+)$/);
 if(companyMatch&&request.method==='GET'){const row=await env.DB.prepare("SELECT id FROM inventory_movements WHERE order_id=? ORDER BY id LIMIT 1").bind(decodeURIComponent(companyMatch[1])).first();return {target:row?.id||null};}
 if(companyMatch&&request.method==='POST'){
  const selected=await request.clone().json().catch(()=>({}));const target=await env.DB.prepare('SELECT id FROM inventory_movements WHERE order_id=? AND id=?').bind(decodeURIComponent(companyMatch[1]),selected.movementId||'').first();const recorded=await env.DB.prepare('SELECT id FROM inventory_movements WHERE order_id=? LIMIT 1').bind(decodeURIComponent(companyMatch[1])).first();if(recorded){if(!target)throw new UserError('Abra a alteração a partir da movimentação de estoque.',409);env=await approvedInventoryEnv(request,env,target.id,auth);}
  role(auth,'stock');const id=decodeURIComponent(companyMatch[1]),b=await body(request);if(!['Boreal','Aurora','Boreal Filial ES'].includes(b.company)||!Number.isSafeInteger(b.revision))throw new UserError('Confira a empresa e atualize o pedido.');
  const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(id).first();if(!row)throw new UserError('Pedido não encontrado.',404);if(row.revision!==b.revision)throw new UserError('O pedido mudou. Atualize as movimentações.',409);const wf=JSON.parse(row.workflow||'{}'),old=wf.company||'Boreal';if(old===b.company)return {saved:true};if(wf.stockReservation)throw new UserError('A empresa não pode ser alterada enquanto houver itens reservados. Cancele e refaça o pedido para corrigir a empresa.',409);wf.company=b.company;wf.events=[...(wf.events||[]),{action:'company_label',label:'Empresa identificada: '+b.company,status:row.status,at:now,by:user}];const result=await env.DB.prepare('UPDATE client_orders SET workflow=?,revision=revision+1,updated_by=?,updated_at=? WHERE id=? AND revision=? RETURNING id').bind(JSON.stringify(wf),user,now,id,b.revision).first();if(!result)throw new UserError('O pedido mudou. Atualize as movimentações.',409);return {saved:true};
 }
 if(path==='/api/inventory/reset'&&request.method==='POST'){
  role(auth);const data=await body(request);
  if(data.confirmation!=='ZERAR ESTOQUE')throw new UserError('Confirme a limpeza digitando ZERAR ESTOQUE.');
  const marker='inventory_reset_2026_10_20_completed',prior=await env.DB.prepare('SELECT id FROM security_events WHERE action=? LIMIT 1').bind(marker).first();
  if(prior)return {reset:true,alreadyReset:true};
  const orders=await env.DB.prepare('SELECT COUNT(*) AS n FROM client_orders').first();
  if(Number(orders?.n))throw new UserError('Existem pedidos ativos. Zere os pedidos antes de limpar o cadastro de estoque.',409);
  const counts=await env.DB.prepare(`SELECT
   (SELECT COUNT(*) FROM inventory_items) AS items,
   (SELECT COUNT(*) FROM inventory_kits) AS kits,
   (SELECT COUNT(*) FROM inventory_movements) AS movements,
   (SELECT COUNT(*) FROM inventory_serial_units) AS serialUnits,
   (SELECT COUNT(*) FROM inventory_import_trash) AS removedImports`).first();
  await env.DB.batch([
   env.DB.prepare("SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM security_events WHERE action=?) THEN 1 ELSE json('inventory_reset_conflict') END").bind(marker),
   env.DB.prepare('DELETE FROM inventory_serial_events'),
   env.DB.prepare('DELETE FROM inventory_serial_shortages'),
   env.DB.prepare('DELETE FROM inventory_serial_units'),
   env.DB.prepare('DELETE FROM inventory_serial_receipts'),
   env.DB.prepare('DELETE FROM inventory_movement_notes'),
   env.DB.prepare('DELETE FROM inventory_import_trash_rows'),
   env.DB.prepare('DELETE FROM inventory_import_trash'),
   env.DB.prepare('DELETE FROM inventory_import_drafts'),
   env.DB.prepare('DELETE FROM inventory_import_lines'),
   env.DB.prepare('DELETE FROM inventory_import_items'),
   env.DB.prepare('DELETE FROM inventory_import_batches'),
   env.DB.prepare('DELETE FROM inventory_movements'),
   env.DB.prepare('DELETE FROM inventory_kits'),
   env.DB.prepare('DELETE FROM inventory_items'),
   env.DB.prepare('INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,?,?,?)').bind(user,marker,JSON.stringify(counts).slice(0,200),now)
  ]);
  return {reset:true,alreadyReset:false,removed:counts};
 }
 if(path==='/api/inventory'&&request.method==='GET'){
  const items=(await env.DB.prepare(`SELECT i.id,i.sku,i.name,i.manufacturer,i.kind,i.location,i.balance AS physicalBalance,${reservedForItem} AS reserved,i.balance-${reservedForItem} AS balance,i.minimum,i.created_at,c.status AS verificationStatus,c.source_balance AS sourceBalance,c.history_net AS historyNet,c.reason AS verificationReason,COALESCE(json_extract(c.payload,'$.condition'),i.condition) AS condition,json_extract(c.payload,'$.variant') AS variant FROM inventory_items i LEFT JOIN inventory_import_items c ON c.item_id=i.id ORDER BY i.name,i.manufacturer,i.sku`).all()).results||[];
  const kits=(await env.DB.prepare('SELECT * FROM inventory_kits ORDER BY name').all()).results||[];
  const serialSummary=await env.DB.prepare("SELECT SUM(CASE WHEN kind='equipment' THEN 1 ELSE 0 END) AS equipment,SUM(CASE WHEN kind='battery' AND parent_id IS NULL THEN 1 ELSE 0 END) AS batteries,SUM(CASE WHEN kind='charger' AND parent_id IS NULL THEN 1 ELSE 0 END) AS chargers,SUM(CASE WHEN kind='equipment' AND EXISTS(SELECT 1 FROM inventory_serial_units b WHERE b.parent_id=u.id AND b.kind=CASE WHEN json_extract(u.payload,'$.baseItemId') IS NOT NULL THEN 'base' ELSE 'battery' END AND b.status='available') AND EXISTS(SELECT 1 FROM inventory_serial_units c WHERE c.parent_id=u.id AND c.kind='charger' AND c.status='available') THEN 1 ELSE 0 END) AS complete FROM inventory_serial_units u WHERE status='available'").first();
  const legacyOrders=await env.DB.prepare("SELECT COUNT(*) n FROM client_orders WHERE status IN ('maintenance','maintenance_in_progress','accounting','dispatch_pending','dispatch_preparing') AND json_extract(workflow,'$.stockReservation') IS NULL").first();
  return {items,serialSummary,unreservedOrders:legacyOrders?.n||0,kits:kits.map(k=>({...k,components:JSON.parse(k.components).map(c=>{const item=items.find(i=>i.id===c.itemId);return item?{...c,name:item.name,sku:item.sku}:c;})}))};
 }
 if(/^\/api\/inventory\/movements\/[^/]+\/outbound-correction$/.test(path)&&['GET','POST'].includes(request.method)){role(auth,'stock');return outboundCorrection(request,env,decodeURIComponent(path.split('/').at(-2)),user);}
 if(/^\/api\/inventory\/entries\/[^/]+\/cancel$/.test(path)&&request.method==='POST'){role(auth,'stock');return cancelInventoryEntry(request,env,decodeURIComponent(path.split('/').at(-2)),user,{body,txt,key,now});}
 if(/^\/api\/inventory\/entries\/[^/]+$/.test(path)&&['GET','PATCH'].includes(request.method)){if(request.method==='PATCH')role(auth,'stock');return inventoryEntryCorrection(request,env,decodeURIComponent(path.split('/').at(-1)),user,{body,txt,qty,key,inventoryDate,now});}
 if(path==='/api/inventory/movements'&&request.method==='GET')return listInventoryMovements(env,url,inventoryDate);
 const itemMatch=path.match(/^\/api\/inventory\/items\/([^/]+)$/);
 if(itemMatch&&request.method==='DELETE'){
  role(auth,'stock');return deleteInventoryItem(env,key(decodeURIComponent(itemMatch[1])),await body(request),user);
 }
 if(itemMatch&&request.method==='PATCH'){
  role(auth,'stock');const id=key(decodeURIComponent(itemMatch[1])),b=await body(request),sku=txt(b.sku,'código do item',80).toUpperCase(),name=txt(b.name,'nome do item'),manufacturer=txt(b.manufacturer??'','fabricante',100,false),minimum=qty(b.minimum,0);
  const current=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(id).first();if(!current)throw new UserError('Item não encontrado.',404);
  const kind=b.kind??current.kind;if(!['equipment','accessory'].includes(kind))throw new UserError('Selecione Equipamento ou Acessório.');
  if(kind!==current.kind&&await env.DB.prepare("SELECT id FROM inventory_serial_units WHERE item_id=? AND status<>'voided' AND CASE WHEN kind='equipment' THEN 'equipment' ELSE 'accessory' END<>? LIMIT 1").bind(id,kind).first())throw new UserError('O item possui seriais incompatíveis com o novo tipo. Confira a classificação dos seriais antes de alterar.',409);
  const original=b.original;if(!original||['sku','name','manufacturer','minimum',...(b.kind!==undefined?['kind']:[])].some(field=>original[field]!==current[field]))throw new UserError('Este cadastro foi alterado. Atualize a página e tente novamente.',409);
  if(await env.DB.prepare('SELECT id FROM inventory_items WHERE upper(sku)=? AND location=? AND id<>?').bind(sku,current.location,id).first())throw new UserError('Já existe outro item com este código / SKU.',409);
  const result=await env.DB.prepare("UPDATE inventory_items SET sku=?,name=?,manufacturer=?,minimum=?,kind=? WHERE id=? AND sku=? AND name=? AND manufacturer=? AND minimum=? AND kind=? AND (?=kind OR NOT EXISTS(SELECT 1 FROM inventory_serial_units WHERE item_id=? AND status<>'voided' AND CASE WHEN kind='equipment' THEN 'equipment' ELSE 'accessory' END<>?)) RETURNING id").bind(sku,name,manufacturer,minimum,kind,id,current.sku,current.name,current.manufacturer,current.minimum,current.kind,kind,id,kind).first();
  if(!result)throw new UserError('Este cadastro foi alterado. Atualize a página e tente novamente.',409);return {updated:true};
 }
 if(request.method==='POST'&&path==='/api/inventory/items'){
  role(auth,'stock');const b=await body(request),id=key(b.id),sku=txt(b.sku,'código do item',80).toUpperCase(),name=txt(b.name,'nome do item'),manufacturer=txt(b.manufacturer??'','fabricante',100,false),minimum=qty(b.minimum,0);
  if(!['equipment','accessory'].includes(b.kind))throw new UserError('Selecione equipamento ou acessório.');
  const location=stockLocation(b.location);const condition=b.condition||'unknown';if(!['new','used','refurbished','unknown'].includes(condition))throw new UserError('Condição de estoque inválida.');
  const existing=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(id).first();if(existing){if(existing.sku===sku&&existing.name===name&&existing.manufacturer===manufacturer&&existing.location===location)return {item:existing};throw new UserError('Identificador já utilizado.',409);}
  await env.DB.prepare('INSERT INTO inventory_items (id,sku,name,manufacturer,kind,balance,minimum,created_at,condition,location) VALUES (?,?,?,?,?,0,?,?,?,?)').bind(id,sku,name,manufacturer,b.kind,minimum,now,condition,location).run();return {created:true};
 }
 if(request.method==='POST'&&path==='/api/inventory/kits'){
  role(auth,'stock');const b=await body(request),id=key(b.id),name=txt(b.name,'nome do kit'),components=await defineKit(env,await validateStockLines(env,b.components),b.components);
  const duplicate=((await env.DB.prepare('SELECT id,name,components FROM inventory_kits').all()).results||[]).find(kit=>kitSignature(JSON.parse(kit.components))===kitSignature(components));
  if(duplicate)throw new UserError('Já existe um kit com esta mesma composição: '+duplicate.name+'. Edite o cadastro existente.',409);
  await env.DB.prepare('INSERT INTO inventory_kits (id,name,components,created_at) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(id,name,JSON.stringify(components),now).run();return {created:true};
 }
 const kitMatch=path.match(/^\/api\/inventory\/kits\/([^/]+)$/);
 if(kitMatch&&request.method==='PATCH'){
  role(auth,'stock');const id=key(decodeURIComponent(kitMatch[1])),b=await body(request),name=txt(b.name,'nome do kit'),components=await defineKit(env,await validateStockLines(env,b.components),b.components);
  const kits=(await env.DB.prepare('SELECT id,name,components FROM inventory_kits').all()).results||[],duplicate=kits.find(kit=>kit.id!==id&&kitSignature(JSON.parse(kit.components))===kitSignature(components));
  if(duplicate)throw new UserError('Esta composição já pertence ao kit '+duplicate.name+'. Exclua o cadastro duplicado ou edite o outro kit.',409);
  const updated=await env.DB.prepare('UPDATE inventory_kits SET name=?,components=? WHERE id=? RETURNING id').bind(name,JSON.stringify(components),id).first();if(!updated)throw new UserError('Kit não encontrado.',404);return {updated:true};
 }
 if(kitMatch&&request.method==='DELETE'){
  role(auth,'stock');const id=key(decodeURIComponent(kitMatch[1])),deleted=await env.DB.prepare('DELETE FROM inventory_kits WHERE id=? RETURNING id').bind(id).first();if(!deleted)throw new UserError('Kit não encontrado.',404);return {deleted:true};
 }
 if(request.method==='POST'&&path==='/api/inventory/entries'){
  role(auth,'stock');const b=await body(request),id=key(b.id),itemId=await itemAtLocation(env,key(b.itemId),b.location),quantity=qty(b.quantity),date=inventoryDate(b.date),reference=txt(b.reference,'origem / documento',200),note=txt(b.note??'','observação',3000,false);
  if(!await env.DB.prepare('SELECT id FROM inventory_items WHERE id=?').bind(itemId).first())throw new UserError('Item de estoque não encontrado.');
  if(await env.DB.prepare("SELECT item_id FROM inventory_import_items WHERE item_id=? AND status='pending'").bind(itemId).first())throw new UserError('Este item está aguardando conferência. Resolva a pendência antes de registrar entradas.',409);
  const context=JSON.stringify({reference});
  const prior=await env.DB.prepare('SELECT * FROM inventory_movements WHERE id=?').bind(id).first();if(prior){if(prior.item_id!==itemId||prior.delta!==quantity||prior.date!==date||prior.context!==context)throw new UserError('Identificador de entrada já utilizado.',409);return {created:false};}
  await env.DB.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,?,?,'entry',?,?,1,?,?) ON CONFLICT(id) DO NOTHING").bind(id,itemId,quantity,date,context,note,user,now).run();return {created:true};
 }
 if(request.method==='POST'&&path==='/api/inventory/kit-entries'){
  role(auth,'stock');const b=await body(request),id=key(b.id),kitId=key(b.kitId),kitQuantity=qty(b.quantity),date=inventoryDate(b.date),reference=txt(b.reference,'origem / documento',200),note=txt(b.note??'','observação',3000,false),condition=b.condition;
  const location=stockLocation(b.location),existingEntry=await env.DB.prepare("SELECT i.location FROM inventory_movements m JOIN inventory_items i ON i.id=m.item_id WHERE json_extract(m.context,'$.entryId')=? LIMIT 1").bind(id).first();
  if(existingEntry&&existingEntry.location!==location)throw new UserError('Esta entrada já foi registrada em outra unidade.',409);
  if(!['new','used','refurbished'].includes(condition))throw new UserError('Informe se o kit recebido é novo, usado ou recondicionado.');
  const kit=await env.DB.prepare('SELECT * FROM inventory_kits WHERE id=?').bind(kitId).first();if(!kit)throw new UserError('Kit não encontrado.',404);
  const components=await validateStockLines(env,await linesAtLocation(env,await entryKitParts(env,JSON.parse(kit.components)),b.location)),lines=components.map(component=>({...component,quantity:qty(component.quantity*kitQuantity)}));
  const context=JSON.stringify({reference,model:'Entrada por kit · '+kit.name,kitId,kitName:kit.name,kitQuantity,condition,entryId:id}),statements=[];
  for(const line of lines){const movementId=id+':'+line.itemId,prior=await env.DB.prepare('SELECT * FROM inventory_movements WHERE id=?').bind(movementId).first();if(prior){if(prior.item_id!==line.itemId||prior.delta!==line.quantity||prior.date!==date||prior.context!==context)throw new UserError('Identificador de entrada por kit já utilizado.',409);continue;}statements.push(env.DB.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,?,?,'entry',?,?,1,?,?)").bind(movementId,line.itemId,line.quantity,date,context,note,user,now));}
  if(statements.length)await env.DB.batch(statements);return {created:!!statements.length,components:lines.map(line=>({itemId:line.itemId,name:line.name,quantity:line.quantity}))};
 }
 const match=path.match(/^\/api\/inventory\/movements\/([^/]+)$/);
 if(match&&request.method==='PATCH'){
  role(auth,'stock');const b=await body(request),note=txt(b.note??'','observação',3000,false);if(!Number.isSafeInteger(b.revision)||b.revision<1)throw new UserError('Atualize as movimentações.');
  const id=decodeURIComponent(match[1]),live=await env.DB.prepare('SELECT id FROM inventory_movements WHERE id=?').bind(id).first();let result;
  if(live)result=await env.DB.prepare('UPDATE inventory_movements SET note=?,revision=revision+1 WHERE id=? AND revision=? RETURNING note,revision').bind(note,id,b.revision).first();
  else{
   const historical=await env.DB.prepare("SELECT id FROM inventory_import_lines WHERE id=? AND status='accepted' AND item_id IS NOT NULL").bind(id).first();if(!historical)throw new UserError('Movimentação não encontrada.',404);
   const prior=await env.DB.prepare('SELECT revision FROM inventory_movement_notes WHERE movement_id=?').bind(id).first();
   if(prior)result=await env.DB.prepare('UPDATE inventory_movement_notes SET note=?,revision=revision+1,updated_by=?,updated_at=? WHERE movement_id=? AND revision=? RETURNING note,revision').bind(note,user,now,id,b.revision).first();
   else if(b.revision===1)result=await env.DB.prepare('INSERT INTO inventory_movement_notes (movement_id,note,revision,updated_by,updated_at) VALUES (?,?,2,?,?) ON CONFLICT(movement_id) DO NOTHING RETURNING note,revision').bind(id,note,user,now).first();
  }
  if(!result)throw new UserError('A observação mudou em outra sessão. Atualize a lista antes de salvar.',409);return {saved:true,...result};
 }
 throw new UserError('Operação de estoque não encontrada.',404);
}
