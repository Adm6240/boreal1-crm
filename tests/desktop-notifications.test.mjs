import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';

test('Desktop alerts require permission, appear only when unfocused and open the related order on click',async()=>{
 const dom=new JSDOM('<button id="desktopNotifications"></button>',{url:'https://boreal.test',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,notices=[];
 try{
  class NotificationMock{static permission='default';static async requestPermission(){this.permission='granted';return this.permission;}constructor(title,options){this.title=title;this.options=options;notices.push(this);}close(){this.closed=true;}}
  w.Notification=NotificationMock;w.alert=()=>{};w.focus=()=>{};let focused=true,opened=0;w.document.hasFocus=()=>focused;
  w.eval(fs.readFileSync('public/assets/desktop-notifications.js','utf8'));
  w.BorealDesktopAlerts.show('Pedido','Cliente','event-1',()=>opened++);assert.equal(notices.length,0);
  w.document.getElementById('desktopNotifications').click();await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(w.BorealDesktopAlerts.enabled(),true);
  w.BorealDesktopAlerts.show('Pedido','Cliente','event-1',()=>opened++);assert.equal(notices.length,0);
  focused=false;w.BorealDesktopAlerts.show('Pedido','Cliente','event-1',()=>opened++);assert.equal(notices.length,1);assert.equal(notices[0].options.tag,'event-1');
  notices[0].onclick();assert.equal(opened,1);assert.equal(notices[0].closed,true);
 }finally{w.close();}
});
