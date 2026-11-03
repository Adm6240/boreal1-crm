import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import worker from '../server/index.mjs';import {environment,request} from './helpers.mjs';import '../public/assets/inventory-import-parser.js';
const sha=v=>createHash('sha256').update(v).digest('hex'),P=globalThis.BorealStockParser;
const call=(env,path,data,method='POST')=>worker.fetch(request('/api/inventory'+(path?'/'+path:''),{method:data?method:'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined}),env);
const json=async response=>{assert.equal(response.status,200,await response.clone().text());return response.json();};
function fixture(){return P.parse([{name:'Estoque Geral',rows:[{line:1,values:['MODELO','TIPO DE PRODUTO','DESCRIÇÃO','CONFIGURAÇÃO','STATUS','EQUIPAMENTO','FABRICANTE','SALDO','ENTRADA','SAÍDA','CLIENTE','DATA','MOVIMENTAÇÃO','OBSERVAÇÃO']},
 {line:2,values:['XM7-40','IMPRESSORA','Impressora XM7-40','Bluetooth','NOVO','XM7-40','Bixolon',10,20,10,'Cliente','2026-10-10','Venda','Linha a revisar: entrada e saída juntas']},
 {line:3,values:['XM7-40','IMPRESSORA','Impressora XM7-40','Bluetooth','NOVO','XM7-40','Bixolon',10,20,0,'Fornecedor','2026-10-09','Compra','']},
 {line:4,values:['XM7-40','IMPRESSORA','Impressora XM7-40','Bluetooth','NOVO','XM7-40','Bixolon',null,0,10,'Cliente','2026-10-10','Venda','']},
 {line:5,values:['BAT-XM7','BATERIA IMPRESSORA','Bateria XM7-40','','NOVO','XM7-40','Bixolon',344,334,0,'Fornecedor','2026-10-09','Compra','334 ou 344']},
 {line:6,values:['CAPA-XM7','CAPA IMPRESSORA','Capa XM7-40','Padrão','NOVO','XM7-40','Clemal',-8,0,4,'Retorno','2026-10-09','Devolvido','Quatro capas confirmadas como entrada']},
 {line:7,values:['XM7-40','IMPRESSORA','Impressora XM7-40','Bluetooth','USADO','XM7-40','Bixolon',3,3,0,'Fornecedor','2026-10-09','Compra','']},
 {line:8,values:['XM7-40','IMPRESSORA','Impressora XM7-40','Bluetooth','USADO','XM7-40','Bixolon',null,0,7,'Cliente','2026-10-10','DEVOLVIDO','Não gerar entrada']},
 {line:9,values:['CAPA-XM7','CAPA IMPRESSORA','Capa XM7-40','Couro legítimo','NOVO','XM7-40','Clemal',2,2,0,'Fornecedor','2026-10-09','Compra','']}
 ]}]);}
async function stage(env,parsed,source='arquivo',filename='estoque.xlsx'){
 const start=await json(await call(env,'imports/start',{sourceHash:sha(source),filename,itemCount:parsed.items.length,rowCount:parsed.rows.length}));if(start.status==='draft'){await json(await call(env,`imports/${start.id}/stage`,{items:parsed.items}));await json(await call(env,`imports/${start.id}/stage`,{rows:parsed.rows}));}return start.id;
}
test('Stock parser separates condition and accessory variants and preserves DEVOLVIDO with zero output',()=>{
 const f=fixture();assert.equal(f.items.length,5);assert.equal(f.items.filter(i=>i.condition==='used').length,1);assert.equal(f.items.filter(i=>i.model==='CAPA-XM7').length,2);assert.equal(f.items.find(i=>i.kind==='equipment'&&i.condition==='new').name,'Impressora XM7-40');assert.equal(f.items.find(i=>i.kind==='equipment'&&i.condition==='new').brand,'Bixolon');assert.equal(f.items.find(i=>i.model==='BAT-XM7').name,'Bateria XM7-40');const returned=f.rows.find(r=>r.line===8);assert.equal(returned.entry,0);assert.equal(returned.exit,0);assert.equal(returned.raw.exit,7);assert.equal(returned.corrections.length,1);const literal=P.parse([{name:'Teste',rows:[{line:1,values:['MODELO','STATUS','SALDO','ENTRADA','SAÍDA']},{line:2,values:['XM7-40','USADO',0,0,'DEVOLVIDO']}]}]);assert.equal(literal.rows[0].exit,0);assert.equal(literal.rows[0].raw.exit,'DEVOLVIDO');
});
test('Preview preserves provenance, marks battery/cap discrepancies, and explicit cap correction does not invent balancing entries',async()=>{
 const env=environment(),f=fixture(),id=await stage(env,f);const cap=f.rows.find(r=>r.line===6),rowId=sha(id+'|'+cap.sheet+'|'+cap.line+'|'+sha(cap.itemKey));let preview=await json(await call(env,`imports/${id}/preview`,{capsEntryRow:rowId}));
 assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_items').get().n,0);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_movements').get().n,0);
 const battery=preview.items.find(i=>i.model==='BAT-XM7'),caps=preview.items.find(i=>i.variant==='Padrão'),used=preview.items.find(i=>i.condition==='used');assert.equal(battery.status,'pending');assert.match(battery.issues.join(),/334 ou 344/);assert.equal(caps.status,'pending');assert.equal(caps.historyNet,4);assert.equal(used.status,'ready');
 assert.equal((await call(env,`imports/${id}/apply`,{identityKey:used.identityKey})).status,400);
 for(const item of preview.items)await json(await call(env,`imports/${id}/apply`,{identityKey:item.identityKey,confirmed:true}));
 const inventory=await json(await call(env,''));
 assert.equal(inventory.items.find(i=>i.condition==='used').balance,3);
 assert.equal(inventory.items.find(i=>i.name==='Bateria XM7-40').verificationStatus,'pending');
 assert.equal(inventory.items.find(i=>i.name==='Bateria XM7-40').manufacturer,'Bixolon');
 assert.equal(inventory.items.find(i=>i.name==='Bateria XM7-40').balance,0);
 assert.equal(inventory.items.find(i=>i.name==='Capa protetora XM7-40'&&i.variant==='Couro legítimo').balance,2);
 assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_movements').get().n,0,'no synthetic entry to balance history');
 const history=await json(await call(env,'movements'));assert.ok(history.movements.every(m=>m.kind==='historical'&&m.context.noStockImpact===1));assert.ok(history.movements.some(m=>m.delta===0));assert.ok(history.movements.every(m=>m.context.source==='estoque.xlsx'&&m.context.line));
 const raw=JSON.parse(env.sqlite.prepare('SELECT payload FROM inventory_import_lines WHERE id=?').get(rowId).payload);assert.equal(raw.original['10. SAÍDA'],4);assert.equal(raw.raw.exit,4);assert.equal(raw.entry,4);assert.equal(raw.exit,0);
 const second=await stage(env,f,'arquivo','renomeado.xlsx');assert.equal(second,id);const repeated=await json(await call(env,`imports/${id}/apply`,{identityKey:used.identityKey,confirmed:true}));assert.equal(repeated.alreadyImported,true);assert.equal(env.sqlite.prepare('SELECT balance FROM inventory_items WHERE id=?').get(repeated.itemId).balance,3);
 const pending=await json(await call(env,'imports')),bat=pending.pending.find(p=>p.item_id===inventory.items.find(i=>i.name.includes('Bateria')).id);assert.ok(bat);const forbidden=await call(env,'entries',{id:'no-entry',itemId:bat.item_id,quantity:5,date:'2026-10-15',reference:'NF'});assert.equal(forbidden.status,409);
 await json(await call(env,'imports-pending/'+bat.item_id,{quantity:334,reason:'Conferência física por Danielle',revision:bat.revision}));assert.equal(env.sqlite.prepare('SELECT balance FROM inventory_items WHERE id=?').get(bat.item_id).balance,334);assert.equal((await call(env,'imports-pending/'+bat.item_id,{quantity:344,reason:'Repetição antiga',revision:bat.revision})).status,409);
});
test('Concurrent initial import and a different file with the same item cannot double its balance or history',async()=>{
 const env=environment(),f=fixture();f.items=f.items.filter(i=>i.condition==='used');f.rows=f.rows.filter(r=>r.itemKey===f.items[0].key);const id=await stage(env,f),p=await json(await call(env,`imports/${id}/preview`,{})),item=p.items[0];
 const results=await Promise.all([call(env,`imports/${id}/apply`,{identityKey:item.identityKey,confirmed:true}),call(env,`imports/${id}/apply`,{identityKey:item.identityKey,confirmed:true})]);assert.ok(results.some(r=>r.status===200));assert.ok(results.every(r=>[200,409].includes(r.status)));assert.equal(env.sqlite.prepare('SELECT balance FROM inventory_items').get().balance,3);assert.equal(env.sqlite.prepare('SELECT COUNT(*) n FROM inventory_import_items').get().n,1);
 const other=await stage(env,f,'diferente'),next=await json(await call(env,`imports/${other}/preview`,{}));assert.equal(next.items[0].status,'imported');assert.equal((await json(await call(env,`imports/${other}/apply`,{identityKey:item.identityKey,confirmed:true}))).alreadyImported,true);assert.equal((await json(await call(env,'movements'))).movements.length,2);
});
test('Existing live stock is never overwritten by an initial import, and read-only roles cannot stage imports',async()=>{
 const env=environment(),f=fixture();f.items=f.items.filter(i=>i.condition==='used');f.rows=f.rows.filter(r=>r.itemKey===f.items[0].key);await json(await call(env,'items',{id:'existing',sku:'XM7-40',name:'Impressora existente',kind:'equipment',supplyMode:'single',minimum:0}));await json(await call(env,'entries',{id:'real',itemId:'existing',quantity:9,date:'2026-10-15',reference:'NF real'}));
 const id=await stage(env,f),p=await json(await call(env,`imports/${id}/preview`,{}));assert.equal((await call(env,`imports/${id}/apply`,{identityKey:p.items[0].identityKey,confirmed:true,targetId:'existing',resolution:{quantity:3,reason:'Contagem informada'}})).status,409);assert.equal(env.sqlite.prepare("SELECT balance FROM inventory_items WHERE id='existing'").get().balance,9);assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM inventory_import_items WHERE item_id='existing'").get().n,0);
 for(const role of ['stock','dispatch','coordinator','commercial','maintenance','accounting']){env.sqlite.prepare('UPDATE app_users SET role=?').run(role);assert.equal((await call(env,'imports')).status,403);assert.equal((await call(env,'imports/start',{})).status,403);for(const action of ['stage','preview','apply'])assert.equal((await call(env,`imports/${id}/${action}`,{confirmed:true})).status,403);assert.equal((await call(env,'imports-pending/existing',{quantity:3,reason:'Tentativa sem permissão',revision:1})).status,403);}env.sqlite.prepare("UPDATE app_users SET role='admin'").run();assert.equal((await call(env,'imports')).status,200);
});
