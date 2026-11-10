import test from 'node:test';import assert from 'node:assert/strict';import {createECDH} from 'node:crypto';
import {pushPilotApi} from '../server/push-pilot.mjs';import {environment,request} from './helpers.mjs';
const admin={id:'11111111-1111-4111-8111-111111111111',role:'admin'};
const path=p=>new URL('https://boreal.test/api/push-pilot'+p);
const post=(p,b={})=>request('/api/push-pilot'+p,{method:'POST',body:JSON.stringify(b)});
function add(env,id,role,active=1){env.sqlite.prepare('INSERT INTO app_users (id,email,name,role,active,must_change_password,password_hash,created_by,created_at,updated_at) VALUES (?,?,?,?,?,0,?,?,?,?)').run(id,id+'@example.test',id,role,active,'fixture-hash','test','2026-01-01','2026-01-01');return {id,role};}
function subscription(id){const e=createECDH('prime256v1');e.generateKeys();return {endpoint:'https://fcm.googleapis.com/fcm/send/'+id,keys:{p256dh:e.getPublicKey().toString('base64url'),auth:Buffer.alloc(16,7).toString('base64url')}};}
test('All sectors opt in; only admin broadcasts; inactive and non-subscribed accounts receive nothing; confirmations are private',async()=>{
 const env=environment(),users=[admin,...['ceo','executive-director','coordinator','commercial','stock','maintenance','dispatch','accounting'].map(r=>add(env,'user-'+r,r))];
 for(const actor of users){const d=await pushPilotApi(post('/subscribe',{subscription:subscription(actor.id)}),env,actor,path('/subscribe'));assert.ok(d.deviceId);const own=await pushPilotApi(request('/api/push-pilot'),env,actor,path(''));assert.equal(own.canBroadcast,actor.role==='admin');if(actor.role!=='admin'){assert.equal(own.group,undefined);await assert.rejects(()=>pushPilotApi(post('/test-all'),env,actor,path('/test-all'),{waitUntil(){}}),e=>e.status===403);}}
 const inactive=add(env,'inactive','maintenance');await pushPilotApi(post('/subscribe',{subscription:subscription('inactive')}),env,inactive,path('/subscribe'));env.sqlite.prepare('UPDATE app_users SET active=0 WHERE id=?').run(inactive.id);add(env,'no-device','stock');
 const config=await pushPilotApi(request('/api/push-pilot'),env,admin,path(''));assert.equal(config.group.sectors.find(s=>s.role==='stock').devices,1);assert.equal(config.group.sectors.find(s=>s.role==='stock').users,2);
 const waits=[],original=globalThis.fetch;let sends=0;globalThis.fetch=async()=>{sends++;return new Response(null,{status:201});};
 try{const batch=await pushPilotApi(post('/test-all'),env,admin,path('/test-all'),{waitUntil(p){waits.push(p);}});assert.equal(batch.devices,9);assert.equal(sends,0);await assert.rejects(()=>pushPilotApi(post('/test-all'),env,admin,path('/test-all'),{waitUntil(){}}),e=>e.status===429);
 const stock=users.find(u=>u.role==='stock'),other=users.find(u=>u.role==='dispatch'),stockJob=env.sqlite.prepare('SELECT id,device_id AS deviceId FROM push_pilot_tests WHERE user_id=?').get(stock.id);await assert.rejects(()=>pushPilotApi(post('/confirm',stockJob),env,other,path('/confirm')),/Selecione/);
 env.sqlite.prepare("UPDATE app_users SET active=0 WHERE role='accounting'").run();await Promise.all(waits);assert.equal(sends,8);
 await pushPilotApi(post('/confirm',stockJob),env,stock,path('/confirm'));const own=await pushPilotApi(request('/api/push-pilot'),env,stock,path(''));assert.ok(own.latest.confirmedAt);
 const summary=(await pushPilotApi(request('/api/push-pilot'),env,admin,path(''))).group;assert.equal(summary.sectors.find(s=>s.role==='stock').confirmed,1);assert.equal(summary.sectors.find(s=>s.role==='accounting').failed,1);assert.equal(summary.sectors.reduce((n,s)=>n+(s.accepted||0),0),8);
 }finally{globalThis.fetch=original;}
});
test('Multiple computers for the same account keep their latest test and confirmation separate',async()=>{
 const env=environment(),a=await pushPilotApi(post('/subscribe',{subscription:subscription('computer-a')}),env,admin,path('/subscribe')),b=await pushPilotApi(post('/subscribe',{subscription:subscription('computer-b')}),env,admin,path('/subscribe'));
 for(const [id,d] of [['test-a',a],['test-b',b]])env.sqlite.prepare('INSERT INTO push_pilot_tests (id,user_id,device_id,status,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(id,admin.id,d.deviceId,'accepted',Date.now(),Date.now());
 const own=await pushPilotApi(request('/api/push-pilot'),env,admin,path('?deviceId='+a.deviceId));assert.equal(own.latest.id,'test-a');await assert.rejects(()=>pushPilotApi(post('/confirm',{id:'test-a',deviceId:b.deviceId}),env,admin,path('/confirm')),/Selecione/);await pushPilotApi(post('/confirm',{id:'test-a',deviceId:a.deviceId}),env,admin,path('/confirm'));assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM push_pilot_confirmations').get().n,1);
});
