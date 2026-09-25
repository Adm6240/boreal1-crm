(() => {
  'use strict';
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const quick=document.getElementById('detailQuickNote'),description=document.getElementById('activityDescription');
  const boldButtons=new Map([[quick,document.getElementById('detailBoldButton')],[description,document.getElementById('activityDescriptionBold')]]);
  function read(editor=quick){
    const segments=[];
    function add(text,bold=false){if(!text)return;const last=segments.at(-1);if(last?.bold===bold)last.text+=text;else segments.push({text,bold});}
    function visit(node,bold=false){
      if(node.nodeType===3){add(node.nodeValue.replace(/\u00a0/g,' '),bold);return;}
      if(node.nodeType!==1)return;
      if(node.tagName==='BR'){add('\n');return;}
      const nextBold=bold || node.tagName==='B' || node.tagName==='STRONG' || (node.tagName==='SPAN' && /(?:^|;)\s*font-weight\s*:\s*(?:bold|[6-9]00)/i.test(node.getAttribute('style')||''));
      const block=node!==editor && /^(DIV|P)$/.test(node.tagName);
      if(block && segments.length && !segments.at(-1).text.endsWith('\n'))add('\n');
      for(const child of node.childNodes)visit(child,nextBold);
      if(block && node.nextSibling && !segments.at(-1)?.text.endsWith('\n'))add('\n');
    }
    for(const child of editor.childNodes)visit(child);
    if(!segments.some(part=>part.text.trim()))return null;
    segments[0].text=segments[0].text.replace(/^\s+/,'');segments.at(-1).text=segments.at(-1).text.replace(/\s+$/,'');
    const clean=segments.filter(part=>part.text);
    return {text:clean.map(part=>part.text).join(''),segments:clean};
  }
  function render(note){
    if(!Array.isArray(note.segments) || !note.segments.length)return escape(note.text);
    return note.segments.filter(part=>typeof part.text==='string').map(part=>part.bold?`<strong>${escape(part.text)}</strong>`:escape(part.text)).join('');
  }
  function insertSelectedBold(editor,button){
    const selection=window.getSelection();const selected=selection?.rangeCount && editor.contains(selection.anchorNode)?selection.getRangeAt(0).cloneRange():null;
    editor.focus();
    if(!selected)return;
    selection.removeAllRanges();selection.addRange(selected);
    if(typeof document.execCommand==='function'){
      document.execCommand('bold',false,null);
    }else if(!selection.isCollapsed){
      const range=selection.getRangeAt(0),strong=document.createElement('strong');strong.appendChild(range.extractContents());range.insertNode(strong);selection.removeAllRanges();const end=document.createRange();end.selectNodeContents(strong);end.collapse(false);selection.addRange(end);
    }
    button.setAttribute('aria-pressed',String(!!document.queryCommandState?.('bold')));
  }
  for(const [editor,button] of boldButtons){
    button.addEventListener('mousedown',event=>event.preventDefault());
    button.addEventListener('click',()=>insertSelectedBold(editor,button));
    editor.addEventListener('paste',event=>{
      event.preventDefault();const plain=event.clipboardData?.getData('text/plain')||'';
      if(typeof document.execCommand==='function')document.execCommand('insertText',false,plain);
      else{const selection=window.getSelection();if(!selection?.rangeCount)return;const range=selection.getRangeAt(0);range.deleteContents();const node=document.createTextNode(plain);range.insertNode(node);range.setStartAfter(node);range.collapse(true);selection.removeAllRanges();selection.addRange(range);}
    });
    editor.addEventListener('keyup',()=>button.setAttribute('aria-pressed',String(!!document.queryCommandState?.('bold'))));
  }
  function clear(editor=quick){editor.replaceChildren();editor.blur();boldButtons.get(editor)?.setAttribute('aria-pressed','false');}
  window.BorealNotes={read,render,clear};
})();
