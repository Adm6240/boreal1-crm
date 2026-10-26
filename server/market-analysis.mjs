import {UserError,limitedBody} from './email.mjs';
import {requireRole} from './users.mjs';
import {brandFor,categoryFor} from './coverage.mjs';

const statePrefixes={RO:'11',AC:'12',AM:'13',RR:'14',PA:'15',AP:'16',TO:'17',MA:'21',PI:'22',CE:'23',RN:'24',PB:'25',PE:'26',AL:'27',SE:'28',BA:'29',MG:'31',ES:'32',RJ:'33',SP:'35',PR:'41',SC:'42',RS:'43',MS:'50',MT:'51',GO:'52',DF:'53'};
const norm=value=>String(value??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
const clean=(value,max=300)=>String(value??'').trim().replace(/\s+/g,' ').slice(0,max);
async function jsonBody(request,max=4*1024*1024){if(!request.headers.get('content-type')?.startsWith('application/json'))throw new UserError('Formato de importação inválido.',415);try{return JSON.parse(new TextDecoder().decode(await limitedBody(request,max)));}catch(error){if(error instanceof UserError)throw error;throw new UserError('Os dados enviados são inválidos.');}}
function validateRow(input,line){const state=clean(input.estado||input.uf||input.state,80).toUpperCase(),municipality=clean(input.municipio||input.municipality,160),company=clean(input.companhia||input.company,200),municipalityCode=clean(input.codigo_ibge||input.codigo_municipio||input.municipalityCode,12).replace(/\D/g,''),sector=clean(input.segmento||input.setor||input.sector,160),note=clean(input.observacao||input.observacoes||input.note,1000);if(!statePrefixes[state])return {issue:{line,municipality,company,message:'Informe uma UF válida do Brasil.'}};if(!municipality)return {issue:{line,municipality,company,message:'Informe o município.'}};if(!company)return {issue:{line,municipality,company,message:'Informe a companhia responsável.'}};if(municipalityCode&&(!/^\d{7}$/.test(municipalityCode)||!municipalityCode.startsWith(statePrefixes[state])))return {issue:{line,municipality,company,message:'Código IBGE inválido para a UF informada.'}};return {record:{state,municipalityCode:municipalityCode||null,municipality,municipalityKey:norm(municipality),company,companyKey:norm(company),sector,note,region:clean(input.regiao||input.region,80),acronym:clean(input.sigla||input.acronym,80),legalNature:clean(input.natureza_juridica||input.legalNature,160),scope:clean(input.abrangencia||input.scope,80),line}};}

export async function marketPreview(request,env,auth){requireRole(auth,'admin');const body=await jsonBody(request),rows=body.rows;if(!Array.isArray(rows)||rows.length>15000)throw new UserError('Importe até 15.000 linhas por arquivo.');const existing=(await env.DB.prepare("SELECT state,municipality_key,company_key FROM market_presence").all()).results||[],known=new Set(existing.map(row=>`${row.state}|${row.municipality_key}|${row.company_key}`)),fileSeen=new Set(),records=[],issues=[];let duplicates=0;for(let index=0;index<rows.length;index++){const parsed=validateRow(rows[index],Number(rows[index]?.line)||index+2);if(parsed.issue){issues.push(parsed.issue);continue;}const key=`${parsed.record.state}|${parsed.record.municipalityKey}|${parsed.record.companyKey}`;if(fileSeen.has(key)){duplicates++;continue;}fileSeen.add(key);records.push({...parsed.record,existing:known.has(key)});}return {counts:{rows:rows.length,ready:records.length,issues:issues.length,duplicates,updates:records.filter(row=>row.existing).length,newRecords:records.filter(row=>!row.existing).length},records,issues};}

export async function marketApply(request,env,auth){requireRole(auth,'admin');const body=await jsonBody(request),rows=body.rows;if(!Array.isArray(rows)||!rows.length||rows.length>100)throw new UserError('Envie de 1 a 100 registros por lote.');const statements=[],now=new Date().toISOString();for(let index=0;index<rows.length;index++){const parsed=validateRow(rows[index],Number(rows[index]?.line)||index+2);if(parsed.issue)throw new UserError(`Linha ${parsed.issue.line}: ${parsed.issue.message}`);const row=parsed.record;statements.push(env.DB.prepare("INSERT INTO market_presence (state,municipality_code,municipality,municipality_key,company,company_key,sector,note,region,acronym,legal_nature,scope,author_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(state,municipality_key,company_key) DO UPDATE SET municipality_code=COALESCE(excluded.municipality_code,market_presence.municipality_code),municipality=excluded.municipality,company=excluded.company,sector=excluded.sector,note=excluded.note,region=COALESCE(NULLIF(excluded.region,''),market_presence.region),acronym=COALESCE(NULLIF(excluded.acronym,''),market_presence.acronym),legal_nature=COALESCE(NULLIF(excluded.legal_nature,''),market_presence.legal_nature),scope=COALESCE(NULLIF(excluded.scope,''),market_presence.scope),author_id=excluded.author_id,updated_at=excluded.updated_at").bind(row.state,row.municipalityCode,row.municipality,row.municipalityKey,row.company,row.companyKey,row.sector,row.note,row.region,row.acronym,row.legalNature,row.scope,auth.authId,now,now));}await env.DB.batch(statements);return {applied:rows.length};}

export async function marketComplete(request,env,auth){requireRole(auth,'admin');const body=await jsonBody(request,64*1024),filename=clean(body.filename,220),summary=body.summary;if(!filename||!summary||typeof summary!=='object')throw new UserError('Resumo da importação inválido.');await env.DB.prepare('INSERT INTO market_import_batches (id,filename,state,summary,author_id,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),filename,Array.isArray(summary.states)&&summary.states.length===1&&statePrefixes[summary.states[0]]?summary.states[0]:'BR',JSON.stringify(summary),auth.authId,new Date().toISOString()).run();return {ok:true};}

export async function marketHistory(env,auth){requireRole(auth,'admin');const rows=await env.DB.prepare('SELECT filename,state,summary,created_at FROM market_import_batches ORDER BY created_at DESC LIMIT 30').all();return {batches:rows.results||[]};}

// Match exact identities only: a shared acronym must never join different companies.
export function companyProfiles(entries,profiles,purchasingClientIds=new Set()){
 const index=new Map(),acronymCompanies=new Map(),localEntities=new Map();
 for(const row of entries){const acronym=norm(row.acronym),name=norm(row.company);if(acronym){if(!acronymCompanies.has(acronym))acronymCompanies.set(acronym,new Set());acronymCompanies.get(acronym).add(name);}if(norm(row.scope)==='local'){if(!localEntities.has(name))localEntities.set(name,new Set());localEntities.get(name).add(row.state+'|'+norm(row.municipality));}}
 for(const profile of profiles){for(const name of new Set([profile.legalName,profile.tradeName,profile.originName].map(norm).filter(Boolean))){if(!index.has(name))index.set(name,[]);index.get(name).push(profile);}}
 return entries.map(row=>{
  const find=(name,acronym=false)=>{if(acronym&&(acronymCompanies.get(norm(name))?.size||0)>1)return null;let candidates=index.get(norm(name))||[];if(norm(row.scope)==='local')candidates=candidates.filter(profile=>!profile.state||profile.state===row.state);if(norm(row.scope)==='local'&&(localEntities.get(norm(row.company))?.size||0)>1)candidates=candidates.filter(profile=>profile.state===row.state&&norm(profile.delivery?.city)===norm(row.municipality));if(candidates.length>1)candidates=candidates.filter(profile=>profile.state===row.state);return candidates.length===1?candidates[0]:null;};
  const profile=find(row.company)||find(row.acronym,true);
  return {...row,borealClient:profile?.hasBought==='yes'||profile?.borealCustomer==='yes'||purchasingClientIds.has(profile?.id),client:profile?{id:profile.id,name:profile.legalName,hasBought:profile.hasBought||'',equipment:profile.equipment||'',software:profile.software||'',lastSaleDate:profile.lastSaleDate||'',lastSaleDescription:profile.lastSaleDescription||''}:null};
 });
}
// The sale description often contains only quantity/model; the separate equipment
// field supplies the brand. Never convert an unconfirmed equipment inventory into a sale.
export function registeredSaleEquipment(profile){
 if(profile.hasBought!=='yes')return [];
 const description=clean(profile.lastSaleDescription||profile.equipment,1000);
 if(!description)return [];
 const saleBrands=['Bixolon','Zebra','Urovo'].filter(brand=>new RegExp(`\\b${brand}\\b`,'i').test(description));
 const brands=saleBrands.length?saleBrands:['Bixolon','Zebra','Urovo'].filter(brand=>new RegExp(`\\b${brand}\\b`,'i').test(profile.equipment||''));
 const quantityText=description.match(/^\s*(\d[\d.]*)\b/)?.[1];
 const quantity=brands.length===1&&quantityText?Number(quantityText.replace(/\D/g,'')):null;
 return brands.map(brand=>({brand,category:categoryFor({description}),description,quantity,deliveryDate:clean(profile.lastSaleDate,10),orderNumber:'',source:'Venda informada no cadastro'}));
}
// Models identify the manufacturer only when they belong to a known product family.
export function registeredInUseEquipment(profile){
 const description=clean(profile.equipment,1500);if(!description)return [];
 const brands=new Set(['Bixolon','Zebra','Urovo'].filter(brand=>new RegExp(`\\b${brand}\\b`,'i').test(description)));
 if(/\b(?:ZQ[- ]?\d{3}|RW[- ]?420)\b/i.test(description))brands.add('Zebra');
 if(/\bXM7[- ]?\d{2}\b/i.test(description))brands.add('Bixolon');
 if(/\bDT[- ]?40\b/i.test(description))brands.add('Urovo');
 return [...(brands.size?brands:['Não informada'])].map(brand=>({brand,category:categoryFor({description}),description,quantity:null,deliveryDate:'',orderNumber:'',source:'Equipamento em uso informado no cadastro'}));
}
function clientMapData(profile,purchasingClientIds){return {borealClient:profile.hasBought==='yes'||profile.borealCustomer==='yes'||purchasingClientIds.has(profile.id),client:{id:profile.id,name:profile.legalName,hasBought:profile.hasBought||profile.borealCustomer||'',equipment:profile.equipment||'',software:profile.software||'',lastSaleDate:profile.lastSaleDate||'',lastSaleDescription:profile.lastSaleDescription||''}};}
export function addClientLocations(entries,profiles,purchasingClientIds,state){
 const result=entries.slice(),known=new Set(entries.filter(r=>r.client?.id).map(r=>r.state+'|'+norm(r.municipality)+'|'+r.client.id));
 for(const p of profiles){const uf=clean(p.delivery?.state||p.state,2).toUpperCase(),city=clean(p.delivery?.city,160),name=clean(p.legalName,200);if(!statePrefixes[uf]||!city||!name||state!=='BR'&&uf!==state)continue;
 const key=uf+'|'+norm(city)+'|'+p.id;if(known.has(key))continue;known.add(key);
 const identity=norm([p.segment,p.legalName,p.tradeName].filter(Boolean).join(' ')),sector=/energia|eletric/.test(identity)?'Energia':/saneamento|agua|esgoto/.test(identity)?'Saneamento':p.segment||'';
 result.push({state:uf,municipalityCode:null,municipality:city,company:name,sector,note:'Localização do cadastro do cliente. Não representa toda a área de concessão ou a distribuição de equipamentos.',region:'',acronym:'',legalNature:'',scope:'Localização cadastrada',source:'client-profile',...clientMapData(p,purchasingClientIds)});
 }return result;
}
export async function marketData(env,auth,state){
 requireRole(auth,'admin','coordinator','commercial');const uf=clean(state||'BR',2).toUpperCase();if(uf!=='BR'&&!statePrefixes[uf])throw new UserError('Informe uma UF válida do Brasil.');
 const query='SELECT state,municipality_code AS municipalityCode,municipality,company,sector,note,region,acronym,legal_nature AS legalNature,scope,updated_at AS updatedAt FROM market_presence'+(uf==='BR'?'':' WHERE state=?')+' ORDER BY state,municipality COLLATE NOCASE,company COLLATE NOCASE';
 const statement=env.DB.prepare(query),rows=await (uf==='BR'?statement:statement.bind(uf)).all();
 const saved=(await env.DB.prepare('SELECT id,payload,origin_name FROM client_profiles').all()).results||[];
 const profiles=saved.map(row=>({...JSON.parse(row.payload),id:row.id,originName:row.origin_name}));
 const orders=(await env.DB.prepare("SELECT client_id,payload,workflow,status,updated_at FROM client_orders WHERE status IN ('dispatched','completed') ORDER BY updated_at").all()).results||[],equipmentByClient={};
 for(const row of orders){let order,workflow;try{order=JSON.parse(row.payload);workflow=JSON.parse(row.workflow||'{}');}catch{continue;}const deliveryEvent=[...(workflow.events||[])].reverse().find(event=>['completed','dispatched'].includes(event.status)),deliveryDate=clean(deliveryEvent?.at||workflow.receivedAt||workflow.dispatchAt||row.updated_at,10);for(const item of Array.isArray(order.items)?order.items:[]){if(item.kind!=='equipment'||!Number.isFinite(Number(item.quantity))||Number(item.quantity)<1)continue;const equipment={brand:brandFor(item),category:categoryFor(item),description:clean(item.description||'Item sem descrição',200),quantity:Number(item.quantity),deliveryDate,orderNumber:clean(order.number,80),source:'Pedido despachado/concluído'};const list=equipmentByClient[row.client_id]||(equipmentByClient[row.client_id]=[]),existing=list.find(entry=>norm(entry.brand)===norm(equipment.brand)&&norm(entry.category)===norm(equipment.category)&&norm(entry.description)===norm(equipment.description));if(existing){existing.quantity+=equipment.quantity;if(equipment.deliveryDate>existing.deliveryDate)existing.deliveryDate=equipment.deliveryDate;}else list.push(equipment);}}
 for(const profile of profiles){if(equipmentByClient[profile.id]?.length)continue;const registered=registeredSaleEquipment(profile);if(registered.length)equipmentByClient[profile.id]=registered;}
 const purchasingClientIds=new Set(Object.keys(equipmentByClient)),inUseEquipmentByClient={};for(const p of profiles){const items=registeredInUseEquipment(p);if(items.length)inUseEquipmentByClient[p.id]=items;}
 return {state:uf,entries:addClientLocations(companyProfiles(rows.results||[],profiles,purchasingClientIds),profiles,purchasingClientIds,uf),equipmentByClient,inUseEquipmentByClient};
}
