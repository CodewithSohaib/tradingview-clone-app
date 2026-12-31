// The drawing tools. Each one turns its anchor points into simple shapes (lines,
// outlines, words); painting and hit-testing in draw.js work from those shapes.
import { fmt, fmtSigned, fmtPct, span, clamp } from '../util.js';
import { TA } from '../ta.js';

export const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618];
export const FIB_EXT = [0, 0.618, 1, 1.272, 1.618, 2, 2.618];
const FANS = [0.25, 0.382, 0.5, 0.618, 0.75, 1];

// Menu groups on the console, with sub-headings.
export const TOOL_GROUPS = [
  { id: 'lines', name: 'Lines', parts: [['Lines', ['trend', 'ray', 'extended', 'info', 'angle', 'arrow', 'hline', 'hray', 'vline', 'cross']]] },
  { id: 'channels', name: 'Channels and pitchforks', parts: [['Channels', ['channel', 'regression', 'flat', 'disjoint']], ['Pitchforks', ['pitchfork', 'schiff', 'mschiff', 'pitchfan']]] },
  { id: 'fib', name: 'Fibonacci and Gann', parts: [['Fibonacci', ['fib', 'fibext', 'fibchannel', 'fibtime', 'fibtimeext', 'fibfan', 'fibarcs', 'fibcircles', 'fibspiral', 'fibwedge']], ['Gann', ['gannbox', 'gannsquare', 'gannfan']]] },
  { id: 'patterns', name: 'Patterns, waves and cycles', parts: [['Chart patterns', ['xabcd', 'cypher', 'abcd', 'trianglepat', 'threedrives', 'headshoulders']], ['Elliott waves', ['wave5', 'wave3', 'wavetri', 'wavewxy', 'wavewxyxz']], ['Cycles', ['cyclic', 'arches', 'sine']]] },
  { id: 'volume', name: 'Volume', parts: [['Volume', ['rangeprofile', 'anchorprofile', 'avwap']]] },
  { id: 'shapes', name: 'Shapes and brushes', parts: [['Shapes', ['rect', 'rotrect', 'circle', 'ellipse', 'triangle', 'polygon', 'path', 'arc', 'curve', 'scurve']], ['Brushes', ['brush', 'highlighter']]] },
  { id: 'text', name: 'Text and marks', parts: [['Text and marks', ['text', 'callout', 'pricelabel', 'markup', 'markdown', 'flag']]] },
  { id: 'trade', name: 'Trade planning', parts: [['Trade planning', ['long', 'short', 'forecast', 'copybars']]] },
  { id: 'measure', name: 'Measure', parts: [['Measure', ['measure', 'pricerange', 'daterange', 'bothrange']]] },
];
export const toolsIn = (g) => g.parts.flatMap((p) => p[1]);

// ---------- building blocks ----------
const seg = (a, b, o) => ({ k: 'seg', x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...o });
const poly = (pts, o) => ({ k: 'poly', pts, ...o });
const area = (pts, o) => poly(pts, { close: true, fill: true, ...o });
const word = (x, y, text, o) => ({ k: 'text', x, y, text, align: 'center', ...o });
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const plus = (a, v, t = 1) => ({ x: a.x + v.x * t, y: a.y + v.y * t });
const minus = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const ring = (c, rx, ry = rx, from = 0, to = Math.PI * 2, n = 56) => Array.from({ length: n + 1 }, (_, i) => { const t = from + ((to - from) * i) / n; return { x: c.x + rx * Math.cos(t), y: c.y + ry * Math.sin(t) }; });
const bez = (a, c, b, n = 32) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y }; });
const ratio = (a, b) => (b ? Math.abs(a / b).toFixed(3).replace(/0+$/, '').replace(/\.$/, '') : '\u2013');

// Extends the line through a and b to the edges of the pane.
export function stretch(a, b, box, back, ahead) {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (!dx && !dy) return [a, b];
  const far = (dir) => {
    const ts = [];
    if (dx) ts.push(((dir * dx > 0 ? box.w : 0) - a.x) / dx);
    if (dy) ts.push(((dir * dy > 0 ? box.y + box.h : box.y) - a.y) / dy);
    const t = dir > 0 ? Math.max(1, Math.min(...ts.map((v) => (v > 0 ? v : Infinity)))) : Math.min(0, Math.max(...ts.map((v) => (v < 0 ? v : -Infinity))));
    return Number.isFinite(t) ? { x: a.x + dx * t, y: a.y + dy * t } : dir > 0 ? b : a;
  };
  return [back ? far(-1) : a, ahead ? far(1) : b];
}
const rayTo = (a, b, box, o) => seg(...stretch(a, b, box, false, true), o);
const head = (a, b, w = 2, o = {}) => { const t = Math.atan2(b.y - a.y, b.x - a.x), s = 7 + w * 2, at = (q) => ({ x: b.x - s * Math.cos(t + q), y: b.y - s * Math.sin(t + q) }); return poly([b, at(0.45), at(-0.45)], { close: true, solid: true, ...o }); };
const stats = (d, ch) => { const [u, v] = d.pts, bars = Math.abs(Math.round(ch.indexOf(v.t) - ch.indexOf(u.t))); return { gain: v.p - u.p, pct: (v.p / u.p - 1) * 100, bars, time: Math.abs(v.t - u.t), words: `${bars} ${bars === 1 ? 'bar' : 'bars'}, ${span(Math.abs(v.t - u.t))}` }; };

