import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {environment} from './helpers.mjs';
import {mergeRequestedUroCap} from '../server/uro-cap-merge-20261103.mjs';
const source='0c055e36-ec89-409c-8af0-ab8acfb3e343',target='018dac8f-a7e2-463f-95cb-336466066c92',entry='6b84c909-676d-4e5f-96be-6bb172eb7339:'+source,token='a'.repeat(64);
function fixture(){
 const env=environment();env.BOREAL_UROCAP_MERGE_TOKEN_SHA256=createHash('sha256').update(token).digest('hex');env.BOREAL_UROCAP_MERGE_EXPIRES_AT=new Date(Date.now()+3600000).toISOString();
 for(const [id,location,created] of [[source,'Aurora','2026-10-29T11:27:14.160Z'],[target,'Boreal','2026-10-28T12:04:25.857Z']])env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,minimum,created_at,condition,manufacturer,location) VALUES (?,'URO-CAP','CAPA PROTETORA COLETOR CT-48','accessory',0,0,?,'new','Clemal',?)").run(id,created,location);
 env.sqlite.prepare("INSERT INTO inventory_items (id,sku,name,kind,balance,minimum,created_at,condition,manufacturer,location) VALUES ('untouched','CAP-CT48','Capa','accessory',3,0,'2026-10-28','new','CLEMAL','Aurora')").run();
 for(const [id,item,delta,kind,context] of [[entry,source,5,'entry',{deleted:true}],['delete:'+entry,source,-5,'entry_cancel',{deleted:true,originalEntry:entry}],['existing-in',target,1,'entry',{}],['existing-out',target,-1,'dispatch',{}]])env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,?,'2026-10-29',? ,?,'Original note',1,'fixture','2026-10-29')").run(id,item,delta,kind,JSON.stringify(context));
 return env;
}
const call=(env,body,auth=token)=>mergeRequestedUroCap(new Request('https://test/api/maintenance/uro-cap-merge-20261103',{method:'POST',headers:{authorization:'Bearer '+auth},body:JSON.stringify(body)}),env);
const merge=async env=>call(env,{action:'merge',confirmation:'MIGRAR URO-CAP AURORA PARA BOREAL',fingerprint:(await call(env,{action:'preview'})).fingerprint});
const snapshot=env=>JSON.stringify(['inventory_items','inventory_movements','security_events'].map(t=>env.sqlite.prepare('SELECT * FROM '+t+' ORDER BY 1').all()));
test('Exact duplicate merge preserves ledger, stock, unrelated catalog and one audit; replay is idempotent',async()=>{
 const env=fixture(),before=snapshot(env),existing=env.sqlite.prepare("SELECT * FROM inventory_movements WHERE id='existing-out'").get();
 const preview=await call(env,{action:'preview'});assert.equal(preview.movements.length,2);assert.equal(snapshot(env),before);
 assert.deepEqual(await merge(env),{done:true,sourceExists:false,targetBalance:0,sourceMovements:0,migratedMovements:2,alreadyApplied:false});
 assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='untouched'").get().balance,3);
 assert.deepEqual(env.sqlite.prepare("SELECT * FROM inventory_movements WHERE id='existing-out'").get(),existing);
 const moved=env.sqlite.prepare('SELECT * FROM inventory_movements WHERE id IN (?,?)').all(entry,'delete:'+entry);assert.equal(moved.reduce((n,m)=>n+m.delta,0),0);for(const m of moved){assert.equal(m.item_id,target);assert.equal(m.note,'Original note');assert.equal(JSON.parse(m.context).catalogMerge.sourceItemId,source);}
 const audit=JSON.parse(env.sqlite.prepare("SELECT target FROM security_events WHERE action='inventory_merge_urocap_20261103'").get().target);assert.equal(audit.source.id,source);assert.equal(audit.movementsBefore.length,2);
 const after=snapshot(env);assert.equal((await call(env,{action:'merge'})).alreadyApplied,true);assert.equal(snapshot(env),after);
});
test('Credential, expiry, changed fingerprint, active references and balance reject without mutations',async()=>{
 for(const scenario of ['auth','expiry','fingerprint','kit','balance','extra']){
  const env=fixture();let operation=()=>merge(env);
  if(scenario==='auth')operation=()=>call(env,{action:'preview'},'b'.repeat(64));
  if(scenario==='expiry')env.BOREAL_UROCAP_MERGE_EXPIRES_AT='2020-01-01';
  if(scenario==='fingerprint')operation=()=>call(env,{action:'merge',confirmation:'MIGRAR URO-CAP AURORA PARA BOREAL',fingerprint:'old'});
  if(scenario==='kit')env.sqlite.prepare("INSERT INTO inventory_kits (id,name,components,created_at) VALUES ('kit','Kit',?,'2026-11-03')").run(JSON.stringify([{itemId:source,quantity:1}]));
  if(scenario==='balance')env.sqlite.prepare('UPDATE inventory_items SET balance=1 WHERE id=?').run(source);
  if(scenario==='extra'){env.sqlite.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES ('extra',?,1,'2026-11-03','entry','{}','',1,'fixture','2026-11-03')").run(source);env.sqlite.prepare('UPDATE inventory_items SET balance=0 WHERE id=?').run(source);}
  const before=snapshot(env);await assert.rejects(operation);assert.equal(snapshot(env),before,scenario);
 }
});
test('Concurrent change blocks the transaction; failure after movement update rolls everything back',async()=>{
 for(const scenario of ['concurrent','audit-failure']){
  const env=fixture();let before=snapshot(env);
  if(scenario==='concurrent'){const batch=env.DB.batch;env.DB.batch=async statements=>{env.sqlite.prepare("UPDATE inventory_movements SET note='Concurrent change' WHERE id=?").run(entry);before=snapshot(env);return batch(statements);};}
  else env.sqlite.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON security_events BEGIN SELECT RAISE(ABORT,'audit failed'); END;");
  await assert.rejects(()=>merge(env));assert.equal(snapshot(env),before);
 }
});
