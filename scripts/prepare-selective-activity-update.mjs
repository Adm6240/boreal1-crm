import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import XLSX from 'xlsx';
const [oldPath,newPath,outputPath]=process.argv.slice(2);
if(!oldPath||!newPath||!outputPath)throw Error('Informe exportação anterior, nova exportação e destino JSON.');
const load=file=>{const bytes=fs.readFileSync(file),book=XLSX.read(bytes);return {hash:crypto.createHash('sha256').update(bytes).digest('hex'),rows:XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{defval:''})};};
const old=load(oldPath),fresh=load(newPath),byId=new Map(old.rows.map(r=>[String(r.ID),r]));
const owners=new Set(['Danielle','Talita','Nicholas Resende Penha']);
const fields={assunto:'Assunto',tipo:'Tipo',concluida:'Concluído',data_vencimento:'Data de vencimento',hora_vencimento:'Horário de vencimento',nota:'Nota',contato_nome:'Pessoa de contato',contato_id:'ID da pessoa de contato',prioridade:'Prioridade'};
const text=v=>String(v??'').trim();
const normalized=r=>({atividade_id:text(r.ID),assunto:text(r.Assunto),tipo:text(r.Tipo),concluida:text(r['Concluído'])==='Concluído'?'SIM':'NÃO',data_vencimento:text(r['Data de vencimento']).slice(0,10),hora_vencimento:text(r['Horário de vencimento']).slice(0,5),nota:text(r.Nota),contato_nome:text(r['Pessoa de contato']),contato_id:text(r['ID da pessoa de contato']),prioridade:text(r.Prioridade),negocio_titulo:text(r.Negócio||r.Projeto),negocio_id:text(r['ID do negócio']),organizacao_id_original:text(r['ID da organização']),responsavel_original:text(r['Atribuído a usuário']),atualizado_em:text(r['Atualizado em']),pre_cadastro:true,importar:'SIM'});
const selected=[],counts={};
for(const [index,r] of fresh.rows.entries()){
 const owner=text(r['Atribuído a usuário']);if(!owners.has(owner))continue;
 const before=byId.get(text(r.ID)),row=normalized(r),oldRow=before?normalized(before):null;
 if(oldRow&&(text(r['Atualizado em'])<=text(before['Atualizado em'])||Object.keys(fields).every(f=>text(oldRow[f])===text(row[f]))))continue;
 selected.push({line:index+2,row,old:oldRow});counts[owner]=(counts[owner]||0)+1;
}
const result={format:'selective-existing-activities-v1',filename:path.basename(newPath),sourceHash:fresh.hash,oldHash:old.hash,baselineHash:'ffaa06cb23bbcdc3a52bd467c610f111a3009636092611c936081ed79e2c47d1',rows:selected};
fs.writeFileSync(outputPath,JSON.stringify(result));console.log(JSON.stringify({old:old.rows.length,new:fresh.rows.length,selected:selected.length,counts,sourceHash:result.sourceHash,oldHash:result.oldHash}));
