// Price, change, study and trendline alerts. On a computer they work while Assay is open
// (it can be minimised) and catch up on price levels at start. On a phone the Android app
// keeps this page running for them. A phone that shows its PC's prices leaves the alert
// with the PC, marked `pc`: the PC has the live prices, wherever the phone is.
import { Emitter, h, uid, now, fmt, fmtPct, span, TFS, tfSec, MONTHS, two, copy, touch } from './util.js';
import { mkt, Market } from './market.js';
import { yahooFeed } from './feed/yahoo.js';
import { market as find, MARKET_GROUPS, allMarkets } from './catalog.js';
import { store } from './store.js';
import { platform } from './platform.js';
import { compute, describe, studyInfo, scripts, isScript } from './study-host.js';
import { STUDIES, GROUPS } from './studies.js';
import { pack, futureTimes } from './bars.js';
import { DrawLayer } from './chart/draw.js';
import { book } from './ui/cell.js';
import { icon } from './ui/icons.js';
import { dialog, toast, menu, field, choose } from './ui/overlay.js';

const OPS = { cross: 'crosses', up: 'rises to', down: 'falls to' };

export class Alerts extends Emitter {
  constructor(app) {
    super();
    this.app = app; this.run = new Map(); this.prefs = app.prefs;
    this.hear(mkt);
    mkt.on('source', () => { for (const r of this.run.values()) r.off?.(); this.run.clear(); mkt.want('alerts', []); this.side?.want('alerts', []); this.refresh(); });
  }
  // The prices alerts are judged on. While a phone's charts show the PC, its own alerts stay with Yahoo.
  get m() {
    if (mkt.feed.id !== 'pc') return mkt;
    if (!this.side) { this.side = new Market(yahooFeed(platform.fetcher())); this.side.quiet = mkt.quiet; this.hear(this.side); }
    return this.side;
  }
  hear(m) { m.on('quote', (q) => { if (m === this.m) this.onQuote(q); }); }
  get list() { return store.all('alert-').sort((a, b) => b.created - a.created); }
  get pcList() { return this.app.link?.alerts || []; }
  get(id) { return store.get(`alert-${id}`) || this.pcList.find((a) => a.id === id) || null; }
  get log() { return store.get('alertlog', { items: [] }).items; }
  start() { this.refresh(); }
  // Resolves or returns whether it was kept; the PC may be out of reach.
  save(a) { if (a.pc) return this.onPc({ do: 'alertSave', a: { ...a, pc: undefined } }, (l) => [a, ...l.filter((x) => x.id !== a.id)]); store.set(`alert-${a.id}`, a); this.refresh(); return true; }
  remove(id) { if (this.get(id)?.pc) return this.onPc({ do: 'alertDrop', id }, (l) => l.filter((x) => x.id !== id)); store.del(`alert-${id}`); this.refresh(); return true; }
  async onPc(what, next) {
    const link = this.app.link;
    try { await store.sync(); await link.ask(what); link.alerts = next(link.alerts); this.emit('change'); return true; } catch (e) { toast(`${e.message} Nothing was changed.`, { title: 'Not saved', ms: 7000 }); this.emit('change'); return false; }
  }
  // An alert that a phone left with this PC.
  place(a) { const q = this.m.quotes.get(a.market); this.reset(a.id); this.save({ ...a, side: a.kind === 'price' && q ? Math.sign(q.price - a.price) : null, src: this.m.feed.id, seen: a.kind === 'study' ? Math.floor(now()) - tfSec(a.tf) * 2 : now() }); }
  // One round of checks for a phone app that is closed. Resolves when everything has been judged.
  async beat() { await this.m.pulse(); await Promise.all([...this.run.values()].map((r) => r.job)); }

