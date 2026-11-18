import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {environment,request} from './helpers.mjs';
import worker from '../server/index.mjs';
import {runBackup,backupMcp} from '../server/backups.mjs';
const admin={id:'11111111-1111-4111-8111-111111111111',role:'admin'};
function setup(){
 const env=environment();
 const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
 env.BUCKET.list=async({prefix='',cursor,limit=500}={})=>{
  const keys=[...env.objects.keys()].filter(k=>k.startsWith(prefix)&&(!cursor||k>cursor)).sort(),selected=keys.slice(0,limit);
  return {objects:selected.map(key=>{const o=env.objects.get(key);return {key,size:o.bytes.length,etag:hash(o.bytes),httpMetadata:o.metadata?.httpMetadata||{},customMetadata:o.metadata?.customMetadata||{}};}),truncated:keys.length>limit,...(keys.length>limit?{cursor:selected.at(-1)}:{})};
 };
 env.BUCKET.get=async(key,options={})=>{const o=env.objects.get(key);if(!o)return null;if(options.onlyIf&&options.onlyIf.etagMatches!==hash(o.bytes))return {size:o.bytes.length};const bytes=options.range?o.bytes.slice(options.range.offset,options.range.offset+options.range.length):o.bytes;return {body:bytes,size:o.bytes.length,arrayBuffer:async()=>bytes.slice().buffer};};
 env.sqlite.exec('CREATE TABLE restore_fixture (id INTEGER PRIMARY KEY,value TEXT,large_number INTEGER,binary_data BLOB,optional_value TEXT)');
 env.sqlite.prepare('INSERT INTO restore_fixture VALUES (1,?,?,?,NULL)').run('Acentos e aspas: João d\'Ávila',9223372036854775807n,Buffer.from([0,1,2,255]));
 return env;
}
async function complete(env,options={requestId:crypto.randomUUID()}){let value=await runBackup(env,admin,options);for(let i=0;i<200&&(value.status!=='complete'||value.cleanupPending)&&value.status!=='failed';i++)value=await runBackup(env,admin,{runId:value.id,...options});assert.equal(value.status,'complete',JSON.stringify(value));return value;}
async function download(env,id){const response=await worker.fetch(request('/api/admin/backups/'+id+'/download'),env);assert.equal(response.status,200);assert.match(response.headers.get('content-disposition'),/attachment/);return response.text();}

