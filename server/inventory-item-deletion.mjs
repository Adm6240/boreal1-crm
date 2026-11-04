import {UserError} from './email.mjs';

// Reused in the read and the DELETE: a concurrent entry/reservation must never
// turn a previously unused catalog record into an item that can be removed.
const blockers = [
 ['i.balance != 0', 'O item possui saldo em estoque.'],
 ["EXISTS(SELECT 1 FROM inventory_movements m WHERE m.item_id=i.id)", 'O item possui histórico de movimentações.'],
 ["EXISTS(SELECT 1 FROM inventory_kits k,json_each(k.components) j WHERE json_extract(j.value,'$.itemId')=i.id)", 'O item faz parte de um kit. Edite a composição do kit antes de excluir o cadastro.'],
 ["EXISTS(SELECT 1 FROM client_orders o,json_tree(o.workflow) j WHERE j.atom=i.id) OR EXISTS(SELECT 1 FROM client_orders o,json_tree(o.payload) j WHERE j.atom=i.id)", 'O item está vinculado a um pedido ou reserva.'],
 ["EXISTS(SELECT 1 FROM inventory_serial_units u WHERE u.item_id=i.id) OR EXISTS(SELECT 1 FROM inventory_serial_units u,json_tree(u.payload) j WHERE j.atom=i.id) OR EXISTS(SELECT 1 FROM inventory_serial_receipts r,json_tree(r.payload) j WHERE j.atom=i.id) OR EXISTS(SELECT 1 FROM inventory_serial_events e,json_tree(e.payload) j WHERE j.atom=i.id)", 'O item possui vínculos com seriais ou entradas de seriais.'],
 ["EXISTS(SELECT 1 FROM inventory_import_items x WHERE x.item_id=i.id) OR EXISTS(SELECT 1 FROM inventory_import_lines x WHERE x.item_id=i.id)", 'O item possui vínculos com uma importação de estoque.'],
 ["EXISTS(SELECT 1 FROM rental_contracts c,json_tree(c.payload) j WHERE j.key=i.id OR j.atom=i.id)", 'O item está vinculado a um contrato.'],
 ["EXISTS(SELECT 1 FROM inventory_edit_requests r,json_tree(r.payload) j WHERE j.atom=i.id)", 'O item está vinculado a uma solicitação de alteração de estoque.'],
];
const reasonSql='CASE '+blockers.map(([condition,message])=>`WHEN (${condition}) THEN '${message}'`).join(' ')+' ELSE NULL END';
const fields=['sku','name','manufacturer','minimum','kind','condition','location','created_at'];

export async function deleteInventoryItem(env,id,b,user){
 if(b.confirmed!==true)throw new UserError('Confirme a exclusão do item cadastrado.');
 const current=await env.DB.prepare(`SELECT i.*,${reasonSql} AS blockedReason FROM inventory_items i WHERE i.id=?`).bind(id).first();
 if(!current)throw new UserError('Item não encontrado. Atualize a lista.',404);
 if(!b.original||fields.some(field=>b.original[field]!==current[field]))throw new UserError('Este cadastro foi alterado. Atualize a lista e confira o item antes de excluir.',409);
 if(current.blockedReason)throw new UserError('Não é possível excluir: '+current.blockedReason,409);
 const now=new Date().toISOString();
 try{
  await env.DB.batch([
   env.DB.prepare(`DELETE FROM inventory_items AS i WHERE i.id=? AND ${fields.map(f=>`i.${f}=?`).join(' AND ')} AND (${reasonSql}) IS NULL`).bind(id,...fields.map(f=>current[f])),
   env.DB.prepare("SELECT CASE WHEN changes()=1 THEN 1 ELSE json('inventory_item_delete_conflict') END"),
   env.DB.prepare('INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,?,?,?)').bind(user,'inventory_item_deleted',JSON.stringify({id,...Object.fromEntries(fields.map(f=>[f,current[f]]))}),now),
  ]);
 }catch(error){
  if(/FOREIGN KEY|malformed JSON|inventory_item_delete_conflict/.test(String(error)))throw new UserError('O item mudou ou recebeu vínculos em outra sessão. A exclusão não foi realizada; atualize a lista.',409);
  throw error;
 }
 return {deleted:true};
}
