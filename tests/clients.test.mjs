import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/index.mjs';
import {environment,request,upload,eml} from './helpers.mjs';

function profile(){return {legalName:'Arte de Limpar Ltda',tradeName:'Arte de Limpar',segment:'Varejo',state:'MG',icmsStatus:'taxpayer',cnpj:'11.222.333/0001-81',stateRegistration:'ISENTO',municipalRegistration:'123',delivery:{recipient:'Almoxarifado',postalCode:'30100-000',street:'Rua A',number:'57',complement:'Sala 2',district:'Centro',city:'Belo Horizonte',state:'MG'},commercial:{name:'Eduardo',email:'eduardo@example.test',phone:'31999999999'},financial:{name:'Marina',email:'marina@example.test',phone:'3133333333'},equipment:'DT-40',software:'Sistema Zebra',hasBought:'yes',lastSaleDate:'2026-09-01',lastSaleDescription:'Duas impressoras'};}
const write=(env,path,body,method='POST')=>worker.fetch(request(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
test('Client fiscal/contact data persist, and renaming preserves the same e-mail history',async()=>{
  const env=environment();assert.equal((await worker.fetch(upload(eml(),'mail.eml','Arte de Limpar Ltda'),env)).status,201);
  const body={revision:0,origin:{name:'Arte de Limpar Ltda',state:'MG'},profile:profile()};const created=await write(env,'/api/clients',body);assert.equal(created.status,201,await created.clone().text());const {client}=await created.json();
  assert.equal(client.id,env.sqlite.prepare('SELECT id FROM history_clients').get().id);assert.equal(client.cnpj,'11222333000181');assert.equal(client.delivery.postalCode,'30100000');
  const updated={...client,legalName:'Arte de Limpar S/A',state:'SP',software:'Novo sistema',financial:{...client.financial,phone:'3122222222'}};
  const saved=await write(env,`/api/clients/${client.id}`,{revision:1,profile:updated},'PUT');assert.equal(saved.status,200,await saved.clone().text());assert.equal((await saved.json()).client.revision,2);
  const list=await (await worker.fetch(request('/api/clients'),env)).json();assert.equal(list.clients.length,1);assert.equal(list.clients[0].software,'Novo sistema');
  const mail=await (await worker.fetch(request('/api/client-history?client=Arte%20de%20Limpar%20S%2FA&state=SP'),env)).json();assert.equal(mail.emails.length,1);
  assert.equal((await write(env,`/api/clients/${client.id}`,{revision:1,profile:{...updated,software:'Velho'}},'PUT')).status,409);
  assert.equal((await write(env,'/api/clients',{revision:0,profile:{...profile(),legalName:'Outro cliente'}})).status,409);
});
test('Client registration rejects invalid CNPJ and last sale, stores ICMS exemption, and requires authentication',async()=>{
  const env=environment(),base=profile();
  assert.equal((await worker.fetch(new Request('https://boreal.test/api/clients'),env)).status,401);
  const cross=request('/api/clients',{method:'POST',headers:{'Content-Type':'application/json',origin:'https://untrusted.invalid'},body:JSON.stringify({revision:0,profile:base})});assert.equal((await worker.fetch(cross,env)).status,403);
  assert.equal((await write(env,'/api/clients',{revision:0,profile:{...base,cnpj:'11.111.111/1111-11'}})).status,400);
  assert.equal((await write(env,'/api/clients',{revision:0,profile:{...base,lastSaleDate:'',lastSaleDescription:''}})).status,400);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM client_profiles').get().n,0);
  const exempt={...base,legalName:'Órgão isento',icmsStatus:'exempt',cnpj:'45.723.174/0001-10',hasBought:'no',lastSaleDate:'',lastSaleDescription:''};const response=await write(env,'/api/clients',{revision:0,profile:exempt});assert.equal(response.status,201,await response.clone().text());const saved=await response.json();assert.equal(saved.client.cnpj,'45723174000110');assert.equal(saved.client.icmsStatus,'exempt');
});
test('CEP lookup returns only address fields and handles missing or unavailable postal codes',async()=>{
  const env=environment(),original=globalThis.fetch;
  assert.equal((await worker.fetch(new Request('https://boreal.test/api/cep/01001000'),env)).status,401);
  try{
    globalThis.fetch=async url=>{assert.equal(url,'https://viacep.com.br/ws/01001000/json/');return Response.json({cep:'01001-000',logradouro:'Praça da Sé',bairro:'Sé',localidade:'São Paulo',uf:'SP',ibge:'3550308'});};
    const response=await worker.fetch(request('/api/cep/01001000'),env);
    assert.equal(response.status,200);assert.deepEqual(await response.json(),{street:'Praça da Sé',district:'Sé',city:'São Paulo',state:'SP'});
    globalThis.fetch=async()=>Response.json({erro:true});
    assert.equal((await worker.fetch(request('/api/cep/01001000'),env)).status,404);
    globalThis.fetch=async()=>{throw new Error('offline');};
    assert.equal((await worker.fetch(request('/api/cep/01001000'),env)).status,503);
  }finally{globalThis.fetch=original;}
});