// Pitchforks differ only in where the handle starts.
const fork = (start) => ([a, b, c], d, box) => {
  const s = start(a, b), m = mix(b, c, 0.5), v = minus(m, s), go = (p) => stretch(p, plus(p, v), box, false, true)[1], e = go(b), f = go(c);
  return [area([b, e, f, c]), seg(s, go(s)), seg(b, e), seg(c, f), seg(b, c, { thin: true }), ...(s === a ? [] : [seg(a, b, { thin: true, dash: true })])];
};
// Lettered points joined up, for patterns and waves.
const letters = (P, names, o = {}) => P.map((p, i) => { const q = P[i - 1] || P[i + 1] || p, up = p.y <= q.y; return word(p.x, p.y + (up ? -15 : 15), names[i] ?? '', { strong: true, ...o }); });
const joined = (P) => P.slice(1).map((p, i) => seg(P[i], p));
const wave = (names) => ({ n: names.length, min: 2, shapes: (P) => [...joined(P), ...letters(P, names)] });
const tie = (P, i, j, text) => (P[i] && P[j] ? [seg(P[i], P[j], { dash: true, thin: true }), word((P[i].x + P[j].x) / 2, (P[i].y + P[j].y) / 2, text, { plate: true })] : []);
const five = (note) => ({
  n: 5, min: 2, fill: true, shapes: (P, d) => {
    const v = d.pts.map((q) => q.p), out = [];
    if (P[2]) out.push(area([P[0], P[1], P[2]])); if (P[4]) out.push(area([P[2], P[3], P[4]]));
    return [...out, ...joined(P), ...note(P, v), ...letters(P, ['X', 'A', 'B', 'C', 'D'])];
  },
});
function plan([a, b], d, box, ch) {
  const dir = TOOLS[d.type].plan, e = d.pts[0].p, ys = ch.yOf(d.stop), yt = ch.yOf(d.target), x1 = Math.max(b.x, a.x + 24), risk = Math.abs(e - d.stop), gain = Math.abs(d.target - e), dg = ch.info.digits, mx = (a.x + x1) / 2;
  const zone = (y, name) => area([a, { x: x1, y: a.y }, { x: x1, y }, { x: a.x, y }], { color: name, strong: true });
  const say = (y, text, name) => word(mx, y, text, { plate: true, fillPlate: name });
  return [zone(yt, 'bull'), zone(ys, 'bear'), seg(a, { x: x1, y: a.y }, { color: 'ink', w: 1.5 }),
    say(yt + (dir > 0 ? -13 : 13), `Target ${fmt(d.target, dg)}  ${fmt(gain, dg)} (${fmt((gain / e) * 100, 2)}%)`, 'bull'), say(ys + (dir > 0 ? 13 : -13), `Stop ${fmt(d.stop, dg)}  ${fmt(risk, dg)} (${fmt((risk / e) * 100, 2)}%)`, 'bear'),
    say(a.y, `Entry ${fmt(e, dg)}  Reward ${risk ? fmt(gain / risk, 2) : '\u2013'} : 1`, 'ink')];
}
// A volume profile between two times: rows grow right from `x0`, `wide` pixels at most.
function profile(ch, d, t0, t1, x0, x1, wide) {
  const f = ch.profileOf(t0, t1, d.rows || 60, d.area || 0.7);
  if (!f) return [word(x0 + 8, ch.yOf(d.pts[0].p), 'No bars in this range', { align: 'left' })];
  const y = (p) => ch.yOf(p), out = [{ k: 'rows', f, x0, wide }], end = d.ahead ? ch.plotW : x1, dg = ch.info.digits;
  out.push(seg({ x: x0, y: y(f.pocPrice) }, { x: end, y: y(f.pocPrice) }, { color: 'red' }), seg({ x: x0, y: y(f.areaHigh) }, { x: end, y: y(f.areaHigh) }, { dash: true, thin: true, color: 'ink' }), seg({ x: x0, y: y(f.areaLow) }, { x: end, y: y(f.areaLow) }, { dash: true, thin: true, color: 'ink' }));
  const say = (p, t) => out.push(word(Math.min(end, ch.plotW) - 5, y(p) - 9, `${t} ${fmt(p, dg)}`, { align: 'right', shy: true }));
  say(f.pocPrice, 'POC'); say(f.areaHigh, 'VAH'); say(f.areaLow, 'VAL');
  return out;
}
const ranged = (mode) => (P, d, box, ch) => {
  const [a, b] = P, s = stats(d, ch), name = mode === 'time' ? undefined : s.gain >= 0 ? 'bull' : 'bear', mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, up = b.y < a.y, out = [area([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], { color: name })], c = { color: name };
  if (mode !== 'time') out.push(seg({ x: a.x, y: a.y }, { x: b.x, y: a.y }, { ...c, thin: true }), seg({ x: a.x, y: b.y }, { x: b.x, y: b.y }, { ...c, thin: true }), seg({ x: mx, y: a.y }, { x: mx, y: b.y }, c), head({ x: mx, y: a.y }, { x: mx, y: b.y }, 0, c));
  if (mode !== 'price') out.push(seg({ x: a.x, y: box.y }, { x: a.x, y: box.y + box.h }, { ...c, thin: true, hide: mode !== 'time' }), seg({ x: b.x, y: box.y }, { x: b.x, y: box.y + box.h }, { ...c, thin: true, hide: mode !== 'time' }), seg({ x: a.x, y: my }, { x: b.x, y: my }, c), head({ x: a.x, y: my }, { x: b.x, y: my }, 0, c));
  const say = (k, text) => out.push(word(mx, mode === 'time' ? my + 18 : b.y + (up ? -34 + 21 * k : 16 + 21 * k), text, { plate: true, fillPlate: name || 'ink' }));
  if (mode !== 'time') say(mode === 'price' && up ? 1 : 0, `${fmtSigned(s.gain, ch.info.digits)}  (${fmtPct(s.pct)})`);
  if (mode !== 'price') say(mode === 'time' ? 0 : 1, s.words);
  return out.filter((x) => !x.hide);
};

