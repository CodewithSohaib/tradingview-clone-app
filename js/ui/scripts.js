// The script editor: write a study, see it on the chart, save it.
import { h, debounce, uid } from '../util.js';
import { STUDIES, GROUPS, sourceOf } from '../studies.js';
import { API_NAMES, REFERENCE } from '../study-api.js';
import { scripts, saveScript, scriptOf, tryCode, dropRunner, isScript } from '../study-host.js';
import { store } from '../store.js';
import { platform } from '../platform.js';
import { icon } from './icons.js';
import { menu, toast, confirm, prompt } from './overlay.js';

const STARTER = `// Two EMAs, marks where they cross, and an alert for each cross.
title("My EMA cross", { pane: "price" });

const fast = input("Fast length", 9, { min: 1, max: 500 });
const slow = input("Slow length", 21, { min: 1, max: 500 });

const a = ema(close, fast);
const b = ema(close, slow);

plot("Fast", a, { color: "blue" });
plot("Slow", b, { color: "gold" });
fill(a, b, { up: "bull", down: "bear", opacity: 0.12 });

const up = crossUp(a, b);
const down = crossDown(a, b);

mark(up, { at: "below", shape: "up", color: "bull" });
mark(down, { at: "above", shape: "down", color: "bear" });

alertWhen("Fast crossed above slow", up);
alertWhen("Fast crossed below slow", down);
`;
const KEYWORDS = new Set('const let var for while do if else return function of in new true false null undefined break continue switch case default typeof try catch throw'.split(' '));
const KNOWN = new Set(API_NAMES);

