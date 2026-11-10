// RFC 8291 aes128gcm encryption and RFC 8292 VAPID, using Worker Web Crypto.
const enc=new TextEncoder();
export const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
export const unb64=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
const join=(...a)=>{const out=new Uint8Array(a.reduce((n,b)=>n+b.length,0));let i=0;for(const b of a){out.set(b,i);i+=b.length;}return out;};
async function hkdf(ikm,salt,info,length){const key=await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,length*8));}
export async function encryptPush(subscription,message){
 const ua=unb64(subscription.keys.p256dh),auth=unb64(subscription.keys.auth),pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),as=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey));
 const remote=await crypto.subtle.importKey('raw',ua,{name:'ECDH',namedCurve:'P-256'},false,[]),shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:remote},pair.privateKey,256));
 const ikm=await hkdf(shared,auth,join(enc.encode('WebPush: info\0'),ua,as),32),salt=crypto.getRandomValues(new Uint8Array(16));
 const cek=await hkdf(ikm,salt,enc.encode('Content-Encoding: aes128gcm\0'),16),iv=await hkdf(ikm,salt,enc.encode('Content-Encoding: nonce\0'),12),key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
 const plain=join(enc.encode(JSON.stringify(message)),new Uint8Array([2]));if(plain.length>3000)throw new Error('Push payload too large');
 const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plain));return join(salt,new Uint8Array([0,0,16,0,65]),as,cipher);
}
export async function vapidAuthorization(jwk,publicKey,endpoint){
 const head=b64(enc.encode(JSON.stringify({typ:'JWT',alg:'ES256'}))),body=b64(enc.encode(JSON.stringify({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+3600,sub:'mailto:suporte@borealtech.com.br'}))),data=head+'.'+body;
 const key=await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']),sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,enc.encode(data));return `vapid t=${data}.${b64(sig)}, k=${publicKey}`;
}
export function validEndpoint(endpoint){try{const u=new URL(endpoint);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&(u.hostname==='fcm.googleapis.com'||u.hostname==='updates.push.services.mozilla.com'||u.hostname.endsWith('.notify.windows.com')||u.hostname==='web.push.apple.com');}catch{return false;}}
export async function sendPush(subscription,keys,message,transport=fetch){
 if(!validEndpoint(subscription.endpoint))throw new Error('Invalid push service');
 const response=await transport(subscription.endpoint,{method:'POST',redirect:'manual',headers:{Authorization:await vapidAuthorization(keys.privateKey,keys.publicKey,subscription.endpoint),'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:'300',Urgency:'high'},body:await encryptPush(subscription,message),signal:AbortSignal.timeout(8000)});
 // Workers does not implement redirect:error. Never forward credentials to a redirected endpoint.
 if(response.status>=300&&response.status<400)throw new Error('Push service redirected the request');
 return response;
}
