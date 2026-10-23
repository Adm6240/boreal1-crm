(function(root){
 const norm=v=>String(v||'').trim().normalize('NFC').toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
 function fields(record,profile){
  const primary=profile?.commercial||{},specified=!!(record.contactId||record.contactSpecified||record.contact);
  const same=!!record.contact&&norm(record.contact)===norm(primary.name);
  return {contact:record.contact||(!specified?primary.name:'')||'',email:record.email||(!specified||same?primary.email:'')||'',phone:record.phone||(!specified||same?primary.phone:'')||''};
 }
 root.BorealContactIdentity={fields};
})(globalThis);
