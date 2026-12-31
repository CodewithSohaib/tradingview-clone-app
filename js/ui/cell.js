// One chart on the desk: its market, timeframe, studies, legend and messages.
import { Emitter, h, fmt, fmtPct, fmtBig, tfSec, tfName, uid, copy, clamp, now, MONTHS } from '../util.js';
import { Chart, none } from '../chart/chart.js';
import { DrawBook, TOOLS } from '../chart/draw.js';
import { mkt } from '../market.js';
import { pack, slice, emptyBars, lastOf, sourceTf } from '../bars.js';
import { market as find } from '../catalog.js';
import { compute, studyInfo, isScript, ScriptError } from '../study-host.js';
import { store } from '../store.js';
import { SERIES, color } from '../theme.js';
import { icon } from './icons.js';
import { colorPicker, menu } from './overlay.js';

// ---------- drawings, one book per market ----------
const books = new Map();
export function book(id) {
  if (!books.has(id)) books.set(id, new DrawBook(copy(store.get(`draw-${id}`, { items: [] }).items), (items) => store.set(`draw-${id}`, { items })));
  return books.get(id);
}
export function reloadBooks() { for (const [id, b] of books) b.replace(copy(store.get(`draw-${id}`, { items: [] }).items)); }

export class Cell extends Emitter {
  constructor(app, state) {
    super();
    this.app = app; this.state = state; this.full = emptyBars(); this.replay = null; this.results = new Map(); this.gen = 0; this.folded = state.folded || false;
    this.el = h('div', { class: 'cell' });
    this.host = h('div', { class: 'chart' });
    this.legend = h('div', { class: 'legend' });
    this.subs = new Map();
    this.buttons = h('div', { class: 'cellbtns' });
    this.el.append(this.host);
    this.host.append(this.legend, this.buttons);
    const c = this.chart = new Chart(this.host);
    c.spacing = state.spacing || 9; c.type = state.type || 'candles'; c.mode = state.scale || 'lin'; c.sizes = state.sizes || {};
    c.on('focus', () => app.activate(this));
    c.on('cross', (x) => { this.values(x ? x.i : null); app.syncCross(this, x); });
    c.on('view', () => { state.spacing = c.spacing; this.jumpButton(); app.save(); });
    c.on('need-older', () => { if (!this.replay) mkt.older(state.market, state.tf); });
    c.on('sizes', () => { state.sizes = c.sizes; app.save(); });
    c.on('painted', () => this.place());
    c.on('maximize', () => app.maximize(this));
    c.on('menu', (m) => app.chartMenu(this, m));
    c.on('select', (d) => this.inspect(d));
    c.on('tool-done', () => app.toolDone(this));
    c.on('edit-text', (d) => this.type(d));
    c.on('edit-drawing', (d) => { if (TOOLS[d.type]?.write) this.type(d); });
    c.on('alert-move', (id, p) => app.alerts.move(id, p));
    c.on('alert-open', (id) => app.alerts.edit(id));
    c.on('picked', (i) => this.startReplay(i));
    c.on('tap', () => {});
    c.fine = (t0) => this.fine(t0);
    this.open();
  }
  destroy() { this.off?.(); this.closeFine(); clearInterval(this.replay?.timer); this.chart.destroy(); this.el.remove(); }
  get info() { return mkt.info(this.state.market); }

