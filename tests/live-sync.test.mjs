import test from 'node:test';import assert from 'node:assert/strict';
import {environment,request} from './helpers.mjs';import worker from '../server/index.mjs';import {liveSyncState} from '../server/live-sync.mjs';
const admin={role:'admin',id:'11111111-1111-4111-8111-111111111111'};
test('Sync is authenticated, no-store and returns only revision signals for authorized modules',async()=>{
 const env=environment(),r=await worker.fetch(request('/api/sync'),env);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');const data=await r.json();assert.equal(data.version,'1.32');assert.equal(data.intervalMs,5000);assert.deepEqual(Object.keys(data.versions).sort(),['crm','goals','inventory','personal','service','workflow']);
 assert.equal((await worker.fetch(new Request('https://boreal.test/api/sync'),env)).status,401);
 assert.deepEqual(Object.keys((await liveSyncState(env,{...admin,role:'commercial'})).versions).sort(),['crm','goals','inventory','personal','workflow']);assert.deepEqual(Object.keys((await liveSyncState(env,{...admin,role:'stock'})).versions).sort(),['inventory','service','workflow']);await assert.rejects(()=>liveSyncState(env,{role:'unknown'}),e=>e.status===403);
});
test('Monotonic change signals catch edits and removals, are transactional, and do not scan activity payloads',async()=>{
 const env=environment();let a=await liveSyncState(env,admin);env.sqlite.prepare("INSERT INTO inventory_items VALUES ('item','sku','Produto','Bixolon','equipment','new',0,0,'2026-10-23')").run();let b=await liveSyncState(env,admin);assert.equal(b.versions.inventory,a.versions.inventory+1);assert.equal(b.versions.crm,a.versions.crm);
 env.sqlite.prepare("UPDATE inventory_items SET name='Editado' WHERE id='item'").run();a=await liveSyncState(env,admin);assert.equal(a.versions.inventory,b.versions.inventory+1);
 env.sqlite.exec("BEGIN; UPDATE inventory_items SET name='Não confirmado'; ROLLBACK;");assert.equal((await liveSyncState(env,admin)).versions.inventory,a.versions.inventory);
 env.sqlite.prepare("DELETE FROM inventory_items WHERE id='item'").run();assert.equal((await liveSyncState(env,admin)).versions.inventory,a.versions.inventory+1);
 env.sqlite.prepare("INSERT INTO user_activities(user_id,payload,revision,updated_at) VALUES (?,'[]',4,'2026-10-23')").run(admin.id);assert.ok((await liveSyncState(env,admin)).versions.personal.endsWith(':4'));assert.ok((await liveSyncState(env,{...admin,id:'someone-else'})).versions.personal.endsWith(':0'));
});
