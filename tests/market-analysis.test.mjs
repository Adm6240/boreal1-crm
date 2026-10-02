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
