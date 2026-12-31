// The screener: every market in one table, worked out from its own bars.
import { h, fmt, fmtPct, sleep, now, tfSec, two, touch } from '../util.js';
import { mkt } from '../market.js';
import { MARKETS, allMarkets, market as find } from '../catalog.js';
import { TA } from '../ta.js';
import { pack } from '../bars.js';
import { compute } from '../study-host.js';
import { store } from '../store.js';
import { icon } from './icons.js';
import { menu, toast, dialog, field, choose } from './overlay.js';

const side = (v) => ({ text: v > 0 ? 'Bullish' : v < 0 ? 'Bearish' : '', order: v });
const word = { trend: { 1: 'Up', 0: 'Mixed', '-1': 'Down' }, zone: { 1: 'Bullish', 0: 'None', '-1': 'Bearish' }, yes: { 1: 'Yes', 0: 'No' } };
// kind: num (filter with above / below) or pick (choose from words)
const COLS = [
  { id: 'price', name: 'Price', kind: 'num', digits: (m) => mkt.info(m).digits },
  { id: 'day', name: 'Day', full: 'Change today (%)', kind: 'num', pct: true, sign: true },
  { id: 'week', name: '5 days', full: 'Change over 5 days (%)', kind: 'num', pct: true, sign: true },
  { id: 'month', name: 'Month', full: 'Change over 21 days (%)', kind: 'num', pct: true, sign: true },
  { id: 'year', name: 'Year range', full: 'Place in the 1-year range (0 to 100)', kind: 'num', dp: 0, meter: true },
  { id: 'trend', name: 'Trend', full: 'Trend: price against its 20 and 50 EMA', kind: 'pick', words: word.trend },
  { id: 'rsi', name: 'RSI', full: 'RSI 14', kind: 'num', dp: 1 },
  { id: 'adx', name: 'ADX', full: 'ADX 14 (trend strength)', kind: 'num', dp: 1 },
  { id: 'atr', name: 'ATR', full: 'ATR as a percent of price', kind: 'num', dp: 2, pct: true },
  { id: 'ema200', name: 'EMA 200', full: 'Distance from the 200 EMA (%)', kind: 'num', pct: true, sign: true },
  { id: 'structure', name: 'Structure', full: 'Last break of structure', kind: 'pick', words: word.zone },
  { id: 'fvg', name: 'In a gap', full: 'Price inside an open fair value gap', kind: 'pick', words: word.zone },
  { id: 'ob', name: 'At a block', full: 'Price inside an order block', kind: 'pick', words: word.zone },
  { id: 'squeeze', name: 'Squeeze', full: 'Volatility squeeze on', kind: 'pick', words: word.yes },
];
const PRESETS = [
  ['Oversold', [['rsi', '<', 30]]], ['Overbought', [['rsi', '>', 70]]], ['Strong uptrend', [['trend', '=', 1], ['adx', '>', 25]]], ['Strong downtrend', [['trend', '=', -1], ['adx', '>', 25]]],
  ['At a bullish order block', [['ob', '=', 1]]], ['At a bearish order block', [['ob', '=', -1]]], ['In a bullish gap', [['fvg', '=', 1]]], ['In a bearish gap', [['fvg', '=', -1]]], ['Coiled up (squeeze)', [['squeeze', '=', 1]]], ['Near the yearly high', [['year', '>', 90]]],
];
const TFLIST = ['5m', '15m', '1h', '4h', '1D'];