  // ------------------------------------------------------------ market and data
  open() {
    const s = this.state;
    this.off?.(); this.closeFine(); this.exitReplay(true);
    this.gen++; this.results.clear(); this.full = emptyBars(); this.had = 0; this.first = true;
    this.chart.bars = emptyBars(); this.chart.known = 0; this.chart.future = []; this.chart.studies = []; this.chart.alerts = []; this.chart.cross = null;
    this.chart.weigh();
    this.chart.tf = s.tf; this.chart.sec = tfSec(s.tf); this.chart.info = this.info;
    this.chart.draw.attach(book(s.market));
    this.chart.invalidate();
    this.head();
    this.off = mkt.watch(s.market, s.tf, (e) => this.feed(e));
    this.openCompare();
    this.emit('opened');
  }
  // Another price source: nothing from the old one may stay on screen.
  restart() { for (const r of this.subs.values()) r.stop(); this.subs.clear(); this.open(); }
  feed(e) {
    if (e.type === 'loading') { if (!this.full.t.length) this.wait('Loading bars'); return; }
    if (e.type === 'error') { if (!this.full.t.length) this.wait(e.error.message, true, e.error.use); return; }
    const before = this.had || 0;
    this.full = e.bars; this.had = e.bars.t.length;
    this.wait(null);
    if (this.replay) { if (e.type === 'older') this.replay.i += e.bars.t.length - before; else return; }
    const shift = e.type === 'older' ? e.bars.t.length - before : 0;
    this.show({ reset: this.first, shift });
    this.first = false;
    if (e.type === 'load') this.emit('loaded');
  }
  show({ reset = false, shift = 0 } = {}) {
    const cut = this.replay ? slice(this.full, 0, this.replay.i + 1) : this.full;
    this.chart.setBars(cut, { tf: this.state.tf, info: this.info, reset, shift });
    this.align();
    this.compute();
    this.values(this.chart.cross?.i ?? null);
    this.emit('bars');
  }
  // Volume profiles want the smallest bars that reach back far enough. They load on first
  // use; until then the profile is worked out from the chart's own bars.
  fine(t0) {
    const own = tfSec(this.state.tf);
    for (const base of ['1m', '5m', '15m', '30m', '1h']) {
      if (tfSec(base) >= own || base === sourceTf(this.state.tf)) break;
      let r = this.fines.get(base);
      if (!r) { r = { bars: null, state: 'loading' }; this.fines.set(base, r); r.off = mkt.watch(this.state.market, base, (e) => { if (e.bars) { r.bars = e.bars; r.state = 'ready'; this.chart.invalidate(); } if (e.type === 'error') r.state = 'error'; }); }
      if (r.state === 'loading') return null;
      if (r.state === 'ready' && r.bars.t[0] <= t0) return r.bars;
    }
    return null;
  }
  closeFine() { for (const r of this.fines?.values() || []) r.off?.(); this.fines = new Map(); }
  setMarket(id) { if (id === this.state.market) return; this.state.market = id; this.open(); this.app.save(); }
  setTf(tf) { if (tf === this.state.tf) return; this.state.tf = tf; this.open(); this.app.save(); }
  setType(t) { this.state.type = this.chart.type = t; this.chart.invalidate(); this.app.save(); }
  setScale(m) { this.state.scale = m; this.chart.setMode(m); this.app.save(); }

  wait(text, bad = false, use = null) {
    this.waiting?.remove(); this.waiting = null;
    if (!text) return;
    this.waiting = h('div', { class: 'wait' }, h('p', null, text), bad ? h('div', { style: { display: 'flex', gap: '6px' } }, use && use !== this.state.tf ? h('button', { type: 'button', class: 'btn main', onclick: () => { this.app.activate(this); this.app.setTf(use); } }, `Show ${tfName(use)}`) : null, h('button', { type: 'button', class: `btn ${use ? '' : 'main'}`, style: use ? { background: 'var(--frame)' } : null, onclick: () => { this.wait('Loading bars'); mkt.retry(this.state.market, this.state.tf); } }, 'Try again')) : null);
    this.host.append(this.waiting);
  }

