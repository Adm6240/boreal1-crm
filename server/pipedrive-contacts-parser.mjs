const text=v=>String(v??'').trim();
const norm=v=>text(v).normalize('NFC').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
const key=v=>text(v).replace(/\.0$/,'');
const firstPhone=v=>text(v).split(/[;,\n]/).map(text).find(Boolean)||'';
const firstEmail=v=>text(v).split(/[;,\n]/).map(s=>s.trim().replace(/^["'< ]+|["'> ]+$/g,'')).find(s=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))||'';
function add(map,id,name,activity){if(!id||!name)return;const values=map.get(id)||new Map(),items=values.get(norm(name))||{name,activities:[]};items.activities.push(activity);values.set(norm(name),items);map.set(id,values);}
export function prepareContacts(activities,people){
 const orgs=new Map(),persons=new Map();
 for(const a of activities){const name=text(a['Cliente']??a['Clientes']??a['Cleinte. ']),org=key(a['ID da organização']),person=key(a['ID da pessoa de contato']);if(!name||!org)continue;add(orgs,org,name,key(a.ID));if(person)add(persons,org+':'+person,name,key(a.ID));}
 return people.map((p,i)=>{
  const id=key(p.ID),org=key(p['ID da organização']),candidates=orgs.get(org),direct=persons.get(org+':'+id);let candidate,method='organization',match='ready';
  if(!org||!candidates?.size)match='noReference';else if(candidates.size===1)candidate=[...candidates.values()][0];else if(direct?.size===1){candidate=[...direct.values()][0];method='organization-and-person';}else match='ambiguous';
  const telefones=['Trabalho','Residencial','Celular','Outros'].map(label=>({label,value:text(p['Telefone - '+label])})).filter(v=>v.value),emails=['Trabalho','Residencial','Outros'].map(label=>({label,value:text(p['E-mail - '+label])})).filter(v=>v.value);
  const row={importar:'SIM',contato_id:id,nome:text(p.Nome),cargo:text(p.Cargo),organizacao_id_original:org,organizacao_original:text(p['Organização']),telefone:firstPhone(p['Telefone - Trabalho'])||firstPhone(p['Telefone - Residencial'])||firstPhone(p['Telefone - Outros']),celular:firstPhone(p['Telefone - Celular']),email:emails.map(e=>firstEmail(e.value)).find(Boolean)||'',telefones,emails,atualizado_em:text(p['Atualizado em']),proprietario_original:text(p['Proprietário']),original:p};
  return {line:i+2,match,method,clientName:candidate?.name||'',references:[...new Set(candidate?.activities||[])].filter(Boolean).slice(0,30),row};
 });
}