export class Screener {
  constructor(app, el) {
    this.app = app; this.el = el; this.rows = new Map(); this.busy = false; this.at = 0;
    this.s = { tf: '1h', set: 'All', sort: 'day', dir: -1, filters: [], ...store.get('screener', {}) };
    mkt.on('source', () => { this.rows.clear(); this.at = 0; if (!el.hidden) this.open(); });
    mkt.on('quote', (q) => this.onQuote(q));
    mkt.on('clock', () => { if (!el.hidden && !this.busy && this.at && mkt.from !== 'saved' && now() - this.at > (mkt.feed.live ? 300 : 90)) this.load(); });
  }
  keep() { store.set('screener', this.s); }
  open() { this.draw(); if (!this.busy && now() - this.at > 60) this.load(); }
  ids() {
    if (this.s.set === 'My markets') return this.app.strips.ids;
    return (this.s.set === 'All' ? [...MARKETS, ...allMarkets().filter((m) => m.custom)] : allMarkets().filter((m) => m.group === this.s.set)).map((m) => m.id);
  }
  onQuote(q) {
    const r = this.rows.get(q.id);
    if (!r || this.el.hidden) return;
    r.price = q.price; if (Number.isFinite(q.pct)) r.day = q.pct;
    const tr = this.el.querySelector(`tr[data-id="${CSS.escape(q.id)}"]`);
    if (tr) for (const k of ['price', 'day']) { const td = tr.querySelector(`[data-k=${k}]`); if (td) this.fill(td, COLS.find((c) => c.id === k), r); }
  }
  async load() {
    const run = (this.run = (this.run || 0) + 1), ids = this.ids(), tf = this.s.tf, feed = mkt.feed;
    this.busy = true; this.done = 0; this.total = ids.length; this.failed = 0; this.progress();
    mkt.want('screener', ids);
    await Promise.all(ids.map(async (id) => {
      try {
        const [d, b] = await Promise.all([mkt.bars(id, '1D', { maxAge: 1800 }), mkt.bars(id, tf, { maxAge: 240 })]);
        if (run !== this.run || feed !== mkt.feed) return;
        this.rows.set(id, await this.measure(id, d, b, tf));
      } catch { this.failed++; }
      if (run !== this.run) return;
      this.done++;
      if (this.done % 6 === 0) { this.progress(); this.table(); await sleep(0); }
    }));
    if (run !== this.run) return;
    this.busy = false; this.at = now(); this.progress(); this.table();
  }
  async measure(id, d, b, tf) {
    const n = b.t.length - 1, k = d.t.length - 1, info = mkt.info(id), p = pack(b, info.roll, tfSec(tf)), price = mkt.quotes.get(id)?.price ?? b.c[n], from = (x) => (k - x >= 0 ? (price / d.c[k - x] - 1) * 100 : NaN);
    const e20 = TA.ema(p.c, 20)[n], e50 = TA.ema(p.c, 50)[n], e200 = TA.ema(p.c, 200)[n], yr = Math.max(0, k - 251), hi = Math.max(...d.h.slice(yr)), lo = Math.min(...d.l.slice(yr)), env = { tf: tfSec(tf), market: info }, last = p.c.length;
    const inside = (out) => { for (const x of out.boxes) if (x.to === null && price <= x.top && price >= x.bottom) return x.color === 'bull' ? 1 : -1; return 0; };
    const cut = last > 900 ? Object.fromEntries(Object.entries(p).map(([q, v]) => [q, v.subarray(last - 900)])) : p, tight = compute('squeeze', cut, {}, env).plots.find((x) => x.key === 'squeeze');
    const seg = compute('structure', cut, {}, env).segs.at(-1);
    return {
      id, price, day: mkt.quotes.get(id)?.pct ?? from(1), week: from(5), month: from(21), year: hi > lo ? ((price - lo) / (hi - lo)) * 100 : NaN, rsi: TA.rsi(p.c, 14)[n], adx: TA.adx(p.h, p.l, p.c, 14).adx[n], atr: (TA.atr(p.h, p.l, p.c, 14)[n] / price) * 100,
      ema200: (price / e200 - 1) * 100, trend: price > e20 && e20 > e50 ? 1 : price < e20 && e20 < e50 ? -1 : 0, structure: seg ? (seg.color === 'bull' ? 1 : -1) : 0,
      fvg: inside(compute('fvg', cut, { open_gaps_per_side: 40 }, env)), ob: inside(compute('orderblocks', cut, { blocks_per_side: 30 }, env)), squeeze: tight?.colors.list[tight.colors.idx[cut.c.length - 1] - 1] === 'ink' ? 1 : 0,
    };
  }
  passes(r) { return this.s.filters.every(([id, op, v]) => { const x = r[id]; return op === '>' ? x > v : op === '<' ? x < v : x === v; }); }
  say([id, op, v]) { const c = COLS.find((x) => x.id === id); return c.kind === 'num' ? `${c.name} ${op === '>' ? 'above' : 'below'} ${v}` : `${c.name}: ${c.words[v]}`; }