  // ------------------------------------------------------------ studies
  get data() { return this.packed; }
  compute(only) {
    const b = this.chart.bars, s = this.state, info = this.info, sec = tfSec(s.tf), gen = this.gen;
    if (!b.t.length) { this.sync(); return; }
    this.packed = pack(b, info.roll, sec);
    const env = { tf: sec, market: { id: info.id, name: info.name, kind: info.kind, digits: info.digits, open: info.open } };
    for (const st of s.studies) {
      if (only && st.uid !== only) continue;
      const ok = (out) => { if (gen !== this.gen) return; this.results.set(st.uid, { out }); };
      const no = (e) => { if (gen !== this.gen) return; this.results.set(st.uid, { out: this.results.get(st.uid)?.out, error: e }); };
      try {
        const r = compute(st.ref, this.packed, st.values || {}, env);
        if (r instanceof Promise) { const n = b.t.length; r.then((out) => { ok(out); if (this.chart.bars.t.length >= n) this.sync(); }, (e) => { no(e); this.sync(); this.emit('script-error', st, e); }); } else ok(r);
      } catch (e) { no(e); if (!(e instanceof ScriptError)) console.error(st.ref, e); }
    }
    this.sync();
  }
  sync() {
    this.chart.studies = this.state.studies.map((st) => ({ uid: st.uid, out: this.results.get(st.uid)?.out, style: st.style, color: st.color, hidden: st.hidden }));
    this.chart.invalidate();
    this.rows();
  }
  addStudy(ref, values = {}) {
    if (this.state.studies.length >= 24) return null;
    const taken = this.state.studies.map((x) => x.color), st = { uid: uid(), ref, values, style: {}, color: SERIES.find((c) => !taken.includes(c)) || SERIES[0], hidden: false };
    this.state.studies.push(st);
    this.compute(st.uid); this.app.save(); this.emit('studies');
    return st;
  }
  removeStudy(id) { this.state.studies = this.state.studies.filter((x) => x.uid !== id); this.results.delete(id); this.sync(); this.app.save(); this.emit('studies'); }
  changeStudy(id, patch) { const st = this.state.studies.find((x) => x.uid === id); if (!st) return; Object.assign(st, patch); if (patch.values) this.compute(id); else this.sync(); this.app.save(); this.emit('studies'); }
  recompute() { this.compute(); }

  // ------------------------------------------------------------ comparison
  openCompare() {
    for (const [id, off] of this.subs) if (!(this.state.compare || []).some((c) => c.id === id) || off.tf !== this.state.tf) { off.stop(); this.subs.delete(id); }
    for (const c of this.state.compare || []) {
      if (this.subs.has(c.id)) continue;
      const rec = { tf: this.state.tf, bars: null, stop: null };
      rec.stop = mkt.watch(c.id, this.state.tf, (e) => { if (e.bars) { rec.bars = e.bars; this.align(); this.chart.invalidate(); } });
      this.subs.set(c.id, rec);
    }
    this.align();
  }
  align() {
    const T = this.chart.bars.t;
    this.chart.compare = (this.state.compare || []).map((c) => {
      const b = this.subs.get(c.id)?.bars;
      if (!b) return { ...c, aligned: null };
      const a = new Float64Array(T.length).fill(NaN);
      for (let i = 0, j = -1; i < T.length; i++) { while (j + 1 < b.t.length && b.t[j + 1] <= T[i]) j++; if (j >= 0) a[i] = b.c[j]; }
      return { ...c, aligned: a };
    });
  }
  setCompare(id) {
    const list = this.state.compare || (this.state.compare = []);
    const at = list.findIndex((c) => c.id === id);
    if (at >= 0) list.splice(at, 1); else if (id !== this.state.market && list.length < 6) list.push({ id, color: ['gold', 'pink', 'teal', 'violet', 'sky', 'green'].find((c) => !list.some((x) => x.color === c)) });
    this.openCompare(); this.rows(); this.chart.invalidate(); this.app.save();
  }

