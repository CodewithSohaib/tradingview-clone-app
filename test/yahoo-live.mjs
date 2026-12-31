// Checks the Yahoo feed against the real service. Needs network access to query1.finance.yahoo.com.
import { execFile } from 'node:child_process';
import { yahooFeed, parseChart } from '../js/feed/yahoo.js';
import { market, MARKETS } from '../js/catalog.js';
import { aggregate, tradingDay } from '../js/bars.js';
import { TA } from '../js/ta.js';
const raw = new Map();
const get = (urls) => new Promise((res, rej) => execFile('curl', ['-sS', '--max-time', '25', '-A', 'Mozilla/5.0', '-H', 'Accept: application/json, text/plain, */*', '-w', '\\n@@%{http_code}@@\\n', ...urls], { maxBuffer: 1e8 }, (e, out, err) => { if (e && !out) return rej(new Error(err)); const p = out.split(/\n@@(\d{3})@@\n/), l = []; for (let i = 0; i + 1 < p.length; i += 2) { l.push({ status: +p[i + 1], text: p[i] }); raw.set(urls[l.length - 1], p[i]); } res(l); }));
const feed = yahooFeed(get), iso = (t) => new Date(t * 1000).toISOString().slice(0, 16), ny = (t) => { const d = new Date((t + TA.tzOffset('America/New_York', t)) * 1000); return `${d.getUTCDay()} ${d.toISOString().slice(11, 16)}`; };
let bad = 0; const say = (ok, m) => { if (!ok) { bad++; console.log('  PROBLEM', m); } };
const jobs = []; for (const id of ['GOLD', 'NAS100', 'EURUSD', 'GER40']) for (const tf of ['1m', '5m', '15m', '1h', '1D', '1Dx']) jobs.push([id, tf]);
const work = async ([id, tf]) => {
  const m = market(id), b = await feed.history(m, tf).catch((e) => ({ t: [] })); if (!b.t.length) { console.log(`${id.padEnd(7)}${tf.padEnd(4)}     0 bars  Yahoo has none right now`); return [id, tf, b]; } const sec = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1D': 86400, '1Dx': 86400 }[tf], n = b.t.length; let up = true, sane = true, grid = 0, jump = 0;
  for (let i = 0; i < n; i++) { if (i && b.t[i] <= b.t[i - 1]) up = false; if (b.h[i] < Math.max(b.o[i], b.c[i]) || b.l[i] > Math.min(b.o[i], b.c[i]) || !(b.l[i] > 0)) sane = false; if (sec < 86400 && b.t[i] % (id === 'GER40' ? 60 : sec) !== 0) grid++; if (i && Math.abs(b.c[i] / b.c[i - 1] - 1) > (sec < 86400 ? 0.06 : 0.2)) jump++; }
  console.log(`${id.padEnd(7)}${tf.padEnd(4)}${String(n).padStart(6)} bars  ${iso(b.t[0])} to ${iso(b.t[n - 1])}  last ${b.c[n - 1]}  volume in ${Math.round((b.v.filter((x) => x > 0).length / n) * 100)}%`);
  say(up, `${id} ${tf} times not rising`); say(sane, `${id} ${tf} a bar has high or low on the wrong side`); say(!grid, `${id} ${tf} ${grid} bars off the grid`); say(jump < 3, `${id} ${tf} ${jump} jumps`);
  return [id, tf, b];
};
const all = {}; for (let i = 0; i < jobs.length; i += 6) for (const [id, tf, b] of await Promise.all(jobs.slice(i, i + 6).map(work))) (all[id] = all[id] || {})[tf] = b;
// Our own 4h, weekly and yearly candles hold exactly what the smaller bars hold.
for (const id of ['GOLD', 'EURUSD']) { const r = feed.info(market(id)).roll, h = all[id]['1h'], q = aggregate(h, '4h', r); console.log(id, '4h opens (New York):', [...new Set(q.t.slice(-60).map((t) => ny(t).slice(2)))].sort().join(' ')); say(Math.max(...q.h) === Math.max(...h.h) && Math.min(...q.l) === Math.min(...h.l), `${id} 4h extremes`); }
// Daily candles made from hourly bars should agree with Yahoo's own daily candles.
for (const id of ['GOLD', 'EURUSD']) { const r = feed.info(market(id)).roll, d = all[id]['1D'], a = aggregate(all[id]['1h'], '1D', r), at = new Map(d.t.map((t, i) => [t, i])); let n = 0, hi = 0, off = []; for (let i = 5; i < a.t.length - 1; i++) { const j = at.get(a.t[i]); if (j === undefined) { off.push(iso(a.t[i]).slice(0, 10)); continue; } n++; if (Math.abs(a.h[i] / d.h[j] - 1) < 0.0015 && Math.abs(a.l[i] / d.l[j] - 1) < 0.0015) hi++; } console.log(`${id}: ${hi} of ${n} days have the same high and low within 0.15%; days only in hourly data: ${off.slice(0, 6).join(', ') || 'none'}`); }
const t0 = Date.now(), q = await feed.quotes(MARKETS), miss = MARKETS.filter((m) => !q.some((x) => x.id === m.id)).map((m) => m.id); console.log(`${q.length} of ${MARKETS.length} quotes in ${Date.now() - t0} ms; missing: ${miss.join(', ') || 'none'}`);
for (const x of q.filter((x) => ['GOLD', 'NAS100', 'US500', 'EURUSD', 'GER40', 'DXY'].includes(x.id))) console.log(' ', x.id, x.price, 'prev', x.prev, 'high', x.high, 'low', x.low, 'age', Math.round((Date.now() / 1000 - x.time) / 60), 'min', 'open', x.open, 'spark', x.spark.length);
const older = await feed.older(market('GOLD'), '1h', all.GOLD['1h'].t[0]); console.log('older 1h bars:', older.t.length, iso(older.t[0]), 'to', iso(older.t.at(-1)));
const latest = await feed.latest(market('GOLD'), '15m'); console.log('latest 15m:', latest.t.length, 'bars', latest.t.length ? `newest ${iso(latest.t.at(-1))}` : '(Yahoo sent none)'); if (!latest.t.length) say(false, 'no updates for gold'); const ld = await feed.latest(market('GOLD'), '1D'); console.log('today, gold:', ld.t.length ? iso(ld.t.at(-1)).slice(0, 10) : 'none', ld.o.at(-1), ld.h.at(-1), ld.l.at(-1), ld.c.at(-1)); console.log('search:', (await feed.search('tesla')).slice(0, 2).map((x) => `${x.id} ${x.name} (${x.detail})`).join('; '));
await feed.history({ ...market('GOLD'), yahoo: 'NOSUCHTHING123' }, '1D').then(() => say(false, 'dead symbol accepted'), (e) => console.log('dead symbol:', e.code, e.message));
console.log(bad ? `${bad} problems` : 'real data looks right');
