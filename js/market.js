// One place that talks to the price feed. Charts, strips, alerts and the screener
// all share the same series, so a market is only downloaded once.
import { Emitter, now, tfSec, everySecond, pool } from './util.js';
import { emptyBars, merge, overlay, prepend, push, aggregate, sourceTf, lastOf } from './bars.js';
import { market as find } from './catalog.js';
import { savedFeed } from './feed/saved.js';
import { platform } from './platform.js';

// Stands in until the first real source is known.
const waitFeed = () => { const never = () => new Promise(() => {}); return { id: 'wait', name: 'Connecting', live: false, seconds: false, pollBars: () => Infinity, pollQuotes: Infinity, info: (m) => ({ roll: m.roll, digits: m.digits, detail: '', volume: true }), history: never, older: never, latest: never, quotes: never }; };

export class Market extends Emitter {
  constructor(feed) {
    super();
    this.feed = feed;
    // Quiet: the phone app is closed. Nothing runs but the checks the alerts need.
    this.quiet = false; this.later = new Set(); this.eager = false;
    this.series = new Map();
    this.quotes = new Map();
    this.wanted = new Map();
    this.run = pool(4);
    this.hold = 0; this.backoff = 0; this.error = null; this.okAt = 0;
    this.quotesAt = 0; this.quotesBusy = false;
    everySecond(() => this.tick());
  }

  setFeed(feed) {
    this.feed = feed; this.run = pool(4);
    feed.again = () => { if (this.feed === feed) this.quotesAt = 0; };
    this.hold = 0; this.backoff = 0; this.error = null; this.okAt = 0; this.quotesAt = 0; this.quotesBusy = false;
    this.quotes.clear();
    const old = [...this.series.values()];
    this.series.clear();
    this.emit('source');
    for (const [who, ids] of [...this.wanted]) this.want(who, ids);
    for (const s of old) for (const w of s.watchers) if (!w.off) this.attach(w);
    this.emit('status');
  }

  // The kind of source behind the prices, also when they come by way of the PC.
  get from() { return this.feed.source || this.feed.id; }

  info(id) {
    const m = find(id);
    return { ...m, ...this.feed.info(m) };
  }

  entry(id, tf) {
    const base = sourceTf(tf), key = `${id}|${base}`;
    let s = this.series.get(key);
    if (!s) {
      s = { key, id, base, m: find(id), bars: emptyBars(), state: 'new', promise: null, polledAt: 0, goodAt: 0, failedAt: 0, busy: false, ended: false, olderBusy: false, watchers: new Set(), usedAt: 0 };
      this.series.set(key, s);
      if (this.series.size > 140) this.trim();
    }
    s.usedAt = now();
    return s;
  }
  trim() {
    const idle = [...this.series.values()].filter((s) => !s.watchers.size && !s.busy && s.state !== 'loading').sort((a, b) => a.usedAt - b.usedAt);
    for (const s of idle.slice(0, 40)) this.series.delete(s.key);
  }

  // Loads a series once; `maxAge` seconds lets the screener reuse what is already here.
  load(id, tf, { maxAge = Infinity, urgent = false } = {}) {
    if (tfSec(tf) < 60 && this.feed.seconds === false) return Promise.reject(Object.assign(new Error('Candles shorter than 1 minute need MetaTrader 5 as the price source.'), { code: 'nodata', use: '1m' }));
    const s = this.entry(id, tf);
    if (s.state === 'ready' && now() - s.polledAt < maxAge) return Promise.resolve(s);
    if (s.promise) return s.promise;
    const feed = this.feed, fresh = s.state !== 'ready';
    if (fresh) s.state = 'loading';
    s.promise = this.run(() => feed.history(s.m, s.base), urgent).then((bars) => {
      if (feed !== this.feed) return s;
      if (!bars.t.length) throw Object.assign(new Error('No bars for this market on this timeframe.'), { code: 'nodata' });
      if (fresh || !s.bars.t.length) s.bars = bars; else overlay(s.bars, bars);
      s.state = 'ready'; s.error = null; s.polledAt = s.goodAt = now();
      this.good();
      this.touch(s);
      return s;
    }).catch((e) => {
      if (feed === this.feed) { s.state = fresh ? 'error' : 'ready'; s.error = e; s.failedAt = now(); this.bad(e); }
      throw e;
    }).finally(() => { s.promise = null; });
    return s.promise;
  }