  // ------------------------------------------------------------ legend
  head() {
    const s = this.state, m = find(s.market);
    this.title = h('button', { type: 'button', class: 'head2', title: 'Change market', onclick: () => { this.app.activate(this); this.app.search(); } }, `${m.label}, ${s.tf}`);
    this.ohlc = ['O', 'H', 'L', 'C'].map((k) => h('span', { class: 'v' }, h('small', null, k), h('span')));
    this.move = h('span', { class: 'v' });
    this.top = h('div', { class: 'row' }, this.title, this.ohlc, this.move);
    this.legend.replaceChildren(this.top);
    this.rowMemo = '';
    this.rows();
  }
  // Rebuilds the list of studies only when it really changed.
  rows() {
    const st = this.state.studies, key = JSON.stringify([st.map((x) => [x.uid, x.hidden, x.color, x.style, x.values, this.results.get(x.uid)?.error?.message, this.results.get(x.uid)?.out?.short, this.results.get(x.uid)?.out?.pane, this.results.get(x.uid)?.out?.notes]), this.state.compare, this.folded, document.documentElement.dataset.mode]);
    if (key === this.rowMemo) { this.values(this.chart.cross?.i ?? null); this.tables(); return; }
    this.rowMemo = key;
    this.legend.querySelectorAll('.study, .fold').forEach((x) => x.remove());
    for (const p of this.own?.values() || []) p.remove();
    this.own = new Map(); this.live = [];
    const inMain = [];
    for (const x of st) {
      const r = this.results.get(x.uid), out = r?.out, row = this.studyRow(x, r);
      if (out?.pane === 'own' && !x.hidden) { const box = h('div', { class: 'legend' }, row); this.own.set(x.uid, box); this.host.append(box); } else inMain.push(row);
    }
    for (const c of this.state.compare || []) inMain.push(h('div', { class: 'row study' }, h('span', { class: 'key', style: { '--c': color(c.color) } }, find(c.id).label), h('span', { class: 'tools' }, h('button', { type: 'button', title: 'Remove', 'aria-label': `Remove ${c.id}`, onclick: () => this.setCompare(c.id) }, icon('close')))));
    if (inMain.length > 1) this.legend.append(h('button', { type: 'button', class: 'fold', 'aria-expanded': String(!this.folded), onclick: () => { this.folded = this.state.folded = !this.folded; this.app.save(); this.rowMemo = ''; this.rows(); } }, icon(this.folded ? 'right' : 'down'), `${inMain.length} ${inMain.length === 1 ? 'study' : 'studies'}`));
    if (!this.folded || inMain.length === 1) this.legend.append(...inMain);
    this.values(this.chart.cross?.i ?? null);
    this.tables(); this.place();
  }
  studyRow(x, r) {
    const out = r?.out, info = studyInfo(x.ref), tools = h('span', { class: 'tools' },
      h('button', { type: 'button', title: x.hidden ? 'Show' : 'Hide', 'aria-label': x.hidden ? 'Show' : 'Hide', onclick: () => this.changeStudy(x.uid, { hidden: !x.hidden }) }, icon(x.hidden ? 'eyeoff' : 'eye')),
      h('button', { type: 'button', title: 'Settings', 'aria-label': 'Settings', onclick: () => this.app.studySettings(this, x.uid) }, icon('gear')),
      h('button', { type: 'button', title: 'Open the code', 'aria-label': 'Open the code', onclick: () => this.app.openCode(x.ref) }, icon('code')),
      h('button', { type: 'button', title: 'Alert on this', 'aria-label': 'Alert on this', onclick: () => this.app.alerts.create({ kind: 'study', study: x, market: this.state.market, tf: this.state.tf }) }, icon('bell')),
      h('button', { type: 'button', title: 'Remove', 'aria-label': 'Remove', onclick: () => this.removeStudy(x.uid) }, icon('close')));
    const row = h('div', { class: `row study ${x.hidden ? 'off' : ''}` }, h('button', { type: 'button', class: 't', title: 'Settings', onclick: () => this.app.studySettings(this, x.uid) }, out?.short || info.name));
    if (r?.error) row.append(h('button', { type: 'button', class: 'msg bad', onclick: () => (isScript(x.ref) ? this.app.openCode(x.ref) : null) }, r.error.message));
    else if (out && !x.hidden) {
      for (const p of out.plots) {
        const k = this.chart.look({ style: x.style, color: x.color }, p);
        if (!p.legend || !k.show) continue;
        const v = h('span', { class: 'v key' });
        row.append(v); this.live.push({ st: x, p: p.key, el: v });
      }
      for (const t of out.notes) row.append(h('span', { class: 'msg' }, t));
    }
    row.append(tools);
    return row;
  }
  values(i) {
    const b = this.chart.bars, n = lastOf(b), k = i === null || i > n ? n : i;
    if (n < 0 || !this.ohlc) { this.ohlc?.forEach((x) => { x.lastChild.textContent = ''; }); if (this.move) this.move.textContent = ''; return; }
    const d = this.info.digits, src = this.chart.type === 'heikin' ? this.chart.heikin() : b;
    [src.o, src.h, src.l, src.c].forEach((s, j) => { this.ohlc[j].lastChild.textContent = fmt(s[k], d); });
    const prev = k > 0 ? b.c[k - 1] : b.o[k], pct = (b.c[k] / prev - 1) * 100;
    this.move.textContent = fmtPct(pct); this.move.classList.toggle('neg', pct < 0);
    for (const x of this.live || []) {
      const out = this.results.get(x.st.uid)?.out, p = out?.plots.find((q) => q.key === x.p);
      if (!p) continue;
      const v = p.values[k - p.offset], own = out.pane === 'own' || out.pane === 'under';
      x.el.textContent = none(v) ? '' : own ? (Math.abs(v) >= 1e4 ? fmtBig(v) : fmt(v, out.digits ?? this.chart.panes.find((q) => q.id === x.st.uid)?.digits ?? 2)) : fmt(v, d);
      x.el.style.setProperty('--c', color(this.chart.plotColor({ style: x.st.style, color: x.st.color }, p, k - p.offset)));
    }
  }
  // Tables that studies ask for, in the corner of their pane.
  tables() {
    const want = this.state.studies.filter((x) => !x.hidden && this.results.get(x.uid)?.out?.table);
    for (const [id, el] of this.tabs || []) if (!want.some((x) => x.uid === id)) { el.remove(); this.tabs.delete(id); }
    this.tabs = this.tabs || new Map();
    for (const x of want) {
      const t = this.results.get(x.uid).out.table;
      let el = this.tabs.get(x.uid);
      if (!el) { el = h('table', { class: 'ptable' }); this.tabs.set(x.uid, el); this.host.append(el); }
      el.replaceChildren(...t.rows.map((r) => h('tr', null, r.map((c) => h('td', { style: c.color ? { color: color(c.color), fontWeight: 600 } : null }, c.text)))));
    }
  }
  place() {
    const c = this.chart, ax = c.axisW;
    for (const [id, box] of this.own || []) { const p = c.panes.find((q) => q.id === id); if (p) { const t = `${Math.round(p.y)}px`; if (box.style.top !== t) box.style.top = t; } }
    let y = 34;
    for (const el of this.tabs?.values() || []) { el.style.right = `${ax + 8}px`; el.style.top = `${y}px`; y += el.offsetHeight + 8; }
    this.buttons.style.right = `${ax + 2}px`;
    if (this.jump) this.jump.style.right = `${ax + 10}px`;
    this.jumpButton();
  }
  jumpButton() {
    const need = this.chart.count > 0 && !this.chart.atLatest;
    if (need && !this.jump) { this.jump = h('button', { type: 'button', class: 'jump', onclick: () => this.chart.latest() }, icon('latest'), 'Latest'); this.jump.style.right = `${this.chart.axisW + 10}px`; this.host.append(this.jump); }
    if (!need && this.jump) { this.jump.remove(); this.jump = null; }
  }
  setButtons(many, max, tight) {
    const at = this.app.cells.indexOf(this) + 1;
    this.buttons.replaceChildren(...(tight ? [h('button', { type: 'button', style: { width: 'auto', padding: '0 8px', gap: '4px' }, title: 'Next chart', onclick: () => this.app.next() }, `${at} of ${this.app.cells.length}`, icon('right'))] : many || max ? [h('button', { type: 'button', title: max ? 'Back to all charts' : 'Make this chart fill the desk', 'aria-label': max ? 'Back to all charts' : 'Fill the desk', onclick: () => this.app.maximize(this) }, icon(max ? 'shrink' : 'expand'))] : []));
  }

