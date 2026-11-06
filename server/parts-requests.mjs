import {UserError,limitedBody} from './email.mjs';
import {reservedForItem} from './inventory-reservations.mjs';
const fail=(m,s=400)=>{throw new UserError(m,s)};
const clean=(x,n,max,required=true)=>{if(typeof x!=='string'||x.length>max||(required&&!x.trim()))fail('Informe '+n+'.');return x.trim()};
const locations=['Boreal','Aurora','Boreal Filial ES'];
const init=env=>env.DB.prepare(`CREATE TABLE IF NOT EXISTS maintenance_part_requests (id TEXT PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1)`).run();
export async function partsRequestsApi(request,env,auth){
 if(!['admin','stock','maintenance'].includes(auth.role))fail('Acesso não permitido.',403);
 await init(env);
 if(request.method==='GET'){
  const items=(await env.DB.prepare(`SELECT i.id,i.name,i.sku,i.location,i.condition,i.balance-${reservedForItem} available FROM inventory_items i LEFT JOIN inventory_import_items p ON p.item_id=i.id WHERE COALESCE(p.status,'ready')!='pending' ORDER BY i.name`).all()).results||[];
  const rows=(await env.DB.prepare('SELECT * FROM maintenance_part_requests ORDER BY created_at DESC LIMIT 1000').all()).results||[];
  return {items,requests:rows.map(r=>({...JSON.parse(r.payload),id:r.id,status:r.status,revision:r.revision,createdAt:r.created_at,updatedAt:r.updated_at}))};
 }
 if(request.method!=='POST')fail('Método não permitido.',405);
 let b;try{b=JSON.parse(new TextDecoder().decode(await limitedBody(request,65536)))}catch{fail('Dados inválidos.')}
 const actor=auth.authId||auth.id, now=new Date().toISOString();
 if(b.action==='create'){
  if(!['admin','maintenance'].includes(auth.role))fail('Somente a Manutenção pode criar requisições.',403);
  const location=clean(b.location,'a unidade',80),reason=clean(b.reason,'a finalidade',1000),reference=clean(b.reference||'','a referência da OS ou pedido',120,false);
  if(!locations.includes(location)||!Array.isArray(b.items)||!b.items.length||b.items.length>50)fail('Selecione a unidade e de 1 a 50 itens.');
  const seen=new Set(),items=[];
  for(const line of b.items){const id=clean(line.itemId,'o item',100),quantity=Number(line.quantity);if(seen.has(id)||!Number.isSafeInteger(quantity)||quantity<1||quantity>1000000)fail('Confira os itens e quantidades.');seen.add(id);const item=await env.DB.prepare("SELECT i.id,i.name,i.sku,i.condition,i.location FROM inventory_items i LEFT JOIN inventory_import_items p ON p.item_id=i.id WHERE i.id=? AND COALESCE(p.status,'ready')!='pending'").bind(id).first();if(!item||item.location!==location)fail('Um item não pertence à unidade selecionada ou aguarda conferência.');items.push({itemId:id,quantity,name:item.name,sku:item.sku,condition:item.condition});}
  const id=clean(b.id,'identificador',36);if(!/^[a-f0-9-]{36}$/i.test(id))fail('Identificador inválido.');const payload={location,reason,reference,items,requester:auth.name||actor,events:[{action:'requested',at:now,by:auth.name||actor,actorId:actor}]};
  try{await env.DB.prepare('INSERT INTO maintenance_part_requests VALUES (?,?,?,?,?,?,?,1)').bind(id,JSON.stringify(payload),'pending',actor,now,actor,now).run()}catch(e){if(/UNIQUE/.test(String(e))){const previous=await env.DB.prepare('SELECT created_by FROM maintenance_part_requests WHERE id=?').bind(id).first();if(previous?.created_by===actor)return {id,alreadyCreated:true};}throw e;}return {id};
 }
 if(!['admin','stock'].includes(auth.role))fail('Somente o Estoque pode autorizar ou recusar.',403);
 const id=clean(b.id,'a requisição',36);if(!Number.isSafeInteger(b.revision))fail('Atualize a requisição.',409);const row=await env.DB.prepare('SELECT * FROM maintenance_part_requests WHERE id=?').bind(id).first();if(!row||row.status!=='pending'||row.revision!==b.revision)fail('Esta requisição já foi alterada. Atualize a lista.',409);
 const p=JSON.parse(row.payload),reason=clean(b.note||'','observação',1000,false);if(!['deliver','reject'].includes(b.action))fail('Ação inválida.');if(b.action==='reject'&&!reason)fail('Informe o motivo da recusa.');
 p.events.push({action:b.action,at:now,by:auth.name||actor,actorId:actor,note:reason});const status=b.action==='deliver'?'delivered':'rejected';
 const statements=[env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM maintenance_part_requests WHERE id=? AND status='pending' AND revision=?) THEN 1 ELSE json('request_conflict') END").bind(id,b.revision)];
 if(b.action==='deliver')for(const line of p.items){
  statements.push(env.DB.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_items i WHERE i.id=? AND i.location=? AND i.balance-${reservedForItem}- (SELECT COUNT(*) FROM inventory_serial_units s WHERE s.item_id=i.id AND s.status='available')>=?) THEN 1 ELSE json('insufficient_untracked_stock') END`).bind(line.itemId,p.location,line.quantity));
  statements.push(env.DB.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,?,?,'maintenance',?,?,1,?,?)").bind(id+':'+line.itemId,line.itemId,-line.quantity,new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date()),JSON.stringify({model:'Saída para manutenção',number:id,reference:p.reference,client:'Manutenção',requester:p.requester,location:p.location}),p.reason,actor,now));
 }
 statements.push(env.DB.prepare('UPDATE maintenance_part_requests SET payload=?,status=?,updated_by=?,updated_at=?,revision=revision+1 WHERE id=? AND revision=?').bind(JSON.stringify(p),status,actor,now,id,b.revision));
 try{await env.DB.batch(statements)}catch(e){if(/insufficient_untracked_stock|serial_balance|inventory_nonnegative|malformed JSON/.test(String(e)))fail('Saldo livre insuficiente ou item controlado por serial. Confira as reservas e os seriais no Estoque.',409);if(/request_conflict|UNIQUE/.test(String(e)))fail('A requisição já foi atendida ou alterada. Atualize a lista.',409);throw e;}return {id,status};
}
