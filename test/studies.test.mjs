// Runs every built-in study on made-up markets, then checks the price-action ones on hand-made candles.
import assert from 'node:assert/strict';
import { TA } from '../js/ta.js';
import { studyRuntime } from '../js/study-api.js';
import { STUDIES, sourceOf } from '../js/studies.js';
const run = studyRuntime(TA);

function pack(rows, tf = 900, t0 = 1735772400, market = {}) {
  const d = { o: [], h: [], l: [], c: [], v: [], t: [], day: [], week: [] };
  rows.forEach(([o, h, l, c, v = 100], i) => { const t = t0 + i * tf; d.o.push(o); d.h.push(h); d.l.push(l); d.c.push(c); d.v.push(v); d.t.push(t); const k = Math.floor((t + 3600) / 86400); d.day.push(k); d.week.push(Math.floor((k + 3) / 7)); });
  for (const k of Object.keys(d)) d[k] = Float64Array.from(d[k]);
  return { d, env: { tf, market } };
}
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
function wild(n, vol = true) { let p = 100; const r = []; for (let i = 0; i < n; i++) { const o = p, c = o * (1 + (rnd() - 0.5) * 0.01); r.push([o, Math.max(o, c) * (1 + rnd() * 0.003), Math.min(o, c) * (1 - rnd() * 0.003), c, vol ? 100 + rnd() * 900 : 0]); p = c; } return r; }

let events = 0;
for (const [name, rows, tf] of [['busy', wild(2500), 300], ['daily', wild(900), 86400], ['no volume', wild(1200, false), 900], ['three bars', wild(3), 60], ['one bar', wild(1), 60], ['no bars', [], 60]]) {
  const { d, env } = pack(rows, tf);
  for (const [id, s] of Object.entries(STUDIES)) {
    let r;
    try { r = run(s.run, d, {}, env); } catch (e) { throw new Error(`${id} on ${name}: ${e.stack}`); }
    assert.ok(r.name && r.short, id);
    for (const p of r.plots) assert.equal(p.values.length, rows.length, `${id} ${p.key} length`);
    for (const p of r.plots) for (const x of p.values) assert.ok(x !== Infinity && x !== -Infinity, `${id} ${p.key} on ${name} has an infinite value`);
    for (const b of [...r.boxes]) { assert.ok(Number.isFinite(b.top) && Number.isFinite(b.bottom), `${id} box ${JSON.stringify(b)}`); assert.ok(b.to === null || b.to >= b.from, `${id} box runs backwards`); }
    for (const s2 of r.segs) assert.ok(Number.isFinite(s2.a) && Number.isFinite(s2.b), `${id} line ${JSON.stringify(s2)}`);
    for (const f of r.fills) assert.ok(f.a instanceof Float64Array && f.b instanceof Float64Array, `${id} fill`);
    structuredClone(r); // results cross from the script worker to the page
    for (const a of r.alerts) { assert.equal(a.values.length, rows.length); if (name === 'busy') events++; }
  }
}
console.log(Object.keys(STUDIES).length, 'studies ran on six markets,', events, 'alert events');

const base = (n, p = 100) => Array.from({ length: n }, (_, i) => [p, p + 0.5, p - 0.5, p + (i % 2 ? 0.1 : -0.1)]);
const fired = (r, name) => { const a = r.alerts.find((x) => x.name === name); assert.ok(a, name); return [...a.values].flatMap((x, i) => (x ? [i] : [])); };

