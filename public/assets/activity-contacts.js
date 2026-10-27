(() => {
  'use strict';
  const panel=document.getElementById('detailPeople');
  if(!panel)return;
  const count=document.getElementById('detailPeopleCount');
  const list=document.getElementById('detailPeopleList');
  const more=document.getElementById('detailPeopleMore');
  const search=document.getElementById('detailPeopleSearch');
  const card=document.getElementById('detailPersonCard');
  let people=[],selected='',expanded=false,renderToken=0,current=null;
  const normalize=value=>String(value||'').normalize('NFC').toLocaleLowerCase('pt-BR');
  const contactKey=person=>person?String(person.id||person.name):'';
  const channels=(items,fallback,label)=>items?.length?items:(fallback?[{label,value:fallback}]:[]);
  function showCard(person){
    card.replaceChildren();card.hidden=!person;if(!person)return;
    const heading=document.createElement('strong');heading.textContent=person.name;card.append(heading);
    if(person.role){const role=document.createElement('p');role.textContent=person.role;card.append(role);}
    for(const item of channels(person.emails,person.email,'E-mail')){
      const line=document.createElement('p');line.textContent=`${item.label}: ${item.value}`;card.append(line);
    }
    for(const item of channels(person.phones,person.phone,'Telefone')){
      const line=document.createElement('p');line.textContent=`${item.label}: ${item.value}`;card.append(line);
    }
  }
  function draw(){
    const term=normalize(search.value.trim());
    const matches=people.filter(person=>normalize([person.name,person.role,person.email,person.phone,...(person.emails||[]).map(c=>c.value),...(person.phones||[]).map(c=>c.value)].join(' ')).includes(term));
    const visible=term||expanded?matches:matches.slice(0,5);
    list.replaceChildren();
    for(const person of visible){
      const button=document.createElement('button');button.type='button';button.className='detail-person-button';button.textContent=person.name;button.title=person.role||person.name;
      button.setAttribute('aria-pressed',String(contactKey(person)===selected));button.onclick=()=>{selected=contactKey(person);showCard(person);draw();};list.append(button);
    }
    more.hidden=Boolean(term)||matches.length<=5;more.textContent=expanded?'Mostrar menos':`Ver todos os ${people.length} contatos`;
    if(!matches.length){const empty=document.createElement('p');empty.className='detail-people-empty';empty.textContent='Nenhum contato encontrado.';list.append(empty);}
  }
  async function render(record){
    const token=++renderToken;current=record;await window.BorealClients?.ready;
    if(token!==renderToken||current!==record)return;
    const profile=window.BorealClients?.getById?.(record.clientProfileId)||window.BorealClients?.get?.(record.client,record.state);
    people=profile?.importContacts||[];panel.hidden=!people.length;count.textContent=people.length?`(${people.length})`:'';
    const currentId=String(record.contactId||'');const exact=people.find(p=>String(p.id)===currentId);
    const byName=people.filter(p=>normalize(p.name)===normalize(record.contact));
    selected=contactKey(exact||(byName.length===1?byName[0]:people[0]));expanded=false;search.value='';showCard(people.find(p=>contactKey(p)===selected));draw();
  }
  more.onclick=()=>{expanded=!expanded;draw();};search.oninput=draw;
  document.addEventListener('boreal:activity-detail',event=>render(event.detail));
  document.addEventListener('boreal:clients-updated',()=>{if(current&&document.getElementById('activityDetail').classList.contains('open'))render(current);});
})();
