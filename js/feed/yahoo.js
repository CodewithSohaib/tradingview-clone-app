// Yahoo Finance's public chart data. Unofficial and free: prices can be late and
// the service can change or refuse requests. `get(urls)` does the downloading and
// resolves [{ status, text }], because a web page may not call Yahoo directly.
import { emptyBars, push, tradingDay, aggregate, slice, merge } from '../bars.js';
import { onSchedule } from '../catalog.js';
import { now, tfSec, tfName } from '../util.js';

const HOST = 'https://query1.finance.yahoo.com', DAY = 86400;
const IV = { '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '60m', '1D': '1d', '1Dx': '1d' };
// First load and the furthest back Yahoo goes, in days.
const FIRST = { '1m': 7.9, '5m': 25, '15m': 58, '30m': 58, '1h': 240, '1D': 3650, '1Dx': 36500 };
const LIMIT = { '1m': 28, '5m': 58, '15m': 58, '30m': 58, '1h': 725, '1D': 36500, '1Dx': 36500 };
const COARSER = { '1m': '5m', '5m': '15m', '15m': '30m', '30m': '1h', '1h': '1D' };
// For futures Yahoo answers requests of a week or less with nothing, so ask for a bit more.
const WEEK = 7.15 * DAY;
const STEP = { '1m': 7, '5m': 33, '1h': 485, '1D': 36500 };

export class FeedError extends Error {
  constructor(code, message, more) { super(message); this.code = code; Object.assign(this, more); }
}
export function readJson({ status, text }) {
  if (status === 429) throw new FeedError('busy', 'Yahoo is limiting requests. Trying again shortly.');
  let json;
  try { json = JSON.parse(text); } catch { throw new FeedError(status ? 'bad' : 'offline', status ? `Yahoo answered with an error (${status}).` : 'No connection to Yahoo.'); }
  return json;
}

// Yahoo's last row is often a snapshot between bars; it belongs to the bar it falls in.
export function parseChart(json, tf, roll) {
  const res = json?.chart?.result?.[0];
  if (!res) throw new FeedError('nodata', json?.chart?.error?.description || 'Yahoo has no data for this market.');
  const q = res.indicators?.quote?.[0] || {}, ts = res.timestamp || [], out = emptyBars(), sec = tfSec(tf), daily = sec >= DAY;
  const nonstop = roll.hour !== 24;
  for (let i = 0; i < ts.length; i++) {
    const c = q.close?.[i];
    if (c === null || c === undefined || !Number.isFinite(c)) continue;
    // Yahoo sends 0 for numbers it does not have yet.
    const val = (x) => (Number.isFinite(x) && x !== 0 ? x : c), o = val(q.open?.[i]), h = Math.max(val(q.high?.[i]), o, c), l = Math.min(val(q.low?.[i]), o, c), v = q.volume?.[i] || 0, j = out.t.length - 1;
    let t = ts[i];
    if (daily || nonstop) {
      const day = tradingDay(t, roll), wd = (((day + 4) % 7) + 7) % 7;
      if (nonstop && (wd === 6 || wd === 0)) continue;      // a stray row after Friday's close
      if (daily) t = day * DAY;
    }
    if (!daily && j >= 0) { const gap = t - out.t[j]; if (gap % sec) t = out.t[j] + Math.floor(gap / sec) * sec; }
    if (j >= 0 && t <= out.t[j]) {
      if (h > out.h[j]) out.h[j] = h;
      if (l < out.l[j]) out.l[j] = l;
      out.c[j] = c; if (v > out.v[j]) out.v[j] = v;
    } else push(out, t, o, h, l, c, v);
  }
  out.daily = daily;
  return { bars: out, meta: res.meta || {} };
}

export function parseSpark(json, list) {
  const rows = json?.spark?.result || (json && typeof json === 'object' && !json.spark ? Object.entries(json).map(([symbol, x]) => ({ symbol, response: [{ meta: { chartPreviousClose: x?.chartPreviousClose ?? x?.previousClose }, timestamp: x?.timestamp, indicators: { quote: [{ close: x?.close }] } }] })) : []);
  const bySymbol = new Map(rows.map((r) => [r.symbol, r.response?.[0]])), out = [];
  for (const m of list) {
    const r = bySymbol.get(m.yahoo);
    if (!r) continue;
    const raw = r.indicators?.quote?.[0]?.close || [], ts = r.timestamp || [], close = [], times = [];
    raw.forEach((x, i) => { if (Number.isFinite(x)) { close.push(x); times.push(ts[i]); } });
    const meta = r.meta || {}, price = meta.regularMarketPrice ?? close.at(-1);
    if (!Number.isFinite(price)) continue;
    const time = meta.regularMarketTime ?? times.at(-1) ?? null, prev = meta.chartPreviousClose ?? meta.previousClose ?? null;
    out.push({
      id: m.id, price, prev, high: meta.regularMarketDayHigh ?? (close.length ? Math.max(...close, price) : price), low: meta.regularMarketDayLow ?? (close.length ? Math.min(...close, price) : price),
      time, open: onSchedule(m, now()) ?? (time !== null && now() - time < 2400), spark: close.length > 60 ? close.filter((_, i) => i % Math.ceil(close.length / 60) === 0 || i === close.length - 1) : close,
    });
  }
  return out;
}

export function yahooFeed(get) {
  const chartUrl = (m, tf, from, to) => `${HOST}/v8/finance/chart/${encodeURIComponent(need(m).yahoo)}?interval=${IV[tf]}&period1=${Math.floor(from)}&period2=${Math.ceil(to)}&includePrePost=false`;
  const need = (m) => { if (!m.yahoo) throw new FeedError('nodata', `${m.name} is not on Yahoo.`); return m; };
  const one = async (url) => { const [r] = await get([url]); return readJson(r); };
  // Trading days put together from hourly bars.
  const hours = (m, days) => one(chartUrl(m, '1h', now() - days * DAY, now() + 60)).then((j) => aggregate(parseChart(j, '1h', m.roll).bars, '1D', m.roll)).catch(() => null);
  const ask = async (m, tf, back) => { try { return parseChart(await one(chartUrl(m, tf, now() - back, now() + 60)), tf, m.roll).bars; } catch (e) { if (e.code === 'nodata') return emptyBars(); throw e; } };
  const paths = new Map(), wide = new Map();
  let filling = false;
  async function fill(ms) {
    const rs = await get(ms.map((m) => chartUrl(m, '15m', now() - (m.roll.hour === 24 ? 4 * DAY : WEEK), now() + 60)));
    ms.forEach((m, i) => {
      const p = { at: now() };
      try {
        const b = parseChart(readJson(rs[i]), '15m', m.roll).bars, n = b.t.length - 1, day = tradingDay(b.t[n], m.roll);
        let k = n; while (k > 0 && tradingDay(b.t[k - 1], m.roll) === day) k--;
        Object.assign(p, { spark: b.c.slice(k), high: Math.max(...b.h.slice(k)), low: Math.min(...b.l.slice(k)) });
      } catch { /* tried again in five minutes */ }
      paths.set(m.id, p);
    });
  }
  const digitsOf = (m, meta) => (m.group === 'Other' && meta?.priceHint ? Math.min(6, meta.priceHint) : m.digits);
  const feed = {
    id: 'yahoo', name: 'Yahoo Finance', short: 'Yahoo', live: true, seconds: false,
    // Long answers are asked for less often; quotes move the last candle in between.
    pollBars: (tf, m) => (wide.has(m.yahoo + tf) ? (tf === '1m' ? 60 : 30) : tf === '1m' ? 10 : tf.startsWith('1D') ? 60 : 15), pollQuotes: 15, nudge: true,
    // How many seconds back `latest` is sure to cover.
    reach: (tf) => (tf.startsWith('1D') ? 80000 : Math.max(5 * tfSec(tf), 4500)),
    info: (m) => ({ roll: m.roll, digits: m.digits, detail: m.yahooKind, volume: m.kind !== 'fx' }),
    async history(m, tf) {
      const t = now(), daily = tf.startsWith('1D'), hourly = daily && m.roll.hour !== 24 ? hours(m, m.kind === 'fx' ? 240 : 8) : null;
      const r = parseChart(await one(chartUrl(m, tf, t - FIRST[tf] * DAY, t + 60)), tf, m.roll), b = r.bars;
      m.digits = digitsOf(m, r.meta);
      if (!b.t.length && !daily) throw new FeedError('nodata', `Yahoo has no ${tfName(tf)} candles for ${m.name} at the moment.`, { use: COARSER[tf] });
      const h = await hourly;
      if (!h?.t.length) return b;
      if (m.kind === 'fx') {
        // Yahoo's forex day is the London day. Forex charts close the day at 17:00 New York, so
        // recent days are built from hourly bars; days before that stay as Yahoo has them.
        const from = h.t[1] ?? h.t[0], n = b.t.findIndex((x) => x >= from), joined = slice(b, 0, n < 0 ? b.t.length : n);
        merge(joined, slice(h, 1)); joined.daily = true;
        return joined;
      }
      merge(b, slice(h, -1));
      return b;
    },
    async older(m, tf, before) {
      const t = now(), floor = t - LIMIT[tf] * DAY + 3600;
      if (before <= floor + tfSec(tf) * 3 || FIRST[tf] >= LIMIT[tf]) return emptyBars();
      return parseChart(await one(chartUrl(m, tf, Math.max(floor, before - STEP[tf] * DAY), before)), tf, m.roll).bars;
    },
    async latest(m, tf) {
      if (tf.startsWith('1D') && m.roll.hour !== 24) { const h = await hours(m, 8); return h?.t.length ? slice(h, -1) : emptyBars(); }
      if (tf.startsWith('1D')) return ask(m, tf, 6 * DAY);
      const key = m.yahoo + tf, short = Math.max(6 * tfSec(tf), 5400);
      if (!(wide.get(key) > now())) {
        const b = await ask(m, tf, short);
        if (b.t.length || m.roll.hour === 24 || onSchedule(m, now()) === false) return b;
      }
      const b = await ask(m, tf, WEEK);
      if (b.t.length) wide.set(key, now() + 1800);
      return slice(b, -40);
    },
    async quotes(list) {
      const known = list.filter((m) => m.yahoo), urls = [];
      for (let i = 0; i < known.length; i += 18) urls.push(`${HOST}/v7/finance/spark?symbols=${known.slice(i, i + 18).map((m) => encodeURIComponent(m.yahoo)).join(',')}&range=1d&interval=5m&includePrePost=false`);
      const out = [];
      for (const r of await get(urls)) out.push(...parseSpark(readJson(r), known));
      if (!out.length && known.length) throw new FeedError('nodata', 'Yahoo sent no quotes.');
      // Some markets come without a range or a path for the day: take both from today's candles.
      const lack = out.filter((q) => q.spark.length < 5 || !(q.high > q.low)), due = lack.filter((q) => now() - (paths.get(q.id)?.at || 0) > 300).slice(0, 8);
      if (due.length && !filling) { filling = true; fill(due.map((q) => known.find((m) => m.id === q.id))).then(() => { filling = false; feed.again?.(); }, () => { filling = false; }); }
      for (const q of lack) { const p = paths.get(q.id); if (p?.spark) { q.spark = [...p.spark, q.price]; q.high = Math.max(p.high, q.price); q.low = Math.min(p.low, q.price); } }
      return out;
    },
    async search(text) {
      const json = await one(`${HOST}/v1/finance/search?q=${encodeURIComponent(text)}&quotesCount=15&newsCount=0`);
      return (json.quotes || []).filter((x) => x.symbol && x.quoteType !== 'OPTION').map((x) => { const name = x.longname || x.shortname || x.symbol, detail = [x.typeDisp || x.quoteType, x.exchDisp].filter(Boolean).join(', '); return { id: x.symbol, name, detail, market: { id: x.symbol, name, yahoo: x.symbol, yahooKind: detail, custom: true } }; });
    },
  };
  return feed;
}
