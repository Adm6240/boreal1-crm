import {productionAnalytics} from './production-analytics.mjs';
import {UserError} from './email.mjs';
const localDate=v=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(v)).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;};
export async function maintenanceServicePilot(request,env,auth){
 if(!['admin','executive-director','maintenance'].includes(auth.role))throw new UserError('Acesso restrito à diretoria e Manutenção.',403);
 if(request.method!=='GET')throw new UserError('O piloto permite somente consulta.',405);
 const source=new URL(request.url).searchParams.get('source')||'auto';if(!['auto','sample','live'].includes(source))throw new UserError('Fonte inválida.');
 const c=await env.DB.prepare("SELECT c.enabled,c.generation,c.synced_at,c.captured_at,r.contract,r.month FROM access_connector c LEFT JOIN access_sync_runs r ON r.id=c.generation WHERE c.id='maintenance'").first();
 const history=['maintenance-services-v2','maintenance-services-v3','maintenance-services-v4'].includes(c?.contract)&&c.month==='all';
 const available=history||c?.contract==='maintenance-services-v1'&&c.month==='2026-11';
 const classified=c?.contract==='maintenance-services-v4';
 const common={categoriesAvailable:classified,amountsAvailable:['maintenance-services-v3','maintenance-services-v4'].includes(c?.contract),month:history?'all':'2026-11',goal:15,weights:{budget:2,closure:classified?2.5:3},liveAvailable:available,connectorEnabled:!!c?.enabled,syncedAt:c?.synced_at||null,capturedAt:c?.captured_at||null,generation:c?.generation||null};
 if(source==='live'||source==='auto'&&available){
  const q=new URL(request.url).searchParams;const from=q.get('from')||'2026-11-01',to=q.get('to')||'2026-11-30';if(!/^\d{4}-\d\d-\d\d$/.test(from)||!/^\d{4}-\d\d-\d\d$/.test(to)||!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to))||new Date(from).toISOString().slice(0,10)!==from||new Date(to).toISOString().slice(0,10)!==to||from<'1900-01-01'||to>'2100-12-31'||from>to)throw new UserError('Intervalo inválido.');
  const coverage=available?await env.DB.prepare(`SELECT MIN(json_extract(payload,'$.completedAt')) AS firstAt,MAX(json_extract(payload,'$.completedAt')) AS lastAt,COUNT(DISTINCT json_extract(payload,'$.number')) AS sourceOS,SUM(CASE WHEN json_extract(payload,'$.serviceType') IN ('budget','closure') THEN 1 ELSE 0 END) AS totalServices FROM access_os_mirror WHERE generation=?`).bind(c.generation).first():null;
  const records=available?(await env.DB.prepare("SELECT payload FROM access_os_mirror WHERE generation=? AND json_extract(payload,'$.serviceType') IN ('budget','closure') AND json_extract(payload,'$.completedAt')>=? AND json_extract(payload,'$.completedAt')<? ORDER BY external_id LIMIT 20001").bind(c.generation,from+'T00:00:00.000Z',new Date(Date.parse(to+'T00:00:00Z')+172800000).toISOString()).all()).results||[]:[];
  if(records.length>20000)throw new UserError('Mais de 20.000 serviços neste intervalo. Selecione um período menor.');
  const rows=records.map(x=>JSON.parse(x.payload)).map(r=>({id:r.id,os:r.number,kind:r.serviceType,technician:r.technician,occurredAt:localDate(r.completedAt),status:r.status,category:classified?r.category:null,amountCents:Number.isSafeInteger(r.amountCents)?r.amountCents:null})).filter(r=>r.occurredAt.slice(0,10)>=from&&r.occurredAt.slice(0,10)<=to).sort((a,b)=>b.occurredAt.localeCompare(a.occurredAt)||a.id.localeCompare(b.id));
  let reception=null,analytics=null;
  if(classified){
   const monthly=(await env.DB.prepare(`SELECT substr(json_extract(payload,'$.entryDate'),1,7) AS month,
    SUM(CASE WHEN json_extract(payload,'$.category')='SLA Copasa' THEN 1 ELSE 0 END) AS copasa,
    SUM(CASE WHEN json_extract(payload,'$.category')='SLA CEMIG' THEN 1 ELSE 0 END) AS cemig,
    SUM(CASE WHEN json_extract(payload,'$.category')='SLA' THEN 1 ELSE 0 END) AS sla, COUNT(*) AS total
    FROM access_os_mirror WHERE generation=? AND json_extract(payload,'$.serviceType')='receipt'
    AND json_extract(payload,'$.category') IN ('SLA Copasa','SLA CEMIG','SLA') AND json_extract(payload,'$.entryDate')>=? AND json_extract(payload,'$.entryDate')<=? GROUP BY 1 ORDER BY 1`).bind(c.generation,from,to).all()).results||[];
   const missing=(await env.DB.prepare(`SELECT COUNT(*) AS n FROM access_os_mirror WHERE generation=? AND json_extract(payload,'$.serviceType')='receipt' AND json_extract(payload,'$.category') IN ('SLA Copasa','SLA CEMIG','SLA') AND json_extract(payload,'$.entryDate') IS NULL`).bind(c.generation).first())?.n||0;
   const selected=q.getAll('category').filter(Boolean);const keys={copasa:'SLA Copasa',cemig:'SLA CEMIG',sla:'SLA'};const selectedMonthly=monthly.map(r=>{const x={...r};for(const [k,c] of Object.entries(keys))if(selected.length&&!selected.includes(c))x[k]=0;x.total=x.copasa+x.cemig+x.sla;return x;});reception=!selected.length||Object.values(keys).some(c=>selected.includes(c))?{monthly:selectedMonthly,missingDate:missing,from,to}:null;
   const items=(await env.DB.prepare(`SELECT payload FROM access_os_mirror WHERE generation=? AND json_extract(payload,'$.serviceType')='receipt' AND ((json_extract(payload,'$.entryDate')>=? AND json_extract(payload,'$.entryDate')<=?) OR (json_extract(payload,'$.budgetDate')>=? AND json_extract(payload,'$.budgetDate')<=?) OR (json_extract(payload,'$.closureDate')>=? AND json_extract(payload,'$.closureDate')<=?)) LIMIT 20001`).bind(c.generation,from,to,from,to,from,to).all()).results||[];
   if(items.length>20000)throw new UserError('Mais de 20.000 O.S. neste intervalo. Selecione um período menor.');
   analytics=productionAnalytics(items.map(x=>JSON.parse(x.payload)),{from,to,asOf:localDate(c.captured_at).slice(0,10),category:q.getAll('category').filter(Boolean).length?q.getAll('category').filter(Boolean):''});

  }
  return {...common,reception,analytics,source:'Integrador — cópia local de teste',sourceOS:coverage?.sourceOS||0,totalServices:coverage?.totalServices||0,firstDate:coverage?.firstAt?localDate(coverage.firstAt).slice(0,10):null,lastDate:coverage?.lastAt?localDate(coverage.lastAt).slice(0,10):null,live:true,rows};
 }
 const rows=(await env.DB.prepare("SELECT id,os_code AS os,kind,technician,occurred_at AS occurredAt,os_status AS status FROM maintenance_service_pilot ORDER BY occurred_at DESC,id").all()).results||[];
 return {...common,categoriesAvailable:false,amountsAvailable:false,weights:{budget:2,closure:3},source:'Amostra enviada do Access',sourceOS:288,live:false,rows};
}
