'use strict';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
// Push only: deliberately no fetch handler or offline page cache.
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{let data={};try{data=event.data?.json()||{};}catch{}const url=new URL(data.url||'/',self.location.origin);event.waitUntil(self.registration.showNotification(data.title||'Boreal Workstation',{body:data.body||'Você recebeu uma notificação de teste.',icon:'/assets/boreal-logo.png',tag:data.tag||'boreal-pilot',data:{url:url.origin===self.location.origin?url.href:self.location.origin+'/'}}));});
self.addEventListener('notificationclick',event=>{event.notification.close();const url=event.notification.data?.url||self.location.origin+'/';event.waitUntil(self.clients.openWindow(url));});