  // Keeps quotes and bar series coming for whatever the active alerts need.
  refresh() {
    const live = this.list.filter((a) => a.active), keep = new Set(live.map((a) => a.id));
    for (const [id, r] of this.run) if (!keep.has(id)) { r.off?.(); this.run.delete(id); }
    this.m.want('alerts', live.map((a) => a.market));
    platform.phone?.raw.watch(JSON.stringify({ on: live.length > 0 && this.app.prefs.bg !== false, n: live.length }));
    for (const a of live) {
      const need = a.kind === 'study' || a.kind === 'line' ? `${a.market}|${a.tf}` : '', r = this.run.get(a.id) || {};
      if (r.need !== need) { r.off?.(); r.off = null; r.need = need; r.bars = null; if (need) r.off = this.m.watch(a.market, a.tf, (e) => { if (e.bars) { r.bars = e.bars; if (a.kind === 'study') r.job = this.onBars(a.id, e.bars); } }, 'alerts'); }
      this.run.set(a.id, r);
    }
    this.emit('change');
  }

  // ---------- watching ----------
  onQuote(q) {
    const src = this.m.feed.id;
    if (src === 'saved') return;      // old prices say nothing about now
    for (const a of this.list) {
      if (!a.active || a.market !== q.id || a.kind === 'study') continue;
      const r = this.run.get(a.id);
      if (!r) continue;
      if (a.kind === 'change') { this.checkChange(a, q); continue; }
      const level = this.levelOf(a, r);
      if (!Number.isFinite(level)) continue;
      // Two price sources can sit a few dollars apart: after a change, start from the new one's side of the level.
      const s = Math.sign(q.price - level), start = r.side === undefined, moved = a.src && a.src !== src;
      let side = moved ? null : r.side ?? a.side, hit = 0;
      if (side === undefined || side === null || side === 0) { side = s; } else {
        if (s !== side) hit = side < 0 ? 1 : -1;
        // A spike between two looks still shows in the day's high or low.
        else if (side < 0 && r.high !== undefined && r.high < level && q.high >= level) hit = 1;
        else if (side > 0 && r.low !== undefined && r.low > level && q.low <= level) hit = -1;
      }
      r.high = q.high; r.low = q.low;
      if (hit) side = s || hit;
      r.side = side; if (a.side !== side || a.src !== src) store.set(`alert-${a.id}`, { ...this.get(a.id), side, src });
      if (hit && (a.op === 'cross' || (a.op === 'up' && hit > 0) || (a.op === 'down' && hit < 0))) {
        const away = start && q.time && now() - (a.seen || a.created) > 120;
        this.fire(a, `${find(a.market).label} ${hit > 0 ? 'rose' : 'fell'} to ${fmt(level, this.m.info(a.market).digits)}${away ? ' while Assay was closed' : ''}`, q.price);
      }
    }
  }
  levelOf(a, r) {
    if (a.kind === 'price') return a.price;
    const d = book(a.market).items.find((x) => x.id === a.drawing);
    if (!d) { this.save({ ...a, active: false, problem: 'The line was deleted' }); return NaN; }
    if (['hline', 'hray', 'cross'].includes(d.type)) return d.pts[0].p;
    const b = r.bars;
    if (!b?.t.length) return NaN;
    if (!r.future || r.futureOf !== b.t.at(-1)) { r.future = futureTimes(b, a.tf, 700); r.futureOf = b.t.at(-1); }
    const T = b.t, n = T.length, idx = (t) => { const f = (x, off) => { let lo = 0, hi = x.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (x[m] <= t) lo = m; else hi = m - 1; } return lo + off; }; return t < T[0] ? (t - T[0]) / tfSec(a.tf) : t < (r.future[0] ?? Infinity) ? f(T, 0) : f(r.future, n); };
    return DrawLayer.priceAt(d, T[n - 1], idx);
  }
  checkChange(a, q) {
    if (!Number.isFinite(q.pct)) return;
    const day = Math.floor((now() + 7200) / 86400), hit = a.op === 'up' ? q.pct >= a.pct : a.op === 'down' ? q.pct <= -a.pct : Math.abs(q.pct) >= a.pct;
    if (hit && a.day !== day) this.fire({ ...a, day }, `${find(a.market).label} is ${q.pct >= 0 ? 'up' : 'down'} ${fmt(Math.abs(q.pct), 2)}% today`, q.price);
  }
  // Studies are judged on finished bars, so a signal cannot vanish again.
  async onBars(id, bars) {
    const a = this.get(id), r = this.run.get(id), n = bars.t.length;
    if (!a?.active || !r || n < 5) return;
    const k = n - 2, t = bars.t[k];
    if (Math.max(a.seen || 0, r.seen || 0) >= t || r.busy) return;
    r.busy = true;
    try {
      const info = this.m.info(a.market), out = await compute(a.study.ref, pack(bars, info.roll, tfSec(a.tf)), a.study.values || {}, { tf: tfSec(a.tf), market: { id: info.id, name: info.name, kind: info.kind, digits: info.digits, open: info.open } });
      let hit = false, text = '';
      if (a.event) {
        const e = out.alerts.find((x) => x.name === a.event);
        if (!e) { this.save({ ...a, active: false, problem: out.notes[0] || 'This study no longer has that event' }); return; }
        hit = Boolean(e.values[k]); text = a.event;
      } else {
        const p = out.plots.find((x) => x.key === a.plot), v = p?.values[k], u = p?.values[k - 1];
        const up = u < a.value && v >= a.value, down = u > a.value && v <= a.value;
        hit = a.op === 'up' ? up : a.op === 'down' ? down : up || down;
        text = `${p?.name} ${v >= a.value ? 'rose' : 'fell'} to ${fmt(v, 2)}`;
      }
      const latest = this.get(id);
      if (!latest) return;
      r.seen = t;
      if (hit) this.fire({ ...latest, seen: t }, `${find(a.market).label} ${a.tf}: ${studyInfo(a.study.ref).name}. ${text}`, bars.c[k]); else if (latest.problem || now() - (r.kept || 0) > 60) { r.kept = now(); store.set(`alert-${id}`, { ...latest, seen: t, problem: undefined }); }
    } catch (e) { this.save({ ...a, problem: e.message }); } finally { r.busy = false; }
  }

  fire(a, text, price) {
    const late = this.late(a), more = [a.note, late > 240 ? `The price is ${span(late)} old` : ''].filter(Boolean).join('. ');
    const again = a.repeat === 'every', x = { ...a, fired: now(), active: again, seen: a.seen || now(), problem: undefined };
    store.set(`alert-${a.id}`, x);
    store.set('alertlog', { items: [{ at: now(), text, note: a.note || '', market: a.market, tf: a.tf || null, price }, ...this.log].slice(0, 200) });
    // With the phone app closed, Android does the ringing.
    if (!mkt.quiet) toast(more || 'Alert', { title: text, kind: 'alert', label: 'Show chart', ms: 20000, action: () => this.app.show(a.market, a.tf) });
    if (!mkt.quiet && this.app.prefs.sound !== false) this.ring();
    const say = { title: text, text: more, market: a.market, tf: a.tf };
    platform.notify(say); this.app.host?.alerted(say);
    this.unread = (this.unread || 0) + 1;
    this.refresh();
    this.emit('fired', x, text);
  }
  ring() {
    this.ringing = now();
    try {
      const c = this.audio || (this.audio = new AudioContext()), t = c.currentTime + 0.02;
      if (c.state === 'suspended') c.resume();
      [[880, 0], [1318, 0.16], [880, 0.5], [1318, 0.66]].forEach(([f, d]) => { const o = c.createOscillator(), g = c.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.28, t + d + 0.015); g.gain.exponentialRampToValueAtTime(0.0008, t + d + 0.42); o.connect(g).connect(c.destination); o.start(t + d); o.stop(t + d + 0.45); });
    } catch { /* no sound device */ }
  }

  // Alerts the PC judged. The ones from just now ring here too, older ones only show in the list.
  fromPc(list) {
    const fresh = list.filter((x) => now() - x.at < 120);
    for (const x of fresh) toast(x.note || 'Alert', { title: x.text, kind: 'alert', label: 'Show chart', ms: 20000, action: () => this.app.show(x.market, x.tf) });
    if (fresh.length && this.app.prefs.sound !== false) this.ring();
    this.unread = (this.unread || 0) + list.length;
    this.emit('change');
  }

  // ---------- words ----------
  // Which prices an alert follows: its own market data, or null when the PC is out of reach.
  data(a) { return !a.pc ? this.m : mkt.feed.id === 'pc' ? mkt : null; }
  late(a) { const m = this.data(a); return m?.feed.live ? m.lag(a.market) || 0 : 0; }
  lateNote(a) {
    const late = this.late(a);
    return late > 240 ? ` ${this.data(a).feed.name} is about ${span(late)} late with this market, so the alert is too.` : '';
  }
  careNote(pc) {
    if (pc) return `${this.app.link.pc.name} watches this and stays on it when you leave. It has to be on, with Assay open.`;
    if (platform.phone) return this.app.prefs.bg === false || platform.phone.state.notes !== 'granted' ? 'Checked only while Assay is open on this phone.' : 'This phone keeps checking after you close Assay.';
    return `Alerts work while Assay is open; minimised is fine.${this.app.host?.pushInfo() ? ' They go to your phone too.' : ''}`;
  }
  title(a) {
    const m = find(a.market).label, d = (this.data(a) || mkt).info(a.market).digits;
    if (a.kind === 'price') return `${m} ${OPS[a.op]} ${fmt(a.price, d)}`;
    if (a.kind === 'change') return `${m} moves ${a.op === 'up' ? 'up' : a.op === 'down' ? 'down' : 'up or down'} ${fmt(a.pct, 1)}% in a day`;
    if (a.kind === 'line') return `${m} ${a.op === 'cross' ? 'touches' : OPS[a.op].replace(' to', ' through')} a line`;
    return `${m} ${a.tf}, ${a.event || `${a.plotName || a.plot} ${OPS[a.op]} ${fmt(a.value, 2)}`}`;
  }
  detail(a) {
    if (a.problem) return a.problem;
    if (!a.active) return a.fired ? `Went off ${span(now() - a.fired)} ago` : 'Switched off';
    const from = this.data(a), q = from?.quotes.get(a.market), d = (from || mkt).info(a.market).digits;
    if (!from) return 'Watched by your PC';
    if (a.pc && a.kind === 'line') return 'Your PC follows this line';
    if (a.kind === 'price' || a.kind === 'line') { const L = this.levelOf(a, this.run.get(a.id) || {}); return q && Number.isFinite(L) ? `Now ${fmt(q.price, d)}, ${fmt(Math.abs(L - q.price), d)} away (${fmt(Math.abs(L / q.price - 1) * 100, 2)}%)` : 'Waiting for prices'; }
    if (a.kind === 'change') return q ? `Now ${fmtPct(q.pct)} today` : 'Waiting for prices';
    return `${studyInfo(a.study.ref).name}, checked when each ${a.tf} bar closes`;
  }
  levels(market) { return (mkt.feed.id === 'pc' ? this.pcList : this.list).filter((a) => a.kind === 'price' && a.market === market && a.active).map((a) => ({ id: a.id, price: a.price, active: a.active })); }
  move(id, price) { const a = this.get(id); if (!a) return; this.reset(id); this.save({ ...a, price, side: null, active: true }); }
  reset(id) { const r = this.run.get(id); if (r) { r.side = undefined; r.seen = 0; r.high = r.low = undefined; } }

  quick(market, price) {
    const q = mkt.quotes.get(market), a = { id: uid(), market, kind: 'price', op: 'cross', price, repeat: 'once', note: '', active: true, created: now(), seen: now(), src: mkt.feed.id, side: q ? Math.sign(q.price - price) : null, ...this.home };
    const done = (ok) => { if (ok) { toast(this.title(a), { title: 'Alert set', action: () => this.edit(a.id), label: 'Edit' }); this.ringReady(); if (!a.pc) this.app.awayCheck?.(); } };
    if (a.pc) this.save(a).then(done); else done(this.save(a));
    return a;
  }

  // Where a new alert belongs: with whoever has the prices on screen.
  get home() { return mkt.feed.id === 'pc' ? { pc: true } : {}; }

  // ---------- dialog ----------
  edit(id) { const a = this.get(id); if (a) this.form(copy(a), true); }
  create(p = {}) {
    const cell = this.app.active, market = p.market || cell.state.market, q = mkt.quotes.get(market);
    const a = { id: uid(), market, kind: p.kind || 'price', op: 'cross', price: p.price ?? (q ? Number(q.price.toFixed(mkt.info(market).digits)) : 0), pct: 1, tf: p.tf || cell.state.tf, repeat: 'once', note: '', active: true, created: now(), seen: now(), ...this.home };
    if (p.kind === 'study') a.study = { ref: p.study.ref, values: copy(p.study.values || {}) };
    if (p.kind === 'line') { a.drawing = p.drawing.id; }
    this.form(a, false);
  }
  form(a, old) {
    const box = h('div'), set = (k, v) => { a[k] = v; draw(); };
    let events = null, token = 0;
    const load = async () => {
      const my = ++token;
      try { const out = await describe(a.study.ref, a.study.values); if (my === token) { events = { alerts: out.alerts.map((x) => x.name), plots: out.plots.filter((x) => x.legend).map((x) => [x.key, x.name]) }; const all = new Set(events.alerts); if (!a.plot && !all.has(a.event)) a.event = events.alerts[0] || null; if (!a.event && !events.plots.some((x) => x[0] === a.plot)) { a.plot = events.plots[0]?.[0]; a.plotName = events.plots[0]?.[1]; } draw(); } } catch (e) { if (my === token) { events = { alerts: [], plots: [], error: e.message }; draw(); } }
    };
    const number = (id, k, step) => h('input', { type: 'number', id, value: a[k], step, onchange: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) a[k] = v; } });
    const draw = () => {
      const from = this.data(a) || mkt, digits = from.info(a.market).digits, q = this.data(a) && from.quotes.get(a.market), rows = [];
      rows.push(field('Market', h('select', { id: 'alert-market', disabled: a.kind === 'line', onchange: (e) => { a.market = e.target.value; const x = from.quotes.get(a.market); if (a.kind === 'price') a.price = x ? Number(x.price.toFixed(from.info(a.market).digits)) : 0; from.want('form', [a.market]); draw(); } }, MARKET_GROUPS.map((g) => { const ms = allMarkets().filter((m) => m.group === g); return ms.length ? h('optgroup', { label: g }, ms.map((m) => h('option', { value: m.id, selected: m.id === a.market }, `${m.label}, ${m.name}`))) : null; }))));
      if (a.kind !== 'line') rows.push(field('Watch', choose('alert-kind', a.kind, [['price', 'Price'], ['change', 'Move since yesterday'], ['study', 'Study or script']], (v) => { a.kind = v; if (v === 'study' && !a.study) a.study = { ref: 'fvg', values: {} }; if (v === 'study') load(); draw(); })));
      if (a.kind === 'price') rows.push(field('Condition', choose('alert-op', a.op, [['cross', 'Crosses'], ['up', 'Rises to'], ['down', 'Falls to']], (v) => set('op', v))), field('Price', number('alert-price', 'price', 10 ** -digits), q ? `Now ${fmt(q.price, digits)}` : null));
      if (a.kind === 'change') rows.push(field('Direction', choose('alert-op', a.op, [['cross', 'Up or down'], ['up', 'Up'], ['down', 'Down']], (v) => set('op', v))), field('By at least (%)', number('alert-pct', 'pct', 0.1), 'Measured from yesterday\u2019s close, once a day.'));
      if (a.kind === 'line') rows.push(field('Condition', choose('alert-op', a.op, [['cross', 'Touches the line'], ['up', 'Rises through it'], ['down', 'Falls through it']], (v) => set('op', v)), 'The alert follows the line when you move it.'));
      if (a.kind === 'study') {
        const own = scripts();
        rows.push(field('Study', h('select', { id: 'alert-study', onchange: (e) => { a.study = { ref: e.target.value, values: {} }; a.event = null; a.plot = null; events = null; load(); draw(); } }, own.length ? h('optgroup', { label: 'My scripts' }, own.map((s) => h('option', { value: `script:${s.id}`, selected: a.study.ref === `script:${s.id}` }, s.name))) : null, GROUPS.map((g) => h('optgroup', { label: g }, Object.entries(STUDIES).filter(([, s]) => s.group === g).map(([k, s]) => h('option', { value: k, selected: a.study.ref === k }, s.name)))))));
        rows.push(field('Timeframe', choose('alert-tf', a.tf, TFS.map((t) => t.id), (v) => { a.tf = v; a.seen = 0; })));
        if (!events) rows.push(h('p', { class: 'note' }, 'Reading the study')); else if (events.error) rows.push(h('p', { class: 'note' }, events.error)); else if (!events.alerts.length && !events.plots.length) rows.push(h('p', { class: 'note' }, 'This study has nothing to alert on. Pick another one.'));
        else {
          rows.push(field('When', h('select', { id: 'alert-event', onchange: (e) => { const v = e.target.value; if (v.startsWith('plot:')) { a.event = null; a.plot = v.slice(5); a.plotName = events.plots.find((x) => x[0] === a.plot)?.[1]; } else { a.event = v; a.plot = null; } draw(); } }, events.alerts.map((n) => h('option', { value: n, selected: a.event === n }, n)), events.plots.length ? h('optgroup', { label: 'Compare a line with a number' }, events.plots.map(([k, n]) => h('option', { value: `plot:${k}`, selected: !a.event && a.plot === k }, n))) : null)));
          if (!a.event) rows.push(field('Condition', choose('alert-op', a.op, [['cross', 'Crosses'], ['up', 'Rises to'], ['down', 'Falls to']], (v) => set('op', v))), field('Value', number('alert-value', 'value', 'any')));
        }
      }
      rows.push(field('Repeat', choose('alert-repeat', a.repeat, [['once', 'Once, then switch off'], ['every', 'Every time']], (v) => { a.repeat = v; })), field('Note', h('input', { type: 'text', id: 'alert-note', value: a.note, maxLength: 140, placeholder: 'Shown when it goes off', oninput: (e) => { a.note = e.target.value; } })));
      rows.push(h('p', { class: 'note', style: { paddingTop: '10px' } }, a.kind === 'study' ? `Checked each time a ${a.tf} bar closes. ` : '', this.careNote(a.pc), this.lateNote(a), this.stillNote(from)));
      const at = document.activeElement?.id;
      box.replaceChildren(...rows);
      if (at) box.querySelector(`#${CSS.escape(at)}`)?.focus();
    };
    if (a.kind === 'study') load();
    const from = this.data(a) || mkt;
    from.want('form', [a.market]);
    draw();
    const d = dialog({
      title: old ? 'Edit alert' : 'New alert', width: 480, body: box, onClose: () => from.want('form', []),
      actions: [old ? { label: 'Delete', action: () => { this.remove(a.id); } } : { label: 'Cancel' }, {
        label: old ? 'Save' : 'Set alert', main: true, action: () => {
          document.activeElement?.blur?.();
          if (a.kind === 'study' && !a.event && (!a.plot || !Number.isFinite(a.value))) { toast('Choose an event, or a line and a number to compare it with.'); return false; }
          if (a.kind === 'price' && !(Number.isFinite(a.price) && a.price !== 0)) { toast('Enter a price.'); return false; }
          const q = from.quotes.get(a.market);
          a.active = true; a.problem = undefined; a.src = from.feed.id; a.side = a.kind === 'price' && q ? Math.sign(q.price - a.price) : null; a.seen = a.kind === 'study' ? Math.floor(now()) - tfSec(a.tf) * 2 : now();
          this.reset(a.id); this.ringReady();
          const done = () => { if (!old) toast(this.title(a), { title: 'Alert set' }); if (!a.pc) this.app.awayCheck?.(); };
          if (a.pc) { this.save(a).then((ok) => { if (ok) { d.close(); done(); } }); return false; }
          this.save(a); done();
          if (platform.inApp) platform.request(['notifications', 'menu-bar']).then(() => this.app.trayUpdate(true));
          return true;
        },
      }],
    });
  }
  ringReady() { try { this.audio = this.audio || new AudioContext(); if (this.audio.state === 'suspended') this.audio.resume(); } catch { /* no sound device */ } }

  stillNote(m) { return m.feed.live || m.feed.id === 'wait' ? '' : m.from === 'saved' ? ' The prices here are saved and do not move, so alerts will only go off once live prices are on.' : ' Prices are made up right now.'; }

  // ---------- panel ----------
  panel(body) {
    const draw = () => {
      const list = this.list, link = this.app.link, theirs = this.pcList, log = [...this.log, ...(link?.log || []).filter((x) => x.at > (this.app.prefs.logFrom || 0))].sort((a, b) => b.at - a.at);
      const row = (a) => h('div', { class: `item ${a.active ? '' : 'off'}`, data: { id: a.id } },
        h('input', { type: 'checkbox', id: `on-${a.id}`, checked: a.active, 'aria-label': `Switch ${this.title(a)}`, onchange: (e) => { this.reset(a.id); const m = this.data(a), q = m?.quotes.get(a.market); this.save({ ...a, active: e.target.checked, problem: undefined, seen: now(), src: m?.feed.id, side: a.kind === 'price' && q ? Math.sign(q.price - a.price) : null }); } }),
        h('div', null, h('b', null, this.title(a)), h('div', { class: 'sub' }, this.detail(a)), a.note ? h('div', { class: 'sub' }, a.note) : null),
        h('span', { class: 'acts' }, h('button', { type: 'button', class: 'icon', title: 'More', 'aria-label': 'More', onclick: (e) => menu(e.currentTarget, [{ label: 'Show on chart', icon: 'candles', action: () => this.app.show(a.market, a.tf) }, { label: 'Edit', icon: 'edit', action: () => this.edit(a.id) }, '-', { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove(a.id) }]) }, icon('dots'))));
      body.replaceChildren(
        h('div', { class: 'psec' }, h('button', { type: 'button', class: 'btn main', onclick: () => this.create() }, icon('plus'), 'New alert')),
        ...(list.length || theirs.length ? [] : [h('p', { class: 'empty' }, h('b', null, 'No alerts yet'), touch ? 'Tap the chart, then the plus beside the price, to set one there. The button above also watches a study, a script or a daily move.' : 'Right-click a price on the chart to set one there, or use the button above to watch a study, a script or a daily move.')]),
        ...(link && list.length ? [h('h3', { class: 'pgroup' }, 'On this phone, Yahoo prices')] : []), ...list.map(row),
        list.length || !link ? h('div', { class: 'psec', style: { paddingTop: '14px' } }, h('p', { class: 'note' }, this.careNote(false), list.some((a) => a.active) ? this.lateNote(list.filter((a) => a.active).sort((a, b) => (this.m.lag(b.market) || 0) - (this.m.lag(a.market) || 0))[0]) : '', this.stillNote(this.m)), this.app.awayNote?.() || '') : '',
        ...(theirs.length ? [h('h3', { class: 'pgroup' }, `On ${link.pc.name}${link.feed ? `, ${link.feed.name} prices` : ''}`), ...theirs.map(row)] : []),
        link && (theirs.length || mkt.feed.id === 'pc') ? h('div', { class: 'psec', style: { paddingTop: '14px' } }, h('p', { class: 'note' }, theirs.length ? this.careNote(true) : 'Alerts you set while the charts show your PC\u2019s prices are watched by the PC.'), this.app.pushNote?.() || '') : '',
        log.length ? h('div', { class: 'psec' }, h('div', { style: { display: 'flex', alignItems: 'center' } }, h('h3', { style: { flex: 1, fontSize: '16px' } }, 'Went off'), h('button', { type: 'button', class: 'btn quiet', onclick: () => { store.set('alertlog', { items: [] }); if (link) this.app.setPref('logFrom', now()); this.emit('change'); } }, 'Clear'))) : '',
        ...log.slice(0, 60).map((x) => { const d = new Date(x.at * 1000); return h('div', { class: 'item' }, icon('bell'), h('div', null, h('b', null, x.text), h('div', { class: 'sub' }, `${d.getDate()} ${MONTHS[d.getMonth()]}, ${two(d.getHours())}:${two(d.getMinutes())}${x.note ? `. ${x.note}` : ''}`)), h('button', { type: 'button', class: 'icon', title: 'Show chart', 'aria-label': 'Show chart', onclick: () => this.app.show(x.market, x.tf) }, icon('candles'))); }),
      );
    };
    draw();
    const subs = [this.on('change', draw), mkt.on('clock', () => { if (!body.isConnected || body.querySelector(':focus-visible')) return; for (const a of [...this.list, ...this.pcList]) { const el = body.querySelector(`[data-id="${CSS.escape(a.id)}"] .sub`); if (el) el.textContent = this.detail(a); } })];
    return () => subs.forEach((f) => f());
  }
}
