import test from 'node:test';import assert from 'node:assert/strict';import worker from '../server/index.mjs';import {environment,request} from './helpers.mjs';import {applyImport} from '../server/imports.mjs';
const call=(env,path,body)=>worker.fetch(request(path,body?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),env);
test('Lost stage persists per project, survives imported activity reload and does not conclude the activity',async()=>{
 const env=environment();await applyImport(env,{filename:'atividades.xlsx',rows:[{kind:'Clientes',row:{importar:'SIM',cliente_id:'PHASE',nome:'Cliente Etapas',estado:'MG',consultor_destino:'Danielle'}},{kind:'Atividades',row:{importar:'SIM',atividade_id:'PHASE-A',cliente_id:'PHASE',assunto:'Projeto A',negocio_titulo:'Projeto A',consultor_destino:'Danielle',concluida:'NÃO',data_vencimento:'2026-10-30',hora_vencimento:'09:00'}}]},{role:'admin',authId:'fixture'});
 const path='/api/project-stages?client=Cliente%20Etapas&state=MG';assert.equal((await call(env,path,{project:'Projeto A',stage:'Perdido'})).status,200);assert.equal((await call(env,path,{project:'Projeto B',stage:'Proposta'})).status,200);
 const stages=(await (await call(env,path)).json()).stages;assert.equal(stages.find(s=>s.project==='Projeto A').stage,'Perdido');assert.equal(stages.find(s=>s.project==='Projeto B').stage,'Proposta');
 let data=await (await call(env,'/api/imports/data')).json();const activity=data.activities.find(a=>a.subject==='Projeto A');assert.equal(activity.stage,'Perdido');assert.equal(activity.completed,false);
 const saved=await call(env,'/api/imports/activities/'+activity.importRecordId,{activity,revision:activity.revision});assert.equal(saved.status,200,await saved.clone().text());data=await (await call(env,'/api/imports/data')).json();assert.equal(data.activities.find(a=>a.subject==='Projeto A').stage,'Perdido');
});
test('Project with a noncancelled order cannot be marked lost and invalid phases are rejected',async()=>{
 const env=environment(),body={id:crypto.randomUUID(),revision:0,snapshot:{project:'Projeto A',consultant:'Danielle',value:100},movement:'Venda',orderValue:100,delivery:{recipient:'Cliente',postalCode:'30100000',street:'Rua',number:'1',district:'Centro',city:'Belo Horizonte',state:'MG'},items:[{kind:'equipment',supplyMode:'single',description:'XM7',quantity:1}],notes:''};const r=await worker.fetch(request('/api/client-orders?client=Cliente&state=MG',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);assert.equal(r.status,201);
 const path='/api/project-stages?client=Cliente&state=MG';assert.equal((await call(env,path,{project:'Projeto A',stage:'Perdido'})).status,409);assert.equal((await call(env,path,{project:'Projeto A',stage:'Inválido'})).status,400);assert.equal((await (await call(env,path)).json()).stages[0].stage,'Aprovado');
});

test('Saved loss is returned once as a project with its loss date even without activities or an imported deal',async()=>{
 const env=environment(),path='/api/project-stages?client=Cliente%20Sem%20Atividade&state=MG';assert.equal((await call(env,path,{project:'Projeto perdido sem atividade',stage:'Perdido'})).status,200);
 const data=await (await call(env,'/api/imports/data')).json(),lost=data.projects.filter(p=>p.stage==='Perdido');assert.equal(lost.length,1);assert.equal(lost[0].project,'Projeto perdido sem atividade');assert.match(lost[0].stageUpdatedAt,/^\d{4}-/);assert.equal(lost[0].sourceDate,lost[0].stageUpdatedAt.slice(0,10));assert.equal(lost[0].value,0);
});