{ // Fair value gap: bar 20 high 100.5, bar 22 low 103 -> gap 100.5 to 103, known when bar 22 closes.
  const rows = [...base(21), [100, 104, 100, 104], [104, 105, 103, 104.5], [104.5, 105, 104, 104.6], [104.6, 105, 102, 102.4], [102.4, 103, 100.2, 101], [101, 101.5, 100.8, 101]];
  const { d, env } = pack(rows), r = run(STUDIES.fvg.run, d, { show_filled_gaps: true }, env);
  assert.deepEqual(fired(r, 'New bullish gap'), [22]);
  assert.deepEqual(fired(r, 'Price came back into a bullish gap'), [24]);
  const g = r.boxes.find((b) => b.color === 'bull');
  assert.deepEqual([g.from, g.to, g.top, g.bottom], [21, 25, 103, 100.5]);
  const half = run(STUDIES.fvg.run, d, { show_filled_gaps: true, gap_closes_when: 'Half filled' }, env).boxes.find((b) => b.color === 'bull');
  assert.equal(half.to, 25); // half is 101.75, first reached on bar 25
  const touch = run(STUDIES.fvg.run, d, { show_filled_gaps: true, gap_closes_when: 'Touched' }, env).boxes.find((b) => b.color === 'bull');
  assert.equal(touch.to, 24);
  // Mirror image gives a bearish gap in the same place.
  const flip = pack(rows.map(([o, h, l, c]) => [200 - o, 200 - l, 200 - h, 200 - c]));
  assert.deepEqual(fired(run(STUDIES.fvg.run, flip.d, {}, flip.env), 'New bearish gap'), [22]);
}
{ // Order block: swing high at bar 25, dip whose last red candle is bar 32, then a push through the swing high.
  const rows = base(20);
  rows.push([100, 101, 99.8, 100.8], [100.8, 102, 100.6, 101.8], [101.8, 103, 101.5, 102.8], [102.8, 104, 102.5, 103.8], [103.8, 105, 103.5, 104.8], [104.8, 106, 104.5, 105.2]);     // 20-25, top 106
  rows.push([105.2, 105.4, 104, 104.2], [104.2, 104.4, 103, 103.2], [103.2, 103.4, 102.2, 102.4], [102.4, 102.6, 101.4, 101.6], [101.6, 101.9, 101, 101.3], [101.3, 101.6, 100.8, 101.5], [101.5, 101.7, 100, 100.4]); // 26-32, bar 32 is the last down candle
  rows.push([100.4, 103, 100.3, 102.9], [102.9, 105.5, 102.8, 105.4], [105.4, 108, 105.2, 107.8], [107.8, 109, 107.5, 108.8], [108.8, 109, 107, 107.2]); // 33-37, bar 35 closes above 106
  rows.push([107.2, 107.3, 104, 104.2], [104.2, 104.3, 101.5, 101.8], [101.8, 102.5, 101.2, 102.2], [102.2, 102.3, 98, 98.5], [98.5, 99, 98, 98.6]);  // 39 touches 100-101.7, 41 closes below 100
  const { d, env } = pack(rows), r = run(STUDIES.orderblocks.run, d, { show_failed_blocks: true }, env);
  assert.deepEqual(fired(r, 'New bullish order block'), [35]);
  assert.deepEqual(fired(r, 'Price returned to a bullish order block'), [39]);
  const b = r.boxes.find((x) => x.color === 'bull');
  assert.deepEqual([b.from, b.to, b.top, b.bottom], [32, 41, 101.7, 100]);
  const flip = pack(rows.map(([o, h, l, c]) => [200 - o, 200 - l, 200 - h, 200 - c]));
  assert.deepEqual(fired(run(STUDIES.orderblocks.run, flip.d, {}, flip.env), 'New bearish order block'), [35]);
}
{ // Absorption: a new low on 5x volume with a small body that closes in the top half.
  const rows = base(60).map((r) => [...r, 100]);
  rows.push([100, 100.3, 98.8, 99.9, 500], [99.9, 100.4, 99.6, 100.2, 100], [100.2, 100.5, 99.8, 100.1, 100], [100.1, 100.3, 99.9, 100, 100], [100, 100.2, 99.5, 99.9, 100]);
  const { d, env } = pack(rows), r = run(STUDIES.absorption.run, d, { usual_volume_means: 'Recent bars' }, env);
  assert.deepEqual(fired(r, 'Sellers absorbed at a low'), [60]);
  assert.deepEqual(fired(r, 'Buyers absorbed at a high'), []);
  assert.equal(r.marks[0].text, '5.0x');
  // The same volume on a bar that ran a long way is a push, not absorption.
  const push = pack([...base(60).map((x) => [...x, 100]), [100, 100.2, 95, 95.2, 500], [95.2, 95.6, 95, 95.4, 100]]);
  const q = run(STUDIES.absorption.run, push.d, { usual_volume_means: 'Recent bars' }, push.env);
  assert.deepEqual(fired(q, 'Sellers absorbed at a low'), []);
  const none = pack(base(60).map((x) => [...x.slice(0, 4), 0]));
  assert.match(run(STUDIES.absorption.run, none.d, {}, none.env).notes[0], /Needs volume/);
}
{ // Structure: up-swing broken, then the first break the other way is a change of character.
  const leg = (a, b, n) => Array.from({ length: n }, (_, i) => { const p = a + (b - a) * i / n, q = a + (b - a) * (i + 1) / n; return [p, Math.max(p, q) + 0.05, Math.min(p, q) - 0.05, q]; });
  const rows = [...leg(100, 110, 10), ...leg(110, 104, 8), ...leg(104, 116, 12), ...leg(116, 100, 16), ...leg(100, 101, 4)];
  const { d, env } = pack(rows), r = run(STUDIES.structure.run, d, { swing_length: 4 }, env);
  assert.equal(r.segs[0].label, 'BOS'); assert.equal(r.segs[0].color, 'bull');
  assert.ok(r.segs.some((s) => s.label === 'CHoCH' && s.color === 'bear'));
}
{ // Sweep: pokes above an old high and closes back under it.
  const rows = [...base(20), [100, 105, 99.9, 104], ...Array.from({ length: 12 }, () => [101, 101.5, 100.5, 101]), [101, 106, 100.8, 101.2], [101.2, 101.6, 100.9, 101]];
  const { d, env } = pack(rows), r = run(STUDIES.sweeps.run, d, {}, env);
  assert.deepEqual(fired(r, 'Swept a high and closed back below'), [33]);
}
{ // Opening range on New York time: 09:30 to 09:45, first close above it at 10:00.
  const t0 = Date.UTC(2026, 0, 5, 14, 0) / 1000; // 09:00 in New York
  const rows = [[100, 101, 99, 100], [100, 101, 99, 100], [100, 102, 98, 101], [101, 101.8, 100, 101.5], [101.5, 103, 101, 102.6], [102.6, 104, 102, 103]];
  const { d, env } = pack(rows, 900, t0, { open: ['09:30', 'America/New_York'] }), r = run(STUDIES.openrange.run, d, {}, env);
  assert.deepEqual([r.boxes[0].from, r.boxes[0].to, r.boxes[0].top, r.boxes[0].bottom], [2, 2, 102, 98]);
  assert.deepEqual(fired(r, 'First close above the opening range'), [4]);
}
{ // A study must not change its mind about finished bars: rerun with more bars and compare events.
  const rows = wild(1500), cut = 1200, a = pack(rows, 300), b = pack(rows.slice(0, cut), 300);
  for (const [id, s] of Object.entries(STUDIES)) {
    if (id === 'zones') { const z = run(s.run, a.d, {}, a.env).alerts[0]; assert.ok(z.values.slice(0, -2).every((x) => !x), 'zones only speak about the newest bars'); continue; }
    const full = run(s.run, a.d, {}, a.env), part = run(s.run, b.d, {}, b.env);
    for (const p of part.alerts) { const f = full.alerts.find((x) => x.name === p.name); for (let i = 60; i < cut - 1; i++) assert.equal(p.values[i], f.values[i], `${id}: "${p.name}" changed at bar ${i}`); }
  }
  console.log('no event on a finished bar changes when later bars arrive');
}
for (const id of Object.keys(STUDIES)) { const src = sourceOf(id); assert.ok(src.includes('title('), id); new Function(src); }
console.log('all checks passed');
{ // Volume profile: exact sums, the busiest row, and a value area that holds the asked share.
  const b = { o: [10, 12, 12], h: [12, 14, 13], l: [10, 12, 12], c: [12, 13, 12.5], v: [100, 100, 200] }, f = TA.profile(b, 0, 2, 4, 0.7);
  assert.deepEqual([...f.sum].map((x) => +x.toFixed(6)), [50, 50, 250, 50]); assert.equal(f.total, 400); assert.equal(f.poc, 2); assert.equal(f.pocPrice, 12.5);
  const { d } = pack(wild(800)), g = TA.profile(d, 100, 700, 60, 0.7); let inside = 0; for (let r = g.from; r <= g.to; r++) inside += g.sum[r];
  assert.ok(inside / g.total >= 0.7 && inside / g.total < 0.8, `value area holds ${(inside / g.total).toFixed(3)}`); assert.ok(Math.abs([...g.sum].reduce((a, x) => a + x, 0) - d.v.slice(100, 701).reduce((a, x) => a + x, 0)) < 1e-6, 'no volume lost'); assert.ok(g.poc >= g.from && g.poc <= g.to);
  console.log('volume profile ok');
}
