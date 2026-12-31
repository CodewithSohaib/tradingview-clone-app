import assert from 'node:assert/strict';
import { TFS, tfSec, readTf, tfName } from '../js/util.js';
import { aggregate, sourceTf, futureTimes, BASES } from '../js/bars.js';
import { sampleFeed } from '../js/feed/sample.js';
import { market } from '../js/catalog.js';
const f = sampleFeed(), iso = (t) => new Date(t * 1000).toISOString().slice(0, 19);
for (const [a, b] of [['5', '5m'], ['90m', '90m'], ['120', '2h'], ['60', '1h'], ['4H', '4h'], ['d', '1D'], ['2w', '2W'], ['1M', '1M'], ['1m', '1m'], ['3mo', '3M'], ['12M', '1Y'], ['yearly', '1Y'], ['10s', '10s'], ['60s', '1m'], ['0', null], ['abc', null], ['9999h', null], ['', null]]) assert.equal(readTf(a), b, a);
assert.equal(tfName('1Y'), '1 year'); assert.equal(tfName('90m'), '90 minutes');
for (const id of ['GOLD', 'EURUSD']) {
  const m = market(id), roll = f.info(m).roll, seen = {};
  for (const { id: tf, sec } of [...TFS, { id: '90m', sec: 5400 }, { id: '7m', sec: 420 }, { id: '13s', sec: 13 }]) {
    const src = sourceTf(tf); assert.ok(BASES.includes(src), tf); assert.equal(sec % Math.min(sec, tfSec(src)), 0, `${tf} fits ${src}`);
    const base = seen[src] || (seen[src] = await f.history(m, src)); base.daily = src.startsWith('1D');
    const b = src === tf ? base : aggregate(base, tf, roll);
    assert.ok(b.t.length >= 5, `${id} ${tf} has ${b.t.length}`);
    for (let i = 1; i < b.t.length; i++) assert.ok(b.t[i] > b.t[i - 1], `${id} ${tf} order`);
    const vol = (x) => x.v.reduce((a, y) => a + y, 0); if (src !== tf) { assert.ok(Math.abs(vol(b) - vol(base)) < 1); assert.equal(Math.max(...b.h), Math.max(...base.h)); assert.equal(b.c.at(-1), base.c.at(-1)); assert.equal(b.o[0], base.o[0]); }
    const fut = futureTimes(b, tf, 50); assert.equal(fut.length, 50); assert.ok(fut[0] > b.t.at(-1)); for (let i = 1; i < 50; i++) assert.ok(fut[i] > fut[i - 1]);
    if (id === 'GOLD') console.log(tf.padEnd(4), 'from', src.padEnd(4), String(b.t.length).padStart(5), 'bars, newest', iso(b.t.at(-1)), 'next', iso(fut[0]));
  }
}
console.log('timeframes ok');