  view(s, tf) {
    if (sourceTf(tf) === tf) return s.bars;
    s.bars.daily = s.base.startsWith('1D');
    return aggregate(s.bars, tf, this.info(s.id).roll);
  }
  async bars(id, tf, opts) { const s = await this.load(id, tf, opts); return this.view(s, tf); }

  // cb({ type: 'load' | 'update' | 'older' | 'error' | 'loading', bars, added, error })
  watch(id, tf, cb, who = '') {
    const w = { id, tf, cb, who, off: false };
    this.attach(w);
    return () => { w.off = true; w.series?.watchers.delete(w); };
  }
  attach(w) {
    if (this.quiet && w.who !== 'alerts') { this.later.add(w); w.cb({ type: 'loading' }); return; }
    const s = this.entry(w.id, w.tf);
    w.series = s;
    s.watchers.add(w);
    if (s.state !== 'ready') w.cb({ type: 'loading' });
    const feed = this.feed;
    this.load(w.id, w.tf, { urgent: true }).then(
      () => { if (!w.off && feed === this.feed) w.cb({ type: 'load', bars: this.view(s, w.tf) }); },
      (error) => { if (!w.off && feed === this.feed) w.cb({ type: 'error', error }); },
    );
  }
  tell(s, type, added = 0) {
    for (const w of s.watchers) if (!w.off) w.cb({ type, bars: this.view(s, w.tf), added });
  }
  retry(id, tf) {
    this.hold = 0;
    this.again(this.entry(id, tf));
  }
  again(s) {
    if (s.state === 'error') s.state = 'new';
    return this.load(s.id, s.base, { urgent: true }).then(() => this.tell(s, 'load'), (error) => { for (const w of s.watchers) if (!w.off) w.cb({ type: 'error', error }); });
  }

  async older(id, tf) {
    const s = this.entry(id, tf);
    if (s.state !== 'ready' || s.ended || s.olderBusy || !s.bars.t.length) return false;
    const feed = this.feed;
    s.olderBusy = true;
    try {
      const older = await this.run(() => feed.older(s.m, s.base, s.bars.t[0]), true);
      if (feed !== this.feed) return false;
      const n = prepend(s.bars, older);
      if (!n) s.ended = true; else this.tell(s, 'older', n);
      return n > 0;
    } catch (e) {
      s.ended = true;
      if (e.code !== 'nodata') this.bad(e);
      return false;
    } finally { s.olderBusy = false; }
  }

  // ---------- quotes ----------
  want(who, ids) {
    this.wanted.set(who, [...ids]);
    if (this.quiet || ![...ids].some((x) => !this.quotes.has(x))) return;
    // Something new to show: ask right away instead of at the next turn.
    clearTimeout(this.soon);
    this.soon = setTimeout(() => { if (now() >= this.hold && !this.quotesBusy) this.pollQuotes(); else this.quotesAt = 0; }, 40);
  }
  wantedIds() { return [...new Set(this.quiet ? this.wanted.get('alerts') || [] : [...this.wanted.values()].flat())]; }
  setQuote(q) {
    const old = this.quotes.get(q.id);
    const x = { ...old, ...q };
    x.change = Number.isFinite(x.prev) ? x.price - x.prev : NaN;
    x.pct = Number.isFinite(x.prev) && x.prev ? (x.price / x.prev - 1) * 100 : NaN;
    this.quotes.set(q.id, x);
    this.emit('quote', x, old);
  }
  // Between bar requests, a quote moves the last candle or starts the next one.
  nudge(q) {
    if (!q.time) return;
    for (const s of this.series.values()) {
      const sec = tfSec(s.base), b = s.bars, i = lastOf(b);
      if (s.id !== q.id || !s.watchers.size || s.state !== 'ready' || sec >= 86400 || i < 0) continue;
      const k = Math.floor((q.time - b.t[i]) / sec);
      if (k < 0 || k > 3 || (k === 0 && b.c[i] === q.price)) continue;
      if (k === 0) { b.c[i] = q.price; b.h[i] = Math.max(b.h[i], q.price); b.l[i] = Math.min(b.l[i], q.price); } else push(b, b.t[i] + k * sec, q.price, q.price, q.price, q.price, 0);
      this.tell(s, 'update', k ? 1 : 0);
    }
  }
  // A fresh bar is newer than the last quote, so it moves the strip and alerts too.
  touch(s) {
    if (tfSec(s.base) > 3600) return;
    const i = lastOf(s.bars), q = this.quotes.get(s.id);
    if (i < 0 || !q || this.feed.id === 'sample') return;
    const price = s.bars.c[i], time = s.bars.t[i];
    if (price === q.price || (q.time && time + tfSec(s.base) < q.time)) return;
    this.setQuote({ id: s.id, price, high: Math.max(q.high ?? price, price), low: Math.min(q.low ?? price, price) });
  }