  // ------------------------------------------------------------ drawings
  inspect(d) {
    this.bar?.remove(); this.bar = null;
    if (!d) return;
    const L = this.chart.draw, t = TOOLS[d.type], set = (patch) => L.update(d.id, patch), b = [];
    const btn = (ic, title, action, on) => h('button', { type: 'button', class: `icon ${on ? 'on' : ''}`, title, 'aria-label': title, onclick: action }, icon(ic));
    if (t.profile) b.push(h('select', { title: 'Rows', 'aria-label': 'Rows', onchange: (e) => set({ rows: Number(e.target.value) }) }, [24, 40, 60, 100, 160, 240].map((r) => h('option', { value: r, selected: r === (d.rows || 60) }, `${r} rows`))), h('select', { title: 'Value area', 'aria-label': 'Value area', onchange: (e) => set({ area: Number(e.target.value) }) }, [0.6, 0.68, 0.7, 0.8, 0.9].map((r) => h('option', { value: r, selected: r === (d.area || 0.7) }, `Area ${Math.round(r * 100)}%`))), btn('stepf', 'Extend the levels', () => set({ ahead: !d.ahead }), d.ahead));
    else if (!t.plan) {
      b.push(h('button', { type: 'button', class: 'swatch', title: 'Colour', 'aria-label': 'Colour', style: { '--c': color(d.color) }, onclick: (e) => menu(e.currentTarget, [{ node: colorPicker(d.color, (c) => { L.update(d.id, { color: c }); }) }]) }));
      if (d.type === 'avwap') b.push(btn('channel', 'Deviation bands', () => set({ bands: d.bands === false }), d.bands !== false));
      if (d.type !== 'text') b.push(h('select', { title: 'Thickness', 'aria-label': 'Thickness', onchange: (e) => set({ width: Number(e.target.value) }) }, [1, 2, 3, 4, 6, 10, 16, 24].map((w) => h('option', { value: w, selected: w === d.width }, `${w} px`))), btn('minus', 'Dashed', () => set({ dash: !d.dash }), d.dash));
      if (t.fill) b.push(h('select', { title: 'Fill', 'aria-label': 'Fill', onchange: (e) => set({ fill: Number(e.target.value) }) }, [0, 0.05, 0.1, 0.2, 0.35, 0.6].map((f) => h('option', { value: f, selected: f === d.fill }, f ? `Fill ${f * 100}%` : 'No fill'))));
      if (t.write) b.push(h('select', { title: 'Size', 'aria-label': 'Size', onchange: (e) => set({ size: Number(e.target.value) }) }, [13, 15, 18, 24, 32].map((s) => h('option', { value: s, selected: s === (d.size || 15) }, `${s} px`))));
      if (t.reach === true) b.push(btn('stepb', 'Extend back', () => set({ back: !d.back }), d.back));
      if (t.reach) b.push(btn('stepf', 'Extend ahead', () => set({ ahead: !d.ahead }), d.ahead));
      b.push(btn('text', t.write ? 'Edit the text' : 'Label', () => this.type(d)));
    }
    if (t.line || t.level) b.push(btn('bell', 'Alert when price reaches this line', () => this.app.alerts.create({ kind: 'line', drawing: d, market: this.state.market, tf: this.state.tf })));
    b.push(h('span', { class: 'sep' }), btn('copy', 'Duplicate', () => L.clone(d.id)), btn(d.locked ? 'lock' : 'unlock', d.locked ? 'Unlock' : 'Lock', () => set({ locked: !d.locked }), d.locked), btn('trash', 'Delete', () => L.remove(d.id)));
    this.bar = h('div', { class: 'inspect', role: 'toolbar', 'aria-label': t.name }, b);
    this.host.append(this.bar);
  }
  type(d) {
    this.host.querySelector('.typing')?.remove();
    const p = this.chart.draw.spot(d.pts[d.type === 'callout' ? 1 : 0]), own = Boolean(TOOLS[d.type].write), fresh = own && !d.text;
    const box = h('textarea', { class: 'typing', rows: 2, id: 'drawing-text', 'aria-label': 'Text', placeholder: own ? 'Type here' : 'Label', style: { left: `${clamp(p.x - 8, 4, Math.max(4, this.chart.plotW - 190))}px`, top: `${clamp(p.y - 16, 4, this.chart.H - 90)}px` } });
    box.value = d.text || '';
    let done = false;
    const end = (save) => {
      if (done) return; done = true;
      const text = box.value.trim(); box.remove();
      if (save && (text || !own)) this.chart.draw.update(d.id, { text }); else if (fresh || (save && own && !text)) this.chart.draw.remove(d.id);
    };
    box.addEventListener('blur', () => end(true));
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') end(false); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); end(true); } });
    this.host.append(box);
    setTimeout(() => box.focus(), 0);
  }

