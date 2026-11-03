import {UserError,digest,limitedBody} from './email.mjs';
import {audit} from './security.mjs';
const hash=value=>digest(new TextEncoder().encode(value));
export async function issueEditCode(request,env,actor){
 if(actor.role!=='admin')throw new UserError('Somente ADMs podem gerar códigos de autorização.',403);
 const b=JSON.parse(new TextDecoder().decode(await limitedBody(request,4096))),target=b.target;
 if(typeof target!=='string'||target.length>200||!await env.DB.prepare('SELECT id FROM inventory_movements WHERE id=? UNION SELECT id FROM inventory_import_lines WHERE id=?').bind(target,target).first())throw new UserError('Selecione uma movimentação válida.');
 const code=Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase(),id=crypto.randomUUID(),expiresAt=Date.now()+15*60*1000;
 await env.DB.prepare('INSERT INTO inventory_edit_codes (id,code_hash,target,created_by,created_at,expires_at) VALUES (?,?,?,?,?,?)').bind(id,await hash(code),target,actor.id,new Date().toISOString(),expiresAt).run();
 await audit(env,actor,'inventory_code_issued',target);
 return Response.json({code:code.match(/.{4}/g).join('-'),expiresAt,target},{headers:{'Cache-Control':'no-store'}});
}
export async function approvedInventoryEnv(request,env,target,actor){
 const b=await request.clone().json().catch(()=>({})),code=String(b.authorizationCode||'').replace(/[\s-]/g,'').toUpperCase();
 const recent=await env.DB.prepare("SELECT COUNT(*) n FROM security_events WHERE actor_id=? AND action='inventory_code_denied' AND created_at>?").bind(actor.id,new Date(Date.now()-15*60000).toISOString()).first();
 if(recent.n>=5)throw new UserError('Limite de tentativas atingido. Aguarde 15 minutos.',429);
 const grant=code?await env.DB.prepare('SELECT * FROM inventory_edit_codes WHERE code_hash=?').bind(await hash(code)).first():null;
 const clean={...b};delete clean.authorizationCode;const payloadHash=await hash(request.method+'|'+new URL(request.url).pathname+'|'+JSON.stringify(clean)),operationId=String(b.id||payloadHash);
 if(!grant||grant.target!==target||grant.expires_at<Date.now()||grant.used_at&&(grant.used_by!==actor.id||grant.operation_id!==operationId||grant.payload_hash!==payloadHash)){
  await audit(env,actor,'inventory_code_denied',target);throw new UserError('Informe um código válido, não utilizado e gerado por um ADM para esta movimentação.',403);
 }
 const db=env.DB,before=await env.DB.prepare('SELECT * FROM inventory_movements WHERE id=?').bind(target).first()||await env.DB.prepare('SELECT * FROM inventory_import_lines WHERE id=?').bind(target).first();
 const run=async statements=>{
  const now=new Date().toISOString();
  const prefix=[db.prepare('UPDATE inventory_edit_codes SET used_at=?,used_by=?,operation_id=?,payload_hash=? WHERE id=? AND used_at IS NULL AND expires_at>=?').bind(now,actor.id,operationId,payloadHash,grant.id,Date.now()),db.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_edit_codes WHERE id=? AND used_by=? AND operation_id=? AND payload_hash=? AND expires_at>=?) THEN 1 ELSE json('approval_conflict') END").bind(grant.id,actor.id,operationId,payloadHash,Date.now())];
  if(!new URL(request.url).pathname.endsWith('/authorized-edit'))prefix.push(db.prepare('INSERT OR IGNORE INTO inventory_movement_corrections (id,movement_id,before,after,reason,author_id,approval_id,created_at) VALUES (?,?,?,?,?,?,?,?)').bind('approval:'+grant.id+':'+payloadHash,target,JSON.stringify(before),JSON.stringify(clean),String(b.reason||'Alteração autorizada de movimentação'),actor.id,grant.id,now));
  try{return (await db.batch([...prefix,...statements.map(s=>s._raw||s)])).slice(prefix.length);}catch(error){if(/approval_conflict|malformed JSON/.test(String(error)))throw new UserError('A autorização ou a movimentação mudou. Reabra a correção e confira os dados.',409);throw error;}
 };
 const prepare=(sql,args=[])=>{const raw=db.prepare(sql).bind(...args),mutating=/^\s*(UPDATE|INSERT|DELETE)/i.test(sql);return {_raw:raw,bind:(...values)=>prepare(sql,values),all:()=>raw.all(),first:async()=>mutating?(await run([raw,db.prepare("SELECT CASE WHEN changes()>0 THEN 1 ELSE json('edit_conflict') END")]))[0].results?.[0]||null:raw.first(),run:async()=>mutating?(await run([raw]))[0]:raw.run()};};
 return {...env,approvalId:grant.id,DB:{prepare,batch:run}};
}
