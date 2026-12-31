// Answers like Yahoo's chart, spark and search addresses, with made-up numbers and its known quirks:
// empty rows, a last row between two bars, and an error for ranges it does not keep.
import { createServer } from 'node:http';
// Like the real one: futures and indices come ten minutes late, forex does not.
const late = (s) => (s.endsWith('=X') ? 2 : 600);
const BASE = { 'GC=F': 4312, 'NQ=F': 25480, 'ES=F': 6920, 'EURUSD=X': 1.1742 }, SEC = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '60m': 3600, '1d': 86400 }, KEEP = { '1m': 30, '5m': 60, '15m': 60, '30m': 60, '60m': 730, '1d': 1e6 };
// now: { 'GC=F': 4400 } puts a market's newest price where a test wants it.
export const state = { mode: 'ok', hits: [], pushes: [], now: {} };
const wave = (s, t) => (BASE[s] || 100) * (1 + 0.01 * Math.sin(t / 40000) + 0.002 * Math.sin(t / 3000)), px = wave, open = (t) => { const d = new Date(t * 1000), w = d.getUTCDay(), h = d.getUTCHours(); return !(w === 6 || (w === 0 && h < 23) || (w === 5 && h >= 22) || h === 22); };
function chart(s, q) {
  if (s === 'NOPE') return [404, { chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } }];
  const iv = q.get('interval'), sec = SEC[iv], now = Date.now() / 1000, p1 = +q.get('period1'), p2 = Math.min(now, +q.get('period2'));
  if (now - p1 > KEEP[iv] * 86400) return [422, { chart: { result: null, error: { code: 'Unprocessable Entity', description: `${iv} data not available for startTime=${p1}` } } }];
  if (s.endsWith('=F') && sec < 86400 && p2 - p1 < 7 * 86400) return [200, { chart: { result: [{ meta: { symbol: s, regularMarketPrice: px(s, now), regularMarketTime: Math.floor(now) - late(s) }, indicators: { quote: [{}] } }], error: null } }];
  const ts = [], o = [], h = [], l = [], c = [], v = [];
  if (sec === 86400) { for (let d = Math.ceil(Math.max(p1, now - 3600 * 86400) / 86400); d * 86400 + 18000 <= p2; d++) { const w = new Date(d * 86400000).getUTCDay(); if (w === 0 || w === 6) continue; const t = d * 86400 + 18000; ts.push(t); o.push(px(s, t)); c.push(px(s, t + 80000)); } const live = Math.floor(now); if (ts.length && live - ts.at(-1) > 0 && q.get('period2') > now) { ts.push(live - 5); o.push(o.at(-1)); c.push(px(s, live)); } } else {
    for (let t = Math.ceil(p1 / sec) * sec; t <= p2; t += sec) if (open(t)) { ts.push(t); o.push(px(s, t)); c.push(px(s, Math.min(now, t + sec))); }
    if (q.get('period2') > now && ts.length && open(now)) { ts.push(Math.floor(now) - 3); o.push(px(s, now - 3)); c.push(px(s, now)); }
  }
  o.forEach((x, i) => { h.push(Math.max(x, c[i]) * 1.0004); l.push(Math.min(x, c[i]) * 0.9996); v.push(s.endsWith('=X') ? 0 : 100 + (i % 70)); });
  for (const i of [3, 9]) if (ts.length > 40) o[i] = h[i] = l[i] = c[i] = v[i] = null;
  return [200, { chart: { result: [{ meta: { symbol: s, regularMarketPrice: px(s, now), regularMarketTime: Math.floor(now) - late(s), chartPreviousClose: px(s, now - 86400), priceHint: 2 }, timestamp: ts, indicators: { quote: [{ open: o, high: h, low: l, close: c, volume: v }] } }], error: null } }];
}
export const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), send = (code, x) => { res.writeHead(code, { 'Content-Type': 'application/json' }).end(typeof x === 'string' ? x : JSON.stringify(x)); };
  // Stands in for ntfy.sh too.
  if (u.pathname === '/ntfy') { let t = ''; req.on('data', (d) => { t += d; }); req.on('end', () => { state.pushes.push(JSON.parse(t)); send(200, { id: 'x' }); }); return; }
  state.hits.push(u.pathname);
  if (state.mode === 'busy') return send(429, 'Too Many Requests');
  if (u.pathname.startsWith('/v8/finance/chart/')) return send(...chart(decodeURIComponent(u.pathname.slice(18)), u.searchParams));
  if (u.pathname === '/v7/finance/spark') { const now = Date.now() / 1000, px = (s, t) => (t === now && state.now[s]) || wave(s, t); return send(200, { spark: { result: u.searchParams.get('symbols').split(',').map((s) => ({ symbol: s, response: [{ meta: { regularMarketPrice: px(s, now), regularMarketTime: Math.floor(now) - late(s), chartPreviousClose: px(s, now - 86400), regularMarketDayHigh: px(s, now) * 1.004, regularMarketDayLow: px(s, now) * 0.996 }, timestamp: [1, 2, 3], indicators: { quote: [{ close: [px(s, now - 7200), null, px(s, now)] }] } }] })), error: null } }); }
  if (u.pathname === '/v1/finance/search') return send(200, { quotes: [{ symbol: 'TSLA', shortname: 'Tesla, Inc.', longname: 'Tesla, Inc.', quoteType: 'EQUITY', typeDisp: 'Equity', exchDisp: 'NASDAQ' }, { symbol: 'NOPE', shortname: 'Gone', quoteType: 'EQUITY' }] });
  send(404, {});
});
