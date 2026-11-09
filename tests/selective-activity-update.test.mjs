import test from 'node:test';
import assert from 'node:assert/strict';
import {environment} from './helpers.mjs';
import {applyClientActivities} from '../server/activity-file-import.mjs';
import {planSelectiveActivities,applySelectiveActivities,selectiveActivityMaintenance,novemberSelectiveActivityMaintenance} from '../server/selective-activity-update.mjs';
import {importedData,updateImported} from '../server/imports.mjs';
import {digest} from '../server/email.mjs';
import '../public/assets/pipedrive-import-parser.js';
const auth={role:'admin',authId:'11111111-1111-4111-8111-111111111111'},baselineHash='a'.repeat(64),sourceHash='b'.repeat(64),oldHash='c'.repeat(64);
const old={atividade_id:'100',assunto:'Ligar',tipo:'Chamada',concluida:'NÃO',data_vencimento:'2026-10-25',hora_vencimento:'09:00',nota:'Nota Pipedrive',contato_nome:'',contato_id:'',prioridade:''};
const changed={...old,data_vencimento:'2026-10-30',nota:'Nota atualizada',responsavel_original:'Nicholas Resende Penha',negocio_titulo:'Cliente A'};
const novel={...old,atividade_id:'101',assunto:'Proposta',data_vencimento:'2026-10-31',responsavel_original:'Talita',negocio_titulo:'Cliente A'};
const body=rows=>({format:'selective-existing-activities-v1',filename:'nova.xlsx',sourceHash,oldHash,baselineHash,rows});
async function setup(){const env=environment();await applyClientActivities(env,{format:'client-activities-v1',filename:'base.xlsx',sourceHash:baselineHash,rows:[{kind:'Atividades',row:BorealPipedriveParser.activity({ID:'100',Assunto:'Ligar',Tipo:'Chamada','Cleinte. ':'Cliente A','Concluído':'Para fazer','Atribuído a usuário':'Nicholas Resende Penha','Data de vencimento':'2026-10-25','Horário de vencimento':'09:00',Nota:'Nota Pipedrive'})}]},auth);return env;}
test('Only target consultants and retained clients update, while local rich activity and profiles survive',async()=>{
 const env=await setup(),activity=(await importedData(env,auth)).activities[0];
 await updateImported(env,activity.importRecordId,{revision:activity.revision,activity:{...activity,date:'2026-11-02',descriptionHtml:'<p>Texto Boreal</p>',notes:[{text:'Anotação local'}]}},auth);
 const selected=body([{line:2,row:changed,old},{line:3,row:novel,old:null},{line:4,row:{...novel,atividade_id:'102',responsavel_original:'Felipe Henrique'},old:null},{line:5,row:{...novel,atividade_id:'103',negocio_titulo:'Cliente desconhecido'},old:null}]);
 const preview=await planSelectiveActivities(env,selected,auth);assert.deepEqual([preview.counts.updated,preview.counts.created,preview.counts.excluded,preview.counts.issues],[1,1,1,1]);
 const before=env.sqlite.prepare('SELECT payload FROM client_profiles').get().payload;
 const applied=await applySelectiveActivities(env,{...selected,epoch:preview.epoch},auth);assert.equal(applied.counts.ready,2);
 const data=(await importedData(env,auth)).activities,edited=data.find(a=>a.importRecordId===activity.importRecordId),created=data.find(a=>a.subject==='Proposta');
 assert.equal(edited.date,'2026-11-02');assert.equal(edited.descriptionHtml,'<p>Texto Boreal</p>');assert.deepEqual(edited.notes,[{text:'Anotação local'}]);assert.equal(created.date,'2026-10-31');
 assert.equal(env.sqlite.prepare('SELECT payload FROM client_profiles').get().payload,before);assert.equal(env.sqlite.prepare("SELECT COUNT(*) n FROM import_records WHERE kind='Atividades'").get().n,2);
 assert.equal((await applySelectiveActivities(env,{...selected,epoch:preview.epoch},auth)).counts.ready,0);
});
test('A changed source field already changed in Workstation is quarantined, not overwritten',async()=>{
 const env=await setup(),r=env.sqlite.prepare("SELECT id,payload FROM import_records WHERE kind='Atividades'").get(),saved=JSON.parse(r.payload);saved.row.data_vencimento='2026-11-05';env.sqlite.prepare('UPDATE import_records SET payload=? WHERE id=?').run(JSON.stringify(saved),r.id);
 const p=await planSelectiveActivities(env,body([{line:2,row:changed,old}]),auth);assert.equal(p.counts.conflicts,1);assert.equal(p.counts.ready,0);
});
test('Unmodified fields inside an edited activity follow the Pipedrive update',async()=>{
 const env=await setup(),activity=(await importedData(env,auth)).activities[0];
 await updateImported(env,activity.importRecordId,{revision:activity.revision,activity:{...activity,notes:[{text:'Anotação Boreal'}]}},auth);
 const p=await planSelectiveActivities(env,body([{line:2,row:changed,old}]),auth);assert.equal(p.counts.mergedOverrides,1);assert.equal(p.counts.protectedOverrides,0);
 await applySelectiveActivities(env,{...body([{line:2,row:changed,old}]),epoch:p.epoch},auth);
 const updated=(await importedData(env,auth)).activities[0];assert.equal(updated.date,'2026-10-30');assert.equal(updated.description,'Nota atualizada');assert.deepEqual(updated.notes,[{text:'Anotação Boreal'}]);
});
test('Scoped endpoint requires matching export hashes and admin role',async()=>{
 const env=await setup(),token='f'.repeat(64);env.BOREAL_SELECTIVE_ACTIVITY_TOKEN_SHA256=await digest(new TextEncoder().encode(token));env.BOREAL_SELECTIVE_ACTIVITY_EXPIRES_AT=new Date(Date.now()+60000).toISOString();env.BOREAL_SELECTIVE_ACTIVITY_SOURCE_SHA256=sourceHash;env.BOREAL_SELECTIVE_ACTIVITY_OLD_SHA256=oldHash;env.BOREAL_SELECTIVE_ACTIVITY_BASELINE_SHA256=baselineHash;
 const call=override=>selectiveActivityMaintenance(new Request('https://boreal.test/api/maintenance/selective-activity-update-20261029',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({...body([{line:2,row:changed,old}]),action:'preview',...override})}),env);
 await assert.rejects(()=>planSelectiveActivities(env,body([]),{role:'commercial'}),e=>e.status===403);await assert.rejects(()=>call({sourceHash:'d'.repeat(64)}),e=>e.status===403);assert.equal((await call({})).counts.updated,1);env.BOREAL_SELECTIVE_ACTIVITY_EXPIRES_AT=new Date(0).toISOString();await assert.rejects(()=>call({}),e=>e.status===403);
});
test('November update accepts Nicholas and Talita only, preserving other consultants',async()=>{
 const env=await setup(),token='e'.repeat(64);env.BOREAL_NOV_ACTIVITY_TOKEN_SHA256=await digest(new TextEncoder().encode(token));env.BOREAL_NOV_ACTIVITY_EXPIRES_AT=new Date(Date.now()+60000).toISOString();env.BOREAL_NOV_ACTIVITY_SOURCE_SHA256=sourceHash;env.BOREAL_NOV_ACTIVITY_OLD_SHA256=oldHash;env.BOREAL_NOV_ACTIVITY_BASELINE_SHA256=baselineHash;
 const rows=[{line:2,row:changed,old},{line:3,row:novel,old:null},{line:4,row:{...novel,atividade_id:'102',responsavel_original:'Danielle'},old:null}];
 const call=override=>novemberSelectiveActivityMaintenance(new Request('https://boreal.test/api/maintenance/selective-activity-update-20261109',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({...body(rows),action:'preview',...override})}),env);
 const preview=await call({});assert.equal(preview.counts.ready,2);assert.equal(preview.counts.issues,1);
 await call({action:'apply',epoch:preview.epoch});
 assert.equal(env.sqlite.prepare("SELECT COUNT(*) AS n FROM import_records WHERE kind='Atividades'").get().n,2);
 assert.equal(env.sqlite.prepare("SELECT COUNT(*) AS n FROM activity_update_audit WHERE source_key='102'").get().n,0);
});
