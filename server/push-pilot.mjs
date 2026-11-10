import {UserError,limitedBody,digest} from './email.mjs';
import {b64,unb64,sendPush,validEndpoint} from './web-push.mjs';
async function setup(env){await env.DB.prepare('CREATE TABLE IF NOT EXISTS push_pilot_keys (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS push_pilot_devices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, subscription TEXT NOT NULL, updated_at TEXT NOT NULL)').run();await env.DB.prepare('CREATE TABLE IF NOT EXISTS push_pilot_tests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, device_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, service_status INTEGER)').run();}
async function keys(env){let row=await env.DB.prepare('SELECT payload FROM push_pilot_keys WHERE id=1').first();if(!row){const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),payload=JSON.stringify({privateKey:await crypto.subtle.exportKey('jwk',pair.privateKey),publicKey:b64(await crypto.subtle.exportKey('raw',pair.publicKey))});await env.DB.prepare('INSERT INTO push_pilot_keys (id,payload) VALUES (1,?) ON CONFLICT(id) DO NOTHING').bind(payload).run();row=await env.DB.prepare('SELECT payload FROM push_pilot_keys WHERE id=1').first();}return JSON.parse(row.payload);}
async function body(request){try{return JSON.parse(new TextDecoder().decode(await limitedBody(request,8192)));}catch{throw new UserError('Dados do teste inválidos.');}}
export async function deliverPilot(env,id,origin){const row=await env.DB.prepare('SELECT * FROM push_pilot_tests WHERE id=?').bind(id).first();if(!row||row.status!=='scheduled')return;
 const device=await env.DB.prepare('SELECT subscription FROM push_pilot_devices WHERE id=? AND user_id=?').bind(row.device_id,row.user_id).first();let status='disabled',serviceStatus=null;
 if(device){try{const response=await sendPush(JSON.parse(device.subscription),await keys(env),{title:'Boreal Workstation — Novo pedido',body:'TESTE: pedido para manutenção. O aviso chegou com o sistema fechado?',url:origin+'/?pushPilot=1',tag:'boreal-pilot-'+id});serviceStatus=response.status;status=response.ok?'accepted':'failed';if([404,410].includes(response.status))await env.DB.prepare('DELETE FROM push_pilot_devices WHERE id=? AND user_id=?').bind(row.device_id,row.user_id).run();}catch(error){status='failed';console.error('Push delivery failed',{name:error.name,message:String(error.message).replace(/https?:\/\/\S+/g,'[URL]').slice(0,200)});}}
 await env.DB.prepare('UPDATE push_pilot_tests SET status=?,service_status=?,updated_at=? WHERE id=?').bind(status,serviceStatus,Date.now(),id).run();
}
export async function pushPilotApi(request,env,auth,url,ctx){
 // Pilot only: no other users or operational requests are notified.
 if(auth.role!=='admin')throw new UserError('O piloto está disponível apenas para administradores.',403);await setup(env);
 if(request.method==='GET'&&url.pathname==='/api/push-pilot'){const latest=await env.DB.prepare('SELECT id,status,created_at AS createdAt,updated_at AS updatedAt,service_status AS serviceStatus FROM push_pilot_tests WHERE user_id=? ORDER BY created_at DESC LIMIT 1').bind(auth.id).first();return {publicKey:(await keys(env)).publicKey,latest};}
 if(request.method!=='POST')throw new UserError('Método não permitido.',405);const b=await body(request);
 if(url.pathname==='/api/push-pilot/subscribe'){
  const sub=b.subscription;if(!sub||!validEndpoint(sub.endpoint)||sub.endpoint.length>2048)throw new UserError('Serviço de notificações não reconhecido. Use Edge, Chrome ou Firefox atualizado.');
  try{if(unb64(sub.keys.p256dh).length!==65||unb64(sub.keys.auth).length!==16)throw 0;await crypto.subtle.importKey('raw',unb64(sub.keys.p256dh),{name:'ECDH',namedCurve:'P-256'},false,[]);}catch{throw new UserError('Inscrição de notificações inválida.');}
  const id=await digest(new TextEncoder().encode(sub.endpoint)),now=new Date().toISOString();await env.DB.prepare('INSERT INTO push_pilot_devices (id,user_id,subscription,updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id,subscription=excluded.subscription,updated_at=excluded.updated_at').bind(id,auth.id,JSON.stringify({endpoint:sub.endpoint,keys:{p256dh:sub.keys.p256dh,auth:sub.keys.auth}}),now).run();return {deviceId:id};
 }
 if(url.pathname==='/api/push-pilot/unsubscribe'){await env.DB.prepare('DELETE FROM push_pilot_devices WHERE id=? AND user_id=?').bind(String(b.deviceId||''),auth.id).run();return {disabled:true};}
 if(url.pathname==='/api/push-pilot/test'){
  if(!ctx?.waitUntil)throw new UserError('Agendamento de teste indisponível neste ambiente.',503);
  const device=await env.DB.prepare('SELECT id FROM push_pilot_devices WHERE id=? AND user_id=?').bind(String(b.deviceId||''),auth.id).first();if(!device)throw new UserError('Ative as notificações neste computador primeiro.');
  const id=crypto.randomUUID(),now=Date.now();const inserted=await env.DB.prepare('INSERT INTO push_pilot_tests (id,user_id,device_id,status,created_at,updated_at) SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM push_pilot_tests WHERE user_id=? AND created_at>?) RETURNING id').bind(id,auth.id,device.id,'scheduled',now,now,auth.id,now-45000).first();if(!inserted)throw new UserError('Aguarde 45 segundos entre os testes.',429);
  ctx.waitUntil(new Promise(resolve=>setTimeout(resolve,15000)).then(()=>deliverPilot(env,id,url.origin)).catch(()=>console.error('Push pilot delivery failed')));return {id,delaySeconds:15,status:'scheduled'};
 }
 throw new UserError('Recurso não encontrado.',404);
}
