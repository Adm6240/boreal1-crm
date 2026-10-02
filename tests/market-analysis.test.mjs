import test from 'node:test';
import assert from 'node:assert/strict';
import {environment} from './helpers.mjs';
import {marketPreview,marketApply,marketComplete,marketHistory,marketData} from '../server/market-analysis.mjs';

const admin={role:'admin',authId:'11111111-1111-4111-8111-111111111111'};
const body=value=>new Request('https://boreal.test/api/market/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});

test('market import is admin-only and validates the Minas Gerais pilot',async()=>{
  const env=environment(),valid={estado:'MG',codigo_ibge:'3106200',municipio:'Belo Horizonte',companhia:'Companhia A'};
  await assert.rejects(marketPreview(body({rows:[valid]}),env,{role:'commercial'}),error=>error.status===403);
  const preview=await marketPreview(body({rows:[valid,{...valid,estado:'SP',municipio:'São Paulo'}]}),env,admin);
  assert.deepEqual(preview.counts,{rows:2,ready:1,issues:1,duplicates:0,updates:0,newRecords:1});
  assert.equal(env.sqlite.prepare('SELECT count(*) AS count FROM market_presence').get().count,0,'preview must not write data');
});

test('municipal market data keeps multiple companies and safely updates an existing relation',async()=>{
  const env=environment(),rows=[
    {estado:'MG',codigo_ibge:'3106200',municipio:'Belo Horizonte',companhia:'Companhia A',segmento:'Energia'},
    {estado:'MG',codigo_ibge:'3106200',municipio:'Belo Horizonte',companhia:'Companhia B',segmento:'Saneamento'}
  ];
  assert.equal((await marketApply(body({rows}),env,admin)).applied,2);
  let data=await marketData(env,admin,'MG');
  assert.equal(data.entries.length,2);assert.deepEqual(data.entries.map(item=>item.company),['Companhia A','Companhia B']);
  await marketApply(body({rows:[{...rows[0],segmento:'Distribuição'}]}),env,admin);
  data=await marketData(env,{role:'commercial'},'MG');
  assert.equal(data.entries.length,2);assert.equal(data.entries.find(item=>item.company==='Companhia A').sector,'Distribuição');
  await marketComplete(body({filename:'atuacao.xlsx',summary:{ready:2}}),env,admin);
  assert.equal((await marketHistory(env,admin)).batches[0].filename,'atuacao.xlsx');
});

test('Company import preserves seven-column data, first row and shared municipal service',async()=>{
 const {readFileSync}=await import('node:fs'),{runInNewContext}=await import('node:vm');const window={};
 runInNewContext(readFileSync('public/assets/company-import-parser.js','utf8'),{window});
 const matrix=[['Sudeste','Abadia dos Dourados','MG','Sociedade de economia mista','Regional','Companhia de Saneamento de Minas Gerais ','COPASA'],['Sudeste','Água Boa','MG','Empresa pública','Regional','COPASA Serviços de Saneamento Integrado','COPANOR'],['Sudeste','Água Boa','MG','Autarquia','Local','Serviço Autônomo de Água e Esgoto','SAAE']];
 const parsed=window.BorealCompanyParser.parse(matrix);assert.equal(parsed.rows.length,3);assert.equal(parsed.rows[0].municipio,'Abadia dos Dourados');assert.equal(parsed.rows[0].line,1);
 const env=environment(),preview=await marketPreview(body({rows:parsed.rows}),env,admin);
 assert.equal(preview.counts.ready,3);await marketApply(body({rows:preview.records}),env,admin);
 const data=await marketData(env,{role:'commercial'},'MG');assert.equal(data.entries.length,3);assert.equal(data.entries.filter(r=>r.municipality==='Água Boa').length,2);
 const copasa=data.entries.find(r=>r.acronym==='COPASA');assert.equal(copasa.legalNature,'Sociedade de economia mista');assert.equal(copasa.scope,'Regional');assert.equal(copasa.region,'Sudeste');assert.equal(copasa.sector,'Saneamento');
 await marketApply(body({rows:preview.records}),env,admin);assert.equal((await marketData(env,admin,'MG')).entries.length,3);
 const headers=window.BorealCompanyParser.parse([['Município','UF','Nome da companhia','Sigla','Natureza jurídica','Abrangência'],['Abadia dos Dourados','MG','Companhia de Saneamento de Minas Gerais','COPASA','Sociedade de economia mista','Regional']]);assert.equal(headers.rows[0].sigla,'COPASA');assert.equal(headers.rows[0].line,2);
});

test('Market matches company identities, rejects ambiguous acronyms and reflects purchases from saved profiles',async()=>{
 const {companyProfiles}=await import('../server/market-analysis.mjs');
 const profile={id:'copasa',legalName:'COPASA',tradeName:'Companhia de Saneamento de Minas Gerais',hasBought:'yes',equipment:'800 impressoras XM7-40',lastSaleDescription:'800 impressoras XM7-40',lastSaleDate:'2026-09-30'};
 const entries=[{company:'Companhia de Saneamento de Minas Gerais',acronym:'COPASA'},{company:'COPASA Serviços de Saneamento Integrado',acronym:'COPANOR'},{company:'Serviço A',acronym:'SAAE'}];
 let result=companyProfiles(entries,[profile,{id:'a',legalName:'Empresa A',tradeName:'SAAE',hasBought:'yes'},{id:'b',legalName:'Empresa B',tradeName:'SAAE',hasBought:'yes'}]);
 assert.equal(result[0].borealClient,true);assert.equal(result[0].client.equipment,'800 impressoras XM7-40');assert.equal(result[1].client,null);assert.equal(result[2].client,null);
 result=companyProfiles(entries,[{...profile,hasBought:'no'}]);assert.equal(result[0].borealClient,false);
 const env=environment();await marketApply(body({rows:[{estado:'MG',municipio:'Belo Horizonte',companhia:entries[0].company,sigla:'COPASA'}]}),env,admin);
 env.sqlite.prepare('INSERT INTO history_clients (id,legacy_key,name,state,route_token,created_at) VALUES (?,?,?,?,?,?)').run('copasa','copasa|mg','COPASA','MG','copasa-route','2026-01-01');
 env.sqlite.prepare('INSERT INTO client_profiles (id,payload,revision,author_id,updated_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?)').run('copasa',JSON.stringify(profile),admin.authId,admin.authId,'2026-01-01','2026-01-01');
 const data=await marketData(env,{role:'commercial'},'MG');assert.equal(data.entries[0].client.lastSaleDescription,'800 impressoras XM7-40');assert.equal(data.entries[0].borealClient,true);
});
