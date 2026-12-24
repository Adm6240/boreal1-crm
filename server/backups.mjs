import {UserError,limitedBody,digest} from './email.mjs';

const PREFIX='system-backups/v1/',FORMAT='boreal-backup-v1',PAGE=100,FILE_CHUNK=4*1024*1024,VOLUME=200;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const quoted=s=>'"'+String(s).replaceAll('"','""')+'"';
const literal=s=>"'"+String(s).replaceAll("'","''")+"'";
const all=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results||[];
const now=()=>new Date().toISOString();
const key=(id,path)=>{if(!uuid.test(id))throw new UserError('Backup inválido.');return PREFIX+id+'/'+path;};
const publicRun=r=>({id:r.id,status:r.status,createdAt:r.created_at,completedAt:r.completed_at,verifiedAt:r.verified_at,attempt:r.attempt,error:r.error||null,...JSON.parse(r.summary||'{}')});
const response=data=>Response.json(data,{headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
async function body(request){if(!request.headers.get('content-type')?.startsWith('application/json'))throw new UserError('Formato inválido.',415);try{return JSON.parse(new TextDecoder().decode(await limitedBody(request,8192)));}catch(e){if(e instanceof UserError)throw e;throw new UserError('Solicitação inválida.');}}
function admin(actor){if(actor?.role!=='admin')throw new UserError('Somente administradores podem acessar backups.',403);}
async function event(env,actor,action,id){await env.DB.prepare('INSERT INTO security_events (actor_id,action,target,created_at) VALUES (?,?,?,?)').bind(actor?.id||'backup-schedule',action,id,now()).run();}
async function checkpoint(env,r,statements=[],state=null,status=null){
 const guard=env.DB.prepare("SELECT CASE WHEN EXISTS (SELECT 1 FROM system_backup_runs WHERE id=? AND lease_token=?) THEN 1 ELSE json('backup_lease_lost') END").bind(r.id,r.lease_token);
 const update=env.DB.prepare('UPDATE system_backup_runs SET state=?,status=?,lease_until=? WHERE id=? AND lease_token=?').bind(JSON.stringify(state||r.state),status||r.status,Date.now()+90000,r.id,r.lease_token);
 await env.DB.batch([guard,...statements,update]);if(state)r.state=state;if(status)r.status=status;
}
function typedColumn(c){const q=quoted(c);return `json_array(typeof(${q}),CASE typeof(${q}) WHEN 'blob' THEN hex(${q}) WHEN 'integer' THEN CAST(${q} AS TEXT) WHEN 'real' THEN printf('%!.17g',${q}) ELSE ${q} END)`;}
async function capture(env,r){
 const schemaQuery="SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END,name";
 const signatureQuery="SELECT json_group_array(json_array(type,name,tbl_name,sql)) AS signature FROM ("+schemaQuery+")";
 const captured=await env.DB.batch([env.DB.prepare(schemaQuery),env.DB.prepare(signatureQuery)]);
 const schema=captured[0].results||[],signature=captured[1].results?.[0]?.signature;
 if(schema.some(s=>/^CREATE\s+VIRTUAL\s+TABLE/i.test(s.sql)))throw new UserError('A base contém uma tabela virtual que precisa de um exportador específico.',503);
 const tables=schema.filter(s=>s.type==='table');
 const info=await env.DB.batch(tables.map(t=>env.DB.prepare('PRAGMA table_xinfo('+quoted(t.name)+')')));
 const statements=[env.DB.prepare("SELECT CASE WHEN ("+signatureQuery.replace(' AS signature','')+")=? THEN 1 ELSE json('backup_schema_changed') END").bind(signature)];
 for(let i=0;i<tables.length;i++){
  const t=tables[i];if(t.name.startsWith('system_backup_')||['app_sessions','auth_attempts'].includes(t.name))continue;
  const columns=(info[i].results||[]).filter(c=>!c.hidden).map(c=>c.name);
  if(!columns.length)continue;
  const payload='json_object('+columns.map(c=>literal(c)+','+typedColumn(c)).join(',')+')';
  statements.push(env.DB.prepare('INSERT INTO system_backup_rows (backup_id,table_name,row_data) SELECT ?,?,'+payload+' FROM '+quoted(t.name)).bind(r.id,t.name));
 }
 const state={schema,dbCursor:0,inventoryCursor:null,inventoryDone:false,verifyCursor:0,rows:0,files:0,bytes:0,tables:tables.filter(t=>!t.name.startsWith('system_backup_')&&!['app_sessions','auth_attempts'].includes(t.name)).length};
 // One D1 batch is one transaction: application rows share the same snapshot.
 await checkpoint(env,r,statements,state,'database');
}
function references(row){
 const keys=new Set();
 const inspect=(value,name='')=>{
  if(typeof value==='string'){
   if(value&&!value.startsWith(PREFIX)&&(/^(object_key|original_key|avatar_key|file_key|r2_key)$/i.test(name)||name==='key'&&value.includes('/')))keys.add(value);
   if(/^[\s]*[\[{]/.test(value)){try{inspect(JSON.parse(value));}catch{}}
  }else if(Array.isArray(value)){for(const item of value)inspect(item);}
  else if(value&&typeof value==='object'){for(const [k,v] of Object.entries(value))inspect(v,k);}
 };
 for(const [name,typed] of Object.entries(JSON.parse(row.row_data)))if(typed[0]==='text')inspect(typed[1],name);
 return keys;
}
async function part(env,r,kind,suffix,bytes,meta={}){
 const partKey=key(r.id,suffix),hash=await digest(bytes);
 await env.BUCKET.put(partKey,bytes,{httpMetadata:{contentType:'application/octet-stream'},customMetadata:{sha256:hash,format:FORMAT}});
 const statement=env.DB.prepare('INSERT INTO system_backup_parts (backup_id,part_key,kind,size,sha256,metadata,verified) VALUES (?,?,?,?,?,?,0) ON CONFLICT(backup_id,part_key) DO UPDATE SET size=excluded.size,sha256=excluded.sha256,metadata=excluded.metadata,verified=0').bind(r.id,partKey,kind,bytes.byteLength,hash,JSON.stringify(meta));
 return {statement,size:bytes.byteLength};
}
async function databasePage(env,r){
 const rows=await all(env,'SELECT id,table_name,row_data FROM system_backup_rows WHERE backup_id=? AND id>? ORDER BY id LIMIT ?',r.id,r.state.dbCursor,PAGE);
 if(!rows.length){await checkpoint(env,r,[],null,'inventory');return;}
 const bytes=new TextEncoder().encode(JSON.stringify(rows.map(row=>({table:row.table_name,data:JSON.parse(row.row_data)}))));
 const p=await part(env,r,'database','database/'+r.state.dbCursor+'-'+rows.at(-1).id+'.json',bytes);
 const refs=new Set(rows.flatMap(row=>[...references(row)]));
 const statements=[p.statement,...[...refs].map(k=>env.DB.prepare('INSERT INTO system_backup_files (backup_id,object_key,required,metadata,copied_bytes,done) VALUES (?,?,1,\'{}\',0,0) ON CONFLICT(backup_id,object_key) DO UPDATE SET required=1').bind(r.id,k))];
 await checkpoint(env,r,statements,{...r.state,dbCursor:rows.at(-1).id,rows:r.state.rows+rows.length,bytes:r.state.bytes+p.size});
}
async function inventory(env,r){
 const result=await env.BUCKET.list({limit:500,...(r.state.inventoryCursor?{cursor:r.state.inventoryCursor}:{}),include:['httpMetadata','customMetadata']});
 const statements=[];
 for(const object of result.objects||[]){
  if(object.key.startsWith(PREFIX))continue;
  statements.push(env.DB.prepare('INSERT INTO system_backup_files (backup_id,object_key,size,etag,required,metadata,copied_bytes,done) VALUES (?,?,?,?,0,?,0,0) ON CONFLICT(backup_id,object_key) DO UPDATE SET size=excluded.size,etag=excluded.etag,metadata=excluded.metadata').bind(r.id,object.key,object.size,object.etag,JSON.stringify({httpMetadata:object.httpMetadata||{},customMetadata:object.customMetadata||{}})));
 }
 await checkpoint(env,r,statements,{...r.state,inventoryCursor:result.truncated?result.cursor:null,inventoryDone:!result.truncated},result.truncated?'inventory':'files');
 if(!result.truncated){const missing=await env.DB.prepare('SELECT count(*) AS n FROM system_backup_files WHERE backup_id=? AND size IS NULL AND required=1').bind(r.id).first();if(missing.n)throw new UserError('Um arquivo vinculado foi removido durante a cópia. O backup não foi marcado como completo.',409);}
}
async function filePage(env,r){
 const file=await env.DB.prepare('SELECT * FROM system_backup_files WHERE backup_id=? AND done=0 ORDER BY id LIMIT 1').bind(r.id).first();
 if(!file){await checkpoint(env,r,[],null,'verify');return;}
 if(file.size===null)throw new UserError('Arquivo vinculado indisponível durante o backup.',409);
 const offset=file.copied_bytes,length=Math.min(FILE_CHUNK,file.size-offset);
 const object=await env.BUCKET.get(file.object_key,{onlyIf:{etagMatches:file.etag},...(file.size?{range:{offset,length}}:{})});
 if(!object||!object.body)throw new UserError('Um arquivo mudou durante o backup. Será necessário tentar novamente.',409);
 const bytes=new Uint8Array(await object.arrayBuffer());
 if(bytes.byteLength!==length)throw new UserError('Arquivo recebido com tamanho incompleto.',503);
 const p=await part(env,r,'file','files/'+file.id+'/'+offset+'.bin',bytes,{key:file.object_key,offset,totalSize:file.size,...JSON.parse(file.metadata)});
 const done=offset+bytes.byteLength>=file.size;
 await checkpoint(env,r,[p.statement,env.DB.prepare('UPDATE system_backup_files SET copied_bytes=?,done=? WHERE id=? AND backup_id=?').bind(offset+bytes.byteLength,done?1:0,file.id,r.id)],{...r.state,files:r.state.files+(done?1:0),bytes:r.state.bytes+p.size});
}
async function verifyPage(env,r){
 const p=await env.DB.prepare('SELECT * FROM system_backup_parts WHERE backup_id=? AND verified=0 ORDER BY id LIMIT 1').bind(r.id).first();
 if(!p){await finish(env,r);return;}
 if(!p.part_key.startsWith(key(r.id,'')))throw new UserError('Caminho de backup inválido.',503);
 const object=await env.BUCKET.get(p.part_key);if(!object)throw new UserError('Uma parte da cópia está ausente.',503);
 const bytes=new Uint8Array(await object.arrayBuffer());if(bytes.byteLength!==p.size||await digest(bytes)!==p.sha256)throw new UserError('A verificação de integridade do backup falhou.',503);
 await checkpoint(env,r,[env.DB.prepare('UPDATE system_backup_parts SET verified=1 WHERE id=? AND backup_id=?').bind(p.id,r.id)]);
}
async function finish(env,r){
 const parts=(await all(env,'SELECT part_key,kind,size,sha256,metadata FROM system_backup_parts WHERE backup_id=? ORDER BY id',r.id)).map(p=>({...p,metadata:JSON.parse(p.metadata)}));
 const summary={tables:r.state.tables,rows:r.state.rows,files:r.state.files,bytes:r.state.bytes,parts:parts.length,volumes:Math.max(1,Math.ceil(parts.length/VOLUME)),retentionDays:30,timezone:'America/Sao_Paulo'};
 const stamp=now(),manifest={format:FORMAT,project:'Boreal Workstation',id:r.id,createdAt:r.created_at,completedAt:stamp,verifiedAt:stamp,summary,schema:r.state.schema,excludedData:['app_sessions','auth_attempts','system_backup_*'],parts};
 const manifestBytes=new TextEncoder().encode(JSON.stringify(manifest)),hash=await digest(manifestBytes);
 await env.BUCKET.put(key(r.id,'manifest.json'),manifestBytes,{httpMetadata:{contentType:'application/json'},customMetadata:{sha256:hash}});
 const saved=await env.BUCKET.get(key(r.id,'manifest.json'));if(!saved||await digest(new Uint8Array(await saved.arrayBuffer()))!==hash)throw new UserError('O índice do backup não passou na verificação.',503);
 await checkpoint(env,r,[env.DB.prepare("UPDATE system_backup_runs SET completed_at=?,verified_at=?,summary=?,manifest_hash=? WHERE id=? AND lease_token=?").bind(stamp,stamp,JSON.stringify(summary),hash,r.id,r.lease_token),env.DB.prepare('DELETE FROM system_backup_rows WHERE backup_id=?').bind(r.id),env.DB.prepare('DELETE FROM system_backup_files WHERE backup_id=?').bind(r.id)],null,'complete');
 await event(env,null,'backup_completed',r.id);
}
async function prune(env,currentId){
 const cutoff=new Date(Date.now()-30*86400000).toISOString(),failedCutoff=new Date(Date.now()-7*86400000).toISOString();
 const old=await env.DB.prepare("SELECT id FROM system_backup_runs WHERE id!=? AND ((status IN ('complete','deleting') AND created_at<?) OR (status='failed' AND created_at<?)) ORDER BY created_at LIMIT 1").bind(currentId,cutoff,failedCutoff).first();
 if(!old)return false;
 const prefix=key(old.id,'');const objects=await env.BUCKET.list({prefix,limit:500});const keys=(objects.objects||[]).map(o=>o.key);
 if(keys.some(k=>!k.startsWith(prefix)))throw new UserError('Rotação de backup recusada por caminho inválido.',503);
 await env.DB.prepare("UPDATE system_backup_runs SET status='deleting' WHERE id=?").bind(old.id).run();
 if(keys.length)await env.BUCKET.delete(keys);
 if(!objects.truncated)await env.DB.batch(['system_backup_rows','system_backup_files','system_backup_parts'].map(t=>env.DB.prepare('DELETE FROM '+t+' WHERE backup_id=?').bind(old.id)).concat(env.DB.prepare('DELETE FROM system_backup_runs WHERE id=?').bind(old.id)));
 return true;
}
export async function runBackup(env,actor,{runId,requestId,daily=false}={}){
 admin(actor);if(!env.DB||!env.BUCKET)throw new UserError('Armazenamento indisponível.',503);
 let row;
 if(runId){if(!uuid.test(runId))throw new UserError('Identificador inválido.');row=await env.DB.prepare('SELECT * FROM system_backup_runs WHERE id=?').bind(runId).first();if(!row)throw new UserError('Backup não encontrado.',404);}
 else{
  if(!daily&&!uuid.test(requestId||''))throw new UserError('Identificador da solicitação inválido.');
  const slot=daily?'daily:'+new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()):'manual:'+requestId;
  row=await env.DB.prepare('SELECT * FROM system_backup_runs WHERE slot=? ORDER BY attempt DESC LIMIT 1').bind(slot).first();
  if(!row||daily&&row.status==='failed'&&row.attempt<3){const attempt=row?row.attempt+1:1,id=crypto.randomUUID();await env.DB.prepare("INSERT INTO system_backup_runs (id,slot,attempt,status,created_at,state,summary,lease_until) VALUES (?,?,?,'capturing',?,'{}','{}',0) ON CONFLICT(slot,attempt) DO NOTHING").bind(id,slot,attempt,now()).run();row=await env.DB.prepare('SELECT * FROM system_backup_runs WHERE slot=? AND attempt=?').bind(slot,attempt).first();}
 }
 if(row.status==='complete'){const cleanupPending=await prune(env,row.id);return {...publicRun(row),cleanupPending};}
 if(row.status==='failed'||row.status==='deleting')return publicRun(row);
 const lease=crypto.randomUUID();row=await env.DB.prepare('UPDATE system_backup_runs SET lease_token=?,lease_until=? WHERE id=? AND (lease_until<? OR lease_token IS NULL) RETURNING *').bind(lease,Date.now()+90000,row.id,Date.now()).first();
 if(!row)return {status:'busy',runId:runId||null,retryAfterSeconds:10};
 row.state=JSON.parse(row.state);const started=Date.now();
 try{
  for(let i=0;i<12&&Date.now()-started<7000&&row.status!=='complete';i++){
   if(row.status==='capturing')await capture(env,row);
   else if(row.status==='database')await databasePage(env,row);
   else if(row.status==='inventory')await inventory(env,row);
   else if(row.status==='files')await filePage(env,row);
   else if(row.status==='verify')await verifyPage(env,row);
   else throw new UserError('Etapa de backup desconhecida.',503);
  }
 }catch(e){await env.DB.prepare("UPDATE system_backup_runs SET status='failed',error=?,lease_token=NULL,lease_until=0 WHERE id=? AND lease_token=?").bind(e instanceof UserError?e.message:'Falha temporária ao copiar ou verificar os dados.',row.id,lease).run();await event(env,actor,'backup_failed',row.id);}
 finally{await env.DB.prepare('UPDATE system_backup_runs SET lease_token=NULL,lease_until=0 WHERE id=? AND lease_token=?').bind(row.id,lease).run();}
 const result=await env.DB.prepare('SELECT * FROM system_backup_runs WHERE id=?').bind(row.id).first();
 return {...publicRun(result),progress:{rows:row.state.rows||0,files:row.state.files||0,bytes:row.state.bytes||0},...(result.status==='complete'?{cleanupPending:await prune(env,row.id)}:{})};
}
function base64(bytes){let text='';for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(text);}
async function manifest(env,row){const object=await env.BUCKET.get(key(row.id,'manifest.json'));if(!object)throw new UserError('Índice do backup não encontrado.',404);const bytes=new Uint8Array(await object.arrayBuffer());if(await digest(bytes)!==row.manifest_hash)throw new UserError('Índice do backup inválido.',503);return JSON.parse(new TextDecoder().decode(bytes));}
export async function backupApi(request,env,url,actor){
 admin(actor);
 if(url.pathname==='/api/admin/backups'&&request.method==='GET')return response({backups:(await all(env,'SELECT * FROM system_backup_runs ORDER BY created_at DESC LIMIT 100')).map(publicRun),policy:{dailyTime:'03:00',timezone:'America/Sao_Paulo',retentionDays:30,storage:'private-r2'}});
 if(url.pathname==='/api/admin/backups/run'&&request.method==='POST')return response(await runBackup(env,actor,await body(request)));
 const match=url.pathname.match(/^\/api\/admin\/backups\/([a-f0-9-]{36})\/(download|manifest)$/);
 if(!match||request.method!=='GET')throw new UserError('Recurso de backup não encontrado.',404);
 const row=await env.DB.prepare("SELECT * FROM system_backup_runs WHERE id=? AND status='complete'").bind(match[1]).first();if(!row)throw new UserError('Backup completo não encontrado.',404);
 const data=await manifest(env,row);
 if(match[2]==='manifest')return response({backup:publicRun(row),format:data.format,volumes:data.summary.volumes});
 const volume=Number(url.searchParams.get('volume')||'1');if(!Number.isSafeInteger(volume)||volume<1||volume>data.summary.volumes)throw new UserError('Volume inválido.');
 const parts=data.parts.slice((volume-1)*VOLUME,volume*VOLUME);await event(env,actor,'backup_downloaded',row.id+':'+volume);
 const encoder=new TextEncoder();const stream=new ReadableStream({async start(controller){try{controller.enqueue(encoder.encode(JSON.stringify({type:'manifest',volume,volumes:data.summary.volumes,data})+'\n'));for(const p of parts){if(!p.part_key.startsWith(key(row.id,'')))throw new Error('Invalid backup path');const object=await env.BUCKET.get(p.part_key);if(!object)throw new Error('Missing backup part');const bytes=new Uint8Array(await object.arrayBuffer());if(await digest(bytes)!==p.sha256)throw new Error('Backup checksum mismatch');controller.enqueue(encoder.encode(JSON.stringify({type:'part',key:p.part_key,data:base64(bytes)})+'\n'));}controller.close();}catch(e){controller.error(e);}}});
 return new Response(stream,{headers:{'Content-Type':'application/x-ndjson','Content-Disposition':`attachment; filename="Boreal-${row.created_at.slice(0,10)}-${row.id}-volume-${volume}.ndjson"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}

/** Re-read stored parts without changing backup or business data.
 * Call sequentially with the returned runId and nextCursor until status=complete.
 */
export async function validateBackup(env,actor,{runId,cursor=0}={}){
 admin(actor);
 if(runId!==undefined&&!uuid.test(runId))throw new UserError('Identificador inválido.');
 if(!Number.isSafeInteger(cursor)||cursor<0)throw new UserError('Cursor inválido.');
 const row=runId
  ?await env.DB.prepare("SELECT * FROM system_backup_runs WHERE id=? AND status='complete'").bind(runId).first()
  :await env.DB.prepare("SELECT * FROM system_backup_runs WHERE status='complete' ORDER BY completed_at DESC LIMIT 1").first();
 if(!row)throw new UserError('Backup completo não encontrado.',404);
 const data=await manifest(env,row);
 const fail=()=>{throw new UserError('O manifesto do backup contém uma divergência.',503);};
 if(data.format!==FORMAT||data.id!==row.id||!Array.isArray(data.parts)||!Array.isArray(data.schema)||!data.summary)fail();
 const parts=data.parts, summary=data.summary, seen=new Set(), files=new Map();
 let totalBytes=0;
 for(const p of parts){
  if(!p||typeof p.part_key!=='string'||!p.part_key.startsWith(key(row.id,''))||seen.has(p.part_key)||!['database','file'].includes(p.kind)||!Number.isSafeInteger(p.size)||p.size<0||typeof p.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(p.sha256))fail();
  seen.add(p.part_key);totalBytes+=p.size;
  if(p.kind==='file'){
   const m=p.metadata;
   if(!m||typeof m.key!=='string'||!m.key||!Number.isSafeInteger(m.offset)||m.offset<0||!Number.isSafeInteger(m.totalSize)||m.totalSize<0)fail();
   if(!files.has(m.key))files.set(m.key,[]);
   files.get(m.key).push({offset:m.offset,size:p.size,total:m.totalSize});
  }
 }
 for(const chunks of files.values()){
  chunks.sort((a,b)=>a.offset-b.offset);let offset=0;const total=chunks[0].total;
  for(const c of chunks){if(c.offset!==offset||c.total!==total)fail();offset+=c.size;}
  if(offset!==total||(total===0&&chunks.length!==1))fail();
 }
 if(summary.parts!==parts.length||summary.files!==files.size||summary.bytes!==totalBytes||summary.volumes!==Math.max(1,Math.ceil(parts.length/VOLUME))||cursor>parts.length)fail();
 const end=Math.min(cursor+8,parts.length);let checkedBytes=0,dbRows=0,fileParts=0;
 for(let i=cursor;i<end;i++){
  const p=parts[i],object=await env.BUCKET.get(p.part_key);
  if(!object)throw new UserError('Uma parte do backup está ausente (índice '+i+').',503);
  const bytes=new Uint8Array(await object.arrayBuffer());
  if(bytes.byteLength!==p.size||await digest(bytes)!==p.sha256)throw new UserError('Falha de integridade na parte '+i+'.',503);
  if(p.kind==='database'){
   let rows;try{rows=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new UserError('Parte de banco inválida (índice '+i+').',503);}
   if(!Array.isArray(rows)||rows.some(r=>!r||typeof r.table!=='string'||!r.data||typeof r.data!=='object'))throw new UserError('Registros inválidos na parte '+i+'.',503);
   dbRows+=rows.length;
  }else fileParts++;
  checkedBytes+=bytes.byteLength;
 }
 return {runId:row.id,status:end===parts.length?'complete':'in_progress',cursor,nextCursor:end===parts.length?null:end,partsTotal:parts.length,partsCheckedInBatch:end-cursor,bytesCheckedInBatch:checkedBytes,databaseRowsInBatch:dbRows,filePartsInBatch:fileParts,manifestValid:true,manifestSummary:{rows:summary.rows,files:summary.files,parts:summary.parts,volumes:summary.volumes},externalCopyChecked:false};
}

export async function backupMcp(request,env){
 let input;try{input=JSON.parse(new TextDecoder().decode(await limitedBody(request,16384)));}catch{return Response.json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}});}
 const result=value=>Response.json({jsonrpc:'2.0',id:input.id??null,result:value},{headers:{'Cache-Control':'no-store'}});
 const tools=[{name:'boreal_backup_validate',description:'Relê manifesto e partes do backup privado, verificando SHA-256 e tamanhos sem alterações. Repetir com runId e nextCursor até complete. Não verifica cópias externas.',inputSchema:{type:'object',properties:{runId:{type:'string'},cursor:{type:'integer',minimum:0}},additionalProperties:false}},{name:'boreal_backup_run',description:'Cria ou continua o backup diário privado do Boreal, incluindo dados e arquivos. Repetir até status complete e cleanupPending false. Não restaura nem altera os dados comerciais.',inputSchema:{type:'object',properties:{runId:{type:'string'}},additionalProperties:false}},{name:'boreal_backup_status',description:'Consulta somente o estado e os totais dos backups, sem retornar dados comerciais.',inputSchema:{type:'object',properties:{},additionalProperties:false}}];
 if(input.method==='server/discover')return result({supportedVersions:['2026-07-28'],capabilities:{tools:{}}});
 if(input.method==='initialize')return result({protocolVersion:input.params?.protocolVersion||'2026-07-28',capabilities:{tools:{}},serverInfo:{name:'Boreal Backup',version:'1.0.0'}});
 if(input.method==='notifications/initialized')return new Response(null,{status:202});
 if(input.method==='tools/list')return result({tools});
 try{
  if(input.method!=='tools/call')return Response.json({jsonrpc:'2.0',id:input.id??null,error:{code:-32601,message:'Method not found'}});
  const id=request.headers.get('oai-authenticated-user-id'),email=request.headers.get('oai-authenticated-user-email');
  if(!id||!email)throw new UserError('Autenticação da plataforma necessária.',401);
  const actor=await env.DB.prepare("SELECT id,role FROM app_users WHERE auth_user_id=? AND lower(email)=? AND role='admin' AND active=1 AND deleted_at IS NULL AND must_change_password=0").bind(id,email.toLowerCase()).first();admin(actor);
  let value;if(input.params?.name==='boreal_backup_validate')value=await validateBackup(env,actor,input.params.arguments||{});
  else if(input.params?.name==='boreal_backup_run')value=await runBackup(env,actor,{runId:input.params.arguments?.runId,daily:true});
  else if(input.params?.name==='boreal_backup_status')value={backups:(await all(env,'SELECT * FROM system_backup_runs ORDER BY created_at DESC LIMIT 5')).map(publicRun)};
  else throw new UserError('Ferramenta desconhecida.',404);
  return result({content:[{type:'text',text:JSON.stringify(value)}]});
 }catch(e){return result({content:[{type:'text',text:e instanceof UserError?e.message:'Não foi possível executar o backup agora.'}],isError:true});}
}
