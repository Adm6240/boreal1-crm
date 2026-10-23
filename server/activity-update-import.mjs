import {UserError,digest,limitedBody} from './email.mjs';
import {crmEpoch,checkCrmEpoch} from './crm-reset.mjs';
import {importConsultants,matchImportConsultant} from './activity-file-import.mjs';
const norm=v=>String(v??'').trim().normalize('NFC').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
const text=v=>String(v??'').trim();
const hash=v=>digest(new TextEncoder().encode(v));
const rows=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results||[];
const add=(map,key,value)=>{if(!key)return;const set=map.get(key)||new Set();set.add(value);map.set(key,set);};
export async function planExistingClientActivities(env,body,auth){
 if(auth.role!=='admin')throw new UserError('A importação é exclusiva do administrador.',403);
 if(body.format!=='existing-client-activities-v1'||!Array.isArray(body.rows)||body.rows.length>100||![body.sourceHash,body.baselineHash].every(v=>/^[a-f0-9]{64}$/.test(v||'')))throw new UserError('Lote ou origem inválidos. Envie até 100 atividades.');
 // Membership comes exclusively from the retained clean import AND a live client profile.
 const clients=await rows(env,`SELECT r.client_id,r.source_key,json_extract(r.payload,'$.row.nome') AS original_name,json_extract(p.payload,'$.legalName') AS name FROM import_records r JOIN client_profiles p ON p.id=r.client_id WHERE r.kind='Clientes' AND json_extract(r.payload,'$.source.hash')=?`,body.baselineHash);
 if(!clients.length)throw new UserError('A base de clientes da importação anterior não foi encontrada.',409);
 const names=new Map(),byId=new Map();for(const c of clients){add(names,norm(c.original_name),c.client_id);add(names,norm(c.name),c.client_id);byId.set(c.client_id,c);}
 const keys=JSON.stringify(body.rows.map(i=>text(i?.row?.atividade_id)));
 const existing=new Map((await rows(env,"SELECT * FROM import_records WHERE kind='Atividades' AND source_key IN (SELECT value FROM json_each(?))",keys)).map(r=>[r.source_key,r]));
 const applied=new Set((await rows(env,'SELECT source_key FROM activity_update_audit WHERE source_hash=? AND source_key IN (SELECT value FROM json_each(?))',body.sourceHash,keys)).map(r=>r.source_key));
 const users=await importConsultants(env),newUsers=new Map(),seen=new Set(),ready=[],issues=[];
 const counts={selected:body.rows.length,ready:0,updated:0,created:0,alreadyApplied:0,excluded:0,duplicates:0,issues:0,completed:0,pending:0,newClients:0,inactiveConsultants:0};
 for(const [i,input] of body.rows.entries()){
  const row=input?.row,line=input?.line||i+2,key=text(row?.atividade_id),label=text(row?.assunto),matches=names.get(norm(row?.cliente_nome));
  if(input?.kind!=='Atividades'||!row||row.pre_cadastro!==true)throw new UserError('Informe a coluna Cliente para cada atividade.');
  // Filter before validating owners or creating accounts. No fuzzy names, organization or deal fallback.
  if(norm(row.importar)!=='sim'||!matches||matches.size!==1){counts.excluded++;continue;}
  const clientId=[...matches][0],client=byId.get(clientId),prior=existing.get(key);
  if(prior&&prior.client_id!==clientId){counts.excluded++;continue;}
  if(!key||key.length>100||!label||label.length>500||!['sim','nao','não'].includes(norm(row.concluida))||JSON.stringify(row).length>57000){issues.push({line,key,message:'Confira ID, assunto, situação e tamanho da descrição.'});continue;}
  if(seen.has(key)){counts.duplicates++;continue;}seen.add(key);
  if(applied.has(key)){counts.alreadyApplied++;continue;}
  const previous=prior?JSON.parse(prior.payload):null;
  // Retain assignments already adjusted in Boreal. New activities follow the source consultant.
  let owner=previous?.owner,ownerId=null;
  if(!prior){const requested=text(row.consultor_destino||row.responsavel_original);if(!requested||requested.length>160){issues.push({line,key,message:'Confira o consultor responsável.'});continue;}
   let u=matchImportConsultant(users,requested)||newUsers.get(norm(requested));if(!u){const h=await hash(norm(requested));u={id:crypto.randomUUID(),name:requested,consultant_name:requested,email:'imported-consultant-'+h.slice(0,32),code:'IMP-'+h.slice(0,16)};newUsers.set(norm(requested),u);}owner=u.consultant_name;ownerId=u.id;
  }
  const sourceRow={...row,cliente_nome:client.name,cliente_id:client.source_key,consultor_destino:owner,pre_cadastro:true};
  const next={...(previous||{}),row:sourceRow,label,owner,source:previous?.source||{filename:body.filename,hash:body.sourceHash}};
  // Local rich descriptions, notes, attachments, stage and contact edits remain intact.
  if(previous?.activity)next.activity={...previous.activity,subject:label,type:text(row.tipo)||'Tarefa',date:text(row.data_vencimento).slice(0,10),time:text(row.hora_vencimento).slice(0,5),completed:norm(row.concluida)==='sim'};
  next.sourceUpdate={filename:text(body.filename),hash:body.sourceHash,baselineHash:body.baselineHash};
  ready.push({key,line,clientId,prior,next,ownerId});counts[prior?'updated':'created']++;counts[norm(row.concluida)==='sim'?'completed':'pending']++;
 }
 counts.ready=ready.length;counts.issues=issues.length;counts.inactiveConsultants=newUsers.size;
 return {ready,issues,counts,newUsers:[...newUsers.values()],epoch:await crmEpoch(env)};
}
export async function applyExistingClientActivities(env,body,auth){
 await checkCrmEpoch(env,body.epoch);const p=await planExistingClientActivities(env,body,auth),now=new Date().toISOString(),statements=[];
 for(const u of p.newUsers)statements.push(env.DB.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,user_code,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,?,'commercial',?,?,NULL,1,0,'pipedrive-import',?,?)").bind(u.id,u.email,u.name,u.consultant_name,u.code,now,now));
 for(const r of p.ready){
  // Fail the whole atomic batch if the profile disappeared or an activity was edited after preview.
  statements.push(env.DB.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM client_profiles WHERE id=?) AND EXISTS(SELECT 1 FROM import_records WHERE kind='Clientes' AND client_id=? AND json_extract(payload,'$.source.hash')=?) ${r.prior?'AND EXISTS(SELECT 1 FROM import_records WHERE id=? AND revision=? AND payload=?)':''} THEN 1 ELSE json('activity_update_conflict') END`).bind(r.clientId,r.clientId,body.baselineHash,...(r.prior?[r.prior.id,r.prior.revision,r.prior.payload]:[])));
  const payload=JSON.stringify(r.next);
  if(r.prior){statements.push(env.DB.prepare('INSERT INTO activity_update_audit (source_hash,source_key,baseline_hash,client_id,action,previous_payload,previous_revision,next_payload,author_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(body.sourceHash,r.key,body.baselineHash,r.clientId,'updated',r.prior.payload,r.prior.revision,payload,auth.authId,now));statements.push(env.DB.prepare('UPDATE import_records SET payload=?,revision=revision+1 WHERE id=? AND revision=?').bind(payload,r.prior.id,r.prior.revision));}
  else{statements.push(env.DB.prepare("INSERT INTO import_records (kind,source_key,client_id,payload,revision,author_id,created_at) VALUES ('Atividades',?,?,?,1,?,?)").bind(r.key,r.clientId,payload,auth.authId,now));statements.push(env.DB.prepare('INSERT INTO activity_update_audit (source_hash,source_key,baseline_hash,client_id,action,previous_payload,previous_revision,next_payload,author_id,created_at) VALUES (?,?,?,?,?,NULL,NULL,?,?,?)').bind(body.sourceHash,r.key,body.baselineHash,r.clientId,'created',payload,auth.authId,now));statements.push(env.DB.prepare('INSERT INTO client_access (client_id,user_id,granted_by) VALUES (?,?,?) ON CONFLICT DO NOTHING').bind(r.clientId,r.ownerId,auth.authId));}
 }
 if(statements.length){statements.push(env.DB.prepare('INSERT INTO import_batches VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),text(body.filename).slice(0,200),JSON.stringify(p.counts),auth.authId,now));try{await env.DB.batch(statements);}catch(e){if(/UNIQUE|FOREIGN KEY|malformed JSON|activity_update_conflict/i.test(String(e)))throw new UserError('A base mudou durante a atualização. Refaça a prévia deste lote.',409);throw e;}}
 return {counts:p.counts,issues:p.issues,epoch:p.epoch};
}
export async function verifyActivityUpdate(env,sourceHash){
 const totals=await env.DB.prepare(`SELECT COUNT(*) AS processed,SUM(action='updated') AS updated,SUM(action='created') AS created,SUM(json_extract(next_payload,'$.row.concluida')='SIM') AS completed,SUM(json_extract(next_payload,'$.row.concluida')!='SIM') AS pending,COUNT(DISTINCT client_id) AS clients FROM activity_update_audit WHERE source_hash=?`).bind(sourceHash).first();
 const current=await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM client_profiles) AS clients,(SELECT COUNT(*) FROM history_clients) AS clientReferences,(SELECT COUNT(*) FROM import_records WHERE kind='Atividades') AS activities,(SELECT COUNT(*) FROM activity_update_audit a LEFT JOIN import_records r ON r.kind='Atividades' AND r.source_key=a.source_key WHERE a.source_hash=? AND (r.id IS NULL OR r.client_id!=a.client_id OR r.payload!=a.next_payload)) AS changedAfterImport`).bind(sourceHash).first();
 const profiles=await rows(env,'SELECT * FROM client_profiles ORDER BY id'),local=await rows(env,'SELECT * FROM user_activities ORDER BY user_id');
 return {totals,current,profileDigest:await hash(JSON.stringify(profiles)),localActivityDigest:await hash(JSON.stringify(local)),epoch:await crmEpoch(env)};
}
export async function existingActivityMaintenance(request,env){
 const token=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],expires=Date.parse(env.BOREAL_ACTIVITY_UPDATE_EXPIRES_AT||'');
 if(request.method!=='POST'||!token||!env.BOREAL_ACTIVITY_UPDATE_TOKEN_SHA256||!Number.isFinite(expires)||expires<Date.now()||await hash(token)!==env.BOREAL_ACTIVITY_UPDATE_TOKEN_SHA256)throw new UserError('Operação indisponível.',403);
 let b;try{b=JSON.parse(new TextDecoder().decode(await limitedBody(request,8*1024*1024)));}catch{throw new UserError('Lote inválido.');}
 if(b.sourceHash!==env.BOREAL_ACTIVITY_UPDATE_SOURCE_SHA256||b.baselineHash!==env.BOREAL_ACTIVITY_UPDATE_BASELINE_SHA256||b.format!=='existing-client-activities-v1')throw new UserError('Arquivo ou base não autorizados.',403);
 if(b.action==='verify')return verifyActivityUpdate(env,b.sourceHash);
 const auth={role:'admin',authId:'site-owner-activity-update'};
 if(b.action==='apply')return applyExistingClientActivities(env,b,auth);
 if(b.action==='preview'){const {counts,issues,epoch}=await planExistingClientActivities(env,b,auth);return {counts,issues,epoch};}
 throw new UserError('Ação inválida.');
}
