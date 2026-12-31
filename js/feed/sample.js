// Simulated prices for looking around without a data connection. Price is a fixed
// function of time, so every timeframe agrees and a reload shows the same chart.
import { TA } from '../ta.js';
import { now, tfSec } from '../util.js';
import { emptyBars, push, tradingDay } from '../bars.js';
import { onSchedule } from '../catalog.js';

const NY = 'America/New_York', ROLL = { tz: NY, hour: 17 }, REF = Date.UTC(2026, 11, 31) / 1000;
const COUNT = { '1s': 3600, '5s': 3600, '1m': 2600, '5m': 3200, '15m': 3000, '30m': 3000, '1h': 3600, '1D': 1500, '1Dx': 6600 };
const DRIFT = { metal: 0.16, index: 0.1, fx: 0 };

const seedOf = (id) => { let s = 2166136261; for (const ch of id) s = Math.imul(s ^ ch.charCodeAt(0), 16777619); return s | 0; };
function hash(seed, k, i) {
  let x = Math.imul((i | 0) ^ (seed + Math.imul(k, 374761393)), 668265263);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 2147483648 - 1;
}
const fat = (u) => u * (0.75 + 1.1 * u * u);
function noise(seed, k, x) {
  const i = Math.floor(x), f = x - i, a = fat(hash(seed, k, i));
  return a + (fat(hash(seed, k, i + 1)) - a) * f * f * (3 - 2 * f);
}
// How busy the market is at this hour, New York time.
const HOURS = [0.62, 0.62, 0.8, 1.15, 1.2, 1.1, 1.05, 1.15, 1.5, 1.85, 1.9, 1.55, 1.25, 1.2, 1.35, 1.5, 0.9, 0.5, 0.55, 0.6, 0.75, 0.72, 0.66, 0.62];
const wall = (t) => t + TA.tzOffset(NY, t);
const activity = (t) => { const w = wall(t) / 3600, a = Math.floor(w), f = w - a; return HOURS[((a % 24) + 24) % 24] * (1 - f) + HOURS[(((a + 1) % 24) + 24) % 24] * f; };

const cache = new Map();
function model(m) {
  if (!cache.has(m.id)) {
    const seed = seedOf(m.id), a = (m.vol || 0.2) / 590 / 2.2, oct = m.bounded ? 15 : 21;
    cache.set(m.id, { seed, a, oct, zero: raw(seed, a, oct, REF) });
  }
  return cache.get(m.id);
}
function raw(seed, a, oct, t) {
  const q = activity(t), min = t / 60;
  let s = 0;
  // Periods run from about a second to a few years.
  for (let k = -6; k < oct; k++) s += Math.sqrt(2 ** k) * noise(seed, k + 50, min / 2 ** k + (hash(seed, k + 50, 9) + 1) * 0.5) * (k < 6 ? q : 1);
  return a * s;
}
export function samplePrice(m, t) {
  const x = model(m);
  return m.base * Math.exp(raw(x.seed, x.a, x.oct, t) - x.zero + (DRIFT[m.kind] || 0) * (t - REF) / 31557600);
}
export const sampleOpen = (m, t) => onSchedule({ kind: m.kind, roll: m.kind === 'fx' ? ROLL : { tz: NY, hour: 18 } }, t);

function makeBar(m, out, t0, sec, end, rough = false) {
  const x = model(m), steps = sec >= 86400 ? (rough ? 9 : 40) : sec < 60 ? 4 : 14, step = sec / steps, stop = Math.min(t0 + sec, end);
  const o = samplePrice(m, t0), c = samplePrice(m, stop);
  let h = Math.max(o, c), l = Math.min(o, c);
  for (let t = t0 + step; t < stop; t += step) { const p = samplePrice(m, t); if (p > h) h = p; if (p < l) l = p; }
  const i = Math.floor(t0 / sec), wick = x.a * Math.sqrt(sec / 60) * o * 0.5;
  if (stop === t0 + sec) { h += wick * Math.max(0, hash(x.seed, 40, i)); l -= wick * Math.max(0, hash(x.seed, 41, i)); }
  const r = 10 ** (m.digits ?? 2), f = (v) => Math.round(v * r) / r;
  let v = 0;
  if (m.kind !== 'fx' && m.id !== 'DXY' && m.id !== 'VIX') {
    const usual = 260 * (sec / 60) ** 0.95 * (sec >= 86400 ? 1 : activity(t0)), run = Math.abs(c / o - 1) / (x.a * 2.2 * Math.sqrt(sec / 60));
    v = usual * (0.45 + 0.4 * Math.min(3, run)) * (1 + 0.45 * hash(x.seed, 42, i));
    if (hash(x.seed, 43, i) > 0.955) v *= 2.6 + hash(x.seed, 44, i);
    v = Math.round(v * Math.max(0.02, (stop - t0) / sec));
  }
  push(out, t0, f(o), f(h), f(l), f(c), v);
}

function build(m, tf, count, before) {
  const sec = tfSec(tf), t1 = Math.min(now(), before ?? Infinity), times = [];
  if (sec >= 86400) {
    let d = tradingDay(t1, ROLL);
    if (before !== undefined) d = Math.floor(before / 86400) - 1;
    for (; times.length < count; d--) { const wd = ((d + 4) % 7 + 7) % 7; if (wd !== 0 && wd !== 6) times.push(d); }
    times.reverse();
    const out = emptyBars();
    for (const day of times) {
      const noon = day * 86400 + 43200, start = day * 86400 - 7 * 3600 - TA.tzOffset(NY, noon);
      if (start > t1) continue;
      makeBar(m, out, start, 86400, now(), tf === '1Dx' && times.length > 50);
      out.t[out.t.length - 1] = day * 86400;
    }
    out.daily = true;
    return out;
  }
  let t = Math.floor(t1 / sec) * sec;
  if (before !== undefined && t >= before) t -= sec;
  for (let guard = 0; times.length < count && guard < count * 4; guard++, t -= sec) if (sampleOpen(m, t)) times.push(t);
  const out = emptyBars();
  for (let i = times.length - 1; i >= 0; i--) makeBar(m, out, times[i], sec, now());
  return out;
}

export function sampleFeed() {
  const hasVolume = (m) => m.kind !== 'fx' && m.id !== 'DXY' && m.id !== 'VIX';
  return {
    id: 'sample', name: 'Made-up prices', live: false, seconds: true, pollBars: () => 1, pollQuotes: 1,
    info: (m) => ({ roll: m.kind === 'fx' ? ROLL : { tz: NY, hour: 18 }, digits: m.digits, detail: 'simulated', volume: hasVolume(m) }),
    async history(m, tf) { return build(m, tf, COUNT[tf] || 2000); },
    async older(m, tf, before) { return build(m, tf, COUNT[tf] || 2000, before); },
    async latest(m, tf) { return build(m, tf, tfSec(tf) < 60 ? 6 : 3); },
    async quotes(list) {
      const t = now();
      return list.map((m) => {
        const d = build(m, '1D', 2), open = sampleOpen(m, t), spark = [], from = d.t[1] - 7 * 3600 - TA.tzOffset(NY, d.t[1] + 43200), to = Math.min(t, from + 86400);
        for (let i = 0; i <= 40; i++) spark.push(samplePrice(m, from + ((to - from) * i) / 40));
        return { id: m.id, price: d.c[1], prev: d.c[0], high: d.h[1], low: d.l[1], time: open ? t : null, open, spark };
      });
    },
    async search() { return []; },
  };
}
