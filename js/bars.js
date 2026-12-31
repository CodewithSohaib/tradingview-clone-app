// Bars are plain arrays side by side: t (seconds), o, h, l, c, v. Daily and longer
// bars carry their trading date at 00:00 UTC as their time.
import { TA } from './ta.js';
import { parseTf, tfSec } from './util.js';

export const KEYS = ['t', 'o', 'h', 'l', 'c', 'v'];
// Feeds deliver 1s 5s 1m 5m 15m 30m 1h 1D and 1Dx (daily, as far back as it goes).
// Every other timeframe is built from the longest of these that fits into it.
export const BASES = ['1s', '5s', '1m', '5m', '15m', '30m', '1h', '1D', '1Dx'];
export function sourceTf(tf) {
  if (BASES.includes(tf)) return tf;
  const { n, unit } = parseTf(tf);
  if (unit === 's') return n % 5 ? '1s' : '5s';
  if (unit === 'm') return n % 5 ? '1m' : n % 15 ? '5m' : n % 30 ? '15m' : '30m';
  return unit === 'h' ? '1h' : unit === 'D' ? '1D' : '1Dx';
}
export const emptyBars = () => ({ t: [], o: [], h: [], l: [], c: [], v: [] });
export const lastOf = (b) => b.t.length - 1;

export function tradingDay(t, roll) {
  return Math.floor((t + TA.tzOffset(roll.tz, t) + (24 - roll.hour) * 3600) / 86400);
}
export const weekOf = (day) => Math.floor((day + 3) / 7);

export function push(b, t, o, h, l, c, v) { b.t.push(t); b.o.push(o); b.h.push(h); b.l.push(l); b.c.push(c); b.v.push(v || 0); }
export function slice(b, from, to) { const r = {}; for (const k of KEYS) r[k] = b[k].slice(from, to); return r; }

// Folds newer bars into `b`: same time replaces, later time appends. Returns how many were added.
export function merge(b, add) {
  let added = 0;
  for (let i = 0; i < add.t.length; i++) {
    const t = add.t[i];
    let j = lastOf(b);
    if (j < 0 || t > b.t[j]) { push(b, t, add.o[i], add.h[i], add.l[i], add.c[i], add.v[i]); added++; continue; }
    while (j >= 0 && b.t[j] > t) j--;
    if (j >= 0 && b.t[j] === t) for (const k of KEYS) b[k][j] = add[k][i];
  }
  return added;
}
// Lays a long run of bars over `b` and fills any holes in it, as after the computer slept.
export function overlay(b, add) {
  const n = b.t.length, m = add.t.length, out = emptyBars();
  if (!m) return 0;
  for (let i = 0, j = 0; i < n || j < m;) {
    const fresh = i >= n || (j < m && add.t[j] <= b.t[i]), s = fresh ? add : b, k = fresh ? j : i;
    if (fresh && i < n && add.t[j] === b.t[i]) i++;
    if (fresh) j++; else i++;
    push(out, s.t[k], s.o[k], s.h[k], s.l[k], s.c[k], s.v[k]);
  }
  for (const k of KEYS) b[k] = out[k];
  return b.t.length - n;
}
// Puts older bars in front. Returns how many were added.
export function prepend(b, older) {
  const first = b.t[0] ?? Infinity;
  let n = 0;
  while (n < older.t.length && older.t[n] < first) n++;
  for (const k of KEYS) b[k] = older[k].slice(0, n).concat(b[k]);
  return n;
}

