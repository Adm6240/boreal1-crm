import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const sandbox={};sandbox.window=sandbox;vm.runInNewContext(fs.readFileSync('public/assets/kit-composition.js','utf8'),sandbox);vm.runInNewContext(fs.readFileSync('public/assets/inventory-dashboard.js','utf8'),sandbox);const dashboard=sandbox.window.BorealStockDashboard;
const row=(id,name,kind,condition,balance,manufacturer='Bixolon')=>({id,sku:id,name,kind,condition,balance,manufacturer});
function fixture(){return {items:[row('eu','XM7-40','equipment','used',232),row('en','XM7-40','equipment','new',12),row('bu','Bateria XM7-40','accessory','used',281),row('bn','Bateria XM7-40','accessory','new',14),row('cu','Carregador XM7-40','accessory','used',65),row('cn','Carregador XM7-40','accessory','new',8),row('pu','Capa XM7-40','accessory','used',5),row('pn','Capa XM7-40','accessory','new',7),row('cable','Cabo tipo C','accessory','used',8),row('other','Bateria XM7-400','accessory','used',999),row('zebra','Bateria XM7-40','accessory','used',100,'Zebra'),row('unknown','Bateria XM7-40','accessory','used',10,''),row('other-printer','ZQ-521','equipment','used',500,'Zebra')],kits:[{id:'ku',name:'XM7-40 Usada',components:[{itemId:'eu',quantity:1},{itemId:'bu',quantity:1},{itemId:'cu',quantity:1},{itemId:'cable',quantity:1}]}]};}
const ids=result=>Array.from(result.items,i=>i.id).sort();
test('Equipment model is independent from condition and includes named accessories plus explicit kit components',()=>{
 const data=fixture(),model=dashboard.families(data.items).find(f=>f.name==='XM7-40').key;
 assert.equal(dashboard.families(data.items).filter(f=>f.name==='XM7-40').length,1);
 const used=dashboard.select(data,{model,condition:'used',manufacturer:'bixolon'});assert.deepEqual(ids(used),['bu','cable','cu','eu','pu']);assert.equal(used.kits[0].complete,8);assert.equal(used.kits[0].incomplete,224);
 const fresh=dashboard.select(data,{model,condition:'new',manufacturer:'bixolon'});assert.deepEqual(ids(fresh),['bn','cn','en','pn']);assert.equal(fresh.kits.length,0);
 const all=dashboard.select(data,{model,condition:'',manufacturer:'bixolon'});assert.equal(all.items.length,9);assert.ok(!ids(all).includes('other'));assert.ok(!ids(all).includes('zebra'));
});
test('Accessory and manufacturer filters select their own condition variants, without needing any kit',()=>{
 const data=fixture(),model=dashboard.families(data.items).find(f=>f.name==='Bateria XM7-40').key;
 assert.deepEqual(ids(dashboard.select(data,{model,condition:'used',manufacturer:'zebra'})),['zebra']);
 assert.deepEqual(ids(dashboard.select(data,{model,condition:'used',manufacturer:'__unknown'})),['unknown']);
 data.kits=[];assert.deepEqual(ids(dashboard.select(data,{model,condition:'new',manufacturer:'bixolon'})),['bn']);
 const equipment=dashboard.families(data.items).find(f=>f.name==='XM7-40').key;assert.deepEqual(ids(dashboard.select(data,{model:equipment,condition:'used',manufacturer:'bixolon'})),['bu','cu','eu','pu']);
});
test('Pending components cannot produce an available kit count and names differing only by condition share a model',()=>{
 const data=fixture();data.items.find(i=>i.id==='cu').verificationStatus='pending';const result=dashboard.select(data,{model:'equipment|xm7-40',condition:'used',manufacturer:'bixolon'});assert.equal(result.kits[0].complete,null);assert.equal(result.kits[0].incomplete,null);
 data.items.find(i=>i.id==='en').name='XM7-40 Nova';assert.equal(dashboard.families(data.items).filter(f=>f.key==='equipment|xm7-40').length,1);
});
