// The parts around the charts: market strips, the readout, the tool console.
import { h, fmt, fmtPct, fmtSigned, span, now, tfSec, tfName, two, touch, MONTHS } from '../util.js';
import { mkt } from '../market.js';
import { market as find } from '../catalog.js';
import { TOOLS, TOOL_GROUPS, toolsIn } from '../chart/draw.js';
import { icon, layoutIcon, toolIcon } from './icons.js';
import { menu, confirm, toast } from './overlay.js';

// ---------- day range ----------
function gauge(q, levels = []) {
  const el = h('span', { class: 'gauge', 'aria-hidden': 'true' }), lo = Math.min(q.low, q.price), hi = Math.max(q.high, q.price), at = (v) => `${((v - lo) / (hi - lo)) * 100}%`;
  if (!(hi > lo)) return el;
  if (q.prev > lo && q.prev < hi) el.append(h('u', { style: { left: at(q.prev) } }));
  for (const p of levels) if (p >= lo && p <= hi) el.append(h('s', { style: { left: at(p) } }));
  el.append(h('i', { style: { left: at(q.price) } }));
  return el;
}
const NS = 'http://www.w3.org/2000/svg';
function spark(q) {
  const s = document.createElementNS(NS, 'svg'), v = q.spark || [];
  s.setAttribute('viewBox', '0 0 100 34'); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('class', 'spark'); s.setAttribute('aria-hidden', 'true');
  if (v.length < 2) return s;
  const all = Number.isFinite(q.prev) ? [...v, q.prev] : v, lo = Math.min(...all), hi = Math.max(...all), y = (x) => (hi > lo ? 32 - ((x - lo) / (hi - lo)) * 30 : 17);
  if (Number.isFinite(q.prev)) { const l = document.createElementNS(NS, 'line'); for (const [k, x] of [['x1', 0], ['x2', 100], ['y1', y(q.prev)], ['y2', y(q.prev)]]) l.setAttribute(k, x); s.append(l); }
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', v.map((x, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * 100).toFixed(1)} ${y(x).toFixed(1)}`).join(''));
  s.append(p);
  return s;
}