// n: anchor points (Infinity: until finished). min: points needed before shapes() can run.
export const TOOLS = {
  // ---------- lines
  trend: { name: 'Trend line', key: 'T', n: 2, line: true, reach: true, shapes: ([a, b], d, box) => [seg(...stretch(a, b, box, d.back, d.ahead))] },
  ray: { name: 'Ray', n: 2, line: true, shapes: ([a, b], d, box) => [rayTo(a, b, box)] },
  extended: { name: 'Extended line', n: 2, line: true, shapes: ([a, b], d, box) => [seg(...stretch(a, b, box, true, true))] },
  info: { name: 'Info line', n: 2, line: true, shapes: ([a, b], d, box, ch) => { const s = stats(d, ch); return [seg(a, b), word(b.x + 12, b.y, `${fmtSigned(s.gain, ch.info.digits)} (${fmtPct(s.pct)})`, { align: 'left', plate: true, flip: b.x - 12 }), word(b.x + 12, b.y + 21, s.words, { align: 'left', plate: true, flip: b.x - 12 })]; } },
  angle: { name: 'Trend angle', n: 2, line: true, shapes: ([a, b]) => { const t = Math.atan2(b.y - a.y, b.x - a.x), r = Math.min(46, dist(a, b)); return [seg(a, b), seg(a, { x: a.x + r + 24, y: a.y }, { dash: true, thin: true }), poly(ring(a, r, r, 0, t, 24), { stroke: true, thin: true }), word(a.x + r + 30, a.y - (t < 0 ? 12 : -12), `${(-t * 180 / Math.PI).toFixed(1)}\u00b0`, { align: 'left' })]; } },
  arrow: { name: 'Arrow', n: 2, shapes: ([a, b], d) => { const t = Math.atan2(b.y - a.y, b.x - a.x), s = (7 + (d.width || 2) * 2) * 0.7; return [seg(a, { x: b.x - s * Math.cos(t), y: b.y - s * Math.sin(t) }), head(a, b, d.width || 2)]; } },
  hline: { name: 'Horizontal line', key: 'H', n: 1, level: true, shapes: ([a], d, box) => [seg({ x: 0, y: a.y }, { x: box.w, y: a.y })] },
  hray: { name: 'Horizontal ray', n: 1, level: true, shapes: ([a], d, box) => [seg(a, { x: box.w, y: a.y })] },
  vline: { name: 'Vertical line', key: 'V', n: 1, shapes: ([a], d, box) => [seg({ x: a.x, y: box.y }, { x: a.x, y: box.y + box.h })] },
  cross: { name: 'Cross line', n: 1, level: true, shapes: ([a], d, box) => [seg({ x: 0, y: a.y }, { x: box.w, y: a.y }), seg({ x: a.x, y: box.y }, { x: a.x, y: box.y + box.h })] },
  // ---------- channels and pitchforks
  channel: {
    name: 'Parallel channel', key: 'C', n: 3, fill: true, reach: true, shapes: ([a, b, c], d, box) => {
      const k = b.x === a.x ? 0 : (b.y - a.y) / (b.x - a.x), off = c.y - (a.y + k * (c.x - a.x)), line = (f) => stretch({ x: a.x, y: a.y + off * f }, { x: b.x, y: b.y + off * f }, box, d.back, d.ahead), [p, q] = line(0), [r, s] = line(1), [m, n] = line(0.5);
      return [area([p, q, s, r]), seg(p, q), seg(r, s), seg(m, n, { dash: true, thin: true })];
    },
  },
  regression: {
    name: 'Regression trend', n: 2, fill: true, reach: true, shapes: ([a, b], d, box, ch) => {
      const i0 = clamp(Math.round(Math.min(ch.indexOf(d.pts[0].t), ch.indexOf(d.pts[1].t))), 0, ch.count - 1), i1 = clamp(Math.round(Math.max(ch.indexOf(d.pts[0].t), ch.indexOf(d.pts[1].t))), 0, ch.count - 1), n = i1 - i0 + 1;
      if (n < 3) return [seg(a, b, { dash: true })];
      const c = ch.bars.c.slice(i0, i1 + 1), r = TA.linreg(Float64Array.from(c), n), v = r.value[n - 1], m = r.slope[n - 1], dev = r.dev[n - 1] * 2, u = v - m * (n - 1), mean = c.reduce((s, x) => s + x, 0) / n, all = Math.sqrt(c.reduce((s, x) => s + (x - mean) ** 2, 0) / n), R = all ? Math.sign(m) * Math.sqrt(Math.max(0, 1 - (r.dev[n - 1] / all) ** 2)) : 0;
      const line = (o) => stretch({ x: ch.xOf(i0), y: ch.yOf(u + o) }, { x: ch.xOf(i1), y: ch.yOf(v + o) }, box, d.back, d.ahead), [p, q] = line(0), [e, f] = line(dev), [g, h] = line(-dev);
      return [area([e, f, h, g]), seg(p, q, { dash: true }), seg(e, f), seg(g, h), word(ch.xOf(i0) + 4, Math.max(g.y, e.y) + 13, `R ${R.toFixed(2)}`, { align: 'left' })];
    },
  },
  flat: { name: 'Flat top or bottom', n: 3, fill: true, shapes: ([a, b, c]) => [area([a, b, { x: b.x, y: c.y }, { x: a.x, y: c.y }]), seg(a, b), seg({ x: a.x, y: c.y }, { x: b.x, y: c.y })] },
  disjoint: { name: 'Disjoint channel', n: 4, min: 2, fill: true, shapes: (P) => (P.length < 4 ? joined(P) : [area([P[0], P[1], P[3], P[2]]), seg(P[0], P[1]), seg(P[2], P[3])]) },
  pitchfork: { name: 'Pitchfork', n: 3, fill: true, shapes: fork((a) => a) },
  schiff: { name: 'Schiff pitchfork', n: 3, fill: true, shapes: fork((a, b) => ({ x: a.x, y: (a.y + b.y) / 2 })) },
  mschiff: { name: 'Modified Schiff pitchfork', n: 3, fill: true, shapes: fork((a, b) => mix(a, b, 0.5)) },
  pitchfan: { name: 'Pitchfan', n: 3, shapes: ([a, b, c], d, box) => [seg(b, c, { thin: true }), ...[0, 0.25, 0.382, 0.5, 0.618, 0.75, 1].map((f) => rayTo(a, mix(b, c, f), box, { thin: ![0, 0.5, 1].includes(f) }))] },
  // ---------- Fibonacci
  fib: {
    name: 'Fibonacci retracement', key: 'F', n: 2, fill: true, reach: 'ahead', shapes: ([a, b], d, box, ch) => {
      const x0 = Math.min(a.x, b.x), x1 = d.ahead ? box.w : Math.max(a.x, b.x), p0 = d.pts[0].p, p1 = d.pts[1].p, out = [seg(a, b, { dash: true, thin: true })];
      let last = null;
      for (const f of FIB) {
        const p = p1 + (p0 - p1) * f, y = ch.yOf(p), key = f === 0.5 || f === 0.618;
        if (last !== null) out.push(area([{ x: x0, y: last }, { x: x1, y: last }, { x: x1, y }, { x: x0, y }], { faint: !key }));
        out.push(seg({ x: x0, y }, { x: x1, y }, { thin: !key }), word(x0 - 6, y, `${f}  ${fmt(p, ch.info.digits)}`, { align: 'right', flip: x1 + 6 }));
        last = y;
      }
      return out;
    },
  },
  fibext: {
    name: 'Fibonacci extension', n: 3, reach: 'ahead', shapes: ([a, b, c], d, box, ch) => {
      const move = d.pts[1].p - d.pts[0].p, x0 = Math.min(b.x, c.x), x1 = d.ahead ? box.w : Math.max(b.x, c.x) + 60, out = [seg(a, b, { dash: true, thin: true }), seg(b, c, { dash: true, thin: true })];
      for (const f of FIB_EXT) { const p = d.pts[2].p + move * f, y = ch.yOf(p); out.push(seg({ x: x0, y }, { x: x1, y }, { thin: f !== 1 && f !== 1.618 }), word(x0 - 6, y, `${f}  ${fmt(p, ch.info.digits)}`, { align: 'right', flip: x1 + 6 })); }
      return out;
    },
  },
  fibchannel: { name: 'Fibonacci channel', n: 3, reach: true, shapes: ([a, b, c], d, box) => { const k = b.x === a.x ? 0 : (b.y - a.y) / (b.x - a.x), off = c.y - (a.y + k * (c.x - a.x)); return [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618].flatMap((f) => { const [p, q] = stretch({ x: a.x, y: a.y + off * f }, { x: b.x, y: b.y + off * f }, box, d.back, d.ahead); return [seg(p, q, { thin: ![0, 0.5, 1].includes(f) }), word(p.x - 5, p.y, String(f), { align: 'right' })]; }); } },
  fibtime: { name: 'Fibonacci time zones', n: 2, shapes: ([a, b], d, box) => [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89].flatMap((f) => { const x = a.x + (b.x - a.x) * f; return x < -5 || x > box.w ? [] : [seg({ x, y: box.y }, { x, y: box.y + box.h }, { thin: f > 1 }), word(x + 4, box.y + box.h - 12, String(f), { align: 'left' })]; }) },
  fibtimeext: { name: 'Fibonacci time extension', n: 3, shapes: ([a, b, c], d, box) => [seg(a, b, { dash: true, thin: true }), seg(b, c, { dash: true, thin: true }), ...[0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.618].flatMap((f) => { const x = c.x + (b.x - a.x) * f; return x < -5 || x > box.w ? [] : [seg({ x, y: box.y }, { x, y: box.y + box.h }, { thin: f !== 1 }), word(x + 4, box.y + box.h - 12, String(f), { align: 'left' })]; })] },
  fibfan: { name: 'Fibonacci speed fan', n: 2, shapes: ([a, b], d, box) => [poly([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], { close: true, stroke: true, thin: true }), ...FANS.flatMap((f) => { const p = { x: b.x, y: a.y + (b.y - a.y) * f }, q = { x: a.x + (b.x - a.x) * f, y: b.y }; return [rayTo(a, p, box, { thin: f !== 1 }), rayTo(a, q, box, { thin: f !== 1 }), word(b.x + 5, p.y, String(f), { align: 'left' })]; })] },
  fibarcs: { name: 'Fibonacci arcs', n: 2, shapes: ([a, b]) => { const r = dist(a, b), t = Math.atan2(a.y - b.y, a.x - b.x); return [seg(a, b, { dash: true, thin: true }), ...[0.236, 0.382, 0.5, 0.618, 0.786, 1].flatMap((f) => [poly(ring(b, r * f, r * f, t - Math.PI / 2, t + Math.PI / 2), { stroke: true, thin: f !== 0.5 && f !== 0.618 }), word(b.x + r * f * Math.cos(t), b.y + r * f * Math.sin(t) + 10, String(f))])]; } },
  fibcircles: { name: 'Fibonacci circles', n: 2, shapes: ([a, b]) => { const r = dist(a, b); return [seg(a, b, { dash: true, thin: true }), ...[0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618].flatMap((f) => [poly(ring(a, r * f), { stroke: true, thin: f !== 1 }), word(a.x, a.y + r * f + 9, String(f))])]; } },
  fibspiral: { name: 'Fibonacci spiral', n: 2, shapes: ([a, b]) => { const r = dist(a, b), t = Math.atan2(b.y - a.y, b.x - a.x), g = 1.6180339887, pts = []; for (let q = -7 * Math.PI; q <= 2.5 * Math.PI; q += 0.1) { const s = r * g ** (q / (Math.PI / 2)); if (s > 6000) break; pts.push({ x: a.x + s * Math.cos(t + q), y: a.y + s * Math.sin(t + q) }); } return [seg(a, b, { dash: true, thin: true }), poly(pts, { stroke: true })]; } },
  fibwedge: { name: 'Fibonacci wedge', n: 3, fill: true, shapes: ([a, b, c]) => { const r = dist(a, b), t0 = Math.atan2(b.y - a.y, b.x - a.x); let t1 = Math.atan2(c.y - a.y, c.x - a.x); if (t1 - t0 > Math.PI) t1 -= 2 * Math.PI; if (t0 - t1 > Math.PI) t1 += 2 * Math.PI; const e = { x: a.x + r * Math.cos(t1), y: a.y + r * Math.sin(t1) }; return [area([a, ...ring(a, r, r, t0, t1, 24)]), seg(a, b), seg(a, e), ...[0.236, 0.382, 0.5, 0.618, 0.786, 1].flatMap((f) => [poly(ring(a, r * f, r * f, t0, t1, 24), { stroke: true, thin: f !== 1 }), word(a.x + r * f * Math.cos(t1), a.y + r * f * Math.sin(t1) + 10, String(f))])]; } },
  // ---------- Gann
  gannbox: { name: 'Gann box', n: 2, fill: true, shapes: ([a, b]) => { const L = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1], X = (f) => a.x + (b.x - a.x) * f, Y = (f) => a.y + (b.y - a.y) * f; return [area([a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]), ...L.flatMap((f) => [seg({ x: X(f), y: a.y }, { x: X(f), y: b.y }, { thin: f > 0 && f < 1 }), seg({ x: a.x, y: Y(f) }, { x: b.x, y: Y(f) }, { thin: f > 0 && f < 1 }), word(Math.min(a.x, b.x) - 5, Y(f), String(f), { align: 'right' }), word(X(f), Math.max(a.y, b.y) + 11, String(f))])]; } },
  gannsquare: { name: 'Gann square', n: 2, fill: true, shapes: ([a, b]) => { const w = b.x - a.x, h = b.y - a.y, at = (u, v) => ({ x: a.x + w * u, y: a.y + h * v }); return [area([a, at(1, 0), b, at(0, 1)], { stroke: true }), ...[0.2, 0.4, 0.6, 0.8].flatMap((f) => [seg(at(f, 0), at(f, 1), { thin: true }), seg(at(0, f), at(1, f), { thin: true }), seg(a, at(1, f), { thin: true }), seg(a, at(f, 1), { thin: true })]), seg(a, b), ...[0.4, 0.6, 0.8, 1].map((f) => poly(ring(a, w * f, h * f, 0, Math.PI / 2, 24), { stroke: true, thin: true }))]; } },
  gannfan: { name: 'Gann fan', n: 2, shapes: ([a, b], d, box) => [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]].flatMap(([x, y]) => { const p = { x: a.x + (b.x - a.x) * (x > y ? 1 : x / y), y: a.y + (b.y - a.y) * (y > x ? 1 : y / x) }; return [rayTo(a, p, box, { thin: x !== y }), word(p.x + 4, p.y - 8, `${x}/${y}`, { align: 'left' })]; }) },
  // ---------- patterns
  xabcd: { name: 'XABCD pattern', ...five((P, v) => [...tie(P, 0, 2, ratio(v[2] - v[1], v[1] - v[0])), ...tie(P, 1, 3, ratio(v[3] - v[2], v[2] - v[1])), ...tie(P, 2, 4, ratio(v[4] - v[3], v[3] - v[2])), ...tie(P, 0, 4, ratio(v[4] - v[1], v[1] - v[0]))]) },
  cypher: { name: 'Cypher pattern', ...five((P, v) => [...tie(P, 0, 2, ratio(v[2] - v[1], v[1] - v[0])), ...tie(P, 0, 3, ratio(v[3] - v[0], v[1] - v[0])), ...tie(P, 2, 4, ratio(v[4] - v[3], v[3] - v[2])), ...tie(P, 0, 4, ratio(v[4] - v[3], v[3] - v[0]))]) },
  abcd: { name: 'ABCD pattern', n: 4, min: 2, shapes: (P, d) => { const v = d.pts.map((q) => q.p); return [...joined(P), ...tie(P, 0, 2, ratio(v[2] - v[1], v[1] - v[0])), ...tie(P, 1, 3, ratio(v[3] - v[2], v[2] - v[1])), ...letters(P, ['A', 'B', 'C', 'D'])]; } },
  trianglepat: {
    name: 'Triangle pattern', n: 4, min: 2, fill: true, shapes: (P) => {
      const out = [...joined(P), ...letters(P, ['A', 'B', 'C', 'D'])];
      if (P.length < 4) return out;
      const [a, b, c, e] = P, u = minus(c, a), v = minus(e, b), k = u.x * v.y - u.y * v.x, t = k ? ((b.x - a.x) * v.y - (b.y - a.y) * v.x) / k : NaN, meet = Number.isFinite(t) && t > 0 && t < 20 ? plus(a, u, t) : null;
      return [area(meet ? [a, meet, b] : [a, c, e, b]), seg(a, meet || c, { thin: true }), seg(b, meet || e, { thin: true }), ...out];
    },
  },
  threedrives: { name: 'Three drives', n: 7, min: 2, shapes: (P, d) => { const v = d.pts.map((q) => q.p); return [...joined(P), ...tie(P, 1, 3, ratio(v[3] - v[2], v[2] - v[1])), ...tie(P, 3, 5, ratio(v[5] - v[4], v[4] - v[3])), ...letters(P, ['', '1', '', '2', '', '3', ''])]; } },
  headshoulders: {
    name: 'Head and shoulders', n: 7, min: 2, fill: true, shapes: (P, d, box) => {
      const out = [...joined(P), ...letters(P, ['', 'Left shoulder', '', 'Head', '', 'Right shoulder', ''])];
      if (P[4]) out.unshift(area([P[2], P[3], P[4]]), seg(...stretch(P[2], P[4], box, true, true), { dash: true }));
      if (P[6]) out.unshift(area([P[0], P[1], P[2]]), area([P[4], P[5], P[6]]));
      return out;
    },
  },
  wave5: { name: 'Impulse wave (1 2 3 4 5)', ...wave(['0', '1', '2', '3', '4', '5']) },
  wave3: { name: 'Correction wave (A B C)', ...wave(['0', 'A', 'B', 'C']) },
  wavetri: { name: 'Triangle wave (A B C D E)', ...wave(['0', 'A', 'B', 'C', 'D', 'E']) },
  wavewxy: { name: 'Double combo (W X Y)', ...wave(['0', 'W', 'X', 'Y']) },
  wavewxyxz: { name: 'Triple combo (W X Y X Z)', ...wave(['0', 'W', 'X', 'Y', 'X', 'Z']) },
  cyclic: { name: 'Cycle lines', n: 2, shapes: ([a, b], d, box) => { const w = Math.max(6, Math.abs(b.x - a.x)), out = []; for (let x = Math.min(a.x, b.x), k = 0; x <= box.w && k < 400; x += w, k++) if (x >= 0) out.push(seg({ x, y: box.y }, { x, y: box.y + box.h })); return out; } },
  arches: { name: 'Time cycles', n: 2, shapes: ([a, b], d, box) => { const w = Math.max(8, Math.abs(b.x - a.x)), out = []; for (let x = Math.min(a.x, b.x), k = 0; x <= box.w && k < 300; x += w, k++) if (x + w >= 0) out.push(poly(ring({ x: x + w / 2, y: a.y }, w / 2, w / 2, Math.PI, 2 * Math.PI, 24), { stroke: true })); return out; } },
  sine: { name: 'Sine line', n: 2, shapes: ([a, b], d, box) => { const w = Math.max(6, Math.abs(b.x - a.x)), h = (b.y - a.y) / 2, m = (a.y + b.y) / 2, s = b.x >= a.x ? 1 : -1, pts = []; for (let x = Math.max(-10, a.x - w * 40); x <= box.w + 10; x += Math.max(2, w / 24)) pts.push({ x, y: m - h * Math.cos((Math.PI * (x - a.x) * s) / w) }); return [poly(pts, { stroke: true })]; } },
  // ---------- volume
  rangeprofile: {
    name: 'Fixed range volume profile', key: 'P', n: 2, profile: true, reach: 'ahead', shapes: ([a, b], d, box, ch) => {
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), t0 = Math.min(d.pts[0].t, d.pts[1].t), t1 = Math.max(d.pts[0].t, d.pts[1].t);
      return [area([{ x: x0, y: box.y }, { x: x1, y: box.y }, { x: x1, y: box.y + box.h }, { x: x0, y: box.y + box.h }], { faint: true, w: 0 }), seg({ x: x0, y: box.y }, { x: x0, y: box.y + box.h }, { thin: true }), seg({ x: x1, y: box.y }, { x: x1, y: box.y + box.h }, { thin: true }), ...profile(ch, d, t0, t1, x0, x1, Math.max(40, (x1 - x0) * 0.45))];
    },
  },
  anchorprofile: {
    name: 'Anchored volume profile', n: 1, profile: true, reach: 'ahead', shapes: ([a], d, box, ch) => { const x1 = ch.xOf(ch.count - 1); return [seg({ x: a.x, y: box.y }, { x: a.x, y: box.y + box.h }, { thin: true }), ...profile(ch, d, d.pts[0].t, ch.bars.t[ch.count - 1], a.x, Math.max(x1, a.x + 60), clamp((x1 - a.x) * 0.4, 70, 300))]; },
  },
  avwap: {
    name: 'Anchored VWAP', key: 'W', n: 1, shapes: ([a], d, box, ch) => {
      const { h, l, c, v } = ch.bars, n = ch.count, i0 = clamp(Math.round(ch.indexOf(d.pts[0].t)), 0, n - 1);
      let any = false; for (let i = i0; i < n && !any; i++) any = v[i] > 0;
      const lines = [[], [], [], [], []]; let pv = 0, pvv = 0, vv = 0;
      for (let i = i0; i < n; i++) {
        const tp = (h[i] + l[i] + c[i]) / 3, w = any ? v[i] || 0 : 1; pv += tp * w; pvv += tp * tp * w; vv += w;
        const x = ch.xOf(i); if (!vv || x < -40 || x > box.w + 40) continue;
        const m = pv / vv, s = Math.sqrt(Math.max(0, pvv / vv - m * m)); [m, m + s, m - s, m + 2 * s, m - 2 * s].forEach((p, k) => lines[k].push({ x, y: ch.yOf(p) }));
      }
      const m = vv ? pv / vv : NaN, end = lines[0].at(-1), out = [poly(lines[0], { stroke: true })];
      if (d.bands !== false) out.push(...lines.slice(1).map((L) => poly(L, { stroke: true, thin: true, soft: true })));
      if (end) out.push(word(Math.min(box.w - 4, end.x + 6), end.y - 10, `VWAP ${fmt(m, ch.info.digits)}`, { align: end.x + 130 > box.w ? 'right' : 'left', shy: true }));
      return out;
    },
  },
  // ---------- shapes
  rect: { name: 'Rectangle', key: 'R', n: 2, fill: true, reach: 'ahead', shapes: ([a, b], d, box) => { const x1 = d.ahead ? box.w : b.x; return [area([a, { x: x1, y: a.y }, { x: x1, y: b.y }, { x: a.x, y: b.y }], { stroke: true })]; } },
  rotrect: { name: 'Rotated rectangle', n: 3, fill: true, shapes: ([a, b, c]) => { const v = minus(b, a), l = Math.hypot(v.x, v.y) || 1, nx = -v.y / l, ny = v.x / l, k = (c.x - a.x) * nx + (c.y - a.y) * ny, o = { x: nx * k, y: ny * k }; return [area([a, b, plus(b, o), plus(a, o)], { stroke: true })]; } },
  circle: { name: 'Circle', n: 2, fill: true, shapes: ([a, b]) => [area(ring(a, dist(a, b)), { stroke: true })] },
  ellipse: { name: 'Ellipse', n: 2, fill: true, shapes: ([a, b]) => [area(ring(mix(a, b, 0.5), Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2), { stroke: true })] },
  triangle: { name: 'Triangle', n: 3, fill: true, shapes: (P) => [area(P, { stroke: true })] },
  polygon: { name: 'Polygon', n: Infinity, fill: true, hint: 'Click each corner. Double-click or Enter to finish.', shapes: (P) => [P.length > 2 ? area(P, { stroke: true }) : poly(P, { stroke: true })] },
  path: { name: 'Path', n: Infinity, hint: 'Click each point. Double-click or Enter to finish.', shapes: (P, d) => [poly(P, { stroke: true }), ...(P.length > 1 && dist(P.at(-1), P.at(-2)) > 4 ? [head(P.at(-2), P.at(-1), d.width || 2)] : [])] },
  arc: { name: 'Arc', n: 3, fill: true, shapes: ([a, b, c]) => [area(bez(a, { x: 2 * c.x - (a.x + b.x) / 2, y: 2 * c.y - (a.y + b.y) / 2 }, b)), poly(bez(a, { x: 2 * c.x - (a.x + b.x) / 2, y: 2 * c.y - (a.y + b.y) / 2 }, b), { stroke: true })] },
  curve: { name: 'Curve', n: 3, shapes: ([a, b, c]) => [poly(bez(a, { x: 2 * c.x - (a.x + b.x) / 2, y: 2 * c.y - (a.y + b.y) / 2 }, b), { stroke: true })] },
  scurve: { name: 'Double curve', n: 4, min: 2, shapes: (P) => { if (P.length < 4) return joined(P); const [a, b, c, e] = P, m = mix(c, e, 0.5); return [poly([...bez(a, c, m), ...bez(m, e, b)], { stroke: true })]; } },
  brush: { name: 'Brush', key: 'B', n: 0, free: true, shapes: (P) => [poly(P, { stroke: true, smooth: true })] },
  highlighter: { name: 'Highlighter', n: 0, free: true, look: { color: 'gold', width: 16 }, shapes: (P) => [poly(P, { stroke: true, smooth: true, soft: true })] },
  // ---------- text and marks
  text: { name: 'Text', key: 'N', n: 1, write: true, shapes: ([a], d) => [{ k: 'text', x: a.x, y: a.y, text: d.text || 'Text', align: 'left', big: true, plate: d.plate !== false }] },
  callout: { name: 'Callout', n: 2, write: true, shapes: ([a, b], d) => [seg(a, b), poly(ring(a, 3.5, 3.5, 0, 6.3, 12), { close: true, solid: true }), { k: 'text', x: b.x, y: b.y, text: d.text || 'Text', align: b.x < a.x ? 'right' : 'left', big: true, plate: true }] },
  pricelabel: { name: 'Price label', n: 1, shapes: ([a], d, box, ch) => [poly(ring(a, 3.5, 3.5, 0, 6.3, 12), { close: true, solid: true }), seg(a, { x: a.x + 16, y: a.y - 16 }, { thin: true }), word(a.x + 24, a.y - 24, fmt(d.pts[0].p, ch.info.digits), { align: 'left', plate: true })] },
  markup: { name: 'Arrow up', n: 1, look: { color: 'bull' }, shapes: ([a]) => [poly([a, { x: a.x + 9, y: a.y + 11 }, { x: a.x + 4, y: a.y + 11 }, { x: a.x + 4, y: a.y + 24 }, { x: a.x - 4, y: a.y + 24 }, { x: a.x - 4, y: a.y + 11 }, { x: a.x - 9, y: a.y + 11 }], { close: true, solid: true })] },
  markdown: { name: 'Arrow down', n: 1, look: { color: 'bear' }, shapes: ([a]) => [poly([a, { x: a.x + 9, y: a.y - 11 }, { x: a.x + 4, y: a.y - 11 }, { x: a.x + 4, y: a.y - 24 }, { x: a.x - 4, y: a.y - 24 }, { x: a.x - 4, y: a.y - 11 }, { x: a.x - 9, y: a.y - 11 }], { close: true, solid: true })] },
  flag: { name: 'Flag', n: 1, look: { color: 'red' }, shapes: ([a]) => [seg(a, { x: a.x, y: a.y - 28 }), poly([{ x: a.x, y: a.y - 28 }, { x: a.x + 17, y: a.y - 22 }, { x: a.x, y: a.y - 15 }], { close: true, solid: true })] },
  // ---------- trade planning
  long: { name: 'Long position', key: 'L', n: 1, plan: 1, shapes: plan },
  short: { name: 'Short position', key: 'S', n: 1, plan: -1, shapes: plan },
  forecast: {
    name: 'Forecast', n: 2, shapes: ([a, b], d, box, ch) => {
      const s = stats(d, ch), up = s.gain >= 0, i0 = Math.round(ch.indexOf(d.pts[0].t)), i1 = Math.round(ch.indexOf(d.pts[1].t)), last = ch.count - 1, name = up ? 'bull' : 'bear';
      let hit = false; for (let i = Math.max(0, i0 + 1); i <= Math.min(last, i1); i++) if (up ? ch.bars.h[i] >= d.pts[1].p : ch.bars.l[i] <= d.pts[1].p) { hit = true; break; }
      const c = { x: mix(a, b, 0.5).x, y: b.y }, state = hit ? 'Reached' : last >= i1 ? 'Missed' : 'Open';
      return [poly(bez(a, c, b), { stroke: true, dashed: true, color: name }), head(bez(a, c, b).at(-4), b, 2, { color: name }), word(b.x, b.y + (up ? -33 : 15), `${fmt(d.pts[1].p, ch.info.digits)}  ${fmtPct(s.pct)}`, { plate: true, fillPlate: name }), word(b.x, b.y + (up ? -12 : 36), `${state}, ${span(s.time)}`, { plate: true })];
    },
  },
  copybars: {
    name: 'Copy a run of bars', n: 3, hint: 'Click the start and end of the bars to copy, then where to put them.', shapes: ([a, b, c], d, box, ch) => {
      const i0 = clamp(Math.round(Math.min(ch.indexOf(d.pts[0].t), ch.indexOf(d.pts[1].t))), 0, ch.count - 1), i1 = clamp(Math.round(Math.max(ch.indexOf(d.pts[0].t), ch.indexOf(d.pts[1].t))), 0, ch.count - 1), at = Math.round(ch.indexOf(d.pts[2].t)), { o, h, l, c: C } = ch.bars, k = d.pts[2].p / o[i0], out = [];
      const x0 = ch.xOf(i0) - ch.spacing / 2, x1 = ch.xOf(i1) + ch.spacing / 2; out.push(seg({ x: x0, y: box.y + box.h - 4 }, { x: x1, y: box.y + box.h - 4 }));
      const w = Math.max(1, ch.spacing * 0.7); let hi = -Infinity, lo = Infinity;
      for (let i = i0; i <= i1 && i - i0 < 1500; i++) { const x = ch.xOf(at + i - i0); hi = Math.max(hi, h[i] * k); lo = Math.min(lo, l[i] * k); if (x < -20 || x > box.w + 20) continue; const y1 = ch.yOf(o[i] * k), y2 = ch.yOf(C[i] * k), t = Math.min(y1, y2), e = Math.max(t + 1, Math.max(y1, y2)); out.push(seg({ x, y: ch.yOf(h[i] * k) }, { x, y: ch.yOf(l[i] * k) }, { w: 1, soft: true }), poly([{ x: x - w / 2, y: t }, { x: x + w / 2, y: t }, { x: x + w / 2, y: e }, { x: x - w / 2, y: e }], { close: true, solid: true, soft: true })); }
      const X0 = ch.xOf(at) - ch.spacing / 2, X1 = ch.xOf(at + i1 - i0) + ch.spacing / 2, T = ch.yOf(hi) - 6, B = ch.yOf(lo) + 6; out.push(area([{ x: X0, y: T }, { x: X1, y: T }, { x: X1, y: B }, { x: X0, y: B }], { stroke: true, thin: true, faint: true }));
      return out;
    },
  },
  // ---------- measuring
  measure: { name: 'Measure', key: 'M', n: 2, temp: true, shapes: ranged('both') },
  pricerange: { name: 'Price range', n: 2, shapes: ranged('price') },
  daterange: { name: 'Time range', n: 2, shapes: ranged('time') },
  bothrange: { name: 'Price and time range', n: 2, shapes: ranged('both') },
};
