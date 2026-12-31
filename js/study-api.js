// The small language every study is written in, built-in or your own.
// `studyRuntime` has no outside references: the script worker gets it as text.
export function studyRuntime(TA) {
  const LIMIT = { boxes: 600, segs: 1200, marks: 4000, inputs: 40, plots: 40 };
  const seconds = (name) => { const m = /^(\d+)(s|m|h|D|W)$/.exec(name); return m ? m[1] * { s: 1, m: 60, h: 3600, D: 86400, W: 604800 }[m[2]] : 0; };
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'x';

  return function run(fn, data, values = {}, env = {}) {
    const { o, h, l, c, v, t, day, week } = data, n = c.length;
    const out = {
      name: '', short: '', pane: 'price', digits: null, range: null, inputs: [], plots: [], fills: [], levels: [], marks: [],
      boxes: [], segs: [], shades: [], paint: null, table: null, alerts: [], notes: [], profiles: [],
    };
    const blank = () => TA.blank(n);
    const fail = (msg) => { throw new Error(msg); };
    const isSeries = (x) => x && typeof x === 'object' && typeof x.length === 'number';
    const series = (x, what) => {
      if (typeof x === 'number') return new Float64Array(n).fill(x);
      if (!isSeries(x)) fail(`${what} needs a series (one value per bar) or a number`);
      return x;
    };
    const flags = (cond, what) => {
      if (typeof cond === 'function') { const f = new Uint8Array(n); for (let i = 0; i < n; i++) f[i] = cond(i) ? 1 : 0; return f; }
      if (!isSeries(cond)) fail(`${what} needs a condition: a series of true and false values, or a function of the bar number`);
      return cond;
    };

    // ---------- settings ----------
    function input(label, def, opts = {}) {
      if (out.inputs.length >= LIMIT.inputs) fail('Too many inputs');
      const key = opts.key || slug(label);
      if (out.inputs.some((x) => x.key === key)) fail(`Two inputs share the name "${label}"`);
      const type = opts.type || (opts.options ? 'choice' : typeof def === 'boolean' ? 'switch' : typeof def === 'number' ? 'number' : 'text');
      out.inputs.push({ key, label: String(label), type, def, min: opts.min, max: opts.max, step: opts.step, options: opts.options });
      let val = values[key];
      if (val === undefined || val === null || val === '') val = def;
      if (type === 'number') {
        val = Number(val);
        if (!Number.isFinite(val)) val = def;
        if (Number.isInteger(def) && opts.step === undefined) val = Math.round(val);
        if (opts.min !== undefined) val = Math.max(opts.min, val);
        if (opts.max !== undefined) val = Math.min(opts.max, val);
      } else if (type === 'choice' && !opts.options.includes(val)) val = def;
      else if (type === 'switch') val = Boolean(val);
      return val;
    }
    const src = { open: o, high: h, low: l, close: c };
    const mid = (k) => {
      if (src[k]) return src[k];
      if (k === 'hl2') src[k] = TA.map2(h, l, (a, b) => (a + b) / 2);
      if (k === 'hlc3') src[k] = TA.map(c, (x, i) => (h[i] + l[i] + x) / 3);
      if (k === 'ohlc4') src[k] = TA.map(c, (x, i) => (o[i] + h[i] + l[i] + x) / 4);
      return src[k];
    };
    input.source = (label = 'Source', def = 'close') => mid(input(label, def, { options: ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'] }));
    input.color = (label, def) => input(label, def, { type: 'color' });

    // ---------- output ----------
    function title(name, opts = {}) {
      out.name = String(name); out.short = String(opts.short || name);
      out.pane = opts.pane === 'own' || opts.pane === 'under' ? opts.pane : 'price';
      if (opts.digits !== undefined) out.digits = opts.digits;
      if (opts.range) out.range = opts.range;
    }
    function encodeColors(colors) {
      if (!colors) return null;
      const list = [], idx = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const k = typeof colors === 'function' ? colors(i) : colors[i];
        if (!k) continue;
        let j = list.indexOf(k);
        if (j < 0) { if (list.length > 250) continue; list.push(k); j = list.length - 1; }
        idx[i] = j + 1;
      }
      return { list, idx };
    }
    function plot(name, values_, opts = {}) {
      if (out.plots.length >= LIMIT.plots) fail('Too many plots');
      const p = {
        key: opts.key || slug(name), name: String(name), values: series(values_, `plot "${name}"`), color: opts.color || null,
        width: opts.width || 2, style: opts.style || 'line', dash: Boolean(opts.dash), offset: opts.offset || 0, base: opts.base || 0,
        colors: encodeColors(opts.colors), show: opts.show !== false, legend: opts.legend !== false, scale: opts.scale !== false,
      };
      while (out.plots.some((q) => q.key === p.key)) p.key += '_';
      out.plots.push(p);
      return p;
    }
    function fill(a, b, opts = {}) {
      const pick = (x) => (x && isSeries(x.values) ? x.values : series(x, 'fill'));
      out.fills.push({ a: pick(a), b: pick(b), offset: (a && a.offset) || 0, color: opts.color || null, up: opts.up || null, down: opts.down || null, opacity: opts.opacity ?? 0.1, show: opts.show !== false });
    }
    const level = (value, opts = {}) => { out.levels.push({ value: Number(value), color: opts.color || 'muted', dash: opts.dash !== false, label: opts.label || '' }); };
    function pushMark(i, opts) {
      if (out.marks.length >= LIMIT.marks || i < 0 || i >= n) return;
      const pick = (x) => (typeof x === 'function' ? x(i) : x);
      out.marks.push({ i, at: opts.at || 'above', shape: pick(opts.shape) || 'dot', color: pick(opts.color) || 'ink', text: opts.text === undefined ? '' : String(pick(opts.text)), price: isSeries(opts.price) ? opts.price[i] : pick(opts.price) });
    }
    function mark(cond, opts = {}) {
      if (typeof cond === 'number') return pushMark(cond, opts);
      const f = flags(cond, 'mark');
      for (let i = 0; i < n; i++) if (f[i]) pushMark(i, opts);
    }
    function box(b) {
      if (out.boxes.length >= LIMIT.boxes) return;
      out.boxes.push({
        from: b.from, to: b.to === undefined || b.to === null ? null : b.to, top: Math.max(b.top, b.bottom), bottom: Math.min(b.top, b.bottom), color: b.color || 'ink',
        opacity: b.opacity ?? 0.12, label: b.label ? String(b.label) : '', mid: Boolean(b.mid), outline: b.outline !== false, scale: Boolean(b.scale),
      });
    }
    function line(s) {
      if (out.segs.length >= LIMIT.segs) return;
      out.segs.push({ from: s.from, a: s.a, to: s.to === undefined || s.to === null ? null : s.to, b: s.b === undefined ? s.a : s.b, color: s.color || 'ink', width: s.width || 1, dash: Boolean(s.dash), label: s.label ? String(s.label) : '', labelAt: s.labelAt || 'middle' });
    }
    function shade(cond, opts = {}) {
      const f = flags(cond, 'shade');
      for (let i = 0; i < n; i++) {
        if (!f[i]) continue;
        let j = i;
        while (j + 1 < n && f[j + 1]) j++;
        out.shades.push({ from: i, to: j, color: opts.color || 'ink', opacity: opts.opacity ?? 0.06 });
        i = j;
      }
    }
    function paint(cond, color) {
      const f = flags(cond, 'paint');
      if (!out.paint) out.paint = { list: [], idx: new Uint8Array(n) };
      let j = out.paint.list.indexOf(color);
      if (j < 0) { out.paint.list.push(color); j = out.paint.list.length - 1; }
      for (let i = 0; i < n; i++) if (f[i]) out.paint.idx[i] = j + 1;
    }
    const table = (rows, opts = {}) => { out.table = { title: opts.title || '', rows: rows.slice(0, 12).map((r) => r.slice(0, 5).map((x) => (x && typeof x === 'object' ? { text: String(x.text), color: x.color || null } : { text: String(x), color: null }))) }; };
    const alertWhen = (name, cond) => { out.alerts.push({ name: String(name), values: Uint8Array.from(flags(cond, 'alertWhen'), (x) => (x ? 1 : 0)) }); };
    const note = (text) => { if (out.notes.length < 3) out.notes.push(String(text)); };
    // Without from and to it covers whatever is on screen.
    const profile = (opts = {}) => { if (out.profiles.length < 120) out.profiles.push({ from: opts.from ?? null, to: opts.to ?? null, rows: opts.rows || 60, area: opts.area || 0.7, width: opts.width || 0.22, side: opts.side || 'right', lines: opts.lines !== false, carry: Boolean(opts.carry), label: Boolean(opts.label) }); };
    const volumeByPrice = (from, to, rows = 60, share = 0.7) => TA.profile({ o, h, l, c, v }, Math.max(0, from), Math.min(n - 1, to), rows, share);

    // ---------- conditions ----------
    const val = (x, i) => (typeof x === 'number' || typeof x === 'boolean' ? x : x[i]);
    const test = (f) => { const r = new Uint8Array(n); for (let i = 0; i < n; i++) r[i] = f(i) ? 1 : 0; return r; };
    const each = (f) => { for (let i = 0; i < n; i++) f(i); };
    const all = (...xs) => test((i) => xs.every((x) => val(x, i)));
    const any = (...xs) => test((i) => xs.some((x) => val(x, i)));
    const not = (x) => test((i) => !val(x, i));
    const above = (a, b) => test((i) => val(a, i) > val(b, i));
    const below = (a, b) => test((i) => val(a, i) < val(b, i));
    const when = (cond, a, b = NaN) => { const r = blank(); for (let i = 0; i < n; i++) r[i] = val(cond, i) ? val(a, i) : val(b, i); return r; };
    function barsSince(cond) { const r = blank(); let k = -1; for (let i = 0; i < n; i++) { if (val(cond, i)) k = i; if (k >= 0) r[i] = i - k; } return r; }
    function valueWhen(cond, s) { const r = blank(); let x = NaN; for (let i = 0; i < n; i++) { if (val(cond, i)) x = val(s, i); r[i] = x; } return r; }

    // Swing points. A swing at bar i is only known `right` bars later.
    function pivots(s, left, right, high) {
      const m = s.length, r = new Uint8Array(m);
      for (let i = left; i < m - right; i++) {
        const x = s[i];
        if (x !== x) continue;
        let ok = true;
        for (let j = i - left; ok && j < i; j++) if (high ? s[j] >= x : s[j] <= x) ok = false;
        for (let j = i + 1; ok && j <= i + right; j++) if (high ? s[j] > x : s[j] < x) ok = false;
        if (ok) r[i] = 1;
      }
      return r;
    }
    const swingHigh = (left = 5, right = left, s = h) => pivots(s, left, right, true);
    const swingLow = (left = 5, right = left, s = l) => pivots(s, left, right, false);

    // Groups the chart's bars into a higher timeframe. `first` and `last` map back to chart bars.
    function resample(name) {
      const sec = seconds(name);
      const chart = { open: o, high: h, low: l, close: c, volume: v, time: t, count: n, first: null, last: null, same: true };
      if (!sec || sec <= (env.tf || 0)) {
        chart.first = Int32Array.from({ length: n }, (_, i) => i); chart.last = chart.first;
        return chart;
      }
      const R = { open: [], high: [], low: [], close: [], volume: [], time: [], first: [], last: [] };
      let key = null, start = 0;
      for (let i = 0; i < n; i++) {
        if (!i || day[i] !== day[i - 1]) start = t[i];
        const k = sec >= 604800 ? week[i] : sec >= 86400 ? day[i] : day[i] * 1000 + Math.floor((t[i] - start) / sec);
        const j = R.open.length - 1;
        if (k !== key) {
          R.open.push(o[i]); R.high.push(h[i]); R.low.push(l[i]); R.close.push(c[i]); R.volume.push(v[i] || 0); R.time.push(t[i]); R.first.push(i); R.last.push(i);
          key = k;
        } else {
          if (h[i] > R.high[j]) R.high[j] = h[i];
          if (l[i] < R.low[j]) R.low[j] = l[i];
          R.close[j] = c[i]; R.volume[j] += v[i] || 0; R.last[j] = i;
        }
      }
      const res = { count: R.open.length, same: false };
      for (const k of ['open', 'high', 'low', 'close', 'volume', 'time']) res[k] = Float64Array.from(R[k]);
      res.first = Int32Array.from(R.first); res.last = Int32Array.from(R.last);
      return res;
    }
    // A higher-timeframe series on this chart, using only finished higher-timeframe bars.
    function higher(name, f) {
      const b = resample(name);
      const s = f(b);
      if (b.same) return s;
      const r = blank();
      for (let k = 0; k < b.count; k++) {
        const to = k + 1 < b.count ? b.last[k + 1] : n - 1;
        for (let i = b.last[k]; i <= to; i++) r[i] = k + 1 < b.count || i > b.last[k] ? s[k] : r[i];
      }
      return r;
    }

    const lib = {
      sma: TA.sma, ema: TA.ema, rma: TA.rma, wma: TA.wma, hma: TA.hma, dema: TA.dema, tema: TA.tema, kama: TA.kama, ma: TA.ma,
      vwma: (s, len) => TA.vwma(s, v, len), highest: TA.highest, lowest: TA.lowest, stdev: TA.stdev, sum: TA.rollingSum, cum: TA.cum, linreg: TA.linreg,
      add: TA.add, sub: TA.sub, mul: TA.mul, div: TA.div, map: TA.map, map2: TA.map2, shift: TA.shift, change: TA.change, crossUp: TA.crossUp, crossDown: TA.crossDown,
      rsi: TA.rsi, macd: TA.macd, roc: TA.roc, mom: TA.mom, trix: TA.trix,
      trueRange: () => TA.trueRange(h, l, c), atr: (len = 14, b) => (b ? TA.atr(b.high, b.low, b.close, len) : TA.atr(h, l, c, len)), adx: (len = 14, s) => TA.adx(h, l, c, len, s),
      supertrend: (len = 10, mult = 3) => TA.supertrend(h, l, c, len, mult), psar: (a, b, m) => TA.psar(h, l, a, b, m), midline: (len) => TA.midline(h, l, len),
      stoch: (len = 14, k = 3, d = 3) => TA.stoch(h, l, c, len, k, d), cci: (len = 20) => TA.cci(h, l, c, len), williams: (len = 14) => TA.williams(h, l, c, len),
      choppiness: (len = 14) => TA.choppiness(h, l, c, len), obv: () => TA.obv(c, v), mfi: (len = 14) => TA.mfi(h, l, c, v, len), cmf: (len = 20) => TA.cmf(h, l, c, v, len),
      vwap: (group = day) => TA.vwap(h, l, c, v, group), zigzag: (size) => TA.zigzag(h, l, size), sinceExtreme: TA.sinceExtreme,
      session: (from, to, tz = 'America/New_York') => TA.inSession(t, from, to, tz), tzOffset: TA.tzOffset, hm: TA.hm,
    };
    let volumeSeen = null;
    const api = {
      open: o, high: h, low: l, close: c, volume: v, time: t, day, week, bars: n, timeframe: env.tf || 0, market: env.market || {},
      get hl2() { return mid('hl2'); }, get hlc3() { return mid('hlc3'); }, get ohlc4() { return mid('ohlc4'); },
      get hasVolume() { if (volumeSeen === null) { let k = 0; for (let i = 0; i < n; i++) if (v[i] > 0) k++; volumeSeen = k > n * 0.2; } return volumeSeen; },
      title, input, plot, fill, level, mark, box, line, shade, paint, table, alertWhen, note, profile, volumeByPrice,
      blank, test, each, all, any, not, above, below, when, barsSince, valueWhen, swingHigh, swingLow, resample, higher, ...lib,
    };
    fn(api);
    if (!out.name) out.name = 'Untitled study';
    if (!out.short) out.short = out.name;
    return out;
  };
}

// Names a script can use without declaring them.
export const API_NAMES = [
  'open', 'high', 'low', 'close', 'volume', 'time', 'day', 'week', 'bars', 'timeframe', 'market', 'hl2', 'hlc3', 'ohlc4', 'hasVolume',
  'title', 'input', 'plot', 'fill', 'level', 'mark', 'box', 'line', 'shade', 'paint', 'table', 'alertWhen', 'note', 'profile', 'volumeByPrice',
  'blank', 'test', 'each', 'all', 'any', 'not', 'above', 'below', 'when', 'barsSince', 'valueWhen', 'swingHigh', 'swingLow', 'resample', 'higher',
  'sma', 'ema', 'rma', 'wma', 'hma', 'dema', 'tema', 'kama', 'ma', 'vwma', 'highest', 'lowest', 'stdev', 'sum', 'cum', 'linreg',
  'add', 'sub', 'mul', 'div', 'map', 'map2', 'shift', 'change', 'crossUp', 'crossDown', 'rsi', 'macd', 'roc', 'mom', 'trix',
  'trueRange', 'atr', 'adx', 'supertrend', 'psar', 'midline', 'stoch', 'cci', 'williams', 'choppiness', 'obv', 'mfi', 'cmf', 'vwap', 'zigzag',
  'sinceExtreme', 'session', 'tzOffset', 'hm',
];

// Shown in the editor's help and given to Claude when it writes a script.
export const REFERENCE = [
  ['Start', [
    ['title("My study", { pane: "price" })', 'Name it. pane is "price" (on the candles) or "own" (its own pane). Also digits, range: [0, 100].'],
    ['input("Length", 14, { min: 1, max: 200 })', 'A setting. The default decides its type: number, true/false, or text with options: ["A", "B"].'],
    ['input.source("Source", "close")', 'A setting that lets you pick close, open, high, low, hl2, hlc3 or ohlc4. Returns the series.'],
  ]],
  ['Data', [
    ['open high low close volume time', 'One value per bar, oldest first. time is in seconds. Also hl2, hlc3, ohlc4.'],
    ['bars  day  week  timeframe  hasVolume', 'Number of bars, trading-day and week number per bar, bar length in seconds, whether this market reports volume.'],
    ['resample("1h")  higher("1h", b => ema(b.close, 50))', 'Higher-timeframe bars, or a higher-timeframe series on this chart (finished bars only).'],
    ['session("09:30", "16:00", "America/New_York")', 'True for bars inside those hours.'],
  ]],
  ['Draw', [
    ['plot("Name", series, { color, width, style })', 'style: line, step, dots, columns, area. colors: i => "bull" sets a colour per bar.'],
    ['fill(a, b, { color, opacity })', 'Shade between two plots. Or { up: "bull", down: "bear" }.'],
    ['mark(condition, { at, shape, color, text })', 'at: above, below or price. shape: up, down, dot, diamond, cross, flag.'],
    ['box({ from, to, top, bottom, color, label, mid })', 'A zone between two bar numbers. Leave out to and it runs to the right edge.'],
    ['line({ from, a, to, b, color, dash, label })', 'A line from bar from at price a to bar to at price b.'],
    ['level(70)  shade(condition, { color })  paint(condition, "bull")', 'Horizontal level, background shading, candle colour.'],
    ['table([["1h", { text: "Up", color: "bull" }]])', 'A small table in the corner of the pane.'],
    ['note("Needs volume")', 'A short message beside the study name.'],
    ['alertWhen("Fast crossed slow", condition)', 'Adds an event you can pick when you create an alert.'],
    ['profile({ from, to, rows, width })  volumeByPrice(from, to, rows)', 'Draws a volume profile between two bars, or works one out: { pocPrice, areaHigh, areaLow, sum }.'],
  ]],
  ['Averages and windows', [
    ['sma ema rma wma hma dema tema kama (series, length)', 'Moving averages. vwma(series, length) uses volume. ma("EMA", series, length) picks by name.'],
    ['highest lowest stdev sum (series, length)', 'Rolling high, low, deviation, total.'],
    ['linreg(series, length)', 'Returns { value, slope, dev }.'],
  ]],
  ['Studies', [
    ['atr(14)  trueRange()  supertrend(10, 3)  psar()', 'supertrend returns { line, dir }, psar returns { sar, dir }.'],
    ['rsi(close, 14)  roc  mom  trix  cci(20)  williams(14)', 'Oscillators.'],
    ['macd(close, 12, 26, 9)', 'Returns { line, signal, hist }.'],
    ['stoch(14, 3, 3)  adx(14)', 'Return { k, d } and { plus, minus, adx }.'],
    ['vwap()  obv()  mfi(14)  cmf(20)', 'vwap returns { mid, dev }, restarting each day. vwap(week) restarts weekly.'],
  ]],
  ['Conditions', [
    ['crossUp(a, b)  crossDown(a, b)  above(a, b)  below(a, b)', 'Compare two series, or a series and a number.'],
    ['all(...)  any(...)  not(x)  test(i => close[i] > open[i])', 'Combine conditions or write your own per bar.'],
    ['when(condition, a, b)  valueWhen(condition, series)  barsSince(condition)', 'Choose values, remember values, count bars.'],
    ['swingHigh(5, 5)  swingLow(5, 5)', 'Swing points: left bars, right bars. A swing is only certain after the right-hand bars have printed.'],
    ['shift(series, 1)  change(series, 1)  add sub mul div  map(series, x => x * 2)', 'Move and combine series.'],
  ]],
  ['Colours', [
    ['"bull" "bear" "ink" "muted" "blue" "teal" "violet" "green" "sky" "gold" "pink" "red"', 'Names follow the light and dark look. Any "#rrggbb" works too.'],
  ]],
];
