import {UserError,digest,limitedBody} from './email.mjs';
import {crmEpoch,checkCrmEpoch} from './crm-reset.mjs';
import {requireClient} from './security.mjs';
import '../public/assets/activity-identity.js';

const text=value=>String(value??'').trim();
const norm=value=>text(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
const hash=value=>digest(new TextEncoder().encode(value));
const rows=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results||[];
const add=(map,key,value)=>{if(!key)return;const found=map.get(key)||new Set();found.add(value);map.set(key,found);};
const validHash=value=>/^[a-f0-9]{64}$/.test(value||'');
export const noteText=value=>text(String(value??'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'').replace(/<br\s*\/?\s*>|<\/?(?:div|p|li|blockquote|tr|h[1-6])\b[^>]*>/gi,'\n').replace(/<[^>]*>/g,'').replace(/&(?:nbsp|amp|lt|gt|quot|apos|#39);/gi,m=>({'&nbsp;':' ','&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'"}[m.toLowerCase()]||m)).replace(/\n{3,}/g,'\n\n'));

async function identityIndex(env,requested){
 const latest=await env.DB.prepare("SELECT json_extract(payload,'$.source.hash') AS hash FROM import_records WHERE kind='Clientes' AND json_extract(payload,'$.source.hash') IS NOT NULL ORDER BY id DESC LIMIT 1").first();
 const baselineHash=requested||latest?.hash;if(!validHash(baselineHash))throw new UserError('A base de clientes da última importação não foi encontrada.',409);
 const profiles=await rows(env,"SELECT id,revision,json_extract(payload,'$.legalName') AS name FROM client_profiles"),live=new Map(profiles.map(profile=>[profile.id,profile])),retained=new Map(),names=new Map(),people=new Map(),deals=new Map(),organizations=new Map();
 for(const profile of profiles)if(!BorealActivityIdentity.group(profile.name))add(names,norm(profile.name),profile.id);
 const records=await rows(env,`SELECT kind,source_key,client_id,json_extract(payload,'$.source.hash') AS source_hash,json_extract(payload,'$.row.nome') AS name,json_extract(payload,'$.row.negocio_id') AS deal_id,json_extract(payload,'$.row.id_pipedrive_negocio') AS pipedrive_deal,json_extract(payload,'$.row.contato_id') AS person_id,json_extract(payload,'$.row.id_pipedrive_pessoa') AS pipedrive_person,json_extract(payload,'$.row.organizacao_id_original') AS organization_id,json_extract(payload,'$.link.organizationId') AS organization_link FROM import_records WHERE kind IN ('Clientes','Contatos','Atividades','Negócios')`);
 for(const record of records){
  if(!live.has(record.client_id))continue;
  if(record.kind==='Clientes'){
   if(record.name&&!BorealActivityIdentity.group(record.name))add(names,norm(record.name),record.client_id);
   if(record.source_hash===baselineHash&&!BorealActivityIdentity.group(live.get(record.client_id).name))retained.set(record.client_id,live.get(record.client_id));
  }
  if(record.kind==='Contatos'){add(people,text(record.source_key),record.client_id);add(organizations,text(record.organization_id||record.organization_link),record.client_id);}
  if(record.kind==='Negócios')add(deals,text(record.source_key),record.client_id);
  if(record.deal_id||record.pipedrive_deal)add(deals,text(record.deal_id||record.pipedrive_deal),record.client_id);
  if(record.person_id||record.pipedrive_person)add(people,text(record.person_id||record.pipedrive_person),record.client_id);
 }
 if(!retained.size)throw new UserError('A base de clientes da última importação não foi encontrada.',409);
 return {baselineHash,retained,names,people,deals,organizations};
}

function resolveClient(note,index){
 const signals=[];
 const collect=(method,set)=>{if(set?.size)signals.push({method,set});};
 const deal=index.deals.get(text(note.dealId)),named=note.dealTitle&&!BorealActivityIdentity.group(note.dealTitle)?index.names.get(norm(note.dealTitle)):null;
 // A historical contact or holding must never move an unrecognized business to another client.
 if(note.dealTitle&&!deal?.size&&!named?.size)return {reason:'unresolved'};
 collect('ID do negócio',deal);collect('Nome do cliente no negócio',named);
 const businessLinked=signals.length>0;
 collect('ID da pessoa de contato',index.people.get(text(note.personId)));
 if(!businessLinked&&note.organization&&!BorealActivityIdentity.group(note.organization))collect('Nome da organização',index.names.get(norm(note.organization)));
 if(!signals.length){const candidates=index.organizations.get(text(note.organizationId));return {reason:candidates?.size>1?'ambiguous':'unresolved'};}
 let candidates=new Set(signals[0].set);for(const signal of signals.slice(1))candidates=new Set([...candidates].filter(id=>signal.set.has(id)));
 if(!candidates.size)return {reason:'conflict'};
 if(candidates.size!==1)return {reason:'ambiguous'};
 const clientId=[...candidates][0],client=index.retained.get(clientId);if(!client)return {reason:'outsideBase'};
 return {client,method:signals.map(signal=>signal.method).join(' + ')};
}

export async function planNotesImport(env,body,auth){
 if(auth.role!=='admin')throw new UserError('A importação de notas é exclusiva do administrador.',403);
 if(body.format!=='pipedrive-client-notes-v1'||!validHash(body.sourceHash)||!Array.isArray(body.rows)||!body.rows.length||body.rows.length>100)throw new UserError('Envie um lote de 1 a 100 notas da planilha do Pipedrive.');
 const index=await identityIndex(env,body.baselineHash),existing=new Map((await rows(env,'SELECT source_key,client_id FROM client_notes WHERE source_key IN (SELECT value FROM json_each(?))',JSON.stringify(body.rows.map(note=>'pipedrive:'+text(note.id))))).map(note=>[note.source_key,note]));
 const ready=[],issues=[],seen=new Set(),counts={selected:body.rows.length,ready:0,duplicates:0,excluded:0,ambiguous:0,outsideBase:0,unresolved:0,conflict:0,invalid:0,newClients:0};
 for(const input of body.rows){
  const id=text(input?.id),line=input?.line;
  if(seen.has(id))throw new UserError('ID de nota repetido no lote: '+id);seen.add(id);
  const reject=(reason,message)=>{counts.excluded++;counts[reason]++;issues.push({id,line,client:input?.dealTitle||input?.organization||'',reason,message});};
  if(!/^\d+$/.test(id)||id.length>32||typeof input.html!=='string'||!noteText(input.html)||input.html.length>100000||!text(input.author)||text(input.author).length>180||!Number.isFinite(Date.parse(input.addedAt))||!Number.isFinite(Date.parse(input.updatedAt||input.addedAt))||JSON.stringify(input).length>250000){reject('invalid','Confira ID, conteúdo, autor e datas da nota.');continue;}
  const match=resolveClient(input,index);
  if(!match.client){const labels={outsideBase:'Cliente fora da base mantida.',ambiguous:'Mais de um cliente possível. Vínculo não confirmado.',unresolved:'Não foi encontrado um vínculo seguro com um cliente cadastrado.',conflict:'Os identificadores apontam para clientes diferentes.'};reject(match.reason,labels[match.reason]);continue;}
  const prior=existing.get('pipedrive:'+id);
  if(prior){if(prior.client_id===match.client.id)counts.duplicates++;else reject('conflict','Esta nota já está vinculada a outro cliente.');continue;}
  ready.push({id,sourceKey:'pipedrive:'+id,line,clientId:match.client.id,client:match.client.name,revision:match.client.revision,method:match.method,author:text(input.author),addedAt:text(input.addedAt),updatedAt:text(input.updatedAt||input.addedAt),pinned:input.pinned===true,html:input.html,plainText:noteText(input.html),original:input.original||input});
 }
 counts.ready=ready.length;const epoch=await crmEpoch(env),previewId=await hash(JSON.stringify({source:body.sourceHash,baseline:index.baselineHash,epoch,ready}));
 return {ready,issues,counts,epoch,previewId,baselineHash:index.baselineHash};
}

export async function applyNotesImport(env,body,auth){
 await checkCrmEpoch(env,body.epoch);const plan=await planNotesImport(env,body,auth);
 if(body.previewId!==plan.previewId)throw new UserError('Os vínculos ou a prévia mudaram. Confira novamente antes de importar.',409);
 const now=new Date().toISOString(),statements=[];
 for(const note of plan.ready){
  statements.push(env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM client_profiles WHERE id=? AND revision=?) AND EXISTS(SELECT 1 FROM import_records WHERE kind='Clientes' AND client_id=? AND json_extract(payload,'$.source.hash')=?) THEN 1 ELSE json('client_note_import_conflict') END").bind(note.clientId,note.revision,note.clientId,plan.baselineHash));
  statements.push(env.DB.prepare('INSERT INTO client_notes (id,client_id,source_key,html,plain_text,author,added_at,source_updated_at,pinned,source_hash,source_payload,author_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind('pd-note-'+note.id,note.clientId,note.sourceKey,note.html,note.plainText,note.author,note.addedAt,note.updatedAt,note.pinned?1:0,body.sourceHash,JSON.stringify({filename:text(body.filename),line:note.line,baselineHash:plan.baselineHash,method:note.method,original:note.original}),auth.authId,now));
 }
 if(statements.length){
  statements.push(env.DB.prepare('INSERT INTO import_batches VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),text(body.filename).slice(0,200),JSON.stringify({...plan.counts,type:'Notas'}),auth.authId,now));
  statements.push(env.DB.prepare("INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,'client_notes_imported',?,?)").bind(auth.authId,JSON.stringify({source:body.sourceHash,counts:plan.counts}),now));
  try{await env.DB.batch(statements);}catch(error){if(/UNIQUE|FOREIGN KEY|malformed JSON|client_note_import_conflict/i.test(String(error)))throw new UserError('A base mudou durante a importação. Refaça a prévia; este lote não foi gravado.',409);throw error;}
 }
 return {counts:plan.counts,issues:plan.issues,epoch:plan.epoch,baselineHash:plan.baselineHash};
}

export async function clientNotesApi(request,env,auth,clientId){
 if(!['admin','coordinator','commercial'].includes(auth.role))throw new UserError('Seu perfil não tem acesso às notas dos clientes.',403);
 await requireClient(env,auth,clientId);
 if(!await env.DB.prepare('SELECT id FROM client_profiles WHERE id=?').bind(clientId).first())throw new UserError('Cliente não encontrado.',404);
 if(request.method!=='GET')throw new UserError('Método não permitido.',405);
 const offset=Number(new URL(request.url).searchParams.get('offset')||0);if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw new UserError('Página inválida.');
 const notes=await rows(env,'SELECT id,html,plain_text AS text,author,added_at AS addedAt,source_updated_at AS updatedAt,pinned FROM client_notes WHERE client_id=? ORDER BY pinned DESC,added_at DESC,id DESC LIMIT 51 OFFSET ?',clientId,offset);
 return {notes:notes.slice(0,50).map(note=>({...note,pinned:!!note.pinned})),hasMore:notes.length>50,nextOffset:offset+Math.min(notes.length,50)};
}

export async function verifyNotesImport(env,sourceHash){
 const totals=await env.DB.prepare('SELECT COUNT(*) AS notes,COUNT(DISTINCT client_id) AS clients,SUM(pinned) AS pinned FROM client_notes WHERE source_hash=?').bind(sourceHash).first();
 const profiles=await rows(env,'SELECT * FROM client_profiles ORDER BY id'),activities=await rows(env,"SELECT id,client_id,source_key,revision FROM import_records WHERE kind='Atividades' ORDER BY id"),contacts=await rows(env,"SELECT id,client_id,source_key,revision FROM import_records WHERE kind='Contatos' ORDER BY id"),personal=await rows(env,'SELECT * FROM user_activities ORDER BY user_id');
 const samples=await rows(env,"SELECT json_extract(p.payload,'$.legalName') AS client,COUNT(*) AS notes FROM client_notes n JOIN client_profiles p ON p.id=n.client_id WHERE n.source_hash=? GROUP BY n.client_id ORDER BY client LIMIT 12",sourceHash);
 return {totals,samples,current:{clients:profiles.length,activities:activities.length,contacts:contacts.length},profileDigest:await hash(JSON.stringify(profiles)),activityDigest:await hash(JSON.stringify(activities)),contactDigest:await hash(JSON.stringify(contacts)),personalDigest:await hash(JSON.stringify(personal)),epoch:await crmEpoch(env)};
}

export async function notesImportMaintenance(request,env){
 const token=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],expires=Date.parse(env.BOREAL_NOTES_IMPORT_EXPIRES_AT||'');
 if(request.method!=='POST'||!token||!env.BOREAL_NOTES_IMPORT_TOKEN_SHA256||!Number.isFinite(expires)||expires<Date.now()||await hash(token)!==env.BOREAL_NOTES_IMPORT_TOKEN_SHA256)throw new UserError('Operação indisponível.',403);
 let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,8*1024*1024)));}catch{throw new UserError('Lote de notas inválido.');}
 if(body.format!=='pipedrive-client-notes-v1'||body.sourceHash!==env.BOREAL_NOTES_IMPORT_SOURCE_SHA256||body.baselineHash!==env.BOREAL_NOTES_IMPORT_BASELINE_SHA256)throw new UserError('Arquivo ou base não autorizados.',403);
 if(body.action==='verify')return verifyNotesImport(env,body.sourceHash);
 const auth={role:'admin',authId:'site-owner-note-import'};
 if(body.action==='apply')return applyNotesImport(env,body,auth);
 if(body.action==='preview'){const plan=await planNotesImport(env,body,auth);return {...plan,ready:plan.ready.map(({html,original,...note})=>note)};}
 throw new UserError('Ação inválida.');
}