// ---------- strips ----------
export class Strips {
  constructor(app, el) {
    this.app = app; this.el = el; this.rows = new Map(); this.editing = false;
    mkt.on('quote', (q) => this.patch(q));
    this.draw();
  }
  get ids() { return this.app.strips.ids; }
  draw() {
    this.list = h('div', { class: `striplist ${this.editing ? 'editing' : ''}`, role: 'list' });
    this.el.replaceChildren(h('div', { class: 'striphead' }, h('h2', null, 'Markets'),
      h('button', { type: 'button', class: `icon edit ${this.editing ? 'on' : ''}`, title: this.editing ? 'Done' : 'Edit the list', 'aria-label': this.editing ? 'Done' : 'Edit the list', onclick: () => { this.editing = !this.editing; this.draw(); } }, icon(this.editing ? 'check' : 'edit')),
      h('button', { type: 'button', class: 'icon', title: 'Add a market', 'aria-label': 'Add a market', onclick: () => this.app.search('strip') }, icon('plus'))), this.list);
    this.rows.clear();
    for (const id of this.ids) { const r = this.row(id); this.rows.set(id, r); this.list.append(r); this.patch(mkt.quotes.get(id) || { id }); if (mkt.from === 'mt5' && mkt.info(id).detail === 'not at your broker') { r.missing = true; r.querySelector('.name').textContent = 'Not at your broker'; } }
    if (!this.ids.length) this.list.append(h('p', { class: 'empty' }, h('b', null, 'No markets here'), 'Add one with the plus button.'));
    mkt.want('strips', this.ids);
    this.mark();
  }
  row(id) {
    const m = find(id), pick = () => { if (!this.editing) this.app.active.setMarket(id); };
    const el = h('div', { class: 'strip', role: 'button', tabIndex: 0, draggable: this.editing, data: { id }, onclick: pick, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } if (this.editing && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); this.reorder(id, this.ids.indexOf(id) + (e.key === 'ArrowUp' ? -1 : 1), true); } }, oncontextmenu: (e) => { e.preventDefault(); this.context(id, e); } },
      h('b', null, m.label), h('span', { class: 'name' }, m.name), h('span', { class: 'spark' }), h('span', { class: 'price num' }, '\u2013'), h('span', { class: 'pct num' }, ''), h('span', { class: 'gauge' }),
      h('button', { type: 'button', class: 'kill', title: 'Remove', 'aria-label': `Remove ${m.label}`, onclick: (e) => { e.stopPropagation(); this.remove(id); } }, icon('close')));
    el.addEventListener('dragstart', (e) => { this.moving = id; e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; el.classList.add('drag'); });
    el.addEventListener('dragend', () => { el.classList.remove('drag'); this.list.querySelector('.drop')?.remove(); });
    el.addEventListener('dragover', (e) => { if (!this.moving) return; e.preventDefault(); if (!el.querySelector('.drop')) { this.list.querySelector('.drop')?.remove(); el.append(h('i', { class: 'drop' })); } });
    el.addEventListener('drop', (e) => { e.preventDefault(); this.reorder(this.moving, this.ids.indexOf(id)); this.moving = null; });
    return el;
  }
  context(id, e) {
    menu({ x: e.clientX, y: e.clientY }, [
      { label: 'Open in this chart', icon: 'candles', action: () => this.app.active.setMarket(id) },
      { label: 'Compare on this chart', icon: 'compare', action: () => this.app.active.setCompare(id) },
      { label: 'New alert', icon: 'bell', action: () => this.app.alerts.create({ market: id }) }, '-',
      touch && this.ids.indexOf(id) > 0 ? { label: 'Move to the front', icon: 'stepb', action: () => this.reorder(id, 0) } : null,
      { label: 'Remove from the list', icon: 'close', action: () => this.remove(id) },
    ]);
  }
  add(id) { if (this.ids.includes(id)) return false; this.app.setStrips([...this.ids, id]); this.draw(); return true; }
  remove(id) { this.app.setStrips(this.ids.filter((x) => x !== id)); this.draw(); }
  reorder(id, to, focus) { const l = this.ids.filter((x) => x !== id); l.splice(Math.max(0, Math.min(l.length, to)), 0, id); this.app.setStrips(l); this.draw(); if (focus) this.rows.get(id)?.focus(); }
  mark() { const on = this.app.active?.state.market; for (const [id, el] of this.rows) { el.classList.toggle('on', id === on); el.setAttribute('aria-pressed', String(id === on)); } }
  patch(q) {
    const el = this.rows.get(q.id);
    if (!el || q.price === undefined) return;
    const d = mkt.info(q.id).digits, pct = el.querySelector('.pct');
    if (el.missing) { el.missing = false; el.querySelector('.name').textContent = find(q.id).name; }
    el.querySelector('.price').textContent = fmt(q.price, d);
    pct.textContent = fmtPct(q.pct); pct.classList.toggle('neg', q.pct < 0);
    const late = mkt.feed.live && mkt.lag(q.id) > 1200;
    el.classList.toggle('late', late); el.title = late ? `This price is ${span(mkt.lag(q.id))} old` : '';
    const key = q.spark ? `${q.spark.length}|${q.spark.at(-1)}|${q.prev}` : '';
    if (key !== el.sparkKey) { el.sparkKey = key; el.querySelector('.spark').replaceWith(spark(q)); }
    if (Number.isFinite(q.high)) el.querySelector('.gauge').replaceWith(gauge(q, this.app.alerts?.levels(q.id).map((a) => a.price)));
  }
  refresh() { for (const q of mkt.quotes.values()) this.patch(q); }
}

