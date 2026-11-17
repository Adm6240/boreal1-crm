import {UserError,limitedBody} from './email.mjs';
import {listConsultants} from './users.mjs';
import {sameConsultant} from './consultant-identity.mjs';
const norm=v=>String(v||'').normalize('NFC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
const elevated=actor=>['admin','coordinator'].includes(actor.role);
const valid=r=>r&&Number.isSafeInteger(r.id)&&typeof r.subject==='string'&&typeof r.client==='string'&&!r.importRecordId&&!r.deletedAt;
export async function sharedActivities(env,actor,{assignedOnly=false}={}){
 // Reading covers all consultants; portfolio write checks request assignedOnly.
 if(!['admin','coordinator','commercial'].includes(actor.role))return [];
 const sources=(await env.DB.prepare('SELECT user_id,payload FROM user_activities WHERE user_id<>?').bind(actor.id||actor.authId||'').all()).results||[],records=[];
 const profiles=(await env.DB.prepare('SELECT id,payload FROM client_profiles').all()).results.map(r=>({id:r.id,...JSON.parse(r.payload)}));
 for(const source of sources){let rows;try{rows=JSON.parse(source.payload);}catch{continue;}for(const raw of rows){
  if(!valid(raw)||assignedOnly&&!elevated(actor)&&!sameConsultant(raw.owner,actor.consultantName))continue;
  const matches=profiles.filter(p=>norm(p.legalName)===norm(raw.client)&&(!raw.state||norm(p.state)===norm(raw.state))),profile=profiles.find(p=>p.id===raw.clientProfileId&&norm(p.legalName)===norm(raw.client))||(matches.length===1?matches[0]:null);
  if(raw.clientProfileId&&!profile)continue;
  const key=`shared:${source.user_id}:${raw.id}`,hash=await digest(key);
  records.push({...raw,readOnly:!elevated(actor)&&!sameConsultant(raw.owner,actor.consultantName),id:-parseInt(hash.slice(0,12),16)-1,importRecordId:key,revision:await digest(JSON.stringify(raw)),clientProfileId:profile?.id||null,state:profile?.state||raw.state||'',segment:profile?.segment||raw.segment||'Não informado'});
 }}return records;
}
export async function updateSharedActivity(request,env,actor,sourceId,recordId){
 if(!['admin','coordinator','commercial'].includes(actor.role))throw new UserError('Acesso não autorizado.',403);
 if(!['PUT','DELETE'].includes(request.method))throw new UserError('Método não permitido.',405);
 if(!request.headers.get('content-type')?.startsWith('application/json'))throw new UserError('Formato inválido.',415);
 let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,256*1024)));}catch(e){if(e instanceof UserError)throw e;throw new UserError('Atividade inválida.');}
 const source=await env.DB.prepare('SELECT * FROM user_activities WHERE user_id=?').bind(sourceId).first();if(!source)throw new UserError('Atividade não encontrada.',404);
 const records=JSON.parse(source.payload),index=records.findIndex(r=>r.id===recordId),previous=records[index];if(!valid(previous))throw new UserError('Atividade não encontrada.',404);
 if(!elevated(actor)&&norm(previous.owner)!==norm(actor.consultantName))throw new UserError('Esta atividade não está atribuída a você.',403);
 if(body.revision!==await digest(JSON.stringify(previous)))throw new UserError('Atividade alterada em outra sessão. Atualize o mural.',409);
 if(request.method==='DELETE'){
  const now=new Date().toISOString();records[index]={...previous,deletedAt:now,deletedBy:actor.id||actor.authId};const result=await env.DB.prepare('UPDATE user_activities SET payload=?,revision=revision+1,updated_at=? WHERE user_id=? AND revision=? RETURNING revision').bind(JSON.stringify(records),now,sourceId,source.revision).first();if(!result)throw new UserError('Atividade alterada em outra sessão. Atualize o mural.',409);await env.DB.prepare("INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,'assigned_activity_deleted',?,?)").bind(actor.id||actor.authId,`${sourceId}:${recordId}`,now).run();return {deleted:true};
 }
 const a=body.activity;if(!a||typeof a.subject!=='string'||!a.subject.trim()||a.subject.length>500||typeof a.completed!=='boolean'||!['Normal','Alta','Urgente'].includes(a.priority))throw new UserError('Atividade inválida.');
 if(norm(a.client)!==norm(previous.client))throw new UserError('Mantenha o cliente desta atividade. Atualize o cadastro do cliente para corrigir seu nome.');
 const owner=(await listConsultants(env)).consultants.find(name=>norm(name)===norm(a.owner))||(norm(a.owner)===norm(previous.owner)?previous.owner:null);if(!owner||!elevated(actor)&&norm(owner)!==norm(actor.consultantName))throw new UserError('Consultor inválido.',403);
 const next={...previous,owner,completed:a.completed,priority:a.priority};
 for(const [field,max]of Object.entries({subject:500,project:200,stage:30,type:60,date:10,time:5,endTime:5,description:50000,descriptionHtml:50000,contact:180,email:254,phone:60,organization:200})){if(a[field]===undefined)continue;if(typeof a[field]!=='string'||a[field].length>max)throw new UserError('Verifique o campo '+field+'.');next[field]=a[field];}
 for(const field of ['projectExplicit','projectFromSubject'])if(typeof a[field]==='boolean')next[field]=a[field];
 if(Array.isArray(a.notes)&&a.notes.length<=200)next.notes=a.notes;if(Array.isArray(a.descriptionSegments))next.descriptionSegments=a.descriptionSegments;
 records[index]=next;const now=new Date().toISOString();
 const result=await env.DB.prepare('UPDATE user_activities SET payload=?,revision=revision+1,updated_at=? WHERE user_id=? AND revision=? RETURNING revision').bind(JSON.stringify(records),now,sourceId,source.revision).first();
 if(!result)throw new UserError('Atividade alterada em outra sessão. Atualize o mural.',409);
 await env.DB.prepare("INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,'assigned_activity_updated',?,?)").bind(actor.id||actor.authId,`${sourceId}:${recordId}`,now).run();
 return {revision:await digest(JSON.stringify(next))};
}
