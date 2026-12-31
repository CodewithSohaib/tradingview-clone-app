import assert from 'node:assert/strict';
import { sampleFeed, samplePrice } from '../js/feed/sample.js';
import { MARKETS, market } from '../js/catalog.js';
import { tradingDay, futureTimes, pack } from '../js/bars.js';
const feed = sampleFeed();
const sd = (b) => { const r = b.c.slice(1).map((x, i) => Math.log(x / b.c[i])); const m = r.reduce((a, x) => a + x, 0) / r.length; return Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / r.length); };
for (const id of ['GOLD', 'NAS100', 'EURUSD']) {
  const m = market(id);
  for (const tf of ['1m', '3m', '5m', '15m', '1h', '4h', '1D', '1W', '1M']) {
    const t0 = performance.now(), b = await feed.history(m, tf), ms = performance.now() - t0;
    for (let i = 1; i < b.t.length; i++) assert.ok(b.t[i] > b.t[i - 1], `${id} ${tf} times go up`);
    for (let i = 0; i < b.t.length; i++) assert.ok(b.h[i] >= Math.max(b.o[i], b.c[i]) && b.l[i] <= Math.min(b.o[i], b.c[i]), `${id} ${tf} bar ${i}`);
    if (id !== 'NAS100') console.log(id, tf, b.t.length, 'bars', ms.toFixed(0) + ' ms', 'yearly vol', (sd(b) * Math.sqrt({ '1m': 347760, '3m': 115920, '5m': 69552, '15m': 23184, '1h': 5796, '4h': 1512, '1D': 252, '1W': 52, '1M': 12 }[tf])).toFixed(3), 'range', Math.min(...b.l), Math.max(...b.h));
  }
}
const g = market('GOLD'), h = await feed.history(g, '15m'), L = await feed.latest(g, '15m');
assert.equal(L.t.at(-1), h.t.at(-1));
const old = await feed.older(g, '15m', h.t[0]); assert.ok(old.t.at(-1) < h.t[0]);
const f = futureTimes(h, 900, 300); assert.equal(f.length, 300); for (let i = 1; i < 300; i++) assert.ok(f[i] > f[i - 1]); assert.ok(f[0] > h.t.at(-1));
const q = await feed.quotes(MARKETS); assert.equal(q.length, MARKETS.length); console.log(q.slice(0, 3).map((x) => [x.id, x.price, x.prev, x.open]));
const p = pack(h, { tz: 'America/New_York', hour: 17 }, 900); assert.ok(new Set(p.day).size > 10);
// 17:00 New York starts the next trading day, on both sides of the clock change.
assert.equal(tradingDay(Date.UTC(2026, 0, 5, 21, 59) / 1000, { tz: 'America/New_York', hour: 17 }), Date.UTC(2026, 0, 5) / 86400000);
assert.equal(tradingDay(Date.UTC(2026, 0, 5, 22, 0) / 1000, { tz: 'America/New_York', hour: 17 }), Date.UTC(2026, 0, 6) / 86400000);
assert.equal(tradingDay(Date.UTC(2026, 6, 6, 21, 0) / 1000, { tz: 'America/New_York', hour: 17 }), Date.UTC(2026, 6, 7) / 86400000);
console.log('ok');
