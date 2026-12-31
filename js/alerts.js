// Price, change, study and trendline alerts. They run inside the app, so they work
// while Assay is open (it can be minimised) and catch up on price levels at start.
import { Emitter, h, uid, now, fmt, fmtPct, span, TFS, tfSec, MONTHS, two, copy } from './util.js';
import { mkt } from './market.js';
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
    mkt.on('quote', (q) => this.onQuote(q));
    mkt.on('source', () => this.run.forEach((r) => { r.high = r.low = undefined; }));
  }
  get list() { return store.all('alert-').sort((a, b) => b.created - a.created); }
  get(id) { return store.get(`alert-${id}`); }
  get log() { return store.get('alertlog', { items: [] }).items; }
  start() { this.refresh(); }
  save(a) { store.set(`alert-${a.id}`, a); this.refresh(); }
  remove(id) { store.del(`alert-${id}`); this.refresh(); }

  // Keeps quotes and bar series coming for whatever the active alerts need.
  refresh() {
    const live = this.list.filter((a) => a.active), keep = new Set(live.map((a) => a.id));
    for (const [id, r] of this.run) if (!keep.has(id)) { r.off?.(); this.run.delete(id); }
    mkt.want('alerts', live.map((a) => a.market));
    for (const a of live) {
      const need = a.kind === 'study' || a.kind === 'line' ? `${a.market}|${a.tf}` : '', r = this.run.get(a.id) || {};
      if (r.need !== need) { r.off?.(); r.off = null; r.need = need; r.bars = null; if (need) r.off = mkt.watch(a.market, a.tf, (e) => { if (e.bars) { r.bars = e.bars; if (a.kind === 'study') this.onBars(a.id, e.bars); } }); }
      this.run.set(a.id, r);
    }
    this.emit('change');
  }

  // ---------- watching ----------
  onQuote(q) {
    for (const a of this.list) {
      if (!a.active || a.market !== q.id || a.kind === 'study') continue;
      const r = this.run.get(a.id);
      if (!r) continue;
      if (a.kind === 'change') { this.checkChange(a, q); continue; }
      const level = this.levelOf(a, r);
      if (!Number.isFinite(level)) continue;
      const s = Math.sign(q.price - level), start = r.side === undefined;
      let side = r.side ?? a.side, hit = 0;
      if (side === undefined || side === null || side === 0) { side = s; } else {
        if (s !== side) hit = side < 0 ? 1 : -1;
        // A spike between two looks still shows in the day's high or low.
        else if (side < 0 && r.high !== undefined && r.high < level && q.high >= level) hit = 1;
        else if (side > 0 && r.low !== undefined && r.low > level && q.low <= level) hit = -1;
      }
      r.high = q.high; r.low = q.low;
      if (hit) side = s || hit;
      if (side !== r.side || side !== a.side) { r.side = side; if (a.side !== side) store.set(`alert-${a.id}`, { ...this.get(a.id), side }); }
      if (hit && (a.op === 'cross' || (a.op === 'up' && hit > 0) || (a.op === 'down' && hit < 0))) {
        const away = start && q.time && now() - (a.seen || a.created) > 120;
        this.fire(a, `${find(a.market).label} ${hit > 0 ? 'rose' : 'fell'} to ${fmt(level, mkt.info(a.market).digits)}${away ? ' while Assay was closed' : ''}`, q.price);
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
      const info = mkt.info(a.market), out = await compute(a.study.ref, pack(bars, info.roll, tfSec(a.tf)), a.study.values || {}, { tf: tfSec(a.tf), market: { id: info.id, name: info.name, kind: info.kind, digits: info.digits, open: info.open } });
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
    const again = a.repeat === 'every', x = { ...a, fired: now(), active: again, seen: a.seen || now(), problem: undefined };
    store.set(`alert-${a.id}`, x);
    store.set('alertlog', { items: [{ at: now(), text, note: a.note || '', market: a.market, tf: a.tf || null, price }, ...this.log].slice(0, 200) });
    toast(a.note || 'Alert', { title: text, kind: 'alert', label: 'Show chart', ms: 20000, action: () => this.app.show(a.market, a.tf) });
    if (this.app.prefs.sound !== false) this.ring();
    platform.notify(a.note ? `${text}\n${a.note}` : text);
    this.unread = (this.unread || 0) + 1;
    this.refresh();
    this.emit('fired', x, text);
  }
  ring() {
    try {
      const c = this.audio || (this.audio = new AudioContext()), t = c.currentTime + 0.02;
      if (c.state === 'suspended') c.resume();
      [[880, 0], [1318, 0.16], [880, 0.5], [1318, 0.66]].forEach(([f, d]) => { const o = c.createOscillator(), g = c.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.28, t + d + 0.015); g.gain.exponentialRampToValueAtTime(0.0008, t + d + 0.42); o.connect(g).connect(c.destination); o.start(t + d); o.stop(t + d + 0.45); });
    } catch { /* no sound device */ }
  }

  // ---------- words ----------
  title(a) {
    const m = find(a.market).label, d = mkt.info(a.market).digits;
    if (a.kind === 'price') return `${m} ${OPS[a.op]} ${fmt(a.price, d)}`;
    if (a.kind === 'change') return `${m} moves ${a.op === 'up' ? 'up' : a.op === 'down' ? 'down' : 'up or down'} ${fmt(a.pct, 1)}% in a day`;
    if (a.kind === 'line') return `${m} ${a.op === 'cross' ? 'touches' : OPS[a.op].replace(' to', ' through')} a line`;
    return `${m} ${a.tf}, ${a.event || `${a.plotName || a.plot} ${OPS[a.op]} ${fmt(a.value, 2)}`}`;
  }
  detail(a) {
    if (a.problem) return a.problem;
    if (!a.active) return a.fired ? `Went off ${span(now() - a.fired)} ago` : 'Switched off';
    const q = mkt.quotes.get(a.market), d = mkt.info(a.market).digits;
    if (a.kind === 'price' || a.kind === 'line') { const L = this.levelOf(a, this.run.get(a.id) || {}); return q && Number.isFinite(L) ? `Now ${fmt(q.price, d)}, ${fmt(Math.abs(L - q.price), d)} away (${fmt(Math.abs(L / q.price - 1) * 100, 2)}%)` : 'Waiting for prices'; }
    if (a.kind === 'change') return q ? `Now ${fmtPct(q.pct)} today` : 'Waiting for prices';
    return `${studyInfo(a.study.ref).name}, checked when each ${a.tf} bar closes`;
  }
  levels(market) { return this.list.filter((a) => a.kind === 'price' && a.market === market && a.active).map((a) => ({ id: a.id, price: a.price, active: a.active })); }
  move(id, price) { const a = this.get(id); if (!a) return; this.reset(id); this.save({ ...a, price, side: null, active: true }); }
  reset(id) { const r = this.run.get(id); if (r) { r.side = undefined; r.seen = 0; r.high = r.low = undefined; } }

  quick(market, price) {
    const q = mkt.quotes.get(market), a = { id: uid(), market, kind: 'price', op: 'cross', price, repeat: 'once', note: '', active: true, created: now(), seen: now(), side: q ? Math.sign(q.price - price) : null };
    this.save(a);
    toast(this.title(a), { title: 'Alert set', action: () => this.edit(a.id), label: 'Edit' });
    return a;
  }

  // ---------- dialog ----------
  edit(id) { const a = this.get(id); if (a) this.form(copy(a), true); }
  create(p = {}) {
    const cell = this.app.active, market = p.market || cell.state.market, q = mkt.quotes.get(market);
    const a = { id: uid(), market, kind: p.kind || 'price', op: 'cross', price: p.price ?? (q ? Number(q.price.toFixed(mkt.info(market).digits)) : 0), pct: 1, tf: p.tf || cell.state.tf, repeat: 'once', note: '', active: true, created: now(), seen: now() };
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
      const digits = mkt.info(a.market).digits, q = mkt.quotes.get(a.market), rows = [];
      rows.push(field('Market', h('select', { id: 'alert-market', disabled: a.kind === 'line', onchange: (e) => { a.market = e.target.value; const x = mkt.quotes.get(a.market); if (a.kind === 'price') a.price = x ? Number(x.price.toFixed(mkt.info(a.market).digits)) : 0; mkt.want('form', [a.market]); draw(); } }, MARKET_GROUPS.map((g) => { const ms = allMarkets().filter((m) => m.group === g); return ms.length ? h('optgroup', { label: g }, ms.map((m) => h('option', { value: m.id, selected: m.id === a.market }, `${m.label}, ${m.name}`))) : null; }))));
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
      const late = mkt.lag(a.market);
      rows.push(h('p', { class: 'note', style: { paddingTop: '10px' } }, a.kind === 'study' ? `Checked each time a ${a.tf} bar closes. ` : '', 'Alerts work while Assay is open; minimised is fine.', mkt.feed.live && late > 240 ? ` Prices on this feed run about ${span(late)} late, so alerts do too.` : '', !mkt.feed.live ? (mkt.feed.id === 'saved' ? ' The prices here are saved and do not move, so alerts will only go off once live prices are on.' : ' Prices are made up right now.') : ''));
      const at = document.activeElement?.id;
      box.replaceChildren(...rows);
      if (at) box.querySelector(`#${CSS.escape(at)}`)?.focus();
    };
    if (a.kind === 'study') load();
    mkt.want('form', [a.market]);
    draw();
    dialog({
      title: old ? 'Edit alert' : 'New alert', width: 480, body: box, onClose: () => mkt.want('form', []),
      actions: [old ? { label: 'Delete', action: () => { this.remove(a.id); } } : { label: 'Cancel' }, {
        label: old ? 'Save' : 'Set alert', main: true, action: () => {
          document.activeElement?.blur?.();
          if (a.kind === 'study' && !a.event && (!a.plot || !Number.isFinite(a.value))) { toast('Choose an event, or a line and a number to compare it with.'); return false; }
          if (a.kind === 'price' && !(Number.isFinite(a.price) && a.price !== 0)) { toast('Enter a price.'); return false; }
          const q = mkt.quotes.get(a.market);
          a.active = true; a.problem = undefined; a.side = a.kind === 'price' && q ? Math.sign(q.price - a.price) : null; a.seen = a.kind === 'study' ? Math.floor(now()) - tfSec(a.tf) * 2 : now();
          this.reset(a.id); this.save(a);
          if (platform.inApp) platform.request(['notifications', 'menu-bar']).then(() => this.app.trayUpdate(true));
          this.ringReady();
          if (!old) toast(this.title(a), { title: 'Alert set' });
          return true;
        },
      }],
    });
  }
  ringReady() { try { this.audio = this.audio || new AudioContext(); if (this.audio.state === 'suspended') this.audio.resume(); } catch { /* no sound device */ } }

  // ---------- panel ----------
  panel(body) {
    const draw = () => {
      const list = this.list, log = this.log, late = Math.max(0, ...list.filter((a) => a.active).map((a) => mkt.lag(a.market) || 0));
      const row = (a) => h('div', { class: `item ${a.active ? '' : 'off'}`, data: { id: a.id } },
        h('input', { type: 'checkbox', id: `on-${a.id}`, checked: a.active, 'aria-label': `Switch ${this.title(a)}`, onchange: (e) => { this.reset(a.id); const q = mkt.quotes.get(a.market); this.save({ ...a, active: e.target.checked, problem: undefined, seen: now(), side: a.kind === 'price' && q ? Math.sign(q.price - a.price) : null }); } }),
        h('div', null, h('b', null, this.title(a)), h('div', { class: 'sub' }, this.detail(a)), a.note ? h('div', { class: 'sub' }, a.note) : null),
        h('span', { class: 'acts' }, h('button', { type: 'button', class: 'icon', title: 'More', 'aria-label': 'More', onclick: (e) => menu(e.currentTarget, [{ label: 'Show on chart', icon: 'candles', action: () => this.app.show(a.market, a.tf) }, { label: 'Edit', icon: 'edit', action: () => this.edit(a.id) }, '-', { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove(a.id) }]) }, icon('dots'))));
      body.replaceChildren(
        h('div', { class: 'psec' }, h('button', { type: 'button', class: 'btn main', onclick: () => this.create() }, icon('plus'), 'New alert')),
        ...(list.length ? list.map(row) : [h('p', { class: 'empty' }, h('b', null, 'No alerts yet'), 'Right-click a price on the chart to set one there, or use the button above to watch a study, a script or a daily move.')]),
        h('div', { class: 'psec', style: { paddingTop: '14px' } }, h('p', { class: 'note' }, `Alerts work while Assay is open; minimised is fine.${mkt.feed.live && late > 240 ? ` Prices on this feed run about ${span(late)} late, so alerts do too.` : ''}${mkt.feed.id === 'saved' ? ' The prices here are saved and do not move, so alerts will only go off once live prices are on.' : ''}`)),
        log.length ? h('div', { class: 'psec' }, h('div', { style: { display: 'flex', alignItems: 'center' } }, h('h3', { style: { flex: 1, fontSize: '16px' } }, 'Went off'), h('button', { type: 'button', class: 'btn quiet', onclick: () => { store.set('alertlog', { items: [] }); this.emit('change'); } }, 'Clear'))) : '',
        ...log.slice(0, 60).map((x) => { const d = new Date(x.at * 1000); return h('div', { class: 'item' }, icon('bell'), h('div', null, h('b', null, x.text), h('div', { class: 'sub' }, `${d.getDate()} ${MONTHS[d.getMonth()]}, ${two(d.getHours())}:${two(d.getMinutes())}${x.note ? `. ${x.note}` : ''}`)), h('button', { type: 'button', class: 'icon', title: 'Show chart', 'aria-label': 'Show chart', onclick: () => this.app.show(x.market, x.tf) }, icon('candles'))); }),
      );
    };
    draw();
    const subs = [this.on('change', draw), mkt.on('clock', () => { if (!body.isConnected || body.querySelector(':focus-visible')) return; for (const a of this.list) { const el = body.querySelector(`[data-id="${CSS.escape(a.id)}"] .sub`); if (el) el.textContent = this.detail(a); } })];
    return () => subs.forEach((f) => f());
  }
}
