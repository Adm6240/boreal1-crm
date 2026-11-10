import {b64,encryptPush,vapidAuthorization} from './web-push.mjs';
// No production keys, subscriptions or messages: bounded runtime health check.
export async function pushHealth(){const steps=[];let stage='generate';try{
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);steps.push(stage);stage='vapid';await vapidAuthorization(await crypto.subtle.exportKey('jwk',pair.privateKey),b64(await crypto.subtle.exportKey('raw',pair.publicKey)),'https://fcm.googleapis.com/test');steps.push(stage);
 stage='encryption';const ua=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);await encryptPush({keys:{p256dh:b64(await crypto.subtle.exportKey('raw',ua.publicKey)),auth:b64(crypto.getRandomValues(new Uint8Array(16)))}},{test:true});steps.push(stage);
 stage='network';const response=await fetch('https://fcm.googleapis.com/',{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(5000)});steps.push(stage);return {ok:true,steps,networkStatus:response.status};
 }catch(error){return {ok:false,steps,stage,error:error.name,message:String(error.message).replace(/https?:\/\/\S+/g,'[URL]').slice(0,200)};}}
