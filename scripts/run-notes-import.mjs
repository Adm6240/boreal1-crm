import fs from 'node:fs';
import readline from 'node:readline';
import {execFileSync} from 'node:child_process';
const [payloadPath,action,reportPath]=process.argv.slice(2);
if(!payloadPath||!reportPath||!['preview','apply','verify'].includes(action))throw new Error('Informe o arquivo preparado, preview/apply/verify e o relatório.');
async function credentials(){
 if(process.stdin.isTTY)execFileSync('stty',['-echo'],{stdio:['inherit','ignore','inherit']});
 process.stdout.write('Ready for private import credentials on stdin (input is hidden).\n');
 const input=readline.createInterface({input:process.stdin,terminal:false});
 try{for await(const line of input){input.close();process.stdin.pause();try{return JSON.parse(line);}catch{throw new Error('Credenciais de importação inválidas.');}}}finally{if(process.stdin.isTTY)execFileSync('stty',['echo'],{stdio:['inherit','ignore','inherit']});}
 throw new Error('Credenciais não recebidas.');
}
try{
 const secret=await credentials(),origin=new URL(secret.url);
 if(origin.protocol!=='https:'||origin.pathname!=='/'||origin.search||origin.hash||!/^\w{64}$/.test(secret.token))throw new Error('Destino ou credenciais inválidos.');
 const payload=JSON.parse(fs.readFileSync(payloadPath,'utf8')),report={action,sourceHash:payload.sourceHash,baselineHash:payload.baselineHash,counts:{},matched:[],issues:[]};
 const call=async data=>{
  const response=await fetch(new URL('/api/maintenance/client-notes-20261026',origin),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret.token,...(secret.bypass?{'OAI-Sites-Authorization':'Bearer '+secret.bypass}:{})},body:JSON.stringify(data),signal:AbortSignal.timeout(45000)});
  let result;try{result=await response.json();}catch{throw new Error('Resposta inválida do serviço de importação ('+response.status+').');}
  if(!response.ok)throw new Error(result.error||'Falha na importação ('+response.status+').');return result;
 };
 const base={format:payload.format,filename:payload.filename,sourceHash:payload.sourceHash,baselineHash:payload.baselineHash};
 report.before=await call({...base,action:'verify'});
 if(action!=='verify')for(let start=0;start<payload.rows.length;start+=100){
  const rows=payload.rows.slice(start,start+100),preview=await call({...base,rows,action:'preview'});
  for(const [key,value]of Object.entries(preview.counts))report.counts[key]=(report.counts[key]||0)+value;
  report.matched.push(...preview.ready.map(({id,line,clientId,client,method,author,addedAt})=>({id,line,clientId,client,method,author,addedAt})));report.issues.push(...preview.issues);
  if(action==='apply'&&preview.counts.ready)await call({...base,rows,action:'apply',previewId:preview.previewId,epoch:preview.epoch});
  process.stdout.write(JSON.stringify({processed:Math.min(start+100,payload.rows.length),total:payload.rows.length,ready:preview.counts.ready,duplicates:preview.counts.duplicates,excluded:preview.counts.excluded})+'\n');
 }
 report.after=await call({...base,action:'verify'});report.controlsMatch=['profileDigest','activityDigest','contactDigest','personalDigest'].every(key=>report.before[key]===report.after[key]);
 fs.writeFileSync(reportPath,JSON.stringify(report,null,2));
 console.log(JSON.stringify({action,counts:report.counts,totals:report.after.totals,current:report.after.current,controlsMatch:report.controlsMatch,report:reportPath}));
}catch(error){console.error(error.message);process.exitCode=1;}