function paintCode(text) {
  const out = document.createDocumentFragment(), re = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\])*`?)|\b(\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b|([A-Za-z_$][\w$]*)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.append(text.slice(at, m.index));
    const c = m[1] ? 'tk-c' : m[2] ? 'tk-s' : m[3] ? 'tk-n' : KEYWORDS.has(m[4]) ? 'tk-k' : KNOWN.has(m[4]) && text[m.index - 1] !== '.' ? 'tk-f' : '';
    out.append(c ? h('span', { class: c }, m[0]) : m[0]);
    at = m.index + m[0].length;
  }
  out.append(text.slice(at), '\n');
  return out;
}

export function scriptPanel(app, host, target) {
  const pre = h('pre', { 'aria-hidden': 'true' }), nums = h('div', { class: 'nums', 'aria-hidden': 'true' }), area = h('textarea', { id: 'script-code', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': 'Script code', wrap: 'off' });
  const outcome = h('div', { class: 'outcome', role: 'status' }), title = h('button', { type: 'button', class: 'btn quiet', id: 'script-pick', title: 'Your scripts' }), ref = h('div', { class: 'pbody psec ref', hidden: true }), foot = h('div', { class: 'psec', style: { display: 'flex', gap: '6px', flexWrap: 'wrap', padding: '10px 16px 14px' } });
  let doc = null, errLine = null, last = null, alive = true, token = 0;

  const dirty = () => doc && (!doc.id || area.value !== doc.code);
  const draft = debounce(() => store.set('draft', { id: doc.id || null, name: doc.name, code: area.value }), 600);
  function draw() {
    pre.replaceChildren(paintCode(area.value));
    const n = area.value.split('\n').length;
    nums.replaceChildren(...Array.from({ length: n }, (_, i) => (i + 1 === errLine ? h('span', { class: 'err' }, `${i + 1}\n`) : `${i + 1}\n`)));
    title.replaceChildren(h('b', null, doc.name), dirty() ? h('span', { class: 'dim' }, 'edited') : '', icon('down'));
  }
  const check = debounce(async () => {
    const my = ++token;
    try {
      const out = await tryCode(area.value);
      if (!alive || my !== token) return;
      last = out; errLine = null;
      const parts = [[out.plots.length, 'line'], [out.marks.length ? 1 : 0, 'set of marks', 'marks'], [out.boxes.length ? 1 : 0, 'zones', 'zones'], [out.alerts.length, 'alert event']].filter((x) => x[0]).map(([k, w, only]) => only || `${k} ${w}${k === 1 ? '' : 's'}`);
      outcome.className = 'outcome'; outcome.replaceChildren(icon('check'), h('span', { class: 'grow' }, `Runs. ${out.name}${parts.length ? `: ${parts.join(', ')}` : ', but it draws nothing yet'}.${out.notes.length ? ` ${out.notes[0]}.` : ''}`));
      if (!doc.id && out.name !== 'Untitled study') doc.name = out.name;
    } catch (e) {
      if (!alive || my !== token) return;
      last = null; errLine = e.line || null;
      outcome.className = 'outcome bad';
      outcome.replaceChildren(h('span', { class: 'grow' }, `${errLine ? `Line ${errLine}: ` : ''}${e.message}`), errLine ? h('button', { type: 'button', onclick: () => go(errLine) }, 'Go to line') : '', platform.ask ? h('button', { type: 'button', onclick: () => write(`Fix this script. The error is: ${errLine ? `line ${errLine}: ` : ''}${e.message}`) }, 'Ask Claude to fix it') : '');
    }
    draw();
  }, 350);
  function go(line) { const ls = area.value.split('\n'), at = ls.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0); area.focus(); area.setSelectionRange(at, at + ls[line - 1].length); area.closest('.editor').scrollTop = Math.max(0, line * 20 - 120); }
  function load(d) { doc = { id: d.id, name: d.name, code: d.code, about: d.about }; area.value = d.edited ?? d.code; errLine = null; draw(); check(); if (d.edited === undefined) draft(); }
  function put(text) { area.focus(); area.select(); if (!document.execCommand('insertText', false, text)) { area.value = text; area.dispatchEvent(new Event('input')); } }

  async function save(quiet) {
    if (!doc.id && /^(Untitled|New script)/.test(doc.name)) { const n = await prompt('Save this script', 'Name', last?.name && last.name !== 'Untitled study' ? last.name : 'My study'); if (!n) return null; doc.name = n; }
    const s = saveScript({ id: doc.id || uid(), name: doc.name, code: area.value, about: doc.about, created: doc.created || Date.now() });
    doc = { ...doc, id: s.id, code: s.code }; draft(); draw();
    dropRunner(`script:${s.id}`);
    for (const c of app.cells) for (const st of c.state.studies) if (st.ref === `script:${s.id}`) c.compute(st.uid);
    if (!quiet) toast(`${s.name} saved.`, { ms: 2000 });
    return s;
  }
  async function onChart() {
    const s = await save(true);
    if (!s) return;
    const c = app.active, have = c.state.studies.find((x) => x.ref === `script:${s.id}`);
    if (have) { c.compute(have.uid); toast(`${s.name} updated on the chart.`, { ms: 2000 }); } else if (c.addStudy(`script:${s.id}`)) toast(`${s.name} is on the chart.`, { ms: 2000 });
  }
  const fresh = (name, code, about) => load({ id: null, name, code, about });
  const guard = async (then) => { if (!dirty() || !area.value.trim() || await confirm('Leave this script?', 'Your last edits are not saved.', 'Leave')) then(); };

  title.onclick = () => menu(title, [
    { label: 'New script', icon: 'plus', action: () => guard(() => fresh('New script', STARTER)) },
    { label: 'Start from a built-in study', icon: 'study', action: () => setTimeout(() => menu(title, GROUPS.flatMap((g) => [{ caption: g }, ...Object.entries(STUDIES).filter(([, s]) => s.group === g).map(([k, s]) => ({ label: s.name, action: () => guard(() => fresh(`My ${s.name}`, sourceOf(k), s.about)) }))])), 0) },
    ...(scripts().length ? ['-', { caption: 'Your scripts' }, ...scripts().map((s) => ({ label: s.name, icon: 'code', on: s.id === doc.id, action: () => guard(() => load(s)) }))] : []), '-',
    { label: 'Rename', icon: 'edit', disabled: !doc.id, action: async () => { const n = await prompt('Rename', 'Name', doc.name); if (n) { doc.name = n; await save(true); for (const c of app.cells) c.sync(); } } },
    { label: 'Delete', icon: 'trash', danger: true, disabled: !doc.id, action: async () => { if (await confirm(`Delete ${doc.name}?`, 'It also comes off every chart and its alerts stop.')) { const id = doc.id; for (const c of app.cells) for (const st of c.state.studies.filter((x) => x.ref === `script:${id}`)) c.removeStudy(st.uid); store.del(`script-${id}`); dropRunner(`script:${id}`); fresh('New script', STARTER); } } },
  ]);

  // ---------- writing with Claude ----------
  const wish = h('input', { type: 'text', id: 'script-wish', placeholder: 'Describe a study in plain words', 'aria-label': 'Describe a study', maxLength: 600 });
  let stop = null;
  const goBtn = h('button', { type: 'button', class: 'btn', onclick: () => { if (stop) stop.abort(); else if (wish.value.trim()) write(wish.value.trim()); } }, icon('spark'), 'Write it');
  async function write(what) {
    if (!platform.ask || stop) return;
    stop = new AbortController(); goBtn.replaceChildren('Stop');
    outcome.className = 'outcome'; outcome.replaceChildren(h('span', null, 'Claude is writing'));
    const guide = REFERENCE.map(([g, xs]) => `${g}\n${xs.map(([a, b]) => `  ${a}  // ${b}`).join('\n')}`).join('\n');
    const ask = `You write studies for Assay, a charting app. A study is plain JavaScript that uses only the functions below (no imports, no DOM, no fetch). Every series has one value per bar, oldest first; NaN means no value. Call title() first. Use input() for every number a trader may want to change. Never use later bars to decide something on an earlier bar: a swing found with swingHigh(5, 5) is only known 5 bars later. Reply with the complete script only, no explanation, no code fence.\n\nFUNCTIONS\n${guide}\n\nEXAMPLE\n${STARTER}\n${area.value.trim() && area.value !== STARTER ? `CURRENT SCRIPT (change this one if the request refers to it)\n${area.value.slice(0, 24000)}\n` : ''}\nREQUEST\n${what}`;
    try {
      const { text, truncated } = await platform.ask(ask, { signal: stop.signal, cache: false, onText: ({ text: t }) => { outcome.replaceChildren(h('span', null, `Claude is writing, ${t.split('\n').length} lines so far`)); } });
      const code = text.replace(/^[\s\S]*?```(?:js|javascript)?\n/, (m) => (text.includes('```') ? '' : m)).replace(/\n```[\s\S]*$/, '').trim();
      put(`${code}\n`); wish.value = ''; errLine = null; check();
      if (truncated) toast('The answer was cut short. Ask for something smaller.');
    } catch (e) {
      const say = { cancelled: '', not_granted: 'You said no to Claude for this app, so it cannot write scripts here.', rate_limited: 'Claude is busy or your limit is reached. Try again later.', sampling_disabled: 'Claude is not available for this account.' }[e.code] ?? 'Claude could not finish. Try again.';
      if (say) toast(say);
      check();
    } finally { stop = null; goBtn.replaceChildren(icon('spark'), 'Write it'); }
  }

  // ---------- typing ----------
  area.addEventListener('input', () => { errLine = null; draw(); check(); draft(); });
  area.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const ctrl = e.ctrlKey || e.metaKey, { selectionStart: a, selectionEnd: b, value: v } = area;
    if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    if (ctrl && e.key === 'Enter') { e.preventDefault(); onChart(); }
    if (e.key === 'Escape') area.blur();
    if (e.key === 'Tab') {
      e.preventDefault();
      const from = v.lastIndexOf('\n', a - 1) + 1, block = v.slice(from, b);
      if (a === b && !e.shiftKey) document.execCommand('insertText', false, '  ');
      else { const next = e.shiftKey ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  '); area.setSelectionRange(from, b); document.execCommand('insertText', false, next); area.setSelectionRange(from, from + next.length); }
    }
    if (e.key === 'Enter' && !ctrl) { e.preventDefault(); const row = v.slice(v.lastIndexOf('\n', a - 1) + 1, a), pad = row.match(/^ */)[0], deeper = /[{([]\s*$/.test(row); document.execCommand('insertText', false, `\n${pad}${deeper ? '  ' : ''}${deeper && /^[})\]]/.test(v.slice(b)) ? `\n${pad}` : ''}`); if (deeper && /^[})\]]/.test(v.slice(b))) { const at = a + 1 + pad.length + 2; area.setSelectionRange(at, at); } }
  });

  for (const [g, xs] of REFERENCE) ref.append(h('h3', null, g), h('dl', null, xs.map(([a, b]) => [h('dt', null, a), h('dd', null, b)])));
  const editor = h('div', { class: 'editor' }, nums, h('div', { class: 'code' }, pre, area));
  const askRow = h('div', { class: 'ask' }, wish, goBtn);
  foot.append(h('button', { type: 'button', class: 'btn main', onclick: onChart }, icon('play'), 'Run on chart'), h('button', { type: 'button', class: 'btn', style: { background: 'var(--frame)' }, onclick: () => save() }, 'Save'), h('span', { class: 'grow' }), h('button', { type: 'button', class: 'btn quiet', onclick: (e) => { ref.hidden = !ref.hidden; editor.hidden = !ref.hidden; e.currentTarget.textContent = ref.hidden ? 'What can I use?' : 'Back to the code'; } }, 'What can I use?'));
  host.append(h('div', { style: { display: 'flex', padding: '0 10px 8px' } }, title), askRow, editor, ref, outcome, foot);
  wish.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); goBtn.click(); } });
  const gate = () => { askRow.hidden = !platform.ask; };
  gate();
  const off = platform.on('change', gate);

  const saved = store.get('draft');
  if (target && isScript(target)) { const s = scriptOf(target); if (s) load(s); else fresh('New script', STARTER); } else if (target) fresh(`My ${STUDIES[target].name}`, sourceOf(target), STUDIES[target].about);
  else if (saved?.code) { const s = saved.id && store.get(`script-${saved.id}`); load(s ? { ...s, edited: saved.code } : { id: null, name: saved.name || 'New script', code: '', edited: saved.code }); } else fresh('New script', STARTER);
  return () => { alive = false; stop?.abort(); off(); draft.flush(); };
}
