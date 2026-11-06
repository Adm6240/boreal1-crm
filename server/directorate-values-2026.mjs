import {UserError,digest,limitedBody} from './email.mjs';
import {salesNameKey} from './sales-history.mjs';
import {listGoalActuals} from './orders.mjs';

const expectedYear=2026;
const owners={Danielle:'executive-director',Rodrigo:'ceo'};

async function existing(env){
 const users=(await env.DB.prepare("SELECT role,consultant_name FROM app_users WHERE active=1 AND role IN ('ceo','executive-director')").all()).results||[];
 const rows=(await env.DB.prepare("SELECT consultant_key,consultant,month,amount_cents,filename FROM sales_history WHERE year=? AND consultant_key IN ('danielle','rodrigo') ORDER BY consultant_key,month").bind(expectedYear).all()).results||[];
 return {users,rows};
}

export async function directorateValuesMaintenance(request,env){
 if(request.method!=='POST')throw new UserError('Método não permitido.',405);
 const token=request.headers.get('x-boreal-maintenance-token')||'';
 const hash=await digest(new TextEncoder().encode(token));
 if(!token||!env.BOREAL_DIRECTORATE_VALUES_TOKEN_SHA256||hash!==env.BOREAL_DIRECTORATE_VALUES_TOKEN_SHA256||Date.now()>Number(env.BOREAL_DIRECTORATE_VALUES_EXPIRES_AT))throw new UserError('Acesso negado.',403);
 let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,4096)));}catch{throw new UserError('Dados inválidos.');}
 const snapshot=await existing(env);
 const linked=Object.fromEntries(Object.entries(owners).map(([name,role])=>[name,snapshot.users.filter(row=>row.role===role&&salesNameKey(row.consultant_name)===salesNameKey(name)).length]));
 const overlap=snapshot.users.some(row=>Object.keys(owners).some(name=>salesNameKey(row.consultant_name)===salesNameKey(name)&&row.role!==owners[name]));
 if(body?.action==='preview')return {linked,overlap,users:snapshot.users,existing:snapshot.rows};
 if(body?.action==='auditOrders'){
  const orders=(await env.DB.prepare("SELECT o.id,o.order_ref,o.created_at,o.status,o.payload,json_extract(p.payload,'$.legalName') AS client FROM client_orders o LEFT JOIN client_profiles p ON p.id=o.client_id WHERE o.created_at >= '2025-12-31' AND o.created_at < '2027-01-02' AND o.status!='cancelled'").all()).results||[];
  const matched=orders.flatMap(row=>{let payload;try{payload=JSON.parse(row.payload);}catch{return [];}const owner=Object.keys(owners).find(name=>salesNameKey(name)===salesNameKey(payload?.snapshot?.consultant));if(!owner)return [];return [{id:row.id,ref:row.order_ref,client:row.client||payload.snapshot?.client||'',owner,createdAt:row.created_at,status:row.status,movement:payload.movement,value:payload.orderValue}];});
  return {orders:matched,actuals:await listGoalActuals(env,2026,Object.keys(owners))};
 }
 if(body?.action!=='apply')throw new UserError('Ação inválida.');
 if(Object.values(linked).some(n=>n!==1)||overlap)throw new UserError('Vínculo da Diretoria divergente; confira os usuários antes de importar.',409);
 if(body.year!==expectedYear||!Array.isArray(body.records)||body.records.length!==13||!Array.isArray(body.expected)||body.expected.length!==snapshot.rows.length)throw new UserError('Valores inválidos.');
 const seen=new Set();
 for(const row of body.records){const key=`${row?.consultant}|${row?.month}`;if(!Object.hasOwn(owners,row?.consultant)||!Number.isInteger(row.month)||row.month<1||row.month>11||!Number.isSafeInteger(row.amountCents)||row.amountCents<=0||seen.has(key))throw new UserError('Valores inválidos.');seen.add(key);}
 if(seen.size!==13||Array.from({length:11},(_,i)=>`Danielle|${i+1}`).some(key=>!seen.has(key))||!seen.has('Rodrigo|5')||!seen.has('Rodrigo|6'))throw new UserError('Períodos incompletos.');
 if(JSON.stringify(body.expected)!==JSON.stringify(snapshot.rows))throw new UserError('Valores existentes alterados após a prévia. Confira novamente.',409);
 const now=new Date().toISOString(),filename='Markdown colado.md · 2026-11-06';
 const changes=body.records.map(row=>env.DB.prepare('INSERT INTO sales_history (year,consultant_key,consultant,month,amount_cents,filename,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(year,consultant_key,month) DO UPDATE SET consultant=excluded.consultant,amount_cents=excluded.amount_cents,filename=excluded.filename,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(expectedYear,salesNameKey(row.consultant),row.consultant,row.month,row.amountCents,filename,'site-owner-directorate-values',now));
 await env.DB.batch(changes);
 return {imported:changes.length,totalCents:body.records.reduce((sum,row)=>sum+row.amountCents,0),after:(await existing(env)).rows};
}
