import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
const html=fs.readFileSync('public/index.html','utf8');
async function setup(role){
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://boreal.test'}),w=dom.window,calls=[];
 w.structuredClone=structuredClone;w.BorealAuth={user:{role},ready:Promise.resolve({role})};
 const month=new w.Date().getMonth(),months=value=>Array.from({length:12},(_,i)=>i===month?value:0);
 let targets={year:2026,ceo:1000,director:2000};
 w.fetch=async(url,options)=>{calls.push({url,options});let data;
 if(url.startsWith('/api/goals/executive')){if(options?.method==='PUT')targets=JSON.parse(options.body);data={...targets,monthly:{CEO:months(100),'Diretora executiva':months(200)},executiveMonthly:months(300),generalMonthly:months(700),linked:{ceo:true,director:true}};}
 else if(url.startsWith('/api/goals/config'))data={stored:true,settings:{year:2026,generalTarget:4000,superPercent:130,generalBonusPercent:100,superBonusPercent:200,annual:{Comercial:4000}}};
 else data={monthly:{Comercial:months(400)},companyMonthly:months(400),orderCount:1};
 return {ok:true,json:async()=>data};};
 w.eval(fs.readFileSync('public/assets/goals-dashboard.js','utf8'));w.eval(fs.readFileSync('public/assets/executive-goals.js','utf8'));await w.BorealGoalsReady;await new Promise(resolve=>setTimeout(resolve,20));return {dom,w,calls};
}
const number=(w,id)=>w.document.getElementById(id).textContent.replace(/\D/g,'');
test('Only authorized profiles see Diretoria; settings form remains admin-only',async()=>{
 for(const role of ['commercial','coordinator','ceo','executive-director','admin']){
  const {dom,w,calls}=await setup(role),allowed=['admin','ceo','executive-director'].includes(role);
  assert.equal(w.document.getElementById('executiveGoalsTab').hidden,!allowed);assert.equal(calls.some(c=>c.url.startsWith('/api/goals/executive')),allowed);
  assert.equal(w.document.getElementById('executiveGoalForm').hidden,role!=='admin');
  assert.ok(w.document.getElementById('executiveGoalForm').closest('[data-settings-pane="goals"]'));dom.window.close();
 }
});
test('Diretoria reuses dashboard for its target, individual directors and total revenue, and restores commercial views',async()=>{
 const {dom,w}=await setup('admin'),d=w.document;
 d.getElementById('executiveGoalsTab').click();assert.match(d.getElementById('goalsTitle').textContent,/Diretoria/);assert.equal(number(w,'goalAnnual'),'3000');assert.equal(number(w,'goalRealized'),'300');assert.equal(d.querySelector('.bonus-ladder').hidden,true);assert.equal(d.querySelectorAll('#sellerGoals article').length,2);
 d.querySelector('[data-executive-owner="director"]').click();assert.equal(d.querySelector('[data-executive-owner="director"]').getAttribute('aria-pressed'),'true');assert.equal(number(w,'goalAnnual'),'2000');assert.equal(number(w,'goalRealized'),'200');
 d.querySelector('[data-executive-view="general"]').click();assert.equal(number(w,'goalRealized'),'700');assert.equal(number(w,'goalAnnual'),'7000');assert.equal(d.querySelector('.seller-section').hidden,true);
 d.querySelector('[data-goal-target="general"]').click();assert.equal(number(w,'goalAnnual'),'4000');assert.equal(number(w,'goalRealized'),'400');assert.equal(d.querySelector('.bonus-ladder').hidden,false);
 d.querySelector('[data-goal-target="super"]').click();assert.equal(number(w,'goalAnnual'),'5200');dom.window.close();
});
test('Saving executive targets in settings updates the same dashboard without altering commercial values',async()=>{
 const {dom,w,calls}=await setup('admin'),d=w.document,form=d.getElementById('executiveGoalForm');form.elements.ceo.value=5000;await form.onsubmit({preventDefault(){}});
 assert.equal(JSON.parse(calls.at(-1).options.body).ceo,5000);d.getElementById('executiveGoalsTab').click();assert.equal(number(w,'goalAnnual'),'7000');assert.equal(w.getSalesGoals().generalTarget,4000);assert.match(d.getElementById('executiveGoalStatus').textContent,/salvas/);dom.window.close();
});
