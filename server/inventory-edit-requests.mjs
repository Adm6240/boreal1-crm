import {UserError,digest,limitedBody} from './email.mjs';
import {audit} from './security.mjs';
const hash=v=>digest(new TextEncoder().encode(v));
const canonical=v=>v&&typeof v==='object'?(Array.isArray(v)?v.map(canonical):Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]))):v;
export function cleanPayload(body){const b={...body};delete b.authorizationCode;delete b.authorizationRequestId;return b;}
export const requestHash=(method,path,payload)=>hash(method+'|'+path+'|'+JSON.stringify(canonical(cleanPayload(payload))));
const secureHeaders={'Cache-Control':'no-store'};
const result=v=>Response.json(v,{headers:secureHeaders});
async function body(request){try{return JSON.parse(new TextDecoder().decode(await limitedBody(request,65536)));}catch{throw new UserError('Dados da solicitação inválidos.');}}
function admin(actor){if(actor.role!=='admin')throw new UserError('Somente ADMs podem analisar solicitações e consultar códigos.',403);}
function canRequest(actor){if(!['admin','stock'].includes(actor.role))throw new UserError('Seu perfil não pode solicitar alterações de estoque.',403);}
async function rowFor(env,id,actor){const row=await env.DB.prepare('SELECT * FROM inventory_edit_requests WHERE id=?').bind(id).first();if(!row)throw new UserError('Solicitação não encontrada.',404);if(actor.role!=='admin'&&row.requester!==actor.id)throw new UserError('Esta solicitação pertence a outro usuário.',403);return row;}
function publicRow(row){const {secret,payload_hash,...rest}=row;return {...rest,payload:JSON.parse(row.payload),snapshot:JSON.parse(row.snapshot)};}
export async function rotatingCode(secret,id,at=Date.now()){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(id+':'+Math.floor(at/60000))));
 const offset=bytes.at(-1)&15,value=((bytes[offset]&127)*16777216+bytes[offset+1]*65536+bytes[offset+2]*256+bytes[offset+3])%100000000;
 return String(value).padStart(8,'0');
}
// Called before any ledger mutation; the request and its grant are consumed in that same transaction.
export async function requestAuthorization(request,env,target,actor,b){
 if(!b.authorizationRequestId)return null;
 const row=await rowFor(env,b.authorizationRequestId,actor),path=new URL(request.url).pathname;
 if(row.requester!==actor.id||row.target!==target||row.method!==request.method||row.path!==path||row.status!=='approved'||row.expires_at<Date.now()||row.payload_hash!==await requestHash(request.method,path,b)||String(b.authorizationCode||'').replace(/\s/g,'')!==await rotatingCode(row.secret,row.id)){
  await audit(env,actor,'inventory_code_denied',target);throw new UserError('Código inválido, expirado ou diferente desta solicitação. Peça ao ADM o código atual.',403);
 }
 return row;
}
export async function editRequestsApi(request,env,actor,execute){
 const path=new URL(request.url).pathname,match=path.match(/^\/api\/inventory\/edit-requests(?:\/([^/]+)(?:\/(approve|reject|code|execute))?)?$/);
 if(!match)return null;
 canRequest(actor);
 if(!match[1]){
  if(request.method==='GET'){
   const rows=(await env.DB.prepare(`SELECT r.*,u.name requester_name,a.name approver_name FROM inventory_edit_requests r LEFT JOIN app_users u ON u.id=r.requester LEFT JOIN app_users a ON a.id=r.approved_by ${actor.role==='admin'?'':'WHERE r.requester=?'} ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,requested_at DESC,id DESC LIMIT 200`).bind(...(actor.role==='admin'?[]:[actor.id])).all()).results;
   return result({requests:rows.map(publicRow)});
  }
  if(request.method!=='POST')throw new UserError('Método não permitido.',405);
  const b=await body(request),method=b.method,path=b.path,allowed=typeof path==='string'&&path.match(/^\/api\/inventory\/(entries|movements)\/([^/]+)(?:\/(cancel|outbound-correction|authorized-edit|authorized-delete))?$/),company=typeof path==='string'&&path.match(/^\/api\/inventory\/order-company\/[^/]+$/);
  if(!['POST','PATCH'].includes(method)||!b.payload||typeof b.payload!=='object'||Array.isArray(b.payload)||!allowed&&!company)throw new UserError('Operação de estoque inválida.');
  const tail=allowed?.[3]||'',valid=company?method==='POST':allowed[1]==='entries'?(tail===''&&method==='PATCH'||tail==='cancel'&&method==='POST'):(tail===''&&method==='PATCH'||tail==='authorized-edit'&&method==='PATCH'||['outbound-correction','authorized-delete'].includes(tail)&&method==='POST');
  if(!valid)throw new UserError('Operação de estoque inválida.');
  const payload=cleanPayload(b.payload),target=allowed?decodeURIComponent(allowed[2]):payload.movementId,reason=String(payload.reason||'').trim();
  if(reason.length<5||reason.length>1000)throw new UserError('Descreva o motivo da solicitação (5 a 1.000 caracteres).');
  const m=await env.DB.prepare('SELECT m.*,i.name,i.sku,i.location,i.balance FROM inventory_movements m JOIN inventory_items i ON i.id=m.item_id WHERE m.id=?').bind(target||'').first()||await env.DB.prepare("SELECT id,item_id,date,payload,1 revision,'historical' kind FROM inventory_import_lines WHERE id=?").bind(target||'').first();
  if(!m)throw new UserError('Movimentação não encontrada.',404);
  if(JSON.parse(m.context||'{}').deleted||JSON.parse(m.context||'{}').cancelled)throw new UserError('Esta entrada já foi excluída ou cancelada.',409);
  if(payload.itemId)m.requestedItem=await env.DB.prepare('SELECT name,sku,location FROM inventory_items WHERE id=?').bind(payload.itemId).first();
  if(Array.isArray(payload.lines)&&payload.lines.length<=100){m.requestedLines=[];for(const line of payload.lines){const item=await env.DB.prepare('SELECT name,sku,location FROM inventory_items WHERE id=?').bind(line.itemId||'').first();m.requestedLines.push({...item,quantity:line.quantity,serials:line.serials});}}
  if(path.endsWith('/authorized-delete')&&(method!=='POST'||m.kind!=='entry'||payload.quantity!==0||payload.confirmed!==true))throw new UserError('Confira o requerimento de exclusão desta entrada.');
  const id=crypto.randomUUID(),stamp=new Date().toISOString();
  await env.DB.prepare('INSERT INTO inventory_edit_requests (id,target,method,path,payload,payload_hash,snapshot,reason,requester,status,requested_at) VALUES (?,?,?,?,?,?,?,?,?,\'pending\',?)').bind(id,target,method,path,JSON.stringify(payload),await requestHash(method,path,payload),JSON.stringify(m),reason,actor.id,stamp).run();
  await audit(env,actor,'inventory_edit_requested',id);return result({request:publicRow(await rowFor(env,id,actor))});
 }
 const id=decodeURIComponent(match[1]),row=await rowFor(env,id,actor),action=match[2];
 if(!action&&request.method==='GET')return result({request:publicRow(row)});
 if(action==='execute'&&request.method==='POST'){
  if(row.requester!==actor.id)throw new UserError('Somente quem solicitou pode concluir a operação.',403);
  if(row.status==='executed')return result({saved:true,alreadySaved:true});
  if(row.status==='pending')throw new UserError('A solicitação ainda aguarda análise do ADM em Configurações → Autorizações de estoque. O código só autoriza após a aprovação.',409);
  const b=await body(request),payload={...JSON.parse(row.payload),authorizationRequestId:id,authorizationCode:b.code};
  return execute(new Request(new URL(row.path,request.url),{method:row.method,headers:request.headers,body:JSON.stringify(payload)}));
 }
 admin(actor);
 if(action==='code'&&request.method==='GET'){
  if(row.status!=='approved'||row.approved_by!==actor.id||row.expires_at<=Date.now())throw new UserError('Analise e aprove a solicitação para liberar seu código.',409);
  return result({code:await rotatingCode(row.secret,id),validUntil:Math.min((Math.floor(Date.now()/60000)+1)*60000,row.expires_at),serverTime:Date.now(),expiresAt:row.expires_at});
 }
 if(action==='approve'&&request.method==='POST'){
  const b=await body(request);if(b.reviewed!==true)throw new UserError('Confirme que analisou o motivo e os dados da solicitação.');
  if(!['pending','approved'].includes(row.status)||row.status==='approved'&&row.expires_at>Date.now())throw new UserError('Esta solicitação já foi analisada.',409);
  const current=await env.DB.prepare('SELECT revision FROM inventory_movements WHERE id=?').bind(row.target).first();
  if(current&&current.revision!==JSON.parse(row.snapshot).revision)throw new UserError('A movimentação mudou. Solicite novamente com os dados atualizados.',409);
  const owner=await env.DB.prepare('SELECT active,role FROM app_users WHERE id=?').bind(row.requester).first();if(!owner?.active||!['admin','stock'].includes(owner.role))throw new UserError('O solicitante não possui mais acesso ao estoque.',409);
  const secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join(''),grant=crypto.randomUUID(),now=new Date().toISOString(),expires=Date.now()+900000;
  await env.DB.batch([
   env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_edit_requests WHERE id=? AND revision=? AND status IN ('pending','approved')) THEN 1 ELSE json('request_changed') END").bind(id,row.revision),
   env.DB.prepare('INSERT INTO inventory_edit_codes (id,code_hash,target,created_by,created_at,expires_at) VALUES (?,?,?,?,?,?)').bind(grant,await hash(secret.toUpperCase()),row.target,actor.id,now,expires),
   env.DB.prepare("UPDATE inventory_edit_requests SET status='approved',approved_by=?,approved_at=?,expires_at=?,secret=?,approval_id=?,revision=revision+1 WHERE id=?").bind(actor.id,now,expires,secret,grant,id)
  ]);await audit(env,actor,'inventory_edit_approved',id);return result({request:publicRow(await rowFor(env,id,actor))});
 }
 if(action==='reject'&&request.method==='POST'){
  const b=await body(request),reason=String(b.reason||'').trim();if(reason.length<5||reason.length>1000)throw new UserError('Informe o motivo da recusa (5 a 1.000 caracteres).');
  const changed=await env.DB.prepare("UPDATE inventory_edit_requests SET status='rejected',rejection_reason=?,approved_by=?,revision=revision+1 WHERE id=? AND revision=? AND status IN ('pending','approved') RETURNING id").bind(reason,actor.id,id,row.revision).first();if(!changed)throw new UserError('Esta solicitação já foi concluída.',409);
  await audit(env,actor,'inventory_edit_rejected',id);return result({request:publicRow(await rowFor(env,id,actor))});
 }
 throw new UserError('Método não permitido.',405);
}
