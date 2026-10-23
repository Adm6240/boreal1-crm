const text=v=>String(v??'').trim();
const norm=v=>text(v).normalize('NFC').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
export function contactData(row,id){return {id:text(row.contato_id||id),name:text(row.nome),email:text(row.email),phone:text(row.celular||row.telefone),role:text(row.cargo),phones:Array.isArray(row.telefones)?row.telefones:[],emails:Array.isArray(row.emails)?row.emails:[]};}
export function contactIndex(records){const map=new Map();for(const r of records){const row=JSON.parse(r.payload).row;if(!row)continue;const list=map.get(r.client_id)||[];list.push(contactData(row,r.source_key));map.set(r.client_id,list);}return map;}
export function primaryContact(current,contacts){
 const p=current||{name:'',email:'',phone:''};if(!contacts.length)return p;
 let matched;if(p.name)matched=contacts.filter(c=>norm(c.name)===norm(p.name));else if(p.email||p.phone)matched=contacts.filter(c=>p.email&&norm(c.email)===norm(p.email)||p.phone&&c.phone.replace(/\D/g,'')===p.phone.replace(/\D/g,''));else matched=[contacts[0]];
 const c=matched?.length===1?matched[0]:null;return c?{...p,name:p.name||c.name,email:p.email||c.email,phone:p.phone||c.phone}:p;
}
export function activityContact(row,profile,contacts){
 const id=text(row.contato_id||row.id_pipedrive_pessoa),name=text(row.contato_nome),specified=!!(id||name);
 let c;if(id)c=contacts.find(c=>c.id===id);else if(name){const matches=contacts.filter(c=>norm(c.name)===norm(name));if(matches.length===1)c=matches[0];}else if(contacts.length===1)c=contacts[0];
 const primary=profile.commercial||{},chosen=c?.name||name||(!specified?primary.name:'')||'',same=!!chosen&&norm(chosen)===norm(primary.name);
 return {contact:chosen,contactId:c?.id||id,contactSpecified:specified,phone:c?.phone||(!specified||same?primary.phone:'')||'',email:c?.email||(!specified||same?primary.email:'')||''};
}
export function retainContactEdits(activity,source){
 if(!activity.contact||norm(activity.contact)===norm(source.contact)){activity.contact=activity.contact||source.contact;activity.email=activity.email||source.email;activity.phone=activity.phone||source.phone;}
 else{activity.contactId='';activity.contactSpecified=true;}
 return activity;
}
