import {listGoalActuals} from './orders.mjs';
import {goalOwnersForYear} from './goals-settings.mjs';
import {salesNameKey} from './sales-history.mjs';
import {UserError,limitedBody} from './email.mjs';
import {requireRole} from './users.mjs';
export async function executiveGoals(request,env,user){
 requireRole(user,'admin','ceo','executive-director');
 const url=new URL(request.url);
 if(!['GET','PUT'].includes(request.method))throw new UserError('Método não permitido.',405);
 let data;
 if(request.method==='PUT'){
  requireRole(user,'admin');
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new UserError('Formato inválido.',415);
  try{data=JSON.parse(new TextDecoder().decode(await limitedBody(request,2048)));}catch{throw new UserError('Dados inválidos.');}
 }
 const year=Number(data?.year??url.searchParams.get('year'));
 if(!Number.isSafeInteger(year)||year<2020||year>2100)throw new UserError('Informe um ano válido.');
 if(data){
  for(const key of ['ceo','director'])if(typeof data[key]!=='number'||!Number.isFinite(data[key])||data[key]<0||data[key]>1e12)throw new UserError('Confira os valores das metas executivas.');
  await env.DB.prepare('INSERT INTO executive_goals (year,ceo,director,updated_by,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(year) DO UPDATE SET ceo=excluded.ceo,director=excluded.director,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(year,data.ceo,data.director,user.id,new Date().toISOString()).run();
 }
 const row=await env.DB.prepare('SELECT ceo,director,updated_at FROM executive_goals WHERE year=?').bind(year).first();
 const users=(await env.DB.prepare("SELECT role,consultant_name FROM app_users WHERE active=1 AND role IN ('ceo','executive-director') AND consultant_name IS NOT NULL AND trim(consultant_name)!=''").all()).results||[];
 const namesFor=role=>[...new Set(users.filter(u=>u.role===role).map(u=>u.consultant_name.trim()))];
 const ceoNames=namesFor('ceo'),directorNames=namesFor('executive-director'),executiveNames=[...new Set([...ceoNames,...directorNames])];
 const commercialNames=await goalOwnersForYear(env,year);
 const result=await listGoalActuals(env,year,[...new Map([...commercialNames,...executiveNames].map(name=>[salesNameKey(name),name])).values()]);
 const sumFor=names=>{const keys=new Set(names.map(salesNameKey));return Array.from({length:12},(_,i)=>Object.entries(result.monthly).filter(([name])=>keys.has(salesNameKey(name))).reduce((sum,[,months])=>sum+Math.round(months[i]*100),0)/100);};
 return {year,ceo:row?.ceo??0,director:row?.director??0,updatedAt:row?.updated_at??null,monthly:{CEO:sumFor(ceoNames),'Diretora executiva':sumFor(directorNames)},executiveMonthly:sumFor(executiveNames),generalMonthly:sumFor([...commercialNames,...executiveNames]),linked:{ceo:ceoNames.length>0,director:directorNames.length>0},orderCount:result.orderCount,historicalMonthCount:result.historicalMonthCount};
}