// ---------- readout ----------
export class Readout {
  constructor(app, el) {
    this.app = app; this.el = el;
    this.name = h('h1'); this.sub = h('div', { class: 'dim' }); this.price = h('span', { class: 'num-big' }); this.move = h('span', { class: 'move num' }); this.range = h('div', { class: 'range num' }); this.clock = h('div', { class: 'clock num' });
    el.append(h('button', { type: 'button', class: 'who', title: 'Change market', onclick: () => app.search() }, h('span', null, this.name, this.sub), icon('down')), h('div', { class: 'big' }, this.price, this.move), this.range, this.clock);
    mkt.on('quote', (q) => { if (q.id === app.active?.state.market) this.draw(); });
    mkt.on('clock', () => this.tick());
  }
  draw() {
    const c = this.app.active;
    if (!c) return;
    const m = mkt.info(c.state.market), p = c.price(), q = mkt.quotes.get(m.id), d = m.digits;
    this.name.textContent = m.label; this.sub.textContent = m.detail && m.detail !== 'simulated' ? `${m.name}, ${m.detail}` : m.name;
    this.price.textContent = p ? fmt(p.price, d) : '\u2013';
    if (p?.replay) { this.move.textContent = 'Replay'; this.move.classList.remove('neg'); } else {
      this.move.textContent = q && Number.isFinite(q.change) ? `${fmtSigned(q.change, d)}  ${fmtPct(q.pct)}` : ''; this.move.classList.toggle('neg', q?.change < 0);
    }
    if (q && Number.isFinite(q.high) && q.high > q.low) this.range.replaceChildren(h('span', null, fmt(q.low, d)), gauge(q, this.app.alerts.levels(m.id).map((a) => a.price)), h('span', null, fmt(q.high, d)), h('small', null, `Today\u2019s low and high${Number.isFinite(q.prev) ? `, yesterday closed at ${fmt(q.prev, d)}` : ''}`)); else this.range.replaceChildren();
    this.tick();
  }
  tick() {
    const c = this.app.active;
    if (!c) return;
    const q = mkt.quotes.get(c.state.market), left = c.chart.countdown(), t = now();
    let a = '', b = '';
    const old = mkt.feed.live ? mkt.lag(c.state.market) : null;
    if (!mkt.feed.live && !c.replay) { const d = new Date((mkt.feed.savedAt || 0) * 1000); a = mkt.from === 'sample' ? 'Made-up price' : mkt.from === 'wait' ? 'Connecting' : 'Not live'; b = mkt.from === 'sample' ? 'Test data, not the real market' : mkt.feed.savedAt ? `Real price, saved ${d.getDate()} ${MONTHS[d.getMonth()]} at ${two(d.getHours())}:${two(d.getMinutes())}` : ''; } else if (c.replay) { a = 'Replay'; b = 'Live prices are paused here'; } else if (q?.open === false) { a = 'Market closed'; b = q.time ? `Last price ${span(t - q.time)} ago` : ''; } else if (old > 180) { a = `${span(old)} old`; b = `${mkt.feed.name} is late with this price`; } else if (left) { a = left; b = `until this ${c.state.tf} bar closes`; } else if (q?.time) { a = ''; b = `Last price ${span(t - q.time)} ago`; }
    const k = a + b;
    // An old price must never pass for a live one, so a narrow window keeps this line too.
    const fake = !mkt.feed.live && mkt.from !== 'wait';
    this.clock.classList.toggle('fake', fake); this.clock.classList.toggle('say', fake || (!c.replay && (q?.open === false || old > 180)));
    if (k !== this.key) { this.key = k; this.clock.replaceChildren(a ? h('b', null, a) : '', b); }
  }
}

// ---------- console ----------
export const LAYOUTS = {
  one: { name: 'One chart', cells: [[0, 0, 1, 1]] },
  two: { name: 'Two side by side', cells: [[0, 0, .5, 1], [.5, 0, .5, 1]] },
  stack: { name: 'Two stacked', cells: [[0, 0, 1, .5], [0, .5, 1, .5]] },
  lead: { name: 'One large, two small', cells: [[0, 0, .64, 1], [.64, 0, .36, .5], [.64, .5, .36, .5]] },
  three: { name: 'Three columns', cells: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]] },
  four: { name: 'Four', cells: [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]] },
  lead3: { name: 'One large, three small', cells: [[0, 0, .66, 1], [.66, 0, .34, 1 / 3], [.66, 1 / 3, .34, 1 / 3], [.66, 2 / 3, .34, 1 / 3]] },
  six: { name: 'Six', cells: [0, 1, 2, 3, 4, 5].map((i) => [(i % 3) / 3, Math.floor(i / 3) / 2, 1 / 3, .5]) },
};
export const TYPES = [['candles', 'Candles'], ['hollow', 'Hollow candles'], ['bars', 'Bars'], ['heikin', 'Heikin Ashi'], ['line', 'Line'], ['area', 'Area'], ['baseline', 'Baseline']];

