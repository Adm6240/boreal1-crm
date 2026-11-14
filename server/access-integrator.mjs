import {UserError,limitedBody,digest} from './email.mjs';
const fail=(m,status=400)=>{throw new UserError(m,status);};
const fields=['id','number','technician','status','openedAt','startedAt','completedAt','equipment','serial','serviceType','quantity','amountCents'];
async function body(request){try{return JSON.parse(new TextDecoder().decode(await limitedBody(request,512*1024)));}catch{fail('Lote inválido ou muito grande.');}}
const iso=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v)&&Number.isFinite(Date.parse(v));
export async function accessIngest(request,env){
 if(request.method!=='POST')fail('Método não permitido.',405);
 const c=await env.DB.prepare("SELECT * FROM access_connector WHERE id='maintenance'").first(),token=request.headers.get('authorization')?.match(/^Bearer (bi_[a-f0-9]{64})$/)?.[1];
 if(!token||!c?.enabled||await digest(new TextEncoder().encode(token))!==c.token_hash)fail('Credencial da integração inválida.',401);
 const b=await body(request);if(!/^[a-f0-9-]{36}$/.test(b.runId||''))fail('Identificador de sincronização inválido.');
 if(b.action==='begin'){
  const contract=b.contract||'legacy';if(!['legacy','maintenance-services-v1','maintenance-services-v2','maintenance-services-v3'].includes(contract))fail('Contrato desconhecido.');if(contract==='maintenance-services-v1'&&(b.month!=='2026-11'||b.sourceMode!=='local-test'))fail('Este piloto aceita somente novembro de 2026 e cópia local.');
  if(['maintenance-services-v2','maintenance-services-v3'].includes(contract)&&(b.month!=='all'||b.sourceMode!=='local-test'))fail('Histórico exige cópia local.');
  if(c.generation===b.runId)return {ok:true,committed:true,count:c.row_count};
  if(!iso(b.capturedAt)||Date.parse(b.capturedAt)>Date.now()+300000||c.captured_at&&Date.parse(b.capturedAt)<=Date.parse(c.captured_at))fail('Cópia antiga ou data inválida.',409);
  if(!Number.isSafeInteger(b.count)||b.count<1||b.count>1000000||! /^[a-f0-9]{64}$/.test(b.fingerprint||''))fail('Confira a contagem da cópia (1 a 1.000.000 serviços).');
  await env.DB.prepare('INSERT INTO access_sync_runs(id,captured_at,fingerprint,expected_count,created_at,contract,month,source_mode) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(b.runId,b.capturedAt,b.fingerprint,b.count,new Date().toISOString(),contract,b.month||null,b.sourceMode||null).run();
  const run=await env.DB.prepare('SELECT * FROM access_sync_runs WHERE id=?').bind(b.runId).first();if(run.captured_at!==b.capturedAt||run.fingerprint!==b.fingerprint||run.expected_count!==b.count||run.contract!==contract||run.month!==(b.month||null)||run.source_mode!==(b.sourceMode||null))fail('Lote já existe com outra configuração.',409);return {ok:true};
 }
 const run=await env.DB.prepare('SELECT * FROM access_sync_runs WHERE id=?').bind(b.runId).first();if(!run)fail('Inicie o lote antes de enviar.',409);
 if(b.action==='commit'&&c.generation===b.runId)return {ok:true,count:c.row_count};
 if(run.status!=='staging')fail('Lote encerrado.',409);
 if(b.action==='rows'){
  if(!Array.isArray(b.rows)||!b.rows.length||b.rows.length>100)fail('Envie de 1 a 100 O.S. por lote.');
  const ids=new Set(),statements=[env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM access_sync_runs r,access_connector c WHERE r.id=? AND r.status='staging' AND c.id='maintenance' AND c.enabled=1 AND c.token_hash=? AND (c.generation IS NULL OR c.generation<>?)) THEN 1 ELSE json('sync_closed') END").bind(b.runId,c.token_hash,b.runId)];for(const row of b.rows){if(!row||Object.keys(row).some(k=>!fields.includes(k)))fail('Campo não permitido.');if(typeof row.id!=='string'||!row.id.trim()||row.id.length>160||ids.has(row.id))fail('Identificador ausente ou duplicado.');ids.add(row.id);for(const [key,v]of Object.entries(row)){if(key==='amountCents'){if(v!==null&&(!Number.isSafeInteger(v)||Math.abs(v)>1000000000))fail('Valor monetário inválido.');}else if(key==='quantity'){if(!Number.isSafeInteger(v)||v<1||v>1000000)fail('Quantidade inválida.');}else if(v!==null&&(typeof v!=='string'||v.length>500))fail('Valor inválido.');if(['openedAt','startedAt','completedAt'].includes(key)&&v!==null&&!iso(v))fail('Data inválida.');}if(!row.technician||!row.status)fail('Técnico e situação são obrigatórios.');
   if(['maintenance-services-v1','maintenance-services-v2','maintenance-services-v3'].includes(run.contract)){if(!['budget','closure'].includes(row.serviceType)||!/^\d{1,20}$/.test(row.number||'')||row.id!==row.number+':'+row.serviceType||!iso(row.completedAt))fail('Serviço, O.S. ou data inválidos.');const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(new Date(row.completedAt));if(run.contract==='maintenance-services-v1'&&(parts.find(p=>p.type==='year').value!=='2026'||parts.find(p=>p.type==='month').value!=='11'))fail('Serviço fora de novembro de 2026.');if(['maintenance-services-v2','maintenance-services-v3'].includes(run.contract)&&(Date.parse(row.completedAt)<Date.parse('1900-01-01')||Date.parse(row.completedAt)>=Date.parse('2101-01-01')))fail('Data histórica inválida.');}
   if(run.contract==='maintenance-services-v3'&&!Object.hasOwn(row,'amountCents'))fail('Informe valor ou nulo para cada serviço.');
   statements.push(env.DB.prepare('INSERT INTO access_os_mirror(generation,external_id,payload) VALUES (?,?,?) ON CONFLICT(generation,external_id) DO UPDATE SET payload=excluded.payload').bind(b.runId,row.id,JSON.stringify(row)));
  }await env.DB.batch(statements);return {ok:true};
 }
 if(b.action==='commit'){
  const n=(await env.DB.prepare('SELECT COUNT(*) n FROM access_os_mirror WHERE generation=?').bind(b.runId).first()).n;if(n!==run.expected_count)fail('Cópia incompleta. O painel anterior foi preservado.',409);
  const updated=await env.DB.prepare("UPDATE access_connector SET generation=?,captured_at=?,synced_at=?,row_count=? WHERE id='maintenance' AND enabled=1 AND token_hash=? AND (captured_at IS NULL OR captured_at<?) AND (SELECT COUNT(*) FROM access_os_mirror WHERE generation=?)=? RETURNING id").bind(b.runId,run.captured_at,new Date().toISOString(),n,c.token_hash,run.captured_at,b.runId,n).first();if(!updated)fail('Uma cópia mais recente já foi recebida ou a chave foi revogada.',409);
  await env.DB.prepare("UPDATE access_sync_runs SET status='committed' WHERE id=?").bind(b.runId).run();return {ok:true,count:n};
 }fail('Ação inválida.');
}
export async function accessAdmin(request,env,auth){
 if(auth.role!=='admin')fail('Somente administradores.',403);
 if(request.method==='POST'){const b=await body(request);if(b.action==='rotate'){const token='bi_'+Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');await env.DB.prepare("UPDATE access_connector SET token_hash=?,enabled=1 WHERE id='maintenance'").bind(await digest(new TextEncoder().encode(token))).run();return {token};}if(b.action==='disable'){await env.DB.prepare("UPDATE access_connector SET enabled=0,token_hash=NULL WHERE id='maintenance'").run();return {ok:true};}fail('Ação inválida.');}
 if(request.method!=='GET')fail('Método não permitido.',405);
 const c=await env.DB.prepare("SELECT enabled,captured_at,synced_at,row_count,generation FROM access_connector WHERE id='maintenance'").first();return {enabled:!!c.enabled,capturedAt:c.captured_at,syncedAt:c.synced_at,count:c.row_count};
}
