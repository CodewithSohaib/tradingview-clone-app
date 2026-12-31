// The PC's side of the phone link. A small Python program listens on the home network and
// hands each signed question to this page, which answers from the prices it already has.
// It also sends alerts to the phone through ntfy.sh, a free notification service.
import { Emitter, now, ascii, readTf } from './util.js';
import { KEYS, lastOf } from './bars.js';
import { mkt } from './market.js';
import { addMarket, allMarkets, market as find } from './catalog.js';
import { store } from './store.js';
import { platform } from './platform.js';
import { runPython } from './feed/python.js';
import { FeedError } from './feed/yahoo.js';
import { PORT, SHARED, keyOf, letters } from './link.js';
import { DOOR } from './door.js';

const SAY = { port: 'Another program is using the ports Assay needs (4180 to 4187).' };
const KINDS = ['price', 'change', 'study', 'line'], OPS = ['cross', 'up', 'down'], NTFY = 'https://ntfy.sh/';

export class PhoneHost extends Emitter {
  constructor(app) {
    super();
    this.app = app; this.state = 'off'; this.error = null; this.where = null; this.phones = new Map(); this.follows = new Map(); this.gen = 1;
    // The code and the alert address belong to this computer and are never synced anywhere.
    try { this.own = JSON.parse(localStorage.getItem('assay:phone')) || {}; } catch { this.own = {}; }
    mkt.on('source', () => { this.gen++; this.follows.clear(); });
    mkt.on('clock', () => this.tidy());
  }
  keep(patch) { this.own = { ...this.own, ...patch }; try { localStorage.setItem('assay:phone', JSON.stringify(this.own)); } catch { /* storage is off */ } this.emit('change'); }
  set(state, error = null) { this.state = state; this.error = error; this.emit('change'); }

  async start() {
    if (this.state === 'on' || this.state === 'starting') return;
    this.keep({ on: true, code: this.own.code || letters(8) }); this.set('starting');
    try {
      const key = await keyOf(this.own.code), p = await runPython((cmd, args) => platform.desktop.childProcess.spawn(cmd, args), DOOR, {
        first: { key, port: PORT, again: this.own.port || null }, say: SAY, stopped: 'The link for the phone stopped.', line: (m) => this.heard(m),
        closed: (e) => { this.proc = null; this.set('off', e); if (this.own.on) setTimeout(() => this.own.on && this.start().catch(() => {}), 15000); },
      });
      if (!this.own.on) { p.stop(); return; }
      this.proc = p; this.where = p.hello; this.keep({ port: p.hello.port }); this.set('on');
    } catch (e) { this.set('off', e); throw e; }
  }
  stop() { this.keep({ on: false }); this.proc?.stop(); this.proc = null; this.phones.clear(); this.follows.clear(); mkt.want('phone', []); mkt.eager = false; this.set('off'); }
  async newCode() { this.proc?.stop(); this.proc = null; this.phones.clear(); this.keep({ code: letters(8) }); this.state = 'off'; await this.start(); }
  look() { this.proc?.write({ id: -1, where: true }).catch(() => {}); }

  async heard(m) {
    if (m.where) { this.where = m.where; this.emit('change'); return; }
    let a;
    try {
      const q = JSON.parse(m.q), was = this.phones.get(m.from);
      this.phones.set(m.from, { at: now(), model: q.model || was?.model || '' });
      mkt.eager = true;
      if (!was || q.do === 'hi') this.emit('change');
      if (!Object.hasOwn(this.jobs, q.do)) throw new FeedError('nodata', 'This phone app is newer than Assay on the PC. Reload Assay there.');
      a = { ok: await this.jobs[q.do](q) };
    } catch (e) { a = { error: e.message || 'That did not work.', code: e.code || 'nodata', use: e.use }; }
    this.proc?.write(ascii({ id: m.id, a: ascii(a) })).catch(() => {});
  }
  // Forgets what a phone was looking at once it has gone quiet.
  tidy() {
    const t = now();
    for (const [k, f] of this.follows) if (t - f.at > 40) { f.off(); this.follows.delete(k); }
    if (mkt.eager && ![...this.phones.values()].some((p) => t - p.at < 40)) { mkt.eager = false; mkt.want('phone', []); this.emit('change'); }
  }
  get phone() { return [...this.phones.values()].sort((a, b) => b.at - a.at)[0] || null; }

  known(m) { return typeof m === 'string' ? find(m) : addMarket({ ...m, custom: true }); }
  // Keeps a market's bars coming while a phone shows them, like one more chart on this desk.
  follow(id, tf) {
    const k = `${id}|${tf}`;
    let f = this.follows.get(k);
    if (!f) { f = { off: mkt.watch(id, tf, () => {}, 'phone') }; this.follows.set(k, f); }
    f.at = now();
    return mkt.load(id, tf);
  }
  feedInfo() { const f = mkt.feed; return { id: f.id, name: f.name, live: Boolean(f.live), seconds: f.seconds !== false, savedAt: f.savedAt, gen: this.gen }; }
  pushInfo() { return this.own.push && this.own.topic ? { topic: this.own.topic } : null; }

