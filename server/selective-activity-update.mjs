import {UserError,digest,limitedBody} from './email.mjs';
import {crmEpoch,checkCrmEpoch} from './crm-reset.mjs';
import {importedNoteText,compactNoteText} from './imports.mjs';
const text=v=>String(v??'').trim();
const norm=v=>text(v).normalize('NFC').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
const allowed=new Set(['danielle','talita','nicholas resende penha']);
const fields=['assunto','tipo','concluida','data_vencimento','hora_vencimento','nota','contato_nome','contato_id','prioridade'];
const hash=v=>digest(new TextEncoder().encode(v));
const rows=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results||[];
export async function planSelectiveActivities(env,body,auth){
 if(auth.role!=='admin')throw new UserError('Somente o administrador pode atualizar atividades.',403);
 if(body.format!=='selective-existing-activities-v1'||!Array.isArray(body.rows)||body.rows.length>50||![body.sourceHash,body.oldHash,body.baselineHash].every(v=>/^[a-f0-9]{64}$/.test(v||'')))throw new UserError('Arquivo ou lote inválido.');
 const clients=await rows(env,`SELECT r.client_id,r.source_key,json_extract(r.payload,'$.row.nome') AS old_name,json_extract(p.payload,'$.legalName') AS name FROM import_records r JOIN client_profiles p ON p.id=r.client_id WHERE r.kind='Clientes' AND json_extract(r.payload,'$.source.hash')=?`,body.baselineHash);
 if(!clients.length)throw new UserError('A base de clientes mantida não foi encontrada.',409);
 const ids=new Map(clients.map(c=>[c.client_id,c])),names=new Map();for(const c of clients)for(const value of [c.name,c.old_name]){const k=norm(value);if(k){const set=names.get(k)||new Set();set.add(c.client_id);names.set(k,set);}}
 const keys=JSON.stringify(body.rows.map(i=>text(i?.row?.atividade_id)));
 const prior=new Map((await rows(env,"SELECT * FROM import_records WHERE kind='Atividades' AND source_key IN (SELECT value FROM json_each(?))",keys)).map(r=>[r.source_key,r]));
 const audited=new Set((await rows(env,'SELECT source_key FROM activity_update_audit WHERE source_hash=? AND source_key IN (SELECT value FROM json_each(?))',body.sourceHash,keys)).map(r=>r.source_key));
 const ready=[],issues=[],seen=new Set(),counts={selected:body.rows.length,ready:0,updated:0,created:0,alreadyApplied:0,alreadyCurrent:0,excluded:0,conflicts:0,protectedOverrides:0,mergedOverrides:0,completed:0,pending:0,newClients:0};
 for(const item of body.rows){
  const row=item?.row,old=item?.old,key=text(row?.atividade_id),owner=norm(row?.responsavel_original),previous=prior.get(key);
  if(!row||!key||!/^\d+$/.test(key)||!(auth.allowedOwners||allowed).has(owner)||!text(row.assunto)||!['sim','não','nao'].includes(norm(row.concluida))||JSON.stringify(row).length>57000){issues.push({line:item?.line,key,message:'Confira ID, consultor, assunto, conclusão e tamanho da nota.'});continue;}
  if(seen.has(key)){issues.push({line:item.line,key,message:'ID duplicado no lote.'});continue;}seen.add(key);
  if(audited.has(key)){counts.alreadyApplied++;continue;}
  let clientId,client;
  if(previous){clientId=previous.client_id;client=ids.get(clientId);if(!client){counts.excluded++;continue;}}
  else{const match=names.get(norm(row.negocio_titulo));if(!match||match.size!==1){counts.excluded++;continue;}clientId=[...match][0];client=ids.get(clientId);}
  if(previous){
   if(!old){counts.conflicts++;continue;}
   const saved=JSON.parse(previous.payload),changed=fields.filter(f=>text(old[f])!==text(row[f]));
   const divergent=changed.some(f=>text(saved.row?.[f])!==text(old[f])&&text(saved.row?.[f])!==text(row[f]));
   if(divergent){counts.conflicts++;continue;}
   if(!changed.length||changed.every(f=>text(saved.row?.[f])===text(row[f]))){counts.alreadyCurrent++;continue;}
   const sourceRow={...saved.row};for(const f of changed)sourceRow[f]=row[f];
   sourceRow.cliente_nome=client.name;sourceRow.cliente_id=client.source_key;
   const next={...saved,row:sourceRow,label:changed.includes('assunto')?text(row.assunto):saved.label,sourceUpdate:{filename:body.filename,hash:body.sourceHash,baselineHash:body.baselineHash}};
   if(saved.activity){
    const activity={...saved.activity},oldDone=norm(old.concluida)==='sim',newDone=norm(row.concluida)==='sim';let protectedField=false,mergedField=false;
    for(const [source,field,from,to] of [
     ['assunto','subject',text(old.assunto),text(row.assunto)],['tipo','type',text(old.tipo),text(row.tipo)],
     ['data_vencimento','date',text(old.data_vencimento),text(row.data_vencimento)],
     ['hora_vencimento','time',text(old.hora_vencimento),text(row.hora_vencimento)],
     ['concluida','completed',oldDone,newDone]]){
      if(!changed.includes(source))continue;
      if(activity[field]===undefined||activity[field]===from){activity[field]=to;mergedField=true;}else protectedField=true;
    }
    if(changed.includes('nota')){
     const original=compactNoteText(importedNoteText(old.nota));
     if(!text(activity.descriptionHtml)&&!activity.descriptionSegments?.length&&compactNoteText(activity.description)===original){activity.description=compactNoteText(importedNoteText(row.nota));mergedField=true;}
     else protectedField=true;
    }
    next.activity=activity;if(protectedField)counts.protectedOverrides++;if(mergedField)counts.mergedOverrides++;
   }
   ready.push({key,line:item.line,clientId,prior:previous,next});counts.updated++;
  }else{
   const sourceRow={...row,cliente_nome:client.name,cliente_id:client.source_key,consultor_destino:text(row.responsavel_original),pre_cadastro:true};
   const next={row:sourceRow,label:text(row.assunto),owner:text(row.responsavel_original),source:{filename:body.filename,hash:body.sourceHash},sourceUpdate:{filename:body.filename,hash:body.sourceHash,baselineHash:body.baselineHash}};
   ready.push({key,line:item.line,clientId,prior:null,next});counts.created++;
  }
  counts[norm(row.concluida)==='sim'?'completed':'pending']++;
 }
 counts.ready=ready.length;counts.issues=issues.length;return {ready,issues,counts,epoch:await crmEpoch(env)};
}
export async function applySelectiveActivities(env,body,auth){
 await checkCrmEpoch(env,body.epoch);const plan=await planSelectiveActivities(env,body,auth),now=new Date().toISOString(),statements=[];
 for(const r of plan.ready){
  statements.push(env.DB.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM client_profiles WHERE id=?) AND EXISTS(SELECT 1 FROM import_records WHERE kind='Clientes' AND client_id=? AND json_extract(payload,'$.source.hash')=?) ${r.prior?'AND EXISTS(SELECT 1 FROM import_records WHERE id=? AND revision=? AND payload=?)':''} THEN 1 ELSE json('selective_activity_conflict') END`).bind(r.clientId,r.clientId,body.baselineHash,...(r.prior?[r.prior.id,r.prior.revision,r.prior.payload]:[])));
  const payload=JSON.stringify(r.next);
  if(r.prior){statements.push(env.DB.prepare('INSERT INTO activity_update_audit (source_hash,source_key,baseline_hash,client_id,action,previous_payload,previous_revision,next_payload,author_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(body.sourceHash,r.key,body.baselineHash,r.clientId,'updated',r.prior.payload,r.prior.revision,payload,auth.authId,now));statements.push(env.DB.prepare('UPDATE import_records SET payload=?,revision=revision+1 WHERE id=? AND revision=?').bind(payload,r.prior.id,r.prior.revision));}
  else{statements.push(env.DB.prepare("INSERT INTO import_records (kind,source_key,client_id,payload,revision,author_id,created_at) VALUES ('Atividades',?,?,?,1,?,?)").bind(r.key,r.clientId,payload,auth.authId,now));statements.push(env.DB.prepare('INSERT INTO activity_update_audit (source_hash,source_key,baseline_hash,client_id,action,previous_payload,previous_revision,next_payload,author_id,created_at) VALUES (?,?,?,?,?,NULL,NULL,?,?,?)').bind(body.sourceHash,r.key,body.baselineHash,r.clientId,'created',payload,auth.authId,now));}
 }
 if(statements.length){statements.push(env.DB.prepare('INSERT INTO import_batches VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),body.filename,JSON.stringify(plan.counts),auth.authId,now));try{await env.DB.batch(statements);}catch(e){if(/UNIQUE|FOREIGN KEY|malformed JSON|selective_activity_conflict/i.test(String(e)))throw new UserError('A base mudou. Refaça a prévia antes de importar.',409);throw e;}}
 return {counts:plan.counts,issues:plan.issues,epoch:plan.epoch};
}
export async function selectiveActivityMaintenance(request,env){
 const token=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],expires=Date.parse(env.BOREAL_SELECTIVE_ACTIVITY_EXPIRES_AT||'');
 if(request.method!=='POST'||!token||!env.BOREAL_SELECTIVE_ACTIVITY_TOKEN_SHA256||!Number.isFinite(expires)||expires<Date.now()||await hash(token)!==env.BOREAL_SELECTIVE_ACTIVITY_TOKEN_SHA256)throw new UserError('Operação indisponível.',403);
 let b;try{b=JSON.parse(new TextDecoder().decode(await limitedBody(request,4*1024*1024)));}catch{throw new UserError('Lote inválido.');}
 if(b.format!=='selective-existing-activities-v1'||b.sourceHash!==env.BOREAL_SELECTIVE_ACTIVITY_SOURCE_SHA256||b.oldHash!==env.BOREAL_SELECTIVE_ACTIVITY_OLD_SHA256||b.baselineHash!==env.BOREAL_SELECTIVE_ACTIVITY_BASELINE_SHA256)throw new UserError('Arquivo não autorizado.',403);
 const auth={role:'admin',authId:'site-owner-selective-activity-update'};
 if(b.action==='preview'){const p=await planSelectiveActivities(env,b,auth);return {counts:p.counts,issues:p.issues,epoch:p.epoch};}
 if(b.action==='apply')return applySelectiveActivities(env,b,auth);
 if(b.action==='verify'){
  const totals=await env.DB.prepare("SELECT COUNT(*) AS processed,SUM(action='updated') AS updated,SUM(action='created') AS created,COUNT(DISTINCT client_id) AS clients FROM activity_update_audit WHERE source_hash=?").bind(b.sourceHash).first();
  const profiles=await rows(env,'SELECT * FROM client_profiles ORDER BY id'),local=await rows(env,'SELECT * FROM user_activities ORDER BY user_id');
  return {totals,profilesHash:await hash(JSON.stringify(profiles)),localHash:await hash(JSON.stringify(local)),epoch:await crmEpoch(env)};
 }
 throw new UserError('Ação inválida.');
}

export async function novemberSelectiveActivityMaintenance(request,env){
 const token=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],expires=Date.parse(env.BOREAL_NOV_ACTIVITY_EXPIRES_AT||'');
 if(request.method!=='POST'||!token||!env.BOREAL_NOV_ACTIVITY_TOKEN_SHA256||!Number.isFinite(expires)||expires<Date.now()||await hash(token)!==env.BOREAL_NOV_ACTIVITY_TOKEN_SHA256)throw new UserError('Operação indisponível.',403);
 let b;try{b=JSON.parse(new TextDecoder().decode(await limitedBody(request,4*1024*1024)));}catch{throw new UserError('Lote inválido.');}
 if(b.format!=='selective-existing-activities-v1'||b.sourceHash!==env.BOREAL_NOV_ACTIVITY_SOURCE_SHA256||b.oldHash!==env.BOREAL_NOV_ACTIVITY_OLD_SHA256||b.baselineHash!==env.BOREAL_NOV_ACTIVITY_BASELINE_SHA256)throw new UserError('Arquivo não autorizado.',403);
 const auth={role:'admin',authId:'site-owner-november-activity-update',allowedOwners:new Set(['talita','nicholas resende penha'])};
 if(b.action==='preview'){const p=await planSelectiveActivities(env,b,auth);return {counts:p.counts,issues:p.issues,epoch:p.epoch};}
 if(b.action==='apply')return applySelectiveActivities(env,b,auth);
 if(b.action==='verify'){
  const totals=await env.DB.prepare("SELECT COUNT(*) AS processed,SUM(action='updated') AS updated,SUM(action='created') AS created,COUNT(DISTINCT client_id) AS clients FROM activity_update_audit WHERE source_hash=?").bind(b.sourceHash).first();
  const profiles=await rows(env,'SELECT * FROM client_profiles ORDER BY id'),local=await rows(env,'SELECT * FROM user_activities ORDER BY user_id');
  return {totals,profilesHash:await hash(JSON.stringify(profiles)),localHash:await hash(JSON.stringify(local)),epoch:await crmEpoch(env)};
 }
 throw new UserError('Ação inválida.');
}
