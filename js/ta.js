// Indicator maths. Everything lives inside one factory with no outside
// references, so the same source can be handed to the script worker as text.
// Series are Float64Array, NaN means "no value yet".
export function taLib() {
  const F = Float64Array;
  const blank = (n) => new F(n).fill(NaN);
  const bad = (v) => v !== v;

  // ---------- averages ----------
  function sma(src, len) {
    const n = src.length, out = blank(n);
    let sum = 0, run = 0;
    for (let i = 0; i < n; i++) {
      const v = src[i];
      if (bad(v)) { sum = 0; run = 0; continue; }
      sum += v;
      if (++run > len) { sum -= src[i - len]; run = len; }
      if (run === len) out[i] = sum / len;
    }
    return out;
  }

  // Exponential smoothing seeded with the simple average of the first `len` values.
  function smooth(src, len, k) {
    const n = src.length, out = blank(n);
    let prev = NaN, sum = 0, run = 0;
    for (let i = 0; i < n; i++) {
      const v = src[i];
      if (bad(v)) {
        if (!bad(prev)) out[i] = prev; else { sum = 0; run = 0; }
        continue;
      }
      if (!bad(prev)) { prev += k * (v - prev); out[i] = prev; }
      else { sum += v; if (++run === len) { prev = sum / len; out[i] = prev; } }
    }
    return out;
  }
  const ema = (src, len) => smooth(src, len, 2 / (len + 1));
  const rma = (src, len) => smooth(src, len, 1 / len);

  function wma(src, len) {
    const n = src.length, out = blank(n), w = len * (len + 1) / 2;
    let run = 0;
    for (let i = 0; i < n; i++) {
      if (bad(src[i])) { run = 0; continue; }
      if (++run < len) continue;
      let s = 0;
      for (let j = 0; j < len; j++) s += src[i - j] * (len - j);
      out[i] = s / w;
    }
    return out;
  }
  function hma(src, len) {
    const half = wma(src, Math.max(1, Math.round(len / 2))), full = wma(src, len);
    return wma(map2(half, full, (a, b) => 2 * a - b), Math.max(1, Math.round(Math.sqrt(len))));
  }
  function dema(src, len) {
    const a = ema(src, len), b = ema(a, len);
    return map2(a, b, (x, y) => 2 * x - y);
  }
  function tema(src, len) {
    const a = ema(src, len), b = ema(a, len), c = ema(b, len), out = blank(src.length);
    for (let i = 0; i < out.length; i++) out[i] = 3 * a[i] - 3 * b[i] + c[i];
    return out;
  }
  function vwma(src, vol, len) {
    const pv = sma(map2(src, vol, (a, b) => a * b), len), v = sma(vol, len);
    return map2(pv, v, (a, b) => (b ? a / b : NaN));
  }
  function kama(src, len, fast = 2, slow = 30) {
    const n = src.length, out = blank(n), f = 2 / (fast + 1), s = 2 / (slow + 1);
    let prev = NaN;
    for (let i = len; i < n; i++) {
      const dir = Math.abs(src[i] - src[i - len]);
      let path = 0;
      for (let j = 0; j < len; j++) path += Math.abs(src[i - j] - src[i - j - 1]);
      if (bad(dir) || bad(path)) continue;
      const er = path ? dir / path : 0, k = (er * (f - s) + s) ** 2;
      if (bad(prev)) prev = src[i - 1];
      prev += k * (src[i] - prev);
      out[i] = prev;
    }
    return out;
  }
  const MA = { SMA: sma, EMA: ema, RMA: rma, WMA: wma, HMA: hma, DEMA: dema, TEMA: tema, KAMA: kama };
  const ma = (type, src, len) => (MA[type] || sma)(src, len);

  // ---------- windows ----------
  function extreme(src, len, better) {
    const n = src.length, out = blank(n), q = [];
    let head = 0, run = 0;
    for (let i = 0; i < n; i++) {
      const v = src[i];
      if (bad(v)) { q.length = 0; head = 0; run = 0; continue; }
      while (q.length > head && !better(src[q[q.length - 1]], v)) q.pop();
      q.push(i);
      if (q[head] <= i - len) head++;
      if (++run >= len) out[i] = src[q[head]];
      if (head > 2048) { q.splice(0, head); head = 0; }
    }
    return out;
  }
  const highest = (src, len) => extreme(src, len, (a, b) => a > b);
  const lowest = (src, len) => extreme(src, len, (a, b) => a < b);

  function sinceExtreme(src, len, high) {
    const n = src.length, out = blank(n);
    for (let i = len; i < n; i++) {
      let best = 0;
      for (let j = 1; j <= len; j++) {
        const a = src[i - j], b = src[i - best];
        if (high ? a > b : a < b) best = j;
      }
      out[i] = best;
    }
    return out;
  }
  function stdev(src, len) {
    const n = src.length, out = blank(n), m = sma(src, len);
    for (let i = 0; i < n; i++) {
      if (bad(m[i])) continue;
      let s = 0;
      for (let j = 0; j < len; j++) { const d = src[i - j] - m[i]; s += d * d; }
      out[i] = Math.sqrt(s / len);
    }
    return out;
  }
  function rollingSum(src, len) {
    const m = sma(src, len);
    for (let i = 0; i < m.length; i++) m[i] *= len;
    return m;
  }
  function cum(src) {
    const out = new F(src.length);
    let s = 0;
    for (let i = 0; i < src.length; i++) { if (!bad(src[i])) s += src[i]; out[i] = s; }
    return out;
  }
  // Least-squares line over the last `len` values: value at the last bar, slope, residual deviation.
  function linreg(src, len) {
    const n = src.length, value = blank(n), slope = blank(n), dev = blank(n);
    const sx = len * (len - 1) / 2, sxx = (len - 1) * len * (2 * len - 1) / 6, den = len * sxx - sx * sx;
    let run = 0;
    for (let i = 0; i < n; i++) {
      if (bad(src[i])) { run = 0; continue; }
      if (++run < len) continue;
      let sy = 0, sxy = 0;
      for (let j = 0; j < len; j++) { const y = src[i - len + 1 + j]; sy += y; sxy += j * y; }
      const m = den ? (len * sxy - sx * sy) / den : 0, b = (sy - m * sx) / len;
      let e = 0;
      for (let j = 0; j < len; j++) { const d = src[i - len + 1 + j] - (b + m * j); e += d * d; }
      value[i] = b + m * (len - 1); slope[i] = m; dev[i] = Math.sqrt(e / len);
    }
    return { value, slope, dev };
  }

  // ---------- elementwise ----------
  const at = (x, i) => (typeof x === 'number' ? x : x[i]);
  const lenOf = (...xs) => { for (const x of xs) if (x && typeof x !== 'number' && x.length !== undefined) return x.length; return 0; };
  function map(src, fn) { const out = new F(src.length); for (let i = 0; i < out.length; i++) out[i] = fn(src[i], i); return out; }
  function map2(a, b, fn) { const n = lenOf(a, b), out = new F(n); for (let i = 0; i < n; i++) out[i] = fn(at(a, i), at(b, i), i); return out; }
  const add = (a, b) => map2(a, b, (x, y) => x + y);
  const sub = (a, b) => map2(a, b, (x, y) => x - y);
  const mul = (a, b) => map2(a, b, (x, y) => x * y);
  const div = (a, b) => map2(a, b, (x, y) => (y ? x / y : NaN));
  function shift(src, k) {
    const n = src.length, out = blank(n);
    for (let i = 0; i < n; i++) { const j = i - k; if (j >= 0 && j < n) out[i] = src[j]; }
    return out;
  }
  const change = (src, k = 1) => map(src, (v, i) => (i >= k ? v - src[i - k] : NaN));
  function crossUp(a, b) {
    const n = lenOf(a, b), out = new Uint8Array(n);
    for (let i = 1; i < n; i++) out[i] = at(a, i) > at(b, i) && at(a, i - 1) <= at(b, i - 1) ? 1 : 0;
    return out;
  }
  function crossDown(a, b) {
    const n = lenOf(a, b), out = new Uint8Array(n);
    for (let i = 1; i < n; i++) out[i] = at(a, i) < at(b, i) && at(a, i - 1) >= at(b, i - 1) ? 1 : 0;
    return out;
  }

  // ---------- ranges and trend ----------
  function trueRange(h, l, c) {
    const n = c.length, out = new F(n);
    for (let i = 0; i < n; i++) {
      out[i] = i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i];
    }
    return out;
  }
  // Wilder's version starts from the second bar, where a previous close exists.
  function atr(h, l, c, len) {
    const tr = trueRange(h, l, c);
    if (tr.length) tr[0] = NaN;
    return rma(tr, len);
  }
  function adx(h, l, c, len, smoothLen = len) {
    const n = c.length, up = blank(n), dn = blank(n), tr = trueRange(h, l, c);
    if (n) tr[0] = NaN;
    for (let i = 1; i < n; i++) {
      const u = h[i] - h[i - 1], d = l[i - 1] - l[i];
      up[i] = u > d && u > 0 ? u : 0;
      dn[i] = d > u && d > 0 ? d : 0;
    }
    const a = rma(tr, len), p = rma(up, len), m = rma(dn, len);
    const plus = blank(n), minus = blank(n), dx = blank(n);
    for (let i = 0; i < n; i++) {
      if (bad(a[i])) continue;
      plus[i] = a[i] ? 100 * p[i] / a[i] : 0;
      minus[i] = a[i] ? 100 * m[i] / a[i] : 0;
      const s = plus[i] + minus[i];
      dx[i] = s ? 100 * Math.abs(plus[i] - minus[i]) / s : 0;
    }
    return { plus, minus, adx: rma(dx, smoothLen) };
  }
  function supertrend(h, l, c, len, mult) {
    const n = c.length, a = atr(h, l, c, len), line = blank(n), dir = new Int8Array(n);
    let up = NaN, dn = NaN, d = 1;
    for (let i = 0; i < n; i++) {
      if (bad(a[i])) continue;
      const mid = (h[i] + l[i]) / 2, bu = mid + mult * a[i], bl = mid - mult * a[i];
      const pc = i ? c[i - 1] : c[i];
      up = bad(up) || bu < up || pc > up ? bu : up;
      dn = bad(dn) || bl > dn || pc < dn ? bl : dn;
      if (d === 1 && c[i] < dn) d = -1;
      else if (d === -1 && c[i] > up) d = 1;
      dir[i] = d;
      line[i] = d === 1 ? dn : up;
    }
    return { line, dir };
  }
  function psar(h, l, step = 0.02, inc = 0.02, max = 0.2) {
    const n = h.length, out = blank(n), dir = new Int8Array(n);
    if (n < 2) return { sar: out, dir };
    let long = h[1] + l[1] >= h[0] + l[0], ep = long ? h[1] : l[1], sar = long ? l[0] : h[0], af = step;
    out[1] = sar; dir[1] = long ? 1 : -1;
    for (let i = 2; i < n; i++) {
      sar += af * (ep - sar);
      if (long) sar = Math.min(sar, l[i - 1], l[i - 2]); else sar = Math.max(sar, h[i - 1], h[i - 2]);
      if (long ? l[i] <= sar : h[i] >= sar) {
        sar = long ? Math.max(ep, h[i], h[i - 1]) : Math.min(ep, l[i], l[i - 1]);
        long = !long; ep = long ? h[i] : l[i]; af = step;
      } else if (long ? h[i] > ep : l[i] < ep) {
        ep = long ? h[i] : l[i]; af = Math.min(max, af + inc);
      }
      out[i] = sar; dir[i] = long ? 1 : -1;
    }
    return { sar: out, dir };
  }
  const midline = (h, l, len) => map2(highest(h, len), lowest(l, len), (a, b) => (a + b) / 2);

  // ---------- oscillators ----------
  function rsi(src, len) {
    const n = src.length, up = blank(n), dn = blank(n);
    for (let i = 1; i < n; i++) {
      const d = src[i] - src[i - 1];
      if (bad(d)) continue;
      up[i] = d > 0 ? d : 0; dn[i] = d < 0 ? -d : 0;
    }
    return map2(rma(up, len), rma(dn, len), (g, s) => (bad(g) ? NaN : s === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / s)));
  }
  function macd(src, fast, slow, sig) {
    const line = map2(ema(src, fast), ema(src, slow), (a, b) => a - b), signal = ema(line, sig);
    return { line, signal, hist: map2(line, signal, (a, b) => a - b) };
  }
  function stoch(h, l, c, len, smoothK, smoothD) {
    const hh = highest(h, len), ll = lowest(l, len);
    const raw = map(c, (v, i) => (hh[i] === ll[i] ? 50 : 100 * (v - ll[i]) / (hh[i] - ll[i])));
    const k = sma(raw, smoothK);
    return { k, d: sma(k, smoothD) };
  }
  function cci(h, l, c, len) {
    const n = c.length, tp = map(c, (v, i) => (h[i] + l[i] + v) / 3), m = sma(tp, len), out = blank(n);
    for (let i = len - 1; i < n; i++) {
      let dev = 0;
      for (let j = 0; j < len; j++) dev += Math.abs(tp[i - j] - m[i]);
      dev /= len;
      out[i] = dev ? (tp[i] - m[i]) / (0.015 * dev) : 0;
    }
    return out;
  }
  const roc = (src, len) => map(src, (v, i) => (i >= len && src[i - len] ? 100 * (v / src[i - len] - 1) : NaN));
  const mom = (src, len) => change(src, len);
  function williams(h, l, c, len) {
    const hh = highest(h, len), ll = lowest(l, len);
    return map(c, (v, i) => (hh[i] === ll[i] ? -50 : -100 * (hh[i] - v) / (hh[i] - ll[i])));
  }
  function trix(src, len) {
    const e = ema(ema(ema(src, len), len), len);
    return map(e, (v, i) => (i && e[i - 1] ? 100 * (v / e[i - 1] - 1) : NaN));
  }
  function choppiness(h, l, c, len) {
    const s = rollingSum(trueRange(h, l, c), len), hh = highest(h, len), ll = lowest(l, len), k = Math.log10(len);
    return map(c, (_, i) => (hh[i] > ll[i] ? 100 * Math.log10(s[i] / (hh[i] - ll[i])) / k : NaN));
  }

  // ---------- volume ----------
  function obv(c, v) {
    const out = new F(c.length);
    for (let i = 1; i < c.length; i++) out[i] = out[i - 1] + Math.sign(c[i] - c[i - 1]) * (v[i] || 0);
    return out;
  }
  function mfi(h, l, c, v, len) {
    const n = c.length, up = blank(n), dn = blank(n);
    let prev = NaN;
    for (let i = 0; i < n; i++) {
      const tp = (h[i] + l[i] + c[i]) / 3;
      if (i) { up[i] = tp > prev ? tp * v[i] : 0; dn[i] = tp < prev ? tp * v[i] : 0; }
      prev = tp;
    }
    return map2(rollingSum(up, len), rollingSum(dn, len), (a, b) => (bad(a) ? NaN : a + b > 1e-9 ? 100 * a / (a + b) : 50));
  }
  function cmf(h, l, c, v, len) {
    const flow = map(c, (x, i) => (h[i] === l[i] ? 0 : ((2 * x - h[i] - l[i]) / (h[i] - l[i])) * v[i]));
    return div(rollingSum(flow, len), rollingSum(v, len));
  }
  // Volume-weighted average since each new `group` id, with its deviation.
  function vwap(h, l, c, v, group) {
    const n = c.length, mid = blank(n), dev = blank(n);
    let any = false;
    for (let i = 0; i < n && !any; i++) any = v[i] > 0;
    let pv = 0, pvv = 0, vv = 0;
    for (let i = 0; i < n; i++) {
      if (!i || group[i] !== group[i - 1]) { pv = 0; pvv = 0; vv = 0; }
      const tp = (h[i] + l[i] + c[i]) / 3, w = any ? v[i] || 0 : 1;
      pv += tp * w; pvv += tp * tp * w; vv += w;
      if (vv > 0) { mid[i] = pv / vv; dev[i] = Math.sqrt(Math.max(0, pvv / vv - mid[i] ** 2)); }
    }
    return { mid, dev, weighted: any };
  }

  // Volume by price for bars from..to. Each bar's volume is spread over the rows its range
  // covers. The value area grows from the busiest row, two rows at a time, to `share` of it all.
  function profile(b, from, to, rows, share = 0.7) {
    const { o, h, l, c, v } = b;
    let lo = Infinity, hi = -Infinity, any = false;
    for (let i = from; i <= to; i++) { if (h[i] > hi) hi = h[i]; if (l[i] < lo) lo = l[i]; if (v[i] > 0) any = true; }
    if (lo === Infinity) return null;
    if (hi <= lo) { const pad = Math.abs(lo) * 1e-5 || 1e-5; hi += pad; lo -= pad; }
    const size = (hi - lo) / rows, sum = new F(rows), up = new F(rows), last = rows - 1;
    for (let i = from; i <= to; i++) {
      const w = any ? v[i] || 0 : 1, a = (l[i] - lo) / size, z = (h[i] - lo) / size, r0 = Math.min(last, Math.floor(a)), r1 = Math.min(last, Math.floor(z)), rise = c[i] >= o[i];
      if (!w) continue;
      for (let r = r0; r <= r1; r++) { const part = r0 === r1 ? w : (w * (Math.min(z, r + 1) - Math.max(a, r))) / (z - a); sum[r] += part; if (rise) up[r] += part; }
    }
    let poc = 0, total = 0;
    for (let r = 0; r < rows; r++) { total += sum[r]; if (sum[r] > sum[poc] * (1 + 1e-12) || (sum[r] === sum[poc] && Math.abs(r - last / 2) < Math.abs(poc - last / 2))) poc = r; }
    if (!total) return null;
    let x0 = poc, x1 = poc, got = sum[poc];
    while (got < total * share && (x0 > 0 || x1 < last)) {
      const above = x1 < last ? sum[x1 + 1] + (x1 + 2 <= last ? sum[x1 + 2] : 0) : -1, below = x0 > 0 ? sum[x0 - 1] + (x0 - 2 >= 0 ? sum[x0 - 2] : 0) : -1;
      if (above >= below) { got += above; x1 = Math.min(last, x1 + 2); } else { got += below; x0 = Math.max(0, x0 - 2); }
    }
    return { lo, hi, size, sum, up, total, poc, from: x0, to: x1, pocPrice: lo + (poc + 0.5) * size, areaHigh: lo + (x1 + 1) * size, areaLow: lo + x0 * size, weighted: any };
  }

  // ---------- structure ----------
  // Swing points: a new leg starts once price turns by `size` (a price distance per bar).
  function zigzag(h, l, size) {
    const n = h.length, pts = [];
    if (!n) return pts;
    let dir = 0, hi = 0, lo = 0;
    for (let i = 1; i < n; i++) {
      const s = at(size, i);
      if (bad(s)) { hi = lo = i; continue; }
      if (h[i] > h[hi]) hi = i;
      if (l[i] < l[lo]) lo = i;
      if (dir <= 0 && h[i] - l[lo] >= s && lo < i) { pts.push({ i: lo, p: l[lo], up: false }); dir = 1; hi = i; lo = i; }
      else if (dir >= 0 && h[hi] - l[i] >= s && hi < i) { pts.push({ i: hi, p: h[hi], up: true }); dir = -1; lo = i; hi = i; }
      else if (dir > 0 && h[i] >= h[hi]) lo = i;
      else if (dir < 0 && l[i] <= l[lo]) hi = i;
    }
    if (dir > 0) pts.push({ i: hi, p: h[hi], up: true, open: true });
    if (dir < 0) pts.push({ i: lo, p: l[lo], up: false, open: true });
    return pts;
  }
  function heikin(o, h, l, c) {
    const n = c.length, O = new F(n), H = new F(n), L = new F(n), C = new F(n);
    for (let i = 0; i < n; i++) {
      C[i] = (o[i] + h[i] + l[i] + c[i]) / 4;
      O[i] = i ? (O[i - 1] + C[i - 1]) / 2 : (o[i] + c[i]) / 2;
      H[i] = Math.max(h[i], O[i], C[i]); L[i] = Math.min(l[i], O[i], C[i]);
    }
    return { o: O, h: H, l: L, c: C };
  }

  // ---------- clocks ----------
  const dayMemo = new Map(), hourMemo = new Map(), fmts = new Map();
  function exactOffset(tz, ts) {
    if (tz === 'local') return -new Date(ts * 1000).getTimezoneOffset() * 60;
    let f = fmts.get(tz);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
      fmts.set(tz, f);
    }
    const p = {};
    for (const x of f.formatToParts(new Date(ts * 1000))) p[x.type] = +x.value;
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - Math.floor(ts);
  }
  // Seconds to add to a UTC timestamp to read it as wall-clock time in `tz`.
  function tzOffset(tz, ts) {
    if (tz === 'UTC') return 0;
    const day = Math.floor(ts / 86400), key = tz + day;
    let m = dayMemo.get(key);
    if (m === undefined) {
      const a = exactOffset(tz, day * 86400), b = exactOffset(tz, day * 86400 + 86399);
      m = a === b ? a : null;
      dayMemo.set(key, m);
    }
    if (m !== null) return m;
    const slot = Math.floor(ts / 900), k2 = tz + ':' + slot;
    let v = hourMemo.get(k2);
    if (v === undefined) { v = exactOffset(tz, slot * 900); hourMemo.set(k2, v); }
    return v;
  }
  const hm = (s) => { const [a, b] = String(s).split(':'); return (+a) * 60 + (+b || 0); };
  // 1 while the bar opens inside [from, to) on the clock of `tz`; may wrap past midnight.
  function inSession(time, from, to, tz) {
    const a = hm(from), b = hm(to), out = new Uint8Array(time.length);
    for (let i = 0; i < time.length; i++) {
      const w = time[i] + tzOffset(tz, time[i]), m = Math.floor((((w % 86400) + 86400) % 86400) / 60);
      out[i] = (a <= b ? m >= a && m < b : m >= a || m < b) ? 1 : 0;
    }
    return out;
  }

  return {
    blank, sma, ema, rma, wma, hma, dema, tema, vwma, kama, ma, highest, lowest, sinceExtreme, stdev, rollingSum, cum, linreg,
    map, map2, add, sub, mul, div, shift, change, crossUp, crossDown,
    trueRange, atr, adx, supertrend, psar, midline, rsi, macd, stoch, cci, roc, mom, williams, trix, choppiness,
    obv, mfi, cmf, vwap, profile, zigzag, heikin, tzOffset, inSession, hm,
  };
}
export const TA = taLib();