  // ---------- polling ----------
  tick() {
    if (this.quiet) return;
    const t = now();
    if (t < this.hold) { this.emit('clock', t); return; }
    const slow = document.visibilityState === 'hidden' && this.feed.live && !this.eager ? 3 : 1;
    for (const s of this.series.values()) {
      if (!s.watchers.size || s.busy) continue;
      if (s.state === 'error' && s.error?.code !== 'nodata' && t - s.failedAt > 10) this.again(s);
      if (s.state === 'ready' && t - s.polledAt >= this.feed.pollBars(s.base, s.m) * slow) this.poll(s);
    }
    if (!this.quotesBusy && t - this.quotesAt >= this.feed.pollQuotes * slow) this.pollQuotes();
    this.emit('clock', t);
  }
  async poll(s) {
    const feed = this.feed;
    s.busy = true; s.polledAt = now();
    try {
      // After a long sleep the last few bars would leave a hole, so the whole run is read again.
      const long = now() - s.goodAt > (feed.reach?.(s.base) ?? Infinity);
      const add = await this.run(() => (long ? feed.history(s.m, s.base) : feed.latest(s.m, s.base)));
      if (feed !== this.feed) return;
      const added = (long ? overlay : merge)(s.bars, add);
      s.goodAt = now();
      this.good();
      this.touch(s);
      this.tell(s, 'update', added);
    } catch (e) { if (feed === this.feed) this.bad(e); } finally { s.busy = false; }
  }
  async pollQuotes() {
    const ids = this.wantedIds(), feed = this.feed;
    this.quotesAt = now();
    if (!ids.length) return;
    this.quotesBusy = true;
    try {
      const list = await this.run(() => feed.quotes(ids.map(find)), true);
      if (feed !== this.feed) return;
      for (const q of list) { this.setQuote(q); if (feed.nudge) this.nudge(q); }
      this.good();
      this.emit('quotes');
    } catch (e) { if (feed === this.feed) this.bad(e); } finally { this.quotesBusy = false; }
  }

  // One round for the alerts alone: their quotes, and bars where a new one is due.
  async pulse() {
    if (now() < this.hold) return;
    const mine = [...this.series.values()].filter((s) => !s.busy && [...s.watchers].some((w) => w.who === 'alerts' && !w.off)), due = (s) => now() >= (s.bars.t.at(-1) ?? 0) + tfSec(s.base);
    await Promise.allSettled([this.quotesBusy ? null : this.pollQuotes(), ...mine.map((s) => (s.state === 'ready' ? due(s) && this.poll(s) : s.promise || this.again(s)))]);
  }
  wake() {
    this.quiet = false; this.hold = 0; this.backoff = 0; this.quotesAt = 0;
    const list = [...this.later]; this.later.clear();
    for (const w of list) if (!w.off) this.attach(w);
  }

  // ---------- status ----------
  good() {
    this.okAt = now(); this.backoff = 0;
    if (this.error) { this.error = null; this.emit('status'); }
  }
  bad(e) {
    if (e.code === 'nodata') return;
    // Requests that fail together count once, and a lost connection is tried again soon.
    if (now() >= this.hold) { this.backoff = e.code === 'busy' ? Math.min(600, Math.max(45, this.backoff * 2)) : Math.min(60, Math.max(5, this.backoff * 2)); this.hold = now() + this.backoff; }
    this.error = e;
    this.emit('status');
  }
  // How old the newest price is: for one market, or the middle one of all that are open.
  lag(id) {
    if (id) { const q = this.quotes.get(id); return q?.time && q.open !== false ? Math.max(0, now() - q.time) : null; }
    const t = now(), ages = this.wantedIds().map((id) => this.quotes.get(id)).filter((q) => q?.time && q.open !== false).map((q) => t - q.time);
    if (!ages.length) return null;
    ages.sort((a, b) => a - b);
    return Math.max(0, ages[Math.floor(ages.length / 2)]);
  }
}
export const mkt = new Market(platform.phone ? waitFeed() : savedFeed());
