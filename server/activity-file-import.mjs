import {UserError,clientKey,digest,limitedBody} from './email.mjs';
import {crmEpoch,checkCrmEpoch} from './crm-reset.mjs';
const norm=v=>String(v??'').trim().normalize('NFC').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
const text=v=>String(v??'').trim();
const hash=v=>digest(new TextEncoder().encode(v));
const rows=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results||[];
export const isClientActivityFile=body=>body?.format==='client-activities-v1'||Array.isArray(body?.rows)&&body.rows.some(r=>r?.row?.pre_cadastro===true);
export async function importConsultants(env){return rows(env,"SELECT id,name,consultant_name,active FROM app_users WHERE deleted_at IS NULL AND role != 'technical-director' AND trim(COALESCE(consultant_name,''))!='' ORDER BY name");}
export function matchImportConsultant(users,source){const key=norm(source),exact=users.filter(u=>norm(u.consultant_name)===key||norm(u.name)===key);if(exact.length===1)return exact[0];if(exact.length>1)return null;const first=key.split(' ')[0],short=users.filter(u=>[norm(u.name),norm(u.consultant_name)].some(n=>n===first));return first.length>=4&&short.length===1?short[0]:null;}
export async function planClientActivities(env,body,auth){
 if(auth.role!=='admin')throw new UserError('A importação é exclusiva do administrador.',403);
 if(!Array.isArray(body.rows)||body.rows.length>50000)throw new UserError('Importe até 50.000 linhas.');
 const users=await importConsultants(env),profiles=await rows(env,'SELECT id,payload FROM client_profiles'),existing=await rows(env,"SELECT kind,source_key,client_id FROM import_records WHERE kind IN ('Clientes','Atividades')"),history=await rows(env,'SELECT id,name,state FROM history_clients');
 const byName=new Map();for(const p of profiles){const profile=JSON.parse(p.payload),k=norm(profile.legalName);byName.set(k,[...(byName.get(k)||[]),{...profile,id:p.id,existing:true}]);}
 const historyByName=new Map();for(const h of history){const k=norm(h.name);historyByName.set(k,[...(historyByName.get(k)||[]),h]);}
 const seen=new Set(existing.filter(r=>r.kind==='Atividades').map(r=>r.source_key)),sourceClients=new Set(existing.filter(r=>r.kind==='Clientes').map(r=>r.source_key)),consultants=new Map(),clients=new Map(),ready=[],issues=[];
 const counts={selected:0,ready:0,duplicates:0,excluded:0,issues:0,clients:0,completed:0,pending:0,inactiveConsultants:0};
 for(const [i,input] of body.rows.entries()){
  const row=input?.row,line=input?.line||i+2;if(input?.kind!=='Atividades'||!row||typeof row!=='object')throw new UserError('Esta carga aceita somente linhas de atividades com a coluna Cliente.');
  if(norm(row.importar)!=='sim'){counts.excluded++;continue;}counts.selected++;
  const key=text(row.atividade_id),label=text(row.assunto),name=text(row.cliente_nome),originalOwner=text(row.responsavel_original||row.consultor_destino),requested=text(body.mapping?.[originalOwner]||row.consultor_destino||originalOwner);
  const issue=message=>issues.push({kind:'Atividades',key,line,label,message});
  if(!key||key.length>100||!label||label.length>500){issue('Confira o ID e o assunto da atividade.');continue;}if(seen.has(key)){counts.duplicates++;continue;}
  if(!name||name.length>180){issue('Preencha a coluna Cliente com até 180 caracteres.');continue;}
  if(!['sim','nao','não'].includes(norm(row.concluida))){issue('Informe Concluído ou Para fazer na atividade.');continue;}
  if(!requested||requested.length>160){issue('Confira o consultor responsável.');continue;}
  if(JSON.stringify(row).length>57000){issue('A descrição desta linha excede o limite de texto.');continue;}
  const matches=byName.get(norm(name))||[];if(matches.length>1){issue('Há mais de um cadastro com este nome. Confira o cliente antes de importar.');continue;}
  let consultant=matchImportConsultant(users,requested)||consultants.get(norm(requested));if(!consultant){const h=await hash(norm(requested));consultant={id:crypto.randomUUID(),name:requested,consultant_name:requested,active:0,new:true,email:'imported-consultant-'+h.slice(0,32),code:'IMP-'+h.slice(0,16)};consultants.set(norm(requested),consultant);}
  const owner=consultant.consultant_name,clientKeyName=norm(name);let client=clients.get(clientKeyName);
  if(!client){const prior=matches[0],legacy=(historyByName.get(clientKeyName)||[]);if(!prior&&legacy.length>1){issue('Há referências antigas de clientes com o mesmo nome. Confira o vínculo.');continue;}const sourceKey='pd-client-'+await hash(clientKeyName);client={id:prior?.id||legacy[0]?.id||crypto.randomUUID(),name:prior?.legalName||name,state:prior?.state||legacy[0]?.state||'',existing:!!prior,historyOnly:!prior&&!!legacy[0],sourceKey,sourceExists:sourceClients.has(sourceKey),owner};clients.set(clientKeyName,client);}
  const stored={...row,cliente_nome:client.name,cliente_id:client.sourceKey,consultor_destino:owner,pre_cadastro:true};
  ready.push({kind:'Atividades',key,label,owner,ownerId:consultant.id,ownerInactive:!consultant.active,clientId:client.id,client:client.name,row:stored,line});seen.add(key);
  if(norm(row.concluida)==='sim')counts.completed++;else counts.pending++;
 }
 counts.ready=ready.length;counts.issues=issues.length;counts.clients=[...clients.values()].filter(c=>!c.existing).length;counts.inactiveConsultants=consultants.size;
 return {ready,issues,counts,clients:[...clients.values()],newConsultants:[...consultants.values()],consultantMappings:[...new Map(ready.map(r=>[r.row.responsavel_original,{source:r.row.responsavel_original,owner:r.owner,inactive:r.ownerInactive}])).values()],epoch:await crmEpoch(env)};
}
export async function applyClientActivities(env,body,auth){
 await checkCrmEpoch(env,body.epoch);if(body.rows?.length>100)throw new UserError('Envie até 100 atividades por lote.');const p=await planClientActivities(env,body,auth),statements=[],now=new Date().toISOString();
 for(const u of p.newConsultants)statements.push(env.DB.prepare("INSERT INTO app_users (id,email,name,role,consultant_name,user_code,password_hash,must_change_password,active,created_by,created_at,updated_at) VALUES (?,?,?,'commercial',?,?,NULL,1,0,'pipedrive-import',?,?)").bind(u.id,u.email,u.name,u.consultant_name,u.code,now,now));
 for(const c of p.clients){if(!c.existing){const profile={legalName:c.name,tradeName:'',segment:'',state:c.state,cnpj:'',icmsStatus:'',stateRegistration:'',municipalRegistration:'',commercial:{name:'',email:'',phone:''},financial:{name:'',email:'',phone:''},equipment:'',software:'',hasBought:'',lastSaleDate:'',lastSaleDescription:'',delivery:{recipient:'',postalCode:'',street:'',number:'',complement:'',district:'',city:'',state:c.state},consultant:c.owner,registrationStatus:'incomplete',imported:true};if(!c.historyOnly)statements.push(env.DB.prepare('INSERT INTO history_clients VALUES (?,?,?,?,?,?)').bind(c.id,clientKey(c.name,c.state),c.name,c.state,crypto.randomUUID().replaceAll('-',''),now));statements.push(env.DB.prepare('INSERT INTO client_profiles (id,cnpj,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,NULL,?,1,?,?,?,?)').bind(c.id,JSON.stringify(profile),auth.authId,auth.authId,now,now));}
  if(!c.sourceExists)statements.push(env.DB.prepare("INSERT INTO import_records (kind,source_key,client_id,payload,revision,author_id,created_at) VALUES ('Clientes',?,?,?,1,?,?)").bind(c.sourceKey,c.id,JSON.stringify({row:{nome:c.name,cliente_id:c.sourceKey,pre_cadastro:true},owner:c.owner,label:c.name,source:{filename:text(body.filename),hash:text(body.sourceHash)}}),auth.authId,now));}
 for(const r of p.ready){statements.push(env.DB.prepare("INSERT INTO import_records (kind,source_key,client_id,payload,revision,author_id,created_at) VALUES ('Atividades',?,?,?,1,?,?)").bind(r.key,r.clientId,JSON.stringify({row:r.row,owner:r.owner,label:r.label,source:{filename:text(body.filename),hash:text(body.sourceHash)}}),auth.authId,now));statements.push(env.DB.prepare('INSERT INTO client_access (client_id,user_id,granted_by) VALUES (?,?,?) ON CONFLICT DO NOTHING').bind(r.clientId,r.ownerId,auth.authId));}
 if(p.ready.length){statements.push(env.DB.prepare('INSERT INTO import_batches VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),text(body.filename).slice(0,200),JSON.stringify(p.counts),auth.authId,now));for(const u of p.newConsultants)statements.push(env.DB.prepare("INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,'inactive_consultant_imported',?,?)").bind(auth.authId,u.name,now));try{await env.DB.batch(statements);}catch(e){if(/UNIQUE|FOREIGN KEY/.test(String(e)))throw new UserError('A base mudou. Gere uma nova prévia e retome a importação; os IDs já gravados serão ignorados.',409);throw e;}}
 return {counts:p.counts,issues:p.issues,epoch:p.epoch};
}
export async function fileImportMaintenance(request,env){
 const token=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1],expires=Date.parse(env.BOREAL_ACTIVITY_IMPORT_EXPIRES_AT||'');
 if(request.method!=='POST'||!token||!env.BOREAL_ACTIVITY_IMPORT_TOKEN_SHA256||!Number.isFinite(expires)||expires<Date.now()||await hash(token)!==env.BOREAL_ACTIVITY_IMPORT_TOKEN_SHA256)throw new UserError('Operação indisponível.',403);
 let b;try{b=JSON.parse(new TextDecoder().decode(await limitedBody(request,2*1024*1024)));}catch{throw new UserError('Lote inválido.');}
 if(b.sourceHash!==env.BOREAL_ACTIVITY_IMPORT_SOURCE_SHA256||b.format!=='client-activities-v1')throw new UserError('Arquivo não autorizado para esta operação.',403);
 if(b.action==='verify'){const totals=await env.DB.prepare("SELECT COUNT(*) AS activities,SUM(CASE WHEN json_extract(payload,'$.row.concluida')='SIM' THEN 1 ELSE 0 END) AS completed,SUM(CASE WHEN json_extract(payload,'$.row.concluida')!='SIM' THEN 1 ELSE 0 END) AS pending,COUNT(DISTINCT client_id) AS clients FROM import_records WHERE kind='Atividades' AND json_extract(payload,'$.source.hash')=?").bind(env.BOREAL_ACTIVITY_IMPORT_SOURCE_SHA256).first();const inactive=await rows(env,"SELECT name,active FROM app_users WHERE created_by='pipedrive-import'");return {totals,inactive,epoch:await crmEpoch(env)};}
 const auth={role:'admin',authId:'site-owner-activity-import'};return b.action==='preview'?planClientActivities(env,b,auth):b.action==='apply'?applyClientActivities(env,b,auth):(()=>{throw new UserError('Ação inválida.');})();
}
