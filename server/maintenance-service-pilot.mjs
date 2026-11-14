import {UserError} from './email.mjs';
const localDate=v=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(v)).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;};
export async function maintenanceServicePilot(request,env,auth){
 if(!['admin','executive-director','maintenance'].includes(auth.role))throw new UserError('Acesso restrito à diretoria e Manutenção.',403);
 if(request.method!=='GET')throw new UserError('O piloto permite somente consulta.',405);
 const source=new URL(request.url).searchParams.get('source')||'auto';if(!['auto','sample','live'].includes(source))throw new UserError('Fonte inválida.');
 const c=await env.DB.prepare("SELECT c.enabled,c.generation,c.synced_at,c.captured_at,r.contract,r.month FROM access_connector c LEFT JOIN access_sync_runs r ON r.id=c.generation WHERE c.id='maintenance'").first();
 const available=c?.contract==='maintenance-services-v1'&&c.month==='2026-11';
 const common={month:'2026-11',goal:15,weights:{budget:2,closure:3},liveAvailable:available,connectorEnabled:!!c?.enabled,syncedAt:c?.synced_at||null,capturedAt:c?.captured_at||null,generation:c?.generation||null};
 if(source==='live'||source==='auto'&&available){
  const records=available?(await env.DB.prepare('SELECT payload FROM access_os_mirror WHERE generation=? ORDER BY external_id').bind(c.generation).all()).results||[]:[];
  const rows=records.map(x=>JSON.parse(x.payload)).map(r=>({id:r.id,os:r.number,kind:r.serviceType,technician:r.technician,occurredAt:localDate(r.completedAt),status:r.status})).sort((a,b)=>b.occurredAt.localeCompare(a.occurredAt)||a.id.localeCompare(b.id));
  return {...common,source:'Integrador — cópia local de teste',sourceOS:new Set(rows.map(r=>r.os)).size,live:true,rows};
 }
 const rows=(await env.DB.prepare("SELECT id,os_code AS os,kind,technician,occurred_at AS occurredAt,os_status AS status FROM maintenance_service_pilot ORDER BY occurred_at DESC,id").all()).results||[];
 return {...common,source:'Amostra enviada do Access',sourceOS:288,live:false,rows};
}