  draw() {
    const s = this.s, change = (k, v) => { s[k] = v; this.keep(); this.draw(); this.load(); }, tweak = (f) => { s.filters = f; this.keep(); this.draw(); };
    this.foot = h('div', { class: 'sfoot' }); this.box = h('div', { class: 'stable' });
    this.el.replaceChildren(h('div', { class: 'sbar' }, h('h2', null, 'Screener'),
      h('select', { id: 'screen-set', 'aria-label': 'Markets', onchange: (e) => change('set', e.target.value) }, ['All', 'Metals', 'Indices', 'Forex', ...(allMarkets().some((m) => m.custom) ? ['Other'] : []), 'My markets'].map((x) => h('option', { value: x, selected: x === s.set }, x === 'All' ? 'All markets' : x))),
      h('div', { class: 'pills', style: { padding: 0 } }, TFLIST.map((t) => h('button', { type: 'button', class: `pill ${t === s.tf ? 'on' : ''}`, onclick: () => change('tf', t) }, t))),
      h('button', { type: 'button', class: 'btn', style: { background: 'var(--frame)' }, onclick: (e) => menu(e.currentTarget, [{ caption: 'Ready-made' }, ...PRESETS.map(([n, f]) => ({ label: n, action: () => tweak(f) })), '-', { caption: 'Add a filter' }, ...COLS.filter((c) => c.id !== 'price').map((c) => ({ label: c.full || c.name, action: () => this.ask(c, (f) => tweak([...s.filters, f])) }))]) }, icon('plus'), 'Filter'),
      s.filters.map((f, i) => h('span', { class: 'chip' }, h('button', { type: 'button', title: 'Change', onclick: () => this.ask(COLS.find((c) => c.id === f[0]), (g) => tweak(s.filters.map((x, j) => (j === i ? g : x))), f) }, this.say(f)), h('button', { type: 'button', 'aria-label': `Remove ${this.say(f)}`, onclick: () => tweak(s.filters.filter((_, j) => j !== i)) }, icon('close')))),
      h('span', { class: 'grow' }), h('button', { type: 'button', class: 'icon', title: 'Refresh', 'aria-label': 'Refresh', onclick: () => { this.at = 0; this.load(); } }, icon('refresh'))), this.box, this.foot);
    this.progress(); this.table();
  }
  ask(c, done, old) {
    let op = old?.[1] || (c.kind === 'num' ? '>' : '='), v = old?.[2] ?? (c.kind === 'num' ? { rsi: 70, adx: 25, year: 90, day: 1, week: 2, month: 5, atr: 1, ema200: 0 }[c.id] ?? 0 : 1);
    dialog({ title: c.full || c.name, width: 400, body: c.kind === 'num' ? [field('Keep markets where it is', choose('f-op', op, [['>', 'above'], ['<', 'below']], (x) => { op = x; })), field('Value', h('input', { type: 'number', id: 'f-value', step: 'any', value: v, oninput: (e) => { v = parseFloat(e.target.value); } }))] : field('Keep markets where it is', choose('f-pick', String(v), Object.entries(c.words), (x) => { v = Number(x); })), actions: [{ label: 'Cancel' }, { label: 'Apply', main: true, action: () => (Number.isFinite(v) ? done([c.id, op, v]) : (toast('Enter a number.'), false)) }] });
  }
  fill(td, c, r) {
    const v = r[c.id];
    if (c.kind === 'pick') { td.textContent = c.id === 'squeeze' ? (v ? 'On' : '') : c.id === 'trend' ? c.words[v] : side(v).text; td.className = v < 0 ? 'neg' : v ? '' : 'dim'; return; }
    td.className = c.sign && v < 0 ? 'neg' : '';
    td.textContent = !Number.isFinite(v) ? '\u2013' : c.id === 'price' ? fmt(v, c.digits(r.id)) : c.sign ? fmtPct(v) : `${fmt(v, c.dp)}${c.pct ? '%' : ''}`;
    if (c.meter && Number.isFinite(v)) td.append(h('span', { class: 'meter' }, h('i', { style: { left: `${Math.min(100, Math.max(0, v))}%` } })));
  }
  table() {
    if (!this.box?.isConnected) return;
    const s = this.s, ids = new Set(this.ids()), all = [...this.rows.values()].filter((r) => ids.has(r.id)), list = all.filter((r) => this.passes(r));
    const key = (r) => (s.sort === 'market' ? find(r.id).label : r[s.sort]);
    list.sort((a, b) => { const x = key(a), y = key(b); if (typeof x === 'string') return s.dir * x.localeCompare(y); return (Number.isFinite(y) ? 1 : 0) - (Number.isFinite(x) ? 1 : 0) || s.dir * (x - y); });
    const th = (id, name, full) => h('th', { class: s.sort === id ? 'on' : '', 'aria-sort': s.sort === id ? (s.dir > 0 ? 'ascending' : 'descending') : null, title: full || name }, h('button', { type: 'button', onclick: () => { if (s.sort === id) s.dir = -s.dir; else { s.sort = id; s.dir = id === 'market' ? 1 : -1; } this.keep(); this.table(); } }, name, s.sort === id ? (s.dir > 0 ? ' \u2191' : ' \u2193') : ''));
    const body = h('tbody', null, list.map((r) => {
      const tr = h('tr', { data: { id: r.id }, tabIndex: 0, onclick: () => this.app.show(r.id, s.tf), onkeydown: (e) => { if (e.key === 'Enter') this.app.show(r.id, s.tf); }, oncontextmenu: (e) => { e.preventDefault(); this.app.stripsUi.context(r.id, e); } }, h('td', { title: find(r.id).name }, h('b', null, find(r.id).label), find(r.id).kind === 'fx' ? null : h('small', null, find(r.id).name)));
      for (const c of COLS) { const td = h('td', { data: { k: c.id } }); this.fill(td, c, r); if (c.meter || c.kind === 'num') td.dataset.k = c.id; tr.append(td); }
      return tr;
    }));
    const top = this.box.scrollTop, left = this.box.scrollLeft;
    this.box.replaceChildren(h('table', null, h('thead', null, h('tr', null, th('market', 'Market'), COLS.map((c) => th(c.id, c.name, c.full)))), body), !list.length && !this.busy ? h('p', { class: 'empty' }, h('b', null, all.length ? 'Nothing matches right now' : 'No data came back'), all.length ? 'Loosen a filter, or try another timeframe.' : 'Check the price source at the top of the window.') : '');
    this.box.scrollTop = top; this.box.scrollLeft = left;
    this.count = list.length; this.progress();
  }
  progress() {
    if (!this.foot) return;
    const d = new Date(this.at * 1000);
    this.foot.textContent = this.busy ? `Reading ${this.done} of ${this.total} markets` : `${this.count ?? 0} of ${this.rows.size} markets, measured on ${this.s.tf} bars${this.at ? ` at ${two(d.getHours())}:${two(d.getMinutes())}` : ''}${this.failed ? `. ${this.failed} had no data` : ''}${mkt.feed.live ? '' : mkt.from === 'sample' ? '. Made-up prices' : '. Saved prices, not live'}. ${touch ? 'Tap' : 'Click'} a row to open its chart.`;
  }
}
