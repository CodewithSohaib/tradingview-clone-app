// Finding a market, finding a study, and a study's settings.
import { h, debounce, copy, touch } from '../util.js';
import { mkt } from '../market.js';
import { MARKET_GROUPS, findMarkets, allMarkets, addMarket, market as find } from '../catalog.js';
import { STUDIES, GROUPS } from '../studies.js';
import { scripts, studyInfo, isScript } from '../study-host.js';
import { icon } from './icons.js';
import { dialog, toast, field, choose, colorPicker } from './overlay.js';

// Arrow keys and Enter for any list of rows under a search box.
function listKeys(input, list, rows) {
  let at = 0;
  const show = () => { const all = [...list.querySelectorAll(rows)]; all.forEach((r, i) => r.classList.toggle('cur', i === at)); all[at]?.scrollIntoView({ block: 'nearest' }); };
  input.addEventListener('keydown', (e) => {
    const all = [...list.querySelectorAll(rows)];
    if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(all.length - 1, at + 1); show(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); show(); }
    if (e.key === 'Enter') { e.preventDefault(); all[at]?.click(); }
  });
  return () => { at = 0; show(); };
}

// mode: undefined (open in the chart), 'compare', 'strip'
export function marketSearch(app, mode, first = '') {
  const input = h('input', { type: 'search', id: 'market-find', placeholder: 'Gold, NAS100, EUR/USD', autocomplete: 'off', spellcheck: false, 'aria-label': 'Find a market', value: first }), list = h('div', { role: 'listbox' }), pills = h('div', { class: 'pills' });
  let group = 'All', web = [], token = 0;
  const pick = (id) => {
    if (mode === 'compare') { app.active.setCompare(id); d.close(); } else if (mode === 'strip') { if (app.stripsUi.add(id)) toast(`${find(id).label} added to your markets.`); draw(); } else { app.active.setMarket(id); d.close(); }
  };
  const row = (id, name, detail, action, on) => h('button', { type: 'button', class: 'pickrow', role: 'option', onclick: action }, h('b', null, id), h('span', null, name), h('span', { class: 'dim', style: { display: 'flex', alignItems: 'center', gap: '8px' } }, detail, on ? icon('check') : null));
  const draw = () => {
    pills.replaceChildren(...['All', ...MARKET_GROUPS.filter((g) => allMarkets().some((m) => m.group === g))].map((g) => h('button', { type: 'button', class: `pill ${g === group ? 'on' : ''}`, onclick: () => { group = g; draw(); if (!touch) input.focus(); } }, g)));
    const on = mode === 'strip' ? app.strips.ids : mode === 'compare' ? (app.active.state.compare || []).map((c) => c.id) : [app.active.state.market];
    const found = findMarkets(input.value).filter((m) => group === 'All' || m.group === group);
    list.replaceChildren(...found.map((m) => row(m.label, m.name, mkt.from === 'sample' ? m.group : mkt.info(m.id).detail || m.group, () => pick(m.id), on.includes(m.id))));
    if (web.length) list.append(h('div', { class: 'sect', style: { paddingLeft: '10px' } }, `More from ${mkt.feed.name}`), ...web.map((x) => row(x.id, x.name, x.detail, () => { const m = addMarket(x.market); app.rememberMarkets(); pick(m.id); })));
    if (!found.length && !web.length) list.append(h('p', { class: 'empty' }, h('b', null, 'Nothing by that name'), mkt.feed.live ? 'Try a ticker or a company name.' : 'With live prices on, search also covers stocks, crypto and more.'));
    reset();
  };
  const ask = debounce(async () => {
    const q = input.value.trim(), my = ++token;
    if (q.length < 2 || !mkt.feed.search) { web = []; return; }
    try { const r = await mkt.feed.search(q); if (my !== token) return; const known = new Set(allMarkets().flatMap((m) => [m.id, m.yahoo, m.mt5name])); web = r.filter((x) => !known.has(x.id)); draw(); } catch { /* search is a bonus */ }
  }, 350);
  const reset = listKeys(input, list, '.pickrow');
  input.addEventListener('input', () => { web = []; draw(); ask(); });
  const d = dialog({ title: mode === 'compare' ? 'Compare with' : mode === 'strip' ? 'Add markets' : 'Open a market', width: 560, body: [h('div', { class: 'find' }, input, pills), list], focus: '#market-find' });
  if (first) input.setSelectionRange(first.length, first.length);
  draw(); if (first) ask();
}

