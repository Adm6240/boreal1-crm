import {UserError,digest,limitedBody} from './email.mjs';
import {salesNameKey} from './sales-history.mjs';

const expectedYear=2026;
const sourceName='Danielle';
const sourceKey=salesNameKey(sourceName);

async function existing(env){
 const users=(await env.DB.prepare("SELECT role,consultant_name FROM app_users WHERE active=1 AND role IN ('ceo','executive-director')").all()).results||[];
 const rows=(await env.DB.prepare('SELECT month,amount_cents,filename FROM sales_history WHERE year=? AND consultant_key=? ORDER BY month').bind(expectedYear,sourceKey).all()).results||[];
 return {users,rows};
}

export async function directorateValuesMaintenance(request,env){
 if(request.method!=='POST')throw new UserError('Método não permitido.',405);
 const token=request.headers.get('x-boreal-maintenance-token')||'';
 const hash=await digest(new TextEncoder().encode(token));
 if(!token||!env.BOREAL_DIRECTORATE_VALUES_TOKEN_SHA256||hash!==env.BOREAL_DIRECTORATE_VALUES_TOKEN_SHA256||Date.now()>Number(env.BOREAL_DIRECTORATE_VALUES_EXPIRES_AT))throw new UserError('Acesso negado.',403);
 let body;try{body=JSON.parse(new TextDecoder().decode(await limitedBody(request,4096)));}catch{throw new UserError('Dados inválidos.');}
 const snapshot=await existing(env);
 const linked=snapshot.users.filter(row=>row.role==='executive-director'&&salesNameKey(row.consultant_name)===sourceKey);
 const ceoOverlap=snapshot.users.some(row=>row.role==='ceo'&&salesNameKey(row.consultant_name)===sourceKey);
 if(body?.action==='preview')return {linkedDirector:linked.length,ceoOverlap,users:snapshot.users,existing:snapshot.rows};
 if(body?.action!=='apply')throw new UserError('Ação inválida.');
 if(linked.length!==1||ceoOverlap)throw new UserError('Vínculo da diretora divergente; confira os usuários antes de importar.',409);
 if(body.year!==expectedYear||body.consultant!==sourceName||!Array.isArray(body.months)||body.months.length!==11||body.months.some(v=>!Number.isSafeInteger(v)||v<0||v>1e14)||!Array.isArray(body.expected)||body.expected.length!==snapshot.rows.length)throw new UserError('Valores inválidos.');
 const expected=JSON.stringify(snapshot.rows.map(r=>({month:r.month,amount_cents:r.amount_cents,filename:r.filename})));
 if(JSON.stringify(body.expected)!==expected)throw new UserError('Valores existentes alterados após a prévia. Confira novamente.',409);
 const now=new Date().toISOString(),filename='Markdown colado.md · 2026-11-06';
 const changes=body.months.map((amount,idx)=>env.DB.prepare('INSERT INTO sales_history (year,consultant_key,consultant,month,amount_cents,filename,updated_by,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(year,consultant_key,month) DO UPDATE SET consultant=excluded.consultant,amount_cents=excluded.amount_cents,filename=excluded.filename,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(expectedYear,sourceKey,sourceName,idx+1,amount,filename,'site-owner-directorate-values',now));
 await env.DB.batch(changes);
 return {imported:changes.length,totalCents:body.months.reduce((sum,x)=>sum+x,0),after:(await existing(env)).rows};
}
