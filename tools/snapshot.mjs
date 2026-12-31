// Saves real prices for the web preview: `node tools/snapshot.mjs`. Writes data/*.csv.
import { execFile } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { yahooFeed } from '../js/feed/yahoo.js';
import { MARKETS } from '../js/catalog.js';
import { slice } from '../js/bars.js';
const dir = fileURLToPath(new URL('../data/', import.meta.url)); mkdirSync(dir, { recursive: true });
const get = (urls) => new Promise((res, rej) => execFile('curl', ['-sS', '--max-time', '30', '-A', 'Mozilla/5.0', '-H', 'Accept: application/json, text/plain, */*', '-w', '\\n@@%{http_code}@@\\n', ...urls], { maxBuffer: 2e8 }, (e, out, err) => { if (e && !out) return rej(new Error(err)); const p = out.split(/\n@@(\d{3})@@\n/), l = []; for (let i = 0; i + 1 < p.length; i += 2) l.push({ status: +p[i + 1], text: p[i] }); res(l); }));
const feed = yahooFeed(get), KEEP = { '15m': 1200, '1h': 1000, '1D': 1000, '1m': 900, '5m': 1200, '30m': 900, '1Dx': 6700 };
const trim = (x, d) => String(Number(x.toFixed(d))), rows = (tf, b, d) => b.t.map((t, i) => [tf, Math.round(t / 60), trim(b.o[i], d), trim(b.h[i], d), trim(b.l[i], d), trim(b.c[i], d), Math.round(b.v[i]) || ''].join(',').replace(/,$/, '')).join('\n');
const gone = [], quotes = await feed.quotes(MARKETS), seen = new Map();
async function one(m) {
  const d = m.digits, part = async (tf) => { try { const b = await feed.history(m, tf); return b.t.length ? [tf, slice(b, -KEEP[tf])] : null; } catch (e) { gone.push(`${m.id} ${tf}`); return null; } };
  const all = []; for (const tf of ['15m', '1h', '1D', '1m', '5m', '30m', '1Dx']) all.push(await part(tf));
  const text = (want) => all.filter((x) => x && want.includes(x[0])).map(([tf, b]) => rows(tf, b, d)).join('\n') + '\n';
  writeFileSync(`${dir}${m.id}.csv`, text(['15m', '1h', '1D'])); writeFileSync(`${dir}${m.id}-more.csv`, text(['1m', '5m', '30m', '1Dx']));
  seen.set(m.id, Object.fromEntries(all.filter(Boolean)));
}
const queue = [...MARKETS]; await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await one(queue.shift()); }));
const lines = [`saved,${Math.floor(Date.now() / 1000)}`];
for (const q of quotes) {
  const m = MARKETS.find((x) => x.id === q.id), s = seen.get(q.id), day = s['1D'], n = day.t.length - 1, r5 = s['5m'] || s['15m'], d = m.digits;
  // Where the quote has no range or path of its own, take today's from the candles.
  let { high, low, spark } = q; if (!(high > low)) { high = day.h[n]; low = day.l[n]; }
  if (spark.length < 5 && r5) { const c = r5.c.slice(-200); spark = c.filter((_, i) => i % 4 === 0 || i === c.length - 1); }
  lines.push([q.id, trim(q.price, d), q.prev ? trim(q.prev, d) : '', trim(high, d), trim(low, d), q.time ?? '', spark.map((x) => trim(x, d)).join(' ')].join(','));
}
writeFileSync(`${dir}index.csv`, lines.join('\n') + '\n');
console.log(quotes.length, 'markets saved. Not available:', gone.join(', ') || 'nothing');
