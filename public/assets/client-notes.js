(() => {
 'use strict';
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const expanded=new Map();
 const icon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v13l-5 5H5V3Zm9 18v-5h5M8 7h8M8 11h8M8 15h3"/></svg>';
 const date=value=>{const parsed=new Date(String(value||'').replace(' ','T'));return Number.isFinite(parsed.getTime())?parsed.toLocaleString('pt-BR',{dateStyle:'long',timeStyle:'short'}):String(value||'');};
 function event(note,{legacy=false}={}){
  const id=String(note.id),open=expanded.has(id)?expanded.get(id):legacy||note.pinned;
  const plain=String(note.text||'').replace(/\s+/g,' ').trim(),content=window.BorealNotes.render({html:note.html,text:note.text,segments:note.segments});
  return {date:note.addedAt,pinned:!!note.pinned,html:`<article class="history-entry history-note client-note-entry"><span class="history-symbol client-note-symbol" aria-label="Nota">${icon}</span><details class="history-card client-note" data-client-note="${escape(id)}" ${open?'open':''}><summary><div class="client-note-heading"><div class="client-note-meta"><time>${escape(date(note.addedAt))}</time><span>· ${escape(note.author)}</span>${note.pinned?'<span class="client-note-pinned">Fixada</span>':''}</div><b>Nota do cliente</b><p class="client-note-preview">${escape(plain.slice(0,180))}${plain.length>180?'…':''}</p></div><span class="client-note-toggle"><span class="client-note-show">Expandir</span><span class="client-note-hide">Recolher</span><span class="history-chevron" aria-hidden="true">⌄</span></span></summary><div class="client-note-content">${content}</div></details></article>`};
 }
 function capture(){document.querySelectorAll('[data-client-note]').forEach(card=>expanded.set(card.dataset.clientNote,card.open));}
 function bind(){document.querySelectorAll('[data-client-note]').forEach(card=>card.addEventListener('toggle',()=>expanded.set(card.dataset.clientNote,card.open)));}
 window.BorealClientNotes={event,capture,bind};
})();