export class Console {
  constructor(app, el) { this.app = app; this.el = el; this.last = {}; this.keep = false; this.draw(); }
  draw() {
    const app = this.app, c = app.active;
    if (!c) return;
    const s = c.state, L = c.chart.draw, sep = () => h('span', { class: 'sep' });
    const btn = (ic, title, action, on, extra = {}) => h('button', { type: 'button', class: `icon ${on ? 'on' : ''}`, title, 'aria-label': title, 'aria-pressed': on === undefined ? null : String(Boolean(on)), onclick: action, ...extra }, typeof ic === 'string' ? icon(ic) : ic);
    const pins = app.pins.includes(s.tf) ? app.pins : [...app.pins, s.tf].sort((a, b) => tfSec(a) - tfSec(b)), noSec = mkt.feed.seconds === false;
    const tfs = h('div', { class: 'group', role: 'group', 'aria-label': 'Timeframe' }, pins.map((t) => h('button', { type: 'button', class: `tab ${t === s.tf ? 'on' : ''}`, style: noSec && tfSec(t) < 60 && t !== s.tf ? { opacity: 0.45 } : null, title: tfName(t), 'aria-pressed': String(t === s.tf), onclick: () => app.setTf(t) }, t)),
      h('button', { type: 'button', class: 'icon', title: 'Every timeframe', 'aria-label': 'Every timeframe', onclick: (e) => app.tfMenu(e.currentTarget) }, icon('down')));
    const type = btn(s.type || 'candles', `Chart type: ${TYPES.find((x) => x[0] === (s.type || 'candles'))[1]}`, (e) => menu(e.currentTarget, [
      ...TYPES.map(([id, name]) => ({ label: name, icon: id, on: (s.type || 'candles') === id, action: () => { c.setType(id); this.draw(); } })), '-', { caption: 'Price scale' },
      ...[['lin', 'Normal'], ['log', 'Logarithmic'], ['pct', 'Percent']].map(([id, name]) => ({ label: name, on: (s.scale || 'lin') === id, action: () => c.setScale(id) }))]));
    const act = h('div', { class: 'group' }, type,
      h('button', { type: 'button', class: 'btn quiet', title: 'Add a study or script (/)', onclick: () => app.studies() }, icon('study'), 'Studies'),
      btn('compare', 'Compare with another market', () => app.search('compare')), btn('bell', 'New alert', () => app.alerts.create()), btn('replay', 'Replay: pick a bar to start from', () => { if (c.replay || c.chart.pick) c.exitReplay(); else { c.pickReplay(); toast(`${touch ? 'Tap' : 'Click'} the bar to start from.`); } this.draw(); }, Boolean(c.replay || c.chart.pick)));
    const tools = h('div', { class: 'group', role: 'group', 'aria-label': 'Drawing tools' }, btn('cursor', 'Select and move', () => app.pickTool(null), !L.tool), TOOL_GROUPS.map((g) => {
      const all = toolsIn(g), cur = all.includes(L.tool) ? L.tool : this.last[g.id] || all[0], on = all.includes(L.tool);
      const main = btn(toolIcon(cur, g.id), TOOLS[cur].name + (TOOLS[cur].key ? ` (Alt+${TOOLS[cur].key})` : ''), () => app.pickTool(on ? null : cur), on);
      return h('span', { class: 'split' }, main, h('button', { type: 'button', class: 'more', title: g.name, 'aria-label': `${g.name}: more`, onclick: (e) => menu(e.currentTarget.parentNode, g.parts.flatMap(([name, ids]) => [...(g.parts.length > 1 ? [{ caption: name }] : []), ...ids.map((t) => ({ label: TOOLS[t].name, icon: toolIcon(t, g.id), on: t === cur, keys: TOOLS[t].key ? `Alt+${TOOLS[t].key}` : '', action: () => { this.last[g.id] = t; app.pickTool(t); } }))])) }, icon('down')));
    }));
    const help = h('div', { class: 'group' }, btn('magnet', 'Snap to candle highs and lows', () => app.setMagnet(!L.magnet), L.magnet), btn('lock', 'Keep the tool after each drawing', () => { this.keep = !this.keep; this.draw(); }, this.keep),
      btn(L.visible ? 'eye' : 'eyeoff', L.visible ? 'Hide drawings' : 'Show drawings', () => { for (const x of app.cells) { x.chart.draw.visible = !L.visible || x !== c ? !x.chart.draw.visible : false; x.chart.draw.select(null); x.chart.invalidate(); } this.draw(); }, !L.visible),
      btn('undo', 'Undo (Ctrl+Z)', () => L.book.undo(), undefined, { disabled: !L.book.undos.length }), btn('redo', 'Redo (Ctrl+Y)', () => L.book.redo(), undefined, { disabled: !L.book.redos.length }),
      btn('trash', 'Remove', (e) => menu(e.currentTarget, [{ label: `Delete all drawings on ${find(s.market).label}`, icon: 'trash', disabled: !L.items.length, danger: true, action: () => { L.book.items = L.book.items.filter((d) => d.locked); L.book.commit(); toast('Drawings deleted.', { label: 'Undo', action: () => L.book.undo() }); } }, { label: 'Remove all studies from this chart', icon: 'study', disabled: !s.studies.length, danger: true, action: async () => { if (await confirm('Remove all studies?', 'This clears every study from this chart. Your scripts stay saved.', 'Remove')) { s.studies = []; c.results.clear(); c.sync(); app.save(); } } }])));
    const lay = app.state, end = h('div', { class: 'group' }, btn(layoutIcon(LAYOUTS[lay.layout].cells), `Layout: ${LAYOUTS[lay.layout].name}`, (e) => menu(e.currentTarget, [
      ...Object.entries(LAYOUTS).map(([id, l]) => ({ label: l.name, icon: layoutIcon(l.cells), on: id === lay.layout, action: () => app.setLayout(id) })), '-', { caption: 'Keep the charts in step' },
      ...[['cross', 'Crosshair'], ['market', 'Market'], ['tf', 'Timeframe']].map(([k, n]) => ({ label: n, on: lay.sync[k], action: () => { lay.sync[k] = !lay.sync[k]; if (k !== 'cross' && lay.sync[k]) app.spread(k); app.save(); } }))])),
    btn('list', 'Drawings and studies on this chart', () => app.togglePanel('objects'), app.panelId === 'objects'), btn('camera', 'Picture of this chart', (e) => menu(e.currentTarget, [{ label: 'Save as an image', icon: 'download', action: () => app.snapshot('save') }, { label: 'Copy the image', icon: 'copy', action: () => app.snapshot('copy') }, '-', { label: 'Show the numbers as a table', icon: 'table', action: () => app.dataTable() }, { label: 'Save the numbers (CSV)', icon: 'download', action: () => app.saveCsv() }])));
    const keep = [this.el, ...this.el.children].map((x) => x.scrollLeft);
    this.el.replaceChildren(h('div', { class: 'line' }, tfs, sep(), act), h('div', { class: 'line' }, tools, sep(), help, h('span', { class: 'grow' }), end));
    [this.el, ...this.el.children].forEach((x, i) => {
      if (keep[i]) x.scrollLeft = keep[i];
      // A faded edge says there is more to the side.
      const more = () => x.classList.toggle('more', x.scrollWidth - x.scrollLeft - x.clientWidth > 6);
      if (!x.watched) { x.watched = new ResizeObserver(more); x.watched.observe(x); x.addEventListener('scroll', more, { passive: true }); }
      more();
    });
  }
}