// Builds longer bars from shorter ones. Intraday buckets start at the trading day's open,
// so a 4-hour gold candle opens at 18:00 New York. Daily and longer carry a calendar date.
export function aggregate(b, tf, roll) {
  const out = emptyBars(), { n, unit } = parseTf(tf), sec = tfSec(tf), date = (y, m) => Date.UTC(y, m, 1) / 1000;
  let key = null, start = 0, day = null;
  for (let i = 0; i < b.t.length; i++) {
    const t = b.t[i], d = b.daily ? Math.floor(t / 86400) : tradingDay(t, roll);
    if (d !== day) { day = d; if (sec < 86400) start = dayStart(t, roll); }
    let k, time;
    if (unit === 'Y' || unit === 'M') {
      const x = new Date(d * 86400000), Y = x.getUTCFullYear(), at = unit === 'Y' ? Math.floor(Y / n) * n * 12 : Math.floor((Y * 12 + x.getUTCMonth()) / n) * n;
      k = at; time = date(Math.floor(at / 12), at % 12);
    } else if (unit === 'W') { k = Math.floor(weekOf(d) / n); time = (k * n * 7 - 3) * 86400; }
    else if (unit === 'D') { k = n === 1 ? d : Math.floor((weekOf(d) * 5 + Math.min(4, (d + 3) % 7)) / n); time = d * 86400; }
    else { const s = Math.floor((t - start) / sec); k = d * 100000 + s; time = start + s * sec; }
    const j = lastOf(out);
    if (k !== key) { push(out, time, b.o[i], b.h[i], b.l[i], b.c[i], b.v[i]); key = k; } else {
      if (b.h[i] > out.h[j]) out.h[j] = b.h[i];
      if (b.l[i] < out.l[j]) out.l[j] = b.l[i];
      out.c[j] = b.c[i]; out.v[j] += b.v[i] || 0;
    }
  }
  return out;
}
// Where intraday buckets are counted from: the turnover for round-the-clock markets,
// the first half hour with trading for cash markets.
const opens = new Map();
function dayStart(t, roll) {
  const w = t + TA.tzOffset(roll.tz, t), shifted = w + (24 - roll.hour) * 3600;
  if (roll.hour !== 24) return t - (shifted % 86400);
  const key = roll.tz + Math.floor(w / 86400);
  if (!opens.has(key) || t < opens.get(key)) opens.set(key, t - (w % 1800));
  return opens.get(key);
}

// Typed copy with trading day and week numbers, the shape every study reads.
export function pack(b, roll, sec) {
  const n = b.t.length, d = {};
  for (const k of KEYS) d[k] = Float64Array.from(b[k]);
  d.day = new Float64Array(n); d.week = new Float64Array(n);
  for (let i = 0; i < n; i++) { d.day[i] = sec >= 86400 ? Math.floor(b.t[i] / 86400) : tradingDay(b.t[i], roll); d.week[i] = weekOf(d.day[i]); }
  return d;
}
// Bar times to come: the last week's pattern repeated, so weekends and breaks stay skipped.
export function futureTimes(b, tf, count) {
  const n = b.t.length, out = [], { n: k, unit } = parseTf(tf), sec = tfSec(tf);
  if (!n) return out;
  const last = b.t[n - 1], at = new Date(last * 1000);
  if (unit === 'Y' || unit === 'M') { const m = unit === 'Y' ? 12 * k : k; for (let i = 1; i <= count; i++) out.push(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + i * m, 1) / 1000); return out; }
  if (unit === 'W') { for (let i = 1; i <= count; i++) out.push(last + i * sec); return out; }
  if (unit === 'D' && k > 1) { for (let t = last, left = k; out.length < count;) { t += 86400; const wd = new Date(t * 1000).getUTCDay(); if (wd === 0 || wd === 6) continue; if (--left === 0) { out.push(t); left = k; } } return out; }
  let from = n - 1;
  while (from > 0 && b.t[from - 1] > last - 604800) from--;
  const week = b.t.slice(from);
  if (last - week[0] < 86400 * 4 || week.length < 3) { for (let i = 1; i <= count; i++) out.push(last + i * sec); return out; }
  for (let w = 1; out.length < count && w < 200; w++) for (const t of week) { if (out.length >= count) break; const x = t + w * 604800; if (x > last) out.push(x); }
  return out;
}
