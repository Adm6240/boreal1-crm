(() => {
  let input = null, popup = null, month = null;
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
  const localDate = value => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || ''); return m ? new Date(+m[1], +m[2]-1, +m[3]) : new Date(); };
  function close(restore = false) { const previous = input; popup?.remove(); popup = null; input = null; if (restore && previous?.isConnected) previous.focus(); }
  function position() {
    if (!input?.isConnected) return close();
    const rect = input.getBoundingClientRect(), width = popup.offsetWidth, height = popup.offsetHeight;
    popup.style.left = `${Math.max(8, Math.min(rect.left, innerWidth-width-8))}px`;
    popup.style.top = `${Math.max(8, rect.bottom+height+8 <= innerHeight ? rect.bottom+6 : rect.top-height-6)}px`;
  }
  function change(value) {
    if (!input) return;
    const target = input;
    target.value = value;
    target.dispatchEvent(new Event('input', {bubbles:true}));
    target.dispatchEvent(new Event('change', {bubbles:true}));
    close(true);
  }
  function render() {
    const selected = input.value, today = iso(new Date());
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const min = input.min, max = input.max;
    popup.innerHTML = `<div class="boreal-date-head"><button type="button" data-move="-1" aria-label="Mês anterior">‹</button><strong>${new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric'}).format(first)}</strong><button type="button" data-move="1" aria-label="Próximo mês">›</button></div><div class="boreal-date-week" aria-hidden="true"><span>dom</span><span>seg</span><span>ter</span><span>qua</span><span>qui</span><span>sex</span><span>sáb</span></div><div class="boreal-date-grid"></div><div class="boreal-date-footer"><button type="button" data-clear>Limpar</button><button type="button" data-today ${min && today < min || max && today > max ? 'disabled' : ''}>Hoje</button></div>`;
    const grid = popup.querySelector('.boreal-date-grid');
    for (let i=0; i<42; i++) {
      const d = new Date(first.getFullYear(), first.getMonth(), 1-first.getDay()+i), val = iso(d);
      const b = document.createElement('button'); b.type='button'; b.dataset.date=val; b.textContent=d.getDate();
      b.setAttribute('aria-label', new Intl.DateTimeFormat('pt-BR',{dateStyle:'full'}).format(d));
      if (val === selected) { b.classList.add('selected'); b.setAttribute('aria-current','date'); }
      if (val === today) b.classList.add('today');
      if (d.getMonth() !== first.getMonth()) b.classList.add('outside');
      b.disabled = !!((min && val < min) || (max && val > max));
      grid.append(b);
    }
    position();
  }
  function open(target) {
    if (target.disabled || target.readOnly) return;
    if (input === target) return close();
    close(); input=target; month=localDate(target.value); month.setDate(1);
    popup=document.createElement('div'); popup.className='boreal-date-picker'; popup.setAttribute('role','dialog'); popup.setAttribute('aria-label','Selecionar data');
    document.body.append(popup); render();
  }
  document.addEventListener('click', event => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.type === 'date') { event.preventDefault(); open(target); return; }
    if (!popup) return;
    if (!popup.contains(target)) { close(); return; }
    const button = target.closest('button'); if (!button || button.disabled) return;
    if (button.dataset.move) { month.setMonth(month.getMonth()+Number(button.dataset.move)); render(); popup.querySelector(`[data-move="${button.dataset.move}"]`)?.focus(); }
    else if (button.dataset.date) change(button.dataset.date);
    else if (button.hasAttribute('data-clear')) change('');
    else if (button.hasAttribute('data-today')) change(iso(new Date()));
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && popup) { event.preventDefault(); close(true); }
    else if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof HTMLInputElement && event.target.type === 'date') { event.preventDefault(); open(event.target); popup?.querySelector('.selected, .today')?.focus(); }
  });
  addEventListener('resize', () => popup && position());
  addEventListener('scroll', event => { if (popup && !popup.contains(event.target)) position(); }, true);
})();
