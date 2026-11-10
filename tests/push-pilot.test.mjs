import test from 'node:test';
import assert from 'node:assert/strict';
import {createECDH,hkdfSync,createDecipheriv,createPublicKey,verify} from 'node:crypto';
import {b64,encryptPush,vapidAuthorization,validEndpoint} from '../server/web-push.mjs';
import {pushPilotApi,deliverPilot} from '../server/push-pilot.mjs';
import {environment,request} from './helpers.mjs';
const auth={id:'11111111-1111-4111-8111-111111111111',role:'admin'};
const url=path=>new URL('https://boreal.test/api/push-pilot'+path);
function subscription(){const ecdh=createECDH('prime256v1');ecdh.generateKeys();return {ecdh,sub:{endpoint:'https://fcm.googleapis.com/fcm/send/test-only',keys:{p256dh:ecdh.getPublicKey().toString('base64url'),auth:Buffer.alloc(16,7).toString('base64url')}}};}
const post=(path,data)=>request('/api/push-pilot'+path,{method:'POST',body:JSON.stringify(data)});
test('Web Push payload decrypts independently and VAPID verifies with endpoint audience',async()=>{
 const {ecdh,sub}=subscription(),payload={title:'Novo pedido',body:'Teste de manutenção'},wire=Buffer.from(await encryptPush(sub,payload));assert.equal(wire.readUInt32BE(16),4096);assert.equal(wire[20],65);
 const server=wire.subarray(21,86),shared=ecdh.computeSecret(server),ikm=hkdfSync('sha256',shared,Buffer.from(sub.keys.auth,'base64url'),Buffer.concat([Buffer.from('WebPush: info\0'),ecdh.getPublicKey(),server]),32),salt=wire.subarray(0,16),cek=hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: aes128gcm\0'),16),nonce=hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: nonce\0'),12),cipher=wire.subarray(86),dec=createDecipheriv('aes-128-gcm',cek,nonce);dec.setAuthTag(cipher.subarray(-16));const plain=Buffer.concat([dec.update(cipher.subarray(0,-16)),dec.final()]);assert.equal(plain.at(-1),2);assert.deepEqual(JSON.parse(plain.subarray(0,-1).toString()),payload);
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),jwk=await crypto.subtle.exportKey('jwk',pair.privateKey),header=await vapidAuthorization(jwk,b64(await crypto.subtle.exportKey('raw',pair.publicKey)),sub.endpoint),jwt=header.split('t=')[1].split(',')[0],parts=jwt.split('.');assert.equal(JSON.parse(Buffer.from(parts[1],'base64url')).aud,'https://fcm.googleapis.com');assert.equal(verify('sha256',Buffer.from(parts[0]+'.'+parts[1]),{key:createPublicKey({key:jwk,format:'jwk'}),dsaEncoding:'ieee-p1363'},Buffer.from(parts[2],'base64url')),true);
});
test('Pilot limits destinations, stores no private keys in configuration, scopes devices and disables pending delivery',async()=>{
 const env=environment(),{sub}=subscription();for(const endpoint of ['http://fcm.googleapis.com/test','https://127.0.0.1/','https://fcm.googleapis.com.evil.test/','https://user:pass@fcm.googleapis.com/'])assert.equal(validEndpoint(endpoint),false);
 await assert.rejects(()=>pushPilotApi(request('/api/push-pilot'),env,{id:'other',role:'unknown'},url('')),e=>e.status===403);
 const config=await pushPilotApi(request('/api/push-pilot'),env,auth,url(''));assert.equal(config.publicKey.length,87);assert.equal(config.privateKey,undefined);
 const device=await pushPilotApi(post('/subscribe',{subscription:sub}),env,auth,url('/subscribe'));await assert.rejects(()=>pushPilotApi(post('/test',device),env,{id:'other',role:'admin'},url('/test'),{waitUntil(){}}),/Ative/);
 env.sqlite.prepare('INSERT INTO push_pilot_tests VALUES (?,?,?,?,?,?,?)').run('pending',auth.id,device.deviceId,'scheduled',Date.now(),Date.now(),null);
 await pushPilotApi(post('/unsubscribe',device),env,auth,url('/unsubscribe'));await deliverPilot(env,'pending','https://boreal.test');assert.equal(env.sqlite.prepare('SELECT status FROM push_pilot_tests').get().status,'disabled');
});
test('Pilot schedules a true server push after response, rate limits and records push-service acceptance',async()=>{
 const env=environment(),{sub}=subscription(),device=await pushPilotApi(post('/subscribe',{subscription:sub}),env,auth,url('/subscribe'));const promises=[],original=globalThis.fetch;let sends=0;globalThis.fetch=async(endpoint,options)=>{assert.equal(endpoint,sub.endpoint);assert.equal(options.headers['Content-Encoding'],'aes128gcm');sends++;return new Response(null,{status:201});};
 try{const result=await pushPilotApi(post('/test',device),env,auth,url('/test'),{waitUntil(p){promises.push(p);}});assert.equal(result.delaySeconds,15);assert.equal(sends,0);await assert.rejects(()=>pushPilotApi(post('/test',device),env,auth,url('/test'),{waitUntil(){}}),e=>e.status===429);await Promise.all(promises);assert.equal(sends,1);assert.equal(env.sqlite.prepare('SELECT status FROM push_pilot_tests WHERE id=?').get(result.id).status,'accepted');}finally{globalThis.fetch=original;}
});
test('Worker exposes the push worker publicly but requires a session and same origin for pilot actions',async()=>{
 const {default:worker}=await import('../server/index.mjs'),env=environment();
 const script=await worker.fetch(new Request('https://boreal.test/push-pilot-sw.js'),env);assert.equal(script.status,200);assert.match(script.headers.get('content-type'),/javascript/);
 const denied=await worker.fetch(new Request('https://boreal.test/api/push-pilot'),env);assert.equal(denied.status,401);
 const allowed=await worker.fetch(request('/api/push-pilot'),env);assert.equal(allowed.status,200);assert.equal(Object.keys(await allowed.json()).includes('privateKey'),false);
 const cross=await worker.fetch(request('/api/push-pilot/test',{method:'POST',headers:{Origin:'https://evil.test'},body:'{}'}),env,{waitUntil(){}});assert.equal(cross.status,403);
});
test('Push uses the Workers-supported manual redirect mode and never follows redirects with VAPID credentials',async()=>{
 const {sendPush}=await import('../server/web-push.mjs'),{sub}=subscription(),pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),keys={privateKey:await crypto.subtle.exportKey('jwk',pair.privateKey),publicKey:b64(await crypto.subtle.exportKey('raw',pair.publicKey))};let calls=0;
 const response=await sendPush(sub,keys,{test:true},async(endpoint,options)=>{calls++;assert.equal(options.redirect,'manual');return new Response(null,{status:201});});assert.equal(response.status,201);
 await assert.rejects(()=>sendPush(sub,keys,{test:true},async(endpoint,options)=>{calls++;assert.equal(options.redirect,'manual');return new Response(null,{status:307,headers:{Location:'https://evil.test/'}});}),/redirected/);assert.equal(calls,2);
});
