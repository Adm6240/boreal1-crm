import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateBackup} from '../server/backups.mjs';
const id='11111111-1111-4111-8111-111111111111';
const hash=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const objects=new Map(),prefix='system-backups/v1/'+id+'/';
 const parts=Array.from({length:9},(_,i)=>{
  const bytes=Buffer.from(JSON.stringify([{table:'customers',data:{id:['integer',String(i)]}}]));
  const part_key=prefix+'database/'+i+'.json';objects.set(part_key,bytes);
  return {part_key,kind:'database',size:bytes.length,sha256:hash(bytes),metadata:{}};
 });
 const manifest={format:'boreal-backup-v1',id,schema:[],parts,summary:{parts:9,files:0,rows:9,bytes:parts.reduce((n,p)=>n+p.size,0),volumes:1}};
 const bytes=Buffer.from(JSON.stringify(manifest));objects.set(prefix+'manifest.json',bytes);
 const row={id,manifest_hash:hash(bytes)};
 const env={DB:{prepare:()=>({bind:()=>({first:async()=>row}),first:async()=>row})},BUCKET:{get:async k=>objects.has(k)?{arrayBuffer:async()=>objects.get(k)}:null}};
 return {env,objects,parts,manifest,row,prefix};
}
const admin={role:'admin'};
test('Validation requires admin and checks every part in bounded batches',async()=>{
 const {env}=fixture();
 await assert.rejects(validateBackup(env,{role:'commercial'}));
 const a=await validateBackup(env,admin);assert.equal(a.status,'in_progress');assert.equal(a.nextCursor,8);assert.equal(a.databaseRowsInBatch,8);
 const b=await validateBackup(env,admin,{runId:id,cursor:a.nextCursor});assert.equal(b.status,'complete');assert.equal(b.databaseRowsInBatch,1);
});
test('Validation rejects corrupted or missing parts and manifest',async()=>{
 for(const damage of ['corrupt','missing','manifest']){
  const f=fixture();
  if(damage==='corrupt')f.objects.set(f.parts[0].part_key,Buffer.from('bad'));
  if(damage==='missing')f.objects.delete(f.parts[0].part_key);
  if(damage==='manifest')f.objects.set(f.prefix+'manifest.json',Buffer.from('{}'));
  await assert.rejects(validateBackup(f.env,admin));
 }
});
test('Invalid cursor is rejected',async()=>{
 const {env}=fixture();for(const cursor of [-1,0.5,10])await assert.rejects(validateBackup(env,admin,{runId:id,cursor}));
});