export function studyPicker(app) {
  const input = h('input', { type: 'search', id: 'study-find', placeholder: 'FVG, order block, EMA, RSI', autocomplete: 'off', spellcheck: false, 'aria-label': 'Find a study' }), list = h('div'), pills = h('div', { class: 'pills' });
  let group = 'All';
  const draw = () => {
    const own = scripts().map((s) => studyInfo(`script:${s.id}`)), groups = ['All', ...(own.length ? ['My scripts'] : []), ...GROUPS], q = input.value.trim().toLowerCase();
    pills.replaceChildren(...groups.map((g) => h('button', { type: 'button', class: `pill ${g === group ? 'on' : ''}`, onclick: () => { group = g; draw(); if (!touch) input.focus(); } }, g)));
    const all = [...own, ...Object.keys(STUDIES).map((k) => studyInfo(k))], words = q.split(/\s+/).filter(Boolean);
    const rank = (s) => (s.name.toLowerCase().startsWith(q) || s.ref === q ? 0 : s.name.toLowerCase().includes(q) ? 1 : ` ${s.tags} `.includes(` ${q} `) ? 1.5 : 2);
    const found = all.filter((s) => (group === 'All' || s.group === group) && words.every((w) => `${s.name} ${s.tags} ${s.group}`.toLowerCase().includes(w)));
    if (q) found.sort((a, b) => rank(a) - rank(b));
    const kids = [];
    let last = null;
    for (const s of found) {
      if (!q && group === 'All' && s.group !== last) { kids.push(h('div', { class: 'sect', style: { paddingLeft: '10px' } }, s.group)); last = s.group; }
      const count = app.active.state.studies.filter((x) => x.ref === s.ref).length;
      const add = () => { const st = app.active.addStudy(s.ref); if (st) { toast(`${s.name} added to ${find(app.active.state.market).label}.`, { ms: 2500, label: 'Settings', action: () => { d.close(); studySettings(app, app.active, st.uid); } }); draw(); } };
      kids.push(h('div', { class: 'pick', role: 'button', tabIndex: 0, onclick: add, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) add(); } }, h('b', null, s.name), h('span', { class: 'sub' }, s.about),
        h('span', { class: 'side' }, count ? h('span', { class: 'dim' }, `${count} on chart`) : null, h('button', { type: 'button', class: 'icon', title: 'Open the code', 'aria-label': `Open the code of ${s.name}`, onclick: (e) => { e.stopPropagation(); d.close(); app.openCode(s.ref); } }, icon('code')))));
    }
    if (!kids.length) kids.push(h('p', { class: 'empty' }, h('b', null, 'No study by that name'), 'You can write your own in the script editor.'));
    list.replaceChildren(...kids); reset();
  };
  const reset = listKeys(input, list, '.pick');
  input.addEventListener('input', draw);
  const d = dialog({ title: 'Studies', width: 640, body: [h('div', { class: 'find' }, input, pills), list], focus: '#study-find', actions: [{ label: 'Write your own', action: () => app.openPanel('scripts') }, { label: 'Done', main: true }] });
  draw();
}

export function studySettings(app, cell, id) {
  const st = cell.state.studies.find((x) => x.uid === id);
  if (!st) return;
  const before = { values: copy(st.values || {}), style: copy(st.style || {}) }, out = cell.results.get(id)?.out, info = studyInfo(st.ref), body = h('div');
  const setValue = (k, v) => cell.changeStudy(id, { values: { ...st.values, [k]: v } });
  const setLook = (k, patch) => cell.changeStudy(id, { style: { ...st.style, [k]: { ...st.style?.[k], ...patch } } });
  const draw = () => {
    const kids = [h('p', { class: 'note' }, info.about)];
    if (out?.inputs.length) kids.push(h('div', { class: 'sect' }, 'Settings'));
    for (const x of out?.inputs || []) {
      const v = st.values?.[x.key] ?? x.def, name = `in-${x.key}`;
      if (x.type === 'switch') kids.push(field(x.label, h('input', { type: 'checkbox', id: name, checked: Boolean(v), onchange: (e) => setValue(x.key, e.target.checked) })));
      else if (x.type === 'choice') kids.push(field(x.label, choose(name, v, x.options, (y) => setValue(x.key, y))));
      else if (x.type === 'color') kids.push(field(x.label, colorPicker(v, (y) => setValue(x.key, y))));
      else if (x.type === 'number') kids.push(field(x.label, h('input', { type: 'number', id: name, value: v, min: x.min, max: x.max, step: x.step ?? (Number.isInteger(x.def) ? 1 : 'any'), oninput: (e) => { const y = parseFloat(e.target.value); if (Number.isFinite(y) && (x.min === undefined || y >= x.min) && (x.max === undefined || y <= x.max)) setValue(x.key, y); } }), x.max !== undefined && x.min !== undefined ? null : null));
      else kids.push(field(x.label, h('input', { type: 'text', id: name, value: v, onchange: (e) => setValue(x.key, e.target.value) })));
    }
    if (out?.plots.length) kids.push(h('div', { class: 'sect' }, 'Look'));
    for (const p of out?.plots || []) {
      const k = cell.chart.look({ style: st.style, color: st.color }, p), dots = p.style === 'columns' || p.style === 'dots';
      kids.push(h('div', { class: 'field tall', style: { gap: '6px' } }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, h('input', { type: 'checkbox', id: `show-${p.key}`, checked: k.show, 'aria-label': `Show ${p.name}`, onchange: (e) => setLook(p.key, { show: e.target.checked }) }), h('b', { style: { flex: 1, fontWeight: 500 } }, p.name),
        dots ? null : h('select', { style: { width: 'auto' }, 'aria-label': `${p.name} thickness`, onchange: (e) => setLook(p.key, { width: Number(e.target.value) }) }, [1, 2, 3, 4].map((w) => h('option', { value: w, selected: w === k.width }, `${w} px`))),
        dots ? null : h('select', { style: { width: 'auto' }, 'aria-label': `${p.name} line`, onchange: (e) => setLook(p.key, { dash: e.target.value === '1' }) }, h('option', { value: '0', selected: !k.dash }, 'Solid'), h('option', { value: '1', selected: k.dash }, 'Dashed'))), colorPicker(st.style?.[p.key]?.color || (p.colors ? '' : k.color.split('/')[0]), (c) => setLook(p.key, { color: c }))));
    }
    if (!out) kids.push(h('p', { class: 'empty' }, cell.results.get(id)?.error?.message || 'This study has not run yet.'));
    body.replaceChildren(...kids);
  };
  draw();
  dialog({ title: info.name, width: 500, body, actions: [
    { label: 'Remove', action: () => { cell.removeStudy(id); } }, { label: st.hidden ? 'Show' : 'Hide', action: () => { cell.changeStudy(id, { hidden: !st.hidden }); } }, { label: 'Start over', action: () => { cell.changeStudy(id, { values: {}, style: {} }); draw(); return false; } }, { label: 'Cancel', action: () => { cell.changeStudy(id, before); } }, { label: 'Done', main: true }] });
}
export { isScript };
