(() => {
 'use strict';
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const expanded=new Map();
 const icon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v13l-5 5H5V3Zm9 18v-5h5M8 7h8M8 11h8M8 15h3"/></svg>';
 const date=value=>{const parsed=new Date(String(value||'').replace(' ','T'));return Number.isFinite(parsed.getTime())?parsed.toLocaleString('pt-BR',{dateStyle:'long',timeStyle:'short'}):String(value||'');};
 function importedMarkup(note){
  if(!note.html||!window.DOMPurify)return window.BorealNotes.render(note);
  const source=note.html.replace(/<span\b([^>]*)>/gi,(tag,attrs)=>{
   const bold=/font-weight\s*:\s*(?:bold|[6-9]00)/i.test(attrs),italic=/font-style\s*:\s*italic/i.test(attrs),underline=/text-decoration(?:-line)?\s*:[^;"']*underline/i.test(attrs);
   return `<span${bold?' data-note-bold="true"':''}${italic?' data-note-italic="true"':''}${underline?' data-note-underline="true"':''}>`;
  }).replace(/<img\b[^>]*>/gi,tag=>{
   const match=tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i),src=match?.[1]||match?.[2]||match?.[3]||'';
   if(/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(src))return `<img src="${escape(src)}" alt="Imagem da nota">`;
   if(/^https?:\/\//i.test(src))return `<a href="${escape(src)}">Abrir imagem da nota</a>`;
   return '<span>Imagem referenciada na nota original</span>';
  });
  const safe=DOMPurify.sanitize(source,{ALLOWED_TAGS:['div','p','span','br','b','strong','i','em','u','s','ul','ol','li','blockquote','h1','h2','h3','h4','h5','h6','hr','table','thead','tbody','tfoot','tr','th','td','colgroup','col','a','img','sup','sub'],ALLOWED_ATTR:['href','src','alt','title','colspan','rowspan','data-note-bold','data-note-italic','data-note-underline'],ALLOW_DATA_ATTR:false});
  const host=document.createElement('div');host.innerHTML=safe;
  host.querySelectorAll('a').forEach(link=>{if(!/^(?:https?:\/\/|mailto:|tel:)/i.test(link.getAttribute('href')||''))link.removeAttribute('href');else{link.target='_blank';link.rel='noopener noreferrer';}});
  return host.innerHTML;
 }
 function event(note,{legacy=false}={}){
  const id=String(note.id),open=expanded.has(id)?expanded.get(id):legacy||note.pinned;
  const plain=String(note.text||'').replace(/\s+/g,' ').trim(),content=legacy?window.BorealNotes.render({html:note.html,text:note.text,segments:note.segments}):importedMarkup(note);
  return {date:note.addedAt,pinned:!!note.pinned,html:`<article class="history-entry history-note client-note-entry"><span class="history-symbol client-note-symbol" aria-label="Nota">${icon}</span><details class="history-card client-note" data-client-note="${escape(id)}" ${open?'open':''}><summary><div class="client-note-heading"><div class="client-note-meta"><time>${escape(date(note.addedAt))}</time><span>· ${escape(note.author)}</span>${note.pinned?'<span class="client-note-pinned">Fixada</span>':''}</div><b>Nota do cliente</b><p class="client-note-preview">${escape(plain.slice(0,180))}${plain.length>180?'…':''}</p></div><span class="client-note-toggle"><span class="client-note-show">Expandir</span><span class="client-note-hide">Recolher</span><span class="history-chevron" aria-hidden="true">⌄</span></span></summary><div class="client-note-content">${content}</div></details></article>`};
 }
 function capture(){document.querySelectorAll('[data-client-note]').forEach(card=>expanded.set(card.dataset.clientNote,card.open));}
 function bind(){document.querySelectorAll('[data-client-note]').forEach(card=>card.addEventListener('toggle',()=>expanded.set(card.dataset.clientNote,card.open)));}
 window.BorealClientNotes={event,capture,bind};
})();
