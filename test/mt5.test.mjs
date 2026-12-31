// Drives the real Python bridge against the stand-in package.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Bridge, mt5Feed, matchNames } from '../js/feed/mt5.js';
import { market } from '../js/catalog.js';
const fake = fileURLToPath(new URL('./fake', import.meta.url));
const run = (path) => (cmd, args) => { const p = spawn(cmd === 'python' ? (process.env.ASSAY_PY || 'python3') : cmd, args, { env: { ...process.env, PYTHONPATH: path } }); p.stdout.setEncoding('utf8'); return p; };
const feed = mt5Feed(new Bridge(run(fake))), about = await feed.open();
assert.equal(about.company, 'Fake Broker Ltd');
assert.equal(feed.names().get('GOLD'), 'XAUUSD.r'); assert.equal(feed.names().get('NAS100'), 'USTEC'); assert.equal(feed.names().get('US500'), 'US500.cash'); assert.equal(feed.names().get('EURUSD'), 'EURUSD.r');
const t = Date.now() / 1000, g = market('GOLD'), b = await feed.history(g, '15m');
assert.equal(b.t.length, 5000); assert.ok(t - b.t.at(-1) < 900 && t >= b.t.at(-1), `newest bar opened ${t - b.t.at(-1)} s ago`); assert.equal(b.t.at(-1) % 900, 0);
const d = await feed.history(g, '1D'); assert.equal(d.t.at(-1) % 86400, 0);
const old = await feed.older(g, '15m', b.t[0]); assert.ok(old.t.at(-1) < b.t[0], 'older bars end before the first one'); assert.ok(b.t[0] - old.t.at(-1) <= 900 * 2);
for (const tf of ['1s', '5s']) {
  const sec = parseInt(tf, 10), x = await feed.history(g, tf), newest = Date.now() / 1000 - x.t.at(-1);
  assert.ok(newest >= 0 && newest < sec + 4, `${tf}: newest candle is ${newest} s old`); assert.ok(x.t.every((v, i) => v % sec === 0 && (!i || v > x.t[i - 1])), tf);
  assert.ok(x.h.every((v, i) => v >= Math.max(x.o[i], x.c[i]) && x.l[i] <= Math.min(x.o[i], x.c[i])), tf);
  const before = await feed.older(g, tf, x.t[0]); assert.ok(before.t.length > 100 && before.t.at(-1) < x.t[0], `${tf} older`);
  assert.ok((await feed.latest(g, tf)).t.length > 2);
}
const [q] = await feed.quotes([g]); assert.ok(Math.abs(q.time - t) < 5, `quote is ${q.time - t} s off`); assert.ok(q.open && q.spark.length && q.high >= q.price);
assert.equal(feed.info(g).digits, 2); assert.equal((await feed.search('euro')).length, 2);
await assert.rejects(() => feed.history(market('JP225'), '1h'), /does not list/);
assert.equal(matchNames([['XAUUSD', 2, '', false], ['GOLD.i', 2, '', true]], {}).get('GOLD'), 'GOLD.i');
assert.equal(matchNames([['XAUUSD', 2, '', false], ['GOLD.i', 2, '', true]], { GOLD: 'XAUUSD' }).get('GOLD'), 'XAUUSD');
feed.close();
await assert.rejects(() => new Bridge(run('/nowhere')).start(), (e) => e.code === 'nopackage');
await assert.rejects(() => new Bridge((c, a) => spawn('no-such-python-here', a)).start(), (e) => e.code === 'nopython');
console.log('MetaTrader bridge ok');
process.exit(0);