test('Full backup copies typed rows and binary files, verifies them, and excludes active sessions',async()=>{
 const env=setup();await env.BUCKET.put('documents/test.pdf',new Uint8Array([0,3,9,255]),{httpMetadata:{contentType:'application/pdf'}});
 await env.BUCKET.put('documents/empty.txt',new Uint8Array());
 const result=await complete(env);assert.equal(result.files,2);assert.ok(result.rows>=2);
 const lines=(await download(env,result.id)).trim().split('\n').map(JSON.parse),manifest=lines[0].data;
 assert.equal(manifest.format,'boreal-backup-v1');assert.ok(manifest.schema.some(t=>t.name==='system_backup_runs'));
 const rows=lines.filter(l=>l.type==='part'&&manifest.parts.find(p=>p.part_key===l.key).kind==='database').flatMap(l=>JSON.parse(Buffer.from(l.data,'base64')));
 assert.ok(!rows.some(r=>['app_sessions','auth_attempts'].includes(r.table)||r.table.startsWith('system_backup_')));
 const fixture=rows.find(r=>r.table==='restore_fixture');assert.deepEqual(fixture.data.large_number,['integer','9223372036854775807']);assert.deepEqual(fixture.data.binary_data,['blob','000102FF']);assert.deepEqual(fixture.data.optional_value,['null',null]);
 assert.equal(env.sqlite.prepare('SELECT count(*) AS n FROM system_backup_rows').get().n,0);
 assert.equal(env.sqlite.prepare('SELECT count(*) AS n FROM system_backup_parts WHERE verified=0').get().n,0);
 assert.equal(env.objects.get('documents/test.pdf').bytes[3],255);
});
test('Database snapshot stays consistent when live records change during export',async()=>{
 const env=setup();for(let i=2;i<1100;i++)env.sqlite.prepare('INSERT INTO restore_fixture (id,value) VALUES (?,?)').run(i,'before');
 const first=await runBackup(env,admin,{requestId:crypto.randomUUID()});assert.notEqual(first.status,'complete');
 env.sqlite.prepare('UPDATE restore_fixture SET value=? WHERE id=1').run('changed after snapshot');
 const result=await complete(env,{runId:first.id});const lines=(await download(env,result.id)).trim().split('\n').map(JSON.parse),manifest=lines[0].data;
 const rows=lines.filter(l=>l.type==='part'&&manifest.parts.find(p=>p.part_key===l.key).kind==='database').flatMap(l=>JSON.parse(Buffer.from(l.data,'base64')));
 assert.match(rows.find(r=>r.table==='restore_fixture'&&r.data.id[1]==='1').data.value[1],/João/);
 assert.equal(env.sqlite.prepare('SELECT value FROM restore_fixture WHERE id=1').get().value,'changed after snapshot');
});
test('Daily calls are idempotent and leases prevent another writer entering an active backup',async()=>{
 const env=setup(),first=await complete(env,{daily:true});const repeated=await runBackup(env,admin,{daily:true});assert.equal(repeated.id,first.id);assert.equal(env.sqlite.prepare('SELECT count(*) AS n FROM system_backup_runs').get().n,1);
 const id=crypto.randomUUID();env.sqlite.prepare("INSERT INTO system_backup_runs (id,slot,status,created_at,state,summary,lease_token,lease_until) VALUES (?,?,'capturing',?,'{}','{}','other',?)").run(id,'manual:locked',new Date().toISOString(),Date.now()+60000);
 assert.equal((await runBackup(env,admin,{runId:id})).status,'busy');
});
test('Retention deletes only expired backup objects after a newer backup is verified',async()=>{
 const env=setup();await env.BUCKET.put('documents/keep.pdf',new Uint8Array([42]));const old=await complete(env);
 env.sqlite.prepare('UPDATE system_backup_runs SET created_at=? WHERE id=?').run(new Date(Date.now()-35*86400000).toISOString(),old.id);
 const recent=await complete(env);assert.notEqual(recent.id,old.id);
 assert.equal(env.sqlite.prepare('SELECT id FROM system_backup_runs WHERE id=?').get(old.id),undefined);
 assert.ok(![...env.objects.keys()].some(k=>k.startsWith('system-backups/v1/'+old.id+'/')));assert.ok(env.objects.has('documents/keep.pdf'));
});
test('Missing referenced files and corrupted copies cannot be marked complete',async()=>{
 const missing=setup();missing.sqlite.prepare('UPDATE app_users SET avatar_key=? WHERE id=?').run('user-avatars/missing.png',admin.id);
 let result=await runBackup(missing,admin,{requestId:crypto.randomUUID()});while(result.status!=='failed'&&result.status!=='complete')result=await runBackup(missing,admin,{runId:result.id});assert.equal(result.status,'failed');
 const corrupt=setup(),get=corrupt.BUCKET.get;corrupt.BUCKET.get=async(k,o)=>{const object=await get(k,o);if(object&&k.includes('/database/'))return {...object,arrayBuffer:async()=>new Uint8Array([255]).buffer};return object;};
 result=await runBackup(corrupt,admin,{requestId:crypto.randomUUID()});while(result.status!=='failed'&&result.status!=='complete')result=await runBackup(corrupt,admin,{runId:result.id});assert.equal(result.status,'failed');assert.match(result.error,/integridade/);
});
test('Anonymous requests and non-administrators cannot list, run, or download backups',async()=>{
 const env=setup();for(const url of ['/api/admin/backups','/api/admin/backups/'+crypto.randomUUID()+'/download'])assert.equal((await worker.fetch(new Request('https://boreal.test'+url),env)).status,401);
 assert.equal((await worker.fetch(request('/api/admin/backups'),env)).status,200);
 env.sqlite.prepare("UPDATE app_users SET role='commercial' WHERE id=?").run(admin.id);
 assert.equal((await worker.fetch(request('/api/admin/backups'),env)).status,403);
 assert.equal((await worker.fetch(request('/api/admin/backups/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:crypto.randomUUID()})}),env)).status,403);
});
test('Scheduled MCP calls need the verified identity of an active application administrator',async()=>{
 const env=setup();const call=headers=>backupMcp(new Request('https://boreal.test/mcp',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'boreal_backup_status',arguments:{}}})}),env);
 assert.equal((await (await call({})).json()).result.isError,true);
 env.sqlite.prepare('UPDATE app_users SET auth_user_id=? WHERE id=?').run('owner-platform-id',admin.id);
 const good=await (await call({'oai-authenticated-user-id':'owner-platform-id','oai-authenticated-user-email':'danielle.faria@borealtech.com.br'})).json();assert.equal(good.result.isError,undefined);assert.ok(!JSON.stringify(good).includes('fixture-unused-hash'));
 assert.equal((await (await call({'oai-authenticated-user-id':'wrong-id','oai-authenticated-user-email':'danielle.faria@borealtech.com.br'})).json()).result.isError,true);
});
test('Downloaded backup restores into an isolated SQLite database and rejects damaged data',{skip:!process.env.BOREAL_TEST_PYTHON},async()=>{
 const env=setup();await env.BUCKET.put('documents/file.bin',new Uint8Array([1,0,255]));const result=await complete(env),text=await download(env,result.id);
 const temporary=fs.mkdtempSync(path.resolve('.backup-restore-test-'));
 try{const file=path.join(temporary,'backup.ndjson'),out=path.join(temporary,'restored');fs.writeFileSync(file,text);
  const stats=JSON.parse(execFileSync(process.env.BOREAL_TEST_PYTHON,['tools/restore_backup.py',file,'--output',out],{encoding:'utf8'}));assert.equal(stats.integrity,'ok');assert.equal(stats.files,1);assert.deepEqual([...fs.readFileSync(path.join(out,'files/documents/file.bin'))],[1,0,255]);
  const inspect="import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);r=d.execute('SELECT large_number,hex(binary_data),optional_value FROM restore_fixture').fetchone();assert r==(9223372036854775807,'000102FF',None);print('ok')";assert.match(execFileSync(process.env.BOREAL_TEST_PYTHON,['-c',inspect,path.join(out,'boreal.sqlite')],{encoding:'utf8'}),/ok/);
  const lines=text.trim().split('\n').map(JSON.parse);lines.find(l=>l.type==='part').data='AAAA';fs.writeFileSync(file,lines.map(JSON.stringify).join('\n')+'\n');assert.throws(()=>execFileSync(process.env.BOREAL_TEST_PYTHON,['tools/restore_backup.py',file,'--output',path.join(temporary,'damaged')],{stdio:'pipe'}));
 }finally{assert.ok(temporary.startsWith(process.cwd()+path.sep));fs.rmSync(temporary,{recursive:true,force:true});}
});