  // ------------------------------------------------------------ replay
  pickReplay() { if (!this.full.t.length) return; this.exitReplay(); this.chart.pick = { i: null }; this.chart.invalidateOver(); }
  startReplay(i) {
    this.chart.pick = null;
    const right = this.chart.right;
    this.replay = { i: clamp(i, 20, this.full.t.length - 1), timer: null, speed: this.replay?.speed || 1 };
    this.chart.replaying = true;
    this.show();
    this.chart.right = Math.min(right, this.replay.i + this.chart.pad); this.chart.clampView(); this.chart.invalidate();
    this.replayBar();
    this.emit('replay');
  }
  step(k) {
    const r = this.replay;
    if (!r) return;
    const i = clamp(r.i + k, 20, this.full.t.length - 1);
    if (i === r.i) { this.play(false); return; }
    r.i = i; this.show(); if (k < 0) this.chart.right += k;
    this.chart.clampView(); this.replayBar(); this.emit('replay');
  }
  play(on) {
    const r = this.replay;
    if (!r) return;
    clearInterval(r.timer); r.timer = on ? setInterval(() => this.step(1), 1000 / r.speed) : null;
    this.replayBar();
  }
  replayBar() {
    const r = this.replay, b = (ic, t, f) => h('button', { type: 'button', class: 'icon', title: t, 'aria-label': t, onclick: f }, icon(ic));
    this.rbar?.remove(); this.rbar = null;
    if (!r) return;
    const d = this.chart.wall(this.full.t[r.i]);
    this.rbar = h('div', { class: 'replaybar', role: 'toolbar', 'aria-label': 'Replay' }, b('stepb', 'Back one bar', () => this.step(-1)), b(r.timer ? 'pause' : 'play', r.timer ? 'Pause' : 'Play', () => this.play(!r.timer)), b('stepf', 'Forward one bar', () => this.step(1)),
      h('select', { id: 'replay-speed', title: 'Speed', 'aria-label': 'Speed', onchange: (e) => { r.speed = Number(e.target.value); if (r.timer) this.play(true); } }, [0.5, 1, 2, 5, 10].map((s) => h('option', { value: s, selected: s === r.speed }, `${s} bars a second`.replace('1 bars', '1 bar')))),
      h('span', null, `Replay at ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${this.chart.sec < 86400 ? `, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : ` ${d.getUTCFullYear()}`}`), b('close', 'Leave replay', () => this.exitReplay()));
    this.host.append(this.rbar);
  }
  exitReplay(quiet = false) {
    if (this.chart.pick) { this.chart.pick = null; this.chart.invalidateOver(); }
    if (!this.replay) return;
    clearInterval(this.replay.timer); this.replay = null; this.chart.replaying = false; this.rbar?.remove(); this.rbar = null;
    if (!quiet) { this.show(); this.chart.latest(); }
    this.emit('replay');
  }

  // The price the readout should show.
  price() {
    const n = lastOf(this.chart.bars);
    if (this.replay && n >= 0) { const b = this.chart.bars; return { price: b.c[n], replay: true }; }
    const q = mkt.quotes.get(this.state.market);
    return q || (n >= 0 ? { price: this.chart.bars.c[n] } : null);
  }
  csv() {
    const b = this.chart.bars, outs = this.state.studies.map((x) => this.results.get(x.uid)?.out).filter(Boolean), plots = outs.flatMap((o) => o.plots.filter((p) => !p.offset).map((p) => [`${o.short} ${p.name}`, p.values]));
    const iso = (t) => new Date(t * 1000).toISOString().slice(0, this.chart.sec >= 86400 ? 10 : 16).replace('T', ' '), q = (s) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    return [['Time (UTC)', 'Open', 'High', 'Low', 'Close', 'Volume', ...plots.map((p) => p[0])].map(q).join(','), ...b.t.map((t, i) => [iso(t), b.o[i], b.h[i], b.l[i], b.c[i], b.v[i], ...plots.map((p) => (none(p[1][i]) ? '' : Number(p[1][i].toPrecision(8))))].join(','))].join('\n');
  }
  get fresh() { const n = lastOf(this.full); return n >= 0 && now() - this.full.t[n] < this.chart.sec * 3; }
}
