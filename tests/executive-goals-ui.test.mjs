import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
const script=fs.readFileSync('public/assets/executive-goals.js','utf8');
async function setup(role){
 const dom=new JSDOM(fs.readFileSync('public/index.html','utf8'),{runScripts:'outside-only',url:'https://boreal.test'}),w=dom.window,calls=[];
 w.BorealAuth={user:{role}};w.BorealGoalsReady=Promise.resolve();w.getSalesGoals=()=>({year:2026});
 w.fetch=async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({year:2026,ceo:100,director:200})};};w.eval(script);await new Promise(resolve=>setTimeout(resolve,10));return {dom,w,calls};
}
test('Restricted block stays hidden and makes no executive requests for other profiles',async()=>{
 for(const role of ['commercial','coordinator','stock']){const {dom,w,calls}=await setup(role);assert.equal(w.document.getElementById('executiveGoalsPanel').hidden,true);assert.equal(calls.length,0);dom.window.close();}
});
test('Both executives see both annual targets; admin form saves to the restricted endpoint',async()=>{
 for(const role of ['ceo','executive-director','admin']){
  const {dom,w,calls}=await setup(role);assert.equal(w.document.getElementById('executiveGoalsPanel').hidden,false);assert.equal(w.document.querySelectorAll('#executiveGoalCards article').length,2);
  const form=w.document.getElementById('executiveGoalForm');assert.equal(form.hidden,role!=='admin');
  if(role==='admin'){form.elements.ceo.value=300;await form.onsubmit({preventDefault(){}});assert.equal(JSON.parse(calls.at(-1).options.body).ceo,300);assert.match(w.document.getElementById('executiveGoalStatus').textContent,/salvas/);}
  dom.window.close();
 }
});
