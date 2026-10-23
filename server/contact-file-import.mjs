import {UserError,digest,limitedBody} from './email.mjs';
import {crmEpoch,checkCrmEpoch} from './crm-reset.mjs';
const text=v=>String(v??'').trim();
const norm=v=>text(v).normalize('NFC').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
const hash=v=>digest(new TextEncoder().encode(v));
const rows=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results||[];
const add=(map,key,value)=>{if(!key)return;const set=map.get(key)||new Set();set.add(value);map.set(key,set);};
export async function planContactImport(env,body,auth){
 if(auth.role!=='admin')throw new UserError('A importação é exclusiva do administrador.',403);
 if(body.format!=='existing-client-contacts-v1'||!Array.isArray(body.rows)||body.rows.length>100||![body.sourceHash,body.activityHash,body.baselineHash].every(v=>/^[a-f0-9]{64}$/.test(v||'')))throw new UserError('Lote ou origem inválidos.');
 const profiles=await rows(env,`SELECT p.id,p.payload,r.source_key,json_extract(r.payload,'$.row.nome') AS original_name FROM client_profiles p JOIN import_records r ON r.client_id=p.id WHERE r.kind='Clientes' AND json_extract(r.payload,'$.source.hash')=?`,body.baselineHash),byId=new Map(),names=new Map();
 for(const p of profiles){const profile=JSON.parse(p.payload);byId.set(p.id,{...p,profile});add(names,norm(profile.legalName),p.id);add(names,norm(p.original_name),p.id);}
 if(!byId.size)throw new UserError('A base de clientes da última carga não foi encontrada.',409);
 const keys=JSON.stringify(body.rows.flatMap(r=>Array.isArray(r.references)?r.references:[]));
 const activities=new Map((await rows(env,"SELECT source_key,client_id,json_extract(payload,'$.owner') AS owner FROM import_records WHERE kind='Atividades' AND source_key IN (SELECT value FROM json_each(?))",keys)).map(r=>[r.source_key,r]));
 const existing=new Map((await rows(env,"SELECT source_key,client_id FROM import_records WHERE kind='Contatos' AND source_key IN (SELECT value FROM json_each(?))",JSON.stringify(body.rows.map(r=>text(r.row?.contato_id))))).map(r=>[r.source_key,r]));
 const ready=[],issues=[],seen=new Set(),counts={selected:body.rows.length,ready:0,alreadyPresent:0,excluded:0,ambiguous:0,outsideBase:0,noReference:0,conflicts:0,issues:0,withPhone:0,withEmail:0,newClients:0};
 for(const input of body.rows){const row=input.row,key=text(row?.contato_id),line=input.line;
  if(input.match!=='ready'){counts.excluded++;counts[input.match==='ambiguous'?'ambiguous':'noReference']++;continue;}
  const matches=names.get(norm(input.clientName));if(!matches||matches.size!==1){counts.excluded++;counts.outsideBase++;continue;}
  const clientId=[...matches][0],client=byId.get(clientId),proof=(input.references||[]).map(id=>activities.get(text(id))).filter(Boolean);
  if(!proof.length||proof.some(r=>r.client_id!==clientId)){counts.excluded++;counts.conflicts++;continue;}
  if(!key||!/^\d+$/.test(key)||!text(row.nome)||text(row.nome).length>180||!text(row.organizacao_id_original)||JSON.stringify(row).length>20000){issues.push({line,key,message:'Confira o ID, nome e organização do contato.'});continue;}
  if(seen.has(key)){issues.push({line,key,message:'ID de contato repetido no arquivo.'});continue;}seen.add(key);
  const prior=existing.get(key);if(prior){if(prior.client_id===clientId)counts.alreadyPresent++;else{counts.excluded++;counts.conflicts++;}continue;}
  const stored={...row,cliente_id:client.source_key,cliente_nome:client.profile.legalName};
  ready.push({key,clientId,reference:proof[0].source_key,owner:proof[0].owner||client.profile.consultant||'',row:stored,method:input.method,line});
  if(stored.telefone||stored.celular)counts.withPhone++;if(stored.email)counts.withEmail++;
 }
 counts.ready=ready.length;counts.issues=issues.length;return {ready,issues,counts,epoch:await crmEpoch(env)};
}
export async function applyContactImport(env,body,auth){
 await checkCrmEpoch(env,body.epoch);const p=await planContactImport(env,body,auth),now=new Date().toISOString(),statements=[];
 for(const r of p.ready){
  statements.push(env.DB.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM client_profiles WHERE id=?) AND EXISTS(SELECT 1 FROM import_records WHERE kind='Atividades' AND source_key=? AND client_id=?) THEN 1 ELSE json('contact_import_conflict') END`).bind(r.clientId,r.reference,r.clientId));
  const payload={row:r.row,label:r.row.nome,owner:r.owner,source:{filename:text(body.filename),hash:body.sourceHash,activityFilename:text(body.activityFilename),activityHash:body.activityHash,baselineHash:body.baselineHash,line:r.line},link:{organizationId:r.row.organizacao_id_original,activityId:r.reference,method:r.method}};
  statements.push(env.DB.prepare("INSERT INTO import_records (kind,source_key,client_id,payload,revision,author_id,created_at) VALUES ('Contatos',?,?,?,1,?,?)").bind(r.key,r.clientId,JSON.stringify(payload),auth.authId,now));
 }
 if(statements.length){statements.push(env.DB.prepare('INSERT INTO import_batches VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),text(body.filename).slice(0,200),JSON.stringify(p.counts),auth.authId,now));statements.push(env.DB.prepare("INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,'contacts_imported',?,?)").bind(auth.authId,JSON.stringify({source:body.sourceHash,counts:p.counts}),now));try{await env.DB.batch(statements);}catch(e){if(/UNIQUE|FOREIGN KEY|malformed JSON|contact_import_conflict/i.test(String(e)))throw new UserError('Os vínculos mudaram. Refaça a prévia deste lote.',409);throw e;}}
 return {counts:p.counts,issues:p.issues,epoch:p.epoch};
}
export async function verifyContactImport(env,sourceHash){
 const totals=await env.DB.prepare(`SELECT COUNT(*) AS contacts,COUNT(DISTINCT client_id) AS clients,SUM(CASE WHEN COALESCE(json_extract(payload,'$.row.telefone'),'')!='' OR COALESCE(json_extract(payload,'$.row.celular'),'')!='' THEN 1 ELSE 0 END) AS withPhone,SUM(COALESCE(json_extract(payload,'$.row.email'),'')!='') AS withEmail FROM import_records WHERE kind='Contatos' AND json_extract(payload,'$.source.hash')=?`).bind(sourceHash).first();
 const profiles=await rows(env,'SELECT * FROM client_profiles ORDER BY id'),activities=await rows(env,"SELECT id,source_key,client_id,revision FROM import_records WHERE kind='Atividades' ORDER BY id"),personal=await rows(env,'SELECT * FROM user_activities ORDER BY user_id');
 return {totals,current:{clients:profiles.length,activities:activities.length},profileDigest:await hash(JSON.stringify(profiles)),activityDigest:await hash(JSON.stringify(activities)),personalDigest:await hash(JSON.stringify(personal)),epoch:await crmEpoch(env)};
}
export async function contactImportMaintenance(request,env){
 const token=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],expires=Date.parse(env.BOREAL_CONTACT_IMPORT_EXPIRES_AT||'');
 if(request.method!=='POST'||!token||!env.BOREAL_CONTACT_IMPORT_TOKEN_SHA256||!Number.isFinite(expires)||expires<Date.now()||await hash(token)!==env.BOREAL_CONTACT_IMPORT_TOKEN_SHA256)throw new UserError('Operação indisponível.',403);
 let b;try{b=JSON.parse(new TextDecoder().decode(await limitedBody(request,4*1024*1024)));}catch{throw new UserError('Lote inválido.');}
 if(b.format!=='existing-client-contacts-v1'||b.sourceHash!==env.BOREAL_CONTACT_IMPORT_SOURCE_SHA256||b.activityHash!==env.BOREAL_CONTACT_IMPORT_ACTIVITY_SHA256||b.baselineHash!==env.BOREAL_CONTACT_IMPORT_BASELINE_SHA256)throw new UserError('Arquivo ou base não autorizados.',403);
 if(b.action==='verify')return verifyContactImport(env,b.sourceHash);const auth={role:'admin',authId:'site-owner-contact-import'};
 if(b.action==='apply')return applyContactImport(env,b,auth);
 if(b.action==='preview'){const {counts,issues,epoch}=await planContactImport(env,b,auth);return {counts,issues,epoch};}
 throw new UserError('Ação inválida.');
}