  jobs = {
    hi: () => ({ v: 1, name: this.where?.name, feed: this.feedInfo(), push: this.pushInfo(), infos: Object.fromEntries(allMarkets().map((m) => { const { digits, detail, roll, volume } = mkt.info(m.id); return [m.id, { digits, detail, roll, volume }]; })) }),
    quotes: async ({ list }) => {
      const ids = list.slice(0, 200).map((m) => this.known(m).id);
      mkt.want('phone', ids);
      if (ids.some((id) => !mkt.quotes.has(id)) && !mkt.quotesBusy) await mkt.pollQuotes();
      if (mkt.error && !ids.some((id) => mkt.quotes.has(id))) throw mkt.error;
      return ids.map((id) => mkt.quotes.get(id)).filter(Boolean);
    },
    bars: async ({ m, tf, since, before }) => {
      const x = this.known(m);
      if (before) return mkt.feed.older(x, tf, before);
      const b = (await this.follow(x.id, tf)).bars;
      let i = 0;
      if (since) { i = lastOf(b); while (i > 0 && b.t[i - 1] >= since) i--; }
      return Object.fromEntries(KEYS.map((k) => [k, i ? b[k].slice(i) : b[k]]));
    },
    search: ({ text }) => mkt.feed.search?.(String(text)) || [],
    news: async ({ have }) => {
      await platform.saved;
      const docs = [], ids = [];
      for (const [id, d] of store.docs) { if (!SHARED(id) || d.data === null) continue; ids.push(id); if (!(have?.[id] >= d.at)) docs.push({ id, at: d.at, json: JSON.stringify(d.data) }); }
      return { ids, docs, alerts: this.app.alerts.list, log: this.app.alerts.log.slice(0, 40), push: this.pushInfo(), feed: this.feedInfo() };
    },
    put: async ({ docs }) => { await platform.saved; store.take(docs.filter((d) => SHARED(d.id)).map((d) => ({ id: d.id, at: Number(d.at), data: d.json === null ? null : JSON.parse(d.json) }))); return true; },
    alertSave: ({ a }) => {
      const s = (v, n) => (v === undefined || v === null ? v : String(v).slice(0, n)), n = (v) => (Number.isFinite(v) ? v : undefined);
      const x = { id: s(a.id, 40), market: this.known(a.market).id, kind: a.kind, op: a.op, price: n(a.price), pct: n(a.pct), tf: readTf(a.tf || '') || (['study', 'line'].includes(a.kind) ? '15m' : undefined), value: n(a.value), event: s(a.event, 200), plot: s(a.plot, 80), plotName: s(a.plotName, 80), drawing: s(a.drawing, 40), repeat: a.repeat === 'every' ? 'every' : 'once', note: s(a.note || '', 140), active: a.active !== false, created: n(a.created) || now(), fired: n(a.fired) };
      if (!x.id || !KINDS.includes(x.kind) || !OPS.includes(x.op) || (x.kind === 'price' && !x.price)) throw new FeedError('nodata', 'The PC could not read this alert.');
      if (x.kind === 'study') x.study = { ref: s(a.study.ref, 80), values: a.study.values || {} };
      this.app.alerts.place(x);
      return true;
    },
    alertDrop: ({ id }) => { this.app.alerts.remove(String(id)); return true; },
    push: async ({ on, test }) => { if (on !== undefined) this.setPush(on); if (test && !await this.send({ title: 'Assay can reach this phone', text: 'Alerts from your PC arrive like this one.' })) throw new FeedError('offline', 'The PC could not reach ntfy.sh.'); return this.pushInfo(); },
  };

  // ---------- alerts for a phone that is away or asleep ----------
  setPush(on) { this.keep({ push: Boolean(on), topic: this.own.topic || `assay-${letters(14).toLowerCase()}` }); }
  // Resolves whether ntfy took it. Three tries: the line may just have dropped.
  async send({ title, text, market, tf }) {
    const x = { topic: this.own.topic, title, message: text || 'Price alert', priority: 4, click: `assay://show?${new URLSearchParams({ ...(market ? { m: market } : {}), ...(tf ? { tf } : {}) })}` };
    for (const pause of [0, 4000, 20000]) { if (pause) await new Promise((r) => setTimeout(r, pause)); if (await platform.post(NTFY, x) === 200) return true; }
    return false;
  }
  async alerted(x) { if (this.pushInfo() && !await this.send(x)) this.emit('unsent', x); }
}
