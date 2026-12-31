// Every built-in study. Each `run` uses only the names it unpacks, so its body
// is also a valid custom script: "Open the code" in the app shows exactly this.

const TF = ['Chart', '5m', '15m', '30m', '1h', '4h', '1D'];
const S = {};
export const STUDIES = S;
export const GROUPS = ['Price action', 'Levels and sessions', 'Trend', 'Momentum', 'Volatility', 'Volume'];

// ------------------------------------------------------------------ price action
S.fvg = {
  name: 'Fair value gaps', group: 'Price action', tags: 'fvg imbalance gap ict smart money inefficiency',
  about: 'Three-candle gaps that price jumped over. Open gaps stay on the chart until price comes back to fill them.',
  run({ title, input, resample, atr, bars, high, low, box, test, alertWhen }) {
    const tf = input('Timeframe', 'Chart', { options: ['Chart', '5m', '15m', '30m', '1h', '4h', '1D'] });
    const least = input('Smallest gap (x ATR)', 0.25, { min: 0, max: 5, step: 0.05 });
    const rule = input('Gap closes when', 'Fully filled', { options: ['Touched', 'Half filled', 'Fully filled'] });
    const keep = input('Open gaps per side', 5, { min: 1, max: 40 });
    const midline = input('Show the 50% line', true);
    const history = input('Show filled gaps', false);
    title('Fair value gaps', { short: tf === 'Chart' ? 'FVG' : `FVG ${tf}` });

    const b = resample(tf), size = atr(14, b), gaps = [];
    const born = { bull: new Set(), bear: new Set() }, entered = { bull: new Set(), bear: new Set() };

    // The third candle has to be finished before the gap counts.
    for (let i = 2; i < b.count - 1; i++) {
      const up = b.low[i] > b.high[i - 2] && b.close[i - 1] > b.open[i - 1];
      const down = b.high[i] < b.low[i - 2] && b.close[i - 1] < b.open[i - 1];
      if (!up && !down) continue;
      const top = up ? b.low[i] : b.low[i - 2], bottom = up ? b.high[i - 2] : b.high[i];
      if (!(top - bottom >= least * size[i - 1])) continue;
      const side = up ? 'bull' : 'bear', known = b.last[i], half = (top + bottom) / 2;
      const goal = rule === 'Touched' ? (up ? top : bottom) : rule === 'Half filled' ? half : (up ? bottom : top);
      const gap = { side, from: b.first[i - 1], top, bottom, end: null };
      let touched = false;
      for (let k = known + 1; k < bars; k++) {
        if (!touched && (up ? low[k] <= top : high[k] >= bottom)) { touched = true; entered[side].add(k); }
        if (up ? low[k] <= goal : high[k] >= goal) { gap.end = k; break; }
      }
      born[side].add(known);
      gaps.push(gap);
    }
    for (const side of ['bull', 'bear']) {
      const mine = gaps.filter((g) => g.side === side);
      for (const g of mine.filter((x) => x.end === null).slice(-keep)) {
        box({ from: g.from, top: g.top, bottom: g.bottom, color: side, opacity: 0.1, label: tf === 'Chart' ? 'FVG' : `FVG ${tf}`, mid: midline });
      }
      if (history) for (const g of mine.filter((x) => x.end !== null).slice(-60)) {
        box({ from: g.from, to: g.end, top: g.top, bottom: g.bottom, color: side, opacity: 0.06, outline: false });
      }
    }
    alertWhen('New bullish gap', test((i) => born.bull.has(i)));
    alertWhen('New bearish gap', test((i) => born.bear.has(i)));
    alertWhen('Price came back into a bullish gap', test((i) => entered.bull.has(i)));
    alertWhen('Price came back into a bearish gap', test((i) => entered.bear.has(i)));
  },
};

S.orderblocks = {
  name: 'Order blocks', group: 'Price action', tags: 'ob orderblock supply demand ict smart money',
  about: 'The last opposite candle before a push that broke a swing high or low. The zone stays until price goes through it.',
  run({ title, input, resample, atr, swingHigh, swingLow, bars, high, low, close, box, test, alertWhen }) {
    const tf = input('Timeframe', 'Chart', { options: ['Chart', '5m', '15m', '30m', '1h', '4h', '1D'] });
    const swing = input('Swing length', 5, { min: 2, max: 50 });
    const push = input('Smallest push away (x ATR)', 1.5, { min: 0, max: 10, step: 0.1 });
    const shape = input('Zone covers', 'Full candle', { options: ['Full candle', 'Candle body'] });
    const fails = input('Block fails on', 'Close through it', { options: ['Close through it', 'Wick through it'] });
    const keep = input('Blocks per side', 4, { min: 1, max: 30 });
    const history = input('Show failed blocks', false);
    title('Order blocks', { short: tf === 'Chart' ? 'Order blocks' : `Order blocks ${tf}` });

    const b = resample(tf), size = atr(14, b);
    const tops = swingHigh(swing, swing, b.high), lows = swingLow(swing, swing, b.low);
    const blocks = [], used = new Set();
    const born = { bull: new Set(), bear: new Set() }, back = { bull: new Set(), bear: new Set() };

    function find(from, to, up) {
      // Where the push started, then the last candle that pointed the other way.
      let turn = to;
      for (let i = to; i > from; i--) if (up ? b.low[i] < b.low[turn] : b.high[i] > b.high[turn]) turn = i;
      const reach = up ? b.close[to] - b.low[turn] : b.high[turn] - b.close[to];
      if (!(reach >= push * size[to])) return;
      let k = turn;
      while (k > from && (up ? b.close[k] >= b.open[k] : b.close[k] <= b.open[k])) k--;
      if (up ? b.close[k] >= b.open[k] : b.close[k] <= b.open[k]) k = turn;
      if (used.has(k)) return;
      used.add(k);
      const body = shape === 'Candle body';
      const top = body ? Math.max(b.open[k], b.close[k]) : up ? b.high[k] : Math.max(b.high[k], b.high[turn]);
      const bottom = body ? Math.min(b.open[k], b.close[k]) : up ? Math.min(b.low[k], b.low[turn]) : b.low[k];
      const side = up ? 'bull' : 'bear', known = b.last[to], block = { side, from: b.first[k], top, bottom, end: null };
      let left = false, touched = false;
      for (let i = known + 1; i < bars; i++) {
        if (up ? low[i] > top : high[i] < bottom) left = true;
        if (left && !touched && (up ? low[i] <= top : high[i] >= bottom)) { touched = true; back[side].add(i); }
        const x = fails === 'Close through it' ? close[i] : up ? low[i] : high[i];
        if (up ? x < bottom : x > top) { block.end = i; break; }
      }
      born[side].add(known);
      blocks.push(block);
    }
    let hi = -1, lo = -1;
    for (let i = swing * 2; i < b.count - 1; i++) {
      if (tops[i - swing]) hi = i - swing;
      if (lows[i - swing]) lo = i - swing;
      if (hi >= 0 && b.close[i] > b.high[hi]) { find(hi, i, true); hi = -1; }
      if (lo >= 0 && b.close[i] < b.low[lo]) { find(lo, i, false); lo = -1; }
    }
    for (const side of ['bull', 'bear']) {
      const mine = blocks.filter((x) => x.side === side);
      for (const x of mine.filter((y) => y.end === null).slice(-keep)) {
        box({ from: x.from, top: x.top, bottom: x.bottom, color: side, opacity: 0.15, label: `${side === 'bull' ? 'Bullish' : 'Bearish'} OB${tf === 'Chart' ? '' : ' ' + tf}` });
      }
      if (history) for (const x of mine.filter((y) => y.end !== null).slice(-40)) {
        box({ from: x.from, to: x.end, top: x.top, bottom: x.bottom, color: side, opacity: 0.06, outline: false });
      }
    }
    alertWhen('New bullish order block', test((i) => born.bull.has(i)));
    alertWhen('New bearish order block', test((i) => born.bear.has(i)));
    alertWhen('Price returned to a bullish order block', test((i) => back.bull.has(i)));
    alertWhen('Price returned to a bearish order block', test((i) => back.bear.has(i)));
  },
};

S.absorption = {
  name: 'Absorption (estimated)', group: 'Price action', tags: 'effort result volume order flow footprint absorb',
  about: 'Heavy volume that moved price very little, at a recent high or low. Estimated from bar volume: true absorption needs order-flow data, which price bars do not contain.',
  run({ title, input, hasVolume, note, volume, sma, shift, atr, highest, lowest, blank, day, time, timeframe, bars, open, high, low, close, mark, box, test, alertWhen }) {
    const heavy = input('Volume at least (x usual)', 1.8, { min: 1, max: 10, step: 0.1 });
    const little = input('Move at most (x ATR)', 0.45, { min: 0.05, max: 3, step: 0.05 });
    const span = input('Bars per test', 1, { min: 1, max: 5 });
    const compare = input('Usual volume means', 'Same time of day', { options: ['Same time of day', 'Recent bars'] });
    const edges = input('Only at highs and lows', true);
    const look = input('High and low lookback', 20, { min: 3, max: 300 });
    const zones = input('Show zones', true);
    const keep = input('Zones per side', 3, { min: 1, max: 20 });
    title('Absorption (estimated)', { short: 'Absorption' });
    if (!hasVolume) { note('Needs volume, and this market reports none on this feed'); return; }

    // What volume is normal here: the same slot on earlier days, or the last 30 bars.
    const recent = shift(sma(volume, 30), 1), usual = blank(), slots = new Map();
    for (let i = 0, start = 0; i < bars; i++) {
      if (!i || day[i] !== day[i - 1]) start = time[i];
      const slot = Math.round((time[i] - start) / (timeframe || 60)), past = slots.get(slot) || [];
      usual[i] = compare === 'Same time of day' && timeframe < 86400 && past.length >= 3 ? past.reduce((a, x) => a + x, 0) / past.length : recent[i];
      past.push(volume[i]);
      if (past.length > 10) past.shift();
      slots.set(slot, past);
    }

    const size = shift(atr(14), 1), hh = shift(highest(high, look), span), ll = shift(lowest(low, look), span);
    const hits = { bull: new Set(), bear: new Set() }, back = new Set(), found = [];
    for (let i = look + span; i < bars; i++) {
      let vol = 0, norm = 0, hi = -Infinity, lo = Infinity;
      for (let k = i - span + 1; k <= i; k++) { vol += volume[k]; norm += usual[k]; hi = Math.max(hi, high[k]); lo = Math.min(lo, low[k]); }
      const effort = vol / norm, start = open[i - span + 1], move = Math.abs(close[i] - start) / size[i];
      if (!(effort >= heavy) || !(move <= little * Math.sqrt(span)) || hi === lo) continue;
      const spot = (close[i] - lo) / (hi - lo), slack = size[i] * 0.15;
      const bull = spot >= 0.5 && (!edges || lo <= ll[i] + slack), bear = spot < 0.5 && (!edges || hi >= hh[i] - slack);
      if (bull === bear) continue;
      const side = bull ? 'bull' : 'bear', body = bull ? Math.min(start, close[i]) : Math.max(start, close[i]);
      const edge = bull ? lo : hi, inner = bull ? Math.max(body, lo + size[i] * 0.12) : Math.min(body, hi - size[i] * 0.12);
      hits[side].add(i);
      mark(i, { at: bull ? 'below' : 'above', shape: 'diamond', color: side, text: `${effort.toFixed(1)}x` });
      const zone = { side, from: i - span + 1, top: Math.max(edge, inner), bottom: Math.min(edge, inner), end: null };
      let touched = false;
      for (let k = i + 1; k < bars; k++) {
        if (!touched && k > i + 2 && (bull ? low[k] <= zone.top : high[k] >= zone.bottom)) { touched = true; back.add(k); }
        if (bull ? close[k] < zone.bottom : close[k] > zone.top) { zone.end = k; break; }
      }
      found.push(zone);
    }
    if (zones) for (const side of ['bull', 'bear']) {
      for (const z of found.filter((x) => x.side === side && x.end === null).slice(-keep)) {
        box({ from: z.from, top: z.top, bottom: z.bottom, color: side, opacity: 0.14, label: side === 'bull' ? 'Sellers absorbed' : 'Buyers absorbed' });
      }
    }
    alertWhen('Sellers absorbed at a low', test((i) => hits.bull.has(i)));
    alertWhen('Buyers absorbed at a high', test((i) => hits.bear.has(i)));
    alertWhen('Price returned to an absorption zone', test((i) => back.has(i)));
  },
};

S.structure = {
  name: 'Market structure', group: 'Price action', tags: 'bos choch break of structure change of character smart money hh hl lh ll',
  about: 'Marks each break of a swing high or low. BOS keeps the trend going, CHoCH is the first break against it.',
  run({ title, input, swingHigh, swingLow, bars, high, low, close, mark, line, test, alertWhen }) {
    const len = input('Swing length', 6, { min: 2, max: 60 });
    const by = input('Break counts on', 'Close', { options: ['Close', 'Wick'] });
    const names = input('Label the swings', true);
    title('Market structure', { short: 'Structure' });
    const tops = swingHigh(len), lows = swingLow(len);
    const ev = { bosUp: new Set(), bosDown: new Set(), turnUp: new Set(), turnDown: new Set() };
    let hi = null, lo = null, lastHi = NaN, lastLo = NaN, trend = 0;
    for (let i = 0; i < bars; i++) {
      const p = i - len;
      if (p >= 0 && tops[p]) {
        if (names && lastHi === lastHi) mark(p, { at: 'above', shape: 'text', color: 'muted', text: high[p] > lastHi ? 'HH' : 'LH' });
        lastHi = high[p]; hi = { i: p, p: high[p] };
      }
      if (p >= 0 && lows[p]) {
        if (names && lastLo === lastLo) mark(p, { at: 'below', shape: 'text', color: 'muted', text: low[p] < lastLo ? 'LL' : 'HL' });
        lastLo = low[p]; lo = { i: p, p: low[p] };
      }
      if (hi && (by === 'Close' ? close[i] : high[i]) > hi.p) {
        const turn = trend === -1;
        line({ from: hi.i, a: hi.p, to: i, color: 'bull', width: turn ? 2 : 1, dash: !turn, label: turn ? 'CHoCH' : 'BOS' });
        (turn ? ev.turnUp : ev.bosUp).add(i); trend = 1; hi = null;
      }
      if (lo && (by === 'Close' ? close[i] : low[i]) < lo.p) {
        const turn = trend === 1;
        line({ from: lo.i, a: lo.p, to: i, color: 'bear', width: turn ? 2 : 1, dash: !turn, label: turn ? 'CHoCH' : 'BOS' });
        (turn ? ev.turnDown : ev.bosDown).add(i); trend = -1; lo = null;
      }
    }
    alertWhen('Bullish break of structure', test((i) => ev.bosUp.has(i)));
    alertWhen('Bearish break of structure', test((i) => ev.bosDown.has(i)));
    alertWhen('Bullish change of character', test((i) => ev.turnUp.has(i)));
    alertWhen('Bearish change of character', test((i) => ev.turnDown.has(i)));
  },
};

S.sweeps = {
  name: 'Liquidity sweeps', group: 'Price action', tags: 'stop hunt grab equal highs lows eqh eql turtle soup liquidity',
  about: 'Price pokes past an old swing, then closes back inside. Also marks equal highs and lows, where stops tend to collect.',
  run({ title, input, swingHigh, swingLow, atr, bars, high, low, close, mark, line, test, alertWhen }) {
    const len = input('Swing length', 8, { min: 2, max: 60 });
    const watch = input('Swings to watch per side', 6, { min: 1, max: 30 });
    const near = input('Equal within (x ATR)', 0.12, { min: 0, max: 1, step: 0.01 });
    const showEqual = input('Show equal highs and lows', true);
    title('Liquidity sweeps', { short: 'Sweeps' });
    const tops = swingHigh(len), lows = swingLow(len), size = atr(14);
    const pools = { hi: [], lo: [] }, took = { hi: new Set(), lo: new Set() };
    for (let i = len; i < bars; i++) {
      const p = i - len;
      for (const side of ['hi', 'lo']) {
        const isHi = side === 'hi', s = isHi ? high : low;
        if ((isHi ? tops : lows)[p]) {
          const twin = showEqual && pools[side].find((q) => Math.abs(q.p - s[p]) <= near * size[i]);
          if (twin) line({ from: twin.i, a: twin.p, to: p, b: s[p], color: 'gold', width: 2, label: isHi ? 'Equal highs' : 'Equal lows', labelAt: isHi ? 'above' : 'below' });
          pools[side].push({ i: p, p: s[p] });
          if (pools[side].length > watch) pools[side].shift();
        }
        let swept = null;
        pools[side] = pools[side].filter((q) => {
          if (isHi ? high[i] <= q.p : low[i] >= q.p) return true;
          if (isHi ? close[i] < q.p : close[i] > q.p) if (!swept || (isHi ? q.p > swept.p : q.p < swept.p)) swept = q;
          return false;
        });
        if (swept) {
          line({ from: swept.i, a: swept.p, to: i, color: isHi ? 'bear' : 'bull', dash: true });
          mark(i, { at: isHi ? 'above' : 'below', shape: 'cross', color: isHi ? 'bear' : 'bull', text: 'Sweep' });
          took[side].add(i);
        }
      }
    }
    alertWhen('Swept a high and closed back below', test((i) => took.hi.has(i)));
    alertWhen('Swept a low and closed back above', test((i) => took.lo.has(i)));
  },
};

S.premium = {
  name: 'Premium and discount', group: 'Price action', tags: 'equilibrium dealing range ote optimal trade entry ict',
  about: 'Splits the current swing range in half. Above the middle is premium, below it is discount.',
  run({ title, input, swingHigh, swingLow, bars, high, low, close, box, line, test, crossUp, crossDown, blank, alertWhen }) {
    const len = input('Swing length', 25, { min: 3, max: 200 });
    const entry = input('Show the 62% to 79% entry zone', true);
    title('Premium and discount', { short: 'Premium / discount' });
    const tops = swingHigh(len), lows = swingLow(len), half = blank();
    let hi = null, lo = null;
    for (let i = 0; i < bars; i++) {
      const p = i - len;
      if (p >= 0 && tops[p]) { hi = { i: p, p: high[p] }; for (let k = p + 1; k <= i; k++) if (high[k] > hi.p) hi = { i: k, p: high[k] }; }
      if (p >= 0 && lows[p]) { lo = { i: p, p: low[p] }; for (let k = p + 1; k <= i; k++) if (low[k] < lo.p) lo = { i: k, p: low[k] }; }
      if (hi && high[i] > hi.p) hi = { i, p: high[i] };
      if (lo && low[i] < lo.p) lo = { i, p: low[i] };
      if (hi && lo) half[i] = (hi.p + lo.p) / 2;
    }
    if (hi && lo) {
      const from = Math.min(hi.i, lo.i), r = hi.p - lo.p, up = lo.i < hi.i;
      box({ from, top: hi.p, bottom: lo.p + r / 2, color: 'bear', opacity: 0.07, label: 'Premium', outline: false });
      box({ from, top: lo.p + r / 2, bottom: lo.p, color: 'bull', opacity: 0.07, label: 'Discount', outline: false });
      line({ from, a: lo.p + r / 2, color: 'muted', width: 2, label: '50%', labelAt: 'end' });
      if (entry) {
        const a = up ? hi.p - r * 0.62 : lo.p + r * 0.62, b = up ? hi.p - r * 0.79 : lo.p + r * 0.79;
        box({ from: Math.max(hi.i, lo.i), top: a, bottom: b, color: up ? 'bull' : 'bear', opacity: 0.14, label: '62% to 79%' });
      }
    }
    alertWhen('Price moved into premium', crossUp(close, half));
    alertWhen('Price moved into discount', crossDown(close, half));
  },
};

S.zones = {
  name: 'Support and resistance', group: 'Price action', tags: 'sr levels zones supply demand touches',
  about: 'Groups swing highs and lows that turned at nearly the same price. Zones shift as new swings form, so judge them on the live chart, not on old bars.',
  run({ title, input, swingHigh, swingLow, atr, bars, high, low, close, box, test, alertWhen }) {
    const len = input('Swing length', 8, { min: 2, max: 60 });
    const look = input('Bars to search', 800, { min: 50, max: 5000 });
    const thick = input('Zone height (x ATR)', 0.8, { min: 0.1, max: 5, step: 0.1 });
    const least = input('Touches at least', 2, { min: 1, max: 10 });
    const want = input('Zones to show', 6, { min: 1, max: 20 });
    title('Support and resistance', { short: 'S/R zones' });
    const tops = swingHigh(len), lows = swingLow(len), a = atr(14);
    const wide = a[bars - 1] * thick;
    if (!(wide > 0)) return;
    let pts = [];
    for (let i = Math.max(0, bars - look); i < bars; i++) {
      if (tops[i]) pts.push({ i, p: high[i] });
      if (lows[i]) pts.push({ i, p: low[i] });
    }
    const found = [];
    while (pts.length && found.length < want) {
      let best = null;
      for (const q of pts) {
        const group = pts.filter((x) => x.p >= q.p && x.p <= q.p + wide);
        if (!best || group.length > best.length) best = group;
      }
      if (best.length < least) break;
      const low0 = Math.min(...best.map((x) => x.p)), high0 = Math.max(...best.map((x) => x.p)), pad = Math.max(0, wide * 0.3 - (high0 - low0)) / 2;
      found.push({ from: Math.min(...best.map((x) => x.i)), top: high0 + pad, bottom: low0 - pad, touches: best.length });
      pts = pts.filter((x) => x.p < low0 - wide * 0.5 || x.p > high0 + wide * 0.5);
    }
    const now = close[bars - 1];
    for (const z of found) box({ from: z.from, top: z.top, bottom: z.bottom, color: (z.top + z.bottom) / 2 < now ? 'bull' : 'bear', opacity: 0.12, label: `${z.touches} ${z.touches === 1 ? 'touch' : 'touches'}` });
    const inside = (i) => found.some((z) => low[i] <= z.top && high[i] >= z.bottom);
    // Zones are found with today's knowledge, so only the newest bars may raise the event.
    alertWhen('Price reached a zone', test((i) => i > 0 && i >= bars - 2 && inside(i) && !inside(i - 1)));
  },
};

S.patterns = {
  name: 'Candle patterns', group: 'Price action', tags: 'engulfing hammer shooting star pin bar doji inside bar morning evening',
  about: 'Marks common reversal candles. A pattern is a shape, not a signal: check where it formed.',
  run({ title, input, atr, highest, lowest, open, high, low, close, bars, mark, test, alertWhen }) {
    const engulf = input('Engulfing', true), pins = input('Hammers and shooting stars', true), stars = input('Morning and evening stars', true);
    const inside = input('Inside bars', false), doji = input('Doji', false);
    title('Candle patterns', { short: 'Patterns' });
    const size = atr(14), lo = lowest(low, 7), hi = highest(high, 7), bull = new Set(), bear = new Set();
    for (let i = 3; i < bars; i++) {
      const body = Math.abs(close[i] - open[i]), range = high[i] - low[i], up = close[i] > open[i];
      const top = Math.max(open[i], close[i]), bottom = Math.min(open[i], close[i]), prev = Math.abs(close[i - 1] - open[i - 1]), wasUp = close[i - 1] > open[i - 1];
      const good = (text) => { bull.add(i); mark(i, { at: 'below', shape: 'up', color: 'bull', text }); };
      const poor = (text) => { bear.add(i); mark(i, { at: 'above', shape: 'down', color: 'bear', text }); };
      if (!(range > 0.5 * size[i])) {
        if (inside && high[i] <= high[i - 1] && low[i] >= low[i - 1]) mark(i, { at: 'above', shape: 'text', color: 'muted', text: 'Inside' });
        continue;
      }
      const mid1 = (open[i - 2] + close[i - 2]) / 2, first = close[i - 2] - open[i - 2];
      if (stars && up && first < -0.6 * size[i] && prev < 0.35 * Math.abs(first) && close[i] > mid1 && lo[i] === Math.min(low[i], low[i - 1], low[i - 2])) good('Morning star');
      else if (stars && !up && first > 0.6 * size[i] && prev < 0.35 * Math.abs(first) && close[i] < mid1 && hi[i] === Math.max(high[i], high[i - 1], high[i - 2])) poor('Evening star');
      else if (engulf && up && !wasUp && body > prev && prev > 0 && close[i] >= open[i - 1] && open[i] <= close[i - 1]) good('Engulfing');
      else if (engulf && !up && wasUp && body > prev && prev > 0 && close[i] <= open[i - 1] && open[i] >= close[i - 1]) poor('Engulfing');
      else if (pins && bottom - low[i] >= 2 * body && bottom - low[i] >= 0.6 * range && low[i] <= lo[i]) good('Hammer');
      else if (pins && high[i] - top >= 2 * body && high[i] - top >= 0.6 * range && high[i] >= hi[i]) poor('Shooting star');
      else if (doji && body <= 0.08 * range) mark(i, { at: 'above', shape: 'text', color: 'muted', text: 'Doji' });
    }
    alertWhen('Bullish pattern', test((i) => bull.has(i)));
    alertWhen('Bearish pattern', test((i) => bear.has(i)));
  },
};

// ------------------------------------------------------------------ levels and sessions
S.sessions = {
  name: 'Sessions', group: 'Levels and sessions', tags: 'asia tokyo london new york killzone range hours',
  about: 'Boxes the high and low of the Asia, London and New York sessions on their own local clocks.',
  run({ title, input, session, timeframe, note, time, high, low, box, bars, test, alertWhen, close }) {
    const list = [
      [input('Asia', true), 'Asia', '09:00', '15:00', 'Asia/Tokyo', 'gold'],
      [input('London', true), 'London', '08:00', '16:30', 'Europe/London', 'blue'],
      [input('New York', true), 'New York', '08:00', '17:00', 'America/New_York', 'violet'],
    ];
    const days = input('Days to show', 5, { min: 1, max: 60 });
    title('Sessions');
    if (timeframe > 7200) { note('Use a 2h chart or lower'); return; }
    const outUp = new Set(), outDown = new Set(), since = time[bars - 1] - days * 86400 * 1.5;
    for (const [on, name, from, to, tz, color] of list) {
      if (!on) continue;
      const f = session(from, to, tz);
      for (let i = 0; i < bars; i++) {
        if (!f[i]) continue;
        let j = i, hi = high[i], lo = low[i];
        while (j + 1 < bars && f[j + 1] && time[j + 1] - time[j] < 14400) { j++; hi = Math.max(hi, high[j]); lo = Math.min(lo, low[j]); }
        if (time[i] > since) box({ from: i, to: j, top: hi, bottom: lo, color, opacity: 0.07, label: name });
        if (name === 'Asia') for (let k = j + 1, up = false, dn = false; k < bars && !f[k]; k++) {
          if (!up && close[k] > hi) { up = true; outUp.add(k); }
          if (!dn && close[k] < lo) { dn = true; outDown.add(k); }
        }
        i = j;
      }
    }
    alertWhen('Closed above the Asia range', test((i) => outUp.has(i)));
    alertWhen('Closed below the Asia range', test((i) => outDown.has(i)));
  },
};

S.openrange = {
  name: 'Opening range', group: 'Levels and sessions', tags: 'orb breakout open range new york london comex',
  about: 'High and low of the first minutes after the open, and the first close outside them. Auto uses 09:30 New York for US indices, 08:20 New York for metals and 08:00 London for forex.',
  run({ title, input, market, session, hm, timeframe, note, time, bars, high, low, close, box, line, mark, test, alertWhen }) {
    const clocks = {
      'New York 09:30': ['09:30', 'America/New_York'], 'New York 08:20': ['08:20', 'America/New_York'], 'New York 08:00': ['08:00', 'America/New_York'],
      'London 08:00': ['08:00', 'Europe/London'], 'Frankfurt 09:00': ['09:00', 'Europe/Berlin'], 'Tokyo 09:00': ['09:00', 'Asia/Tokyo'],
    };
    const pick = input('Open', 'Auto', { options: ['Auto', ...Object.keys(clocks)] });
    const minutes = input('Minutes', 15, { min: 1, max: 240 });
    const hours = input('Hours to follow', 6, { min: 1, max: 20 });
    const days = input('Days to show', 5, { min: 1, max: 60 });
    title('Opening range', { short: `Opening range ${minutes}m` });
    if (timeframe > minutes * 60) { note(`Use a ${minutes}m chart or lower`); return; }
    const [at, tz] = pick === 'Auto' ? market.open || clocks['London 08:00'] : clocks[pick];
    const end = hm(at) + minutes, f = session(at, `${Math.floor(end / 60) % 24}:${end % 60}`, tz);
    const up = new Set(), down = new Set(), since = time[bars - 1] - days * 86400 * 1.5;
    for (let i = 0; i < bars; i++) {
      if (!f[i]) continue;
      let j = i, hi = high[i], lo = low[i];
      while (j + 1 < bars && f[j + 1] && time[j + 1] - time[i] < minutes * 60) { j++; hi = Math.max(hi, high[j]); lo = Math.min(lo, low[j]); }
      let last = j, broke = 0;
      for (let k = j + 1; k < bars && time[k] < time[i] + hours * 3600; k++) {
        last = k;
        if (!broke && close[k] > hi) { broke = 1; up.add(k); if (time[i] > since) mark(k, { at: 'below', shape: 'up', color: 'bull', text: 'Range break' }); }
        if (!broke && close[k] < lo) { broke = -1; down.add(k); if (time[i] > since) mark(k, { at: 'above', shape: 'down', color: 'bear', text: 'Range break' }); }
      }
      if (time[i] > since) {
        box({ from: i, to: j, top: hi, bottom: lo, color: 'blue', opacity: 0.16, label: `First ${minutes}m` });
        if (last > j) {
          line({ from: j, a: hi, to: last, color: 'blue' });
          line({ from: j, a: lo, to: last, color: 'blue' });
          line({ from: j, a: (hi + lo) / 2, to: last, color: 'blue', dash: true });
        }
      }
      i = j;
    }
    alertWhen('First close above the opening range', test((i) => up.has(i)));
    alertWhen('First close below the opening range', test((i) => down.has(i)));
  },
};

S.prevlevels = {
  name: 'Previous day and week', group: 'Levels and sessions', tags: 'pdh pdl pdc pwh pwl prior high low close open daily weekly',
  about: "Yesterday's high, low and close, today's open, and last week's high and low, carried across the current day.",
  run({ title, input, timeframe, day, week, bars, open, high, low, close, line, blank, crossUp, crossDown, alertWhen, note }) {
    const yesterday = input("Yesterday's high and low", true), prevClose = input("Yesterday's close", true), today = input("Today's open", true), last = input("Last week's high and low", true);
    title('Previous day and week', { short: 'Previous levels' });
    if (timeframe >= 604800) { note('Use a daily chart or lower'); return; }
    if (!bars) return;
    const groups = (id) => {
      const g = [];
      for (let i = 0; i < bars; i++) {
        if (!i || id[i] !== id[i - 1]) g.push({ from: i, o: open[i], h: high[i], l: low[i], c: close[i] });
        const x = g[g.length - 1];
        x.h = Math.max(x.h, high[i]); x.l = Math.min(x.l, low[i]); x.c = close[i]; x.to = i;
      }
      return g;
    };
    const hi = blank(), lo = blank(), end = { labelAt: 'end' };
    if (timeframe < 86400) {
      const d = groups(day);
      for (let k = 1; k < d.length; k++) for (let i = d[k].from; i <= d[k].to; i++) { hi[i] = d[k - 1].h; lo[i] = d[k - 1].l; }
      const now = d[d.length - 1], prev = d[d.length - 2];
      if (prev && yesterday) {
        line({ from: now.from, a: prev.h, color: 'blue', width: 2, label: "Yesterday's high", ...end });
        line({ from: now.from, a: prev.l, color: 'blue', width: 2, label: "Yesterday's low", ...end });
      }
      if (prev && prevClose) line({ from: now.from, a: prev.c, color: 'muted', dash: true, label: "Yesterday's close", ...end });
      if (today) line({ from: now.from, a: now.o, color: 'muted', label: "Today's open", ...end });
    }
    const w = groups(week), thisWeek = w[w.length - 1], before = w[w.length - 2];
    if (last && before) {
      line({ from: thisWeek.from, a: before.h, color: 'violet', width: 2, label: "Last week's high", ...end });
      line({ from: thisWeek.from, a: before.l, color: 'violet', width: 2, label: "Last week's low", ...end });
    }
    alertWhen("Closed above yesterday's high", crossUp(close, hi));
    alertWhen("Closed below yesterday's low", crossDown(close, lo));
  },
};

S.pivots = {
  name: 'Pivot points', group: 'Levels and sessions', tags: 'classic fibonacci camarilla s1 r1 floor trader',
  about: "Levels worked out from the previous day's or week's high, low and close.",
  run({ title, input, day, week, timeframe, note, bars, high, low, close, line }) {
    const kind = input('Method', 'Classic', { options: ['Classic', 'Fibonacci', 'Camarilla'] });
    const per = input('Based on', 'Day', { options: ['Day', 'Week'] });
    const count = input('Periods to show', 1, { min: 1, max: 20 });
    title('Pivot points', { short: `Pivots ${kind.toLowerCase()}` });
    if (timeframe >= (per === 'Day' ? 86400 : 604800)) { note('Use a lower timeframe'); return; }
    const id = per === 'Day' ? day : week, g = [];
    for (let i = 0; i < bars; i++) {
      if (!i || id[i] !== id[i - 1]) g.push({ from: i, h: high[i], l: low[i] });
      const x = g[g.length - 1];
      x.h = Math.max(x.h, high[i]); x.l = Math.min(x.l, low[i]); x.c = close[i]; x.to = i;
    }
    for (let k = Math.max(1, g.length - count); k < g.length; k++) {
      const { h, l, c } = g[k - 1], r = h - l, p = (h + l + c) / 3;
      const set = kind === 'Classic' ? [['R3', h + 2 * (p - l)], ['R2', p + r], ['R1', 2 * p - l], ['P', p], ['S1', 2 * p - h], ['S2', p - r], ['S3', l - 2 * (h - p)]]
        : kind === 'Fibonacci' ? [['R3', p + r], ['R2', p + 0.618 * r], ['R1', p + 0.382 * r], ['P', p], ['S1', p - 0.382 * r], ['S2', p - 0.618 * r], ['S3', p - r]]
          : [['R4', c + r * 0.55], ['R3', c + r * 0.275], ['R2', c + r * 0.1833], ['R1', c + r * 0.0917], ['S1', c - r * 0.0917], ['S2', c - r * 0.1833], ['S3', c - r * 0.275], ['S4', c - r * 0.55]];
      const live = k === g.length - 1;
      for (const [name, price] of set) line({ from: g[k].from, a: price, to: live ? null : g[k].to, color: name === 'P' ? 'ink' : name[0] === 'R' ? 'bear' : 'bull', dash: name !== 'P', label: live ? name : '', labelAt: 'end' });
    }
  },
};

S.vwap = {
  name: 'VWAP', group: 'Levels and sessions', tags: 'volume weighted average price bands anchored',
  about: 'The average price paid, weighted by volume, restarting each day or week, with deviation bands.',
  run({ title, input, vwap, day, week, map2, plot, fill, note, close, crossUp, crossDown, alertWhen, hasVolume }) {
    const anchor = input('Restart every', 'Day', { options: ['Day', 'Week'] });
    const bands = input('Show bands', true), m1 = input('Inner band', 1, { min: 0.1, max: 10, step: 0.1 }), m2 = input('Outer band', 2, { min: 0.1, max: 10, step: 0.1 });
    title('VWAP', { short: anchor === 'Day' ? 'VWAP' : 'Weekly VWAP' });
    if (!hasVolume) note('No volume here, so every bar counts the same');
    const w = vwap(anchor === 'Day' ? day : week);
    plot('VWAP', w.mid, { color: 'violet' });
    if (bands) {
      const at = (k) => map2(w.mid, w.dev, (a, b) => a + k * b);
      const up = plot('Upper 1', at(m1), { color: 'violet/55', width: 1, legend: false }), dn = plot('Lower 1', at(-m1), { color: 'violet/55', width: 1, legend: false });
      plot('Upper 2', at(m2), { color: 'violet/35', width: 1, legend: false }); plot('Lower 2', at(-m2), { color: 'violet/35', width: 1, legend: false });
      fill(up, dn, { color: 'violet', opacity: 0.05 });
    }
    alertWhen('Price crossed above VWAP', crossUp(close, w.mid));
    alertWhen('Price crossed below VWAP', crossDown(close, w.mid));
  },
};

S.profile = {
  name: 'Volume profile, visible range', group: 'Volume', tags: 'vpvr poc value area price profile vp',
  about: 'How much traded at each price on screen, with the busiest price (POC) and the area holding 70% of the volume. Counts time at price where there is no volume.',
  run({ title, input, profile, note, hasVolume }) {
    const rows = input('Rows', 80, { min: 10, max: 300 }), area = input('Value area (%)', 70, { min: 10, max: 95 }), width = input('Width (% of chart)', 25, { min: 5, max: 70 }), side = input('Side', 'Right', { options: ['Right', 'Left'] });
    title('Volume profile', { short: 'Volume profile' });
    if (!hasVolume) note('No volume here, so it counts time at each price');
    profile({ rows, area: area / 100, width: width / 100, side: side.toLowerCase(), label: true });
  },
};

S.sessionprofile = {
  name: 'Volume profile, by day or session', group: 'Volume', tags: 'svp session daily weekly periodic poc naked virgin value area vp',
  about: 'A separate volume profile for each day, week, month or trading session. Old busiest prices can carry on until price touches them again.',
  run({ title, input, profile, volumeByPrice, session, day, week, time, timeframe, bars, close, low, high, note, hasVolume, blank, crossUp, crossDown, test, alertWhen }) {
    const each = input('One for each', 'Day', { options: ['Day', 'Week', 'Month', 'Asia session', 'London session', 'New York session'] });
    const rows = input('Rows', 50, { min: 10, max: 200 }), area = input('Value area (%)', 70, { min: 10, max: 95 }), width = input('Width (% of the period)', 60, { min: 10, max: 100 }), show = input('Profiles to show', 8, { min: 1, max: 60 });
    const lines = input('Show value area lines', true), carry = input('Carry old busiest prices until touched', true);
    title('Volume profile by period', { short: `Volume profile, ${each.toLowerCase()}` });
    if (timeframe >= (each === 'Week' ? 604800 : each === 'Month' ? 2592000 : 86400)) { note('Use a lower timeframe'); return; }
    if (!hasVolume) note('No volume here, so it counts time at each price');
    const hours = { 'Asia session': ['09:00', '15:00', 'Asia/Tokyo'], 'London session': ['08:00', '16:30', 'Europe/London'], 'New York session': ['08:00', '17:00', 'America/New_York'] }[each];
    const inside = hours ? session(...hours) : null, month = (i) => { const d = new Date(time[i] * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
    const id = (i) => (inside ? (inside[i] ? day[i] : null) : each === 'Day' ? day[i] : each === 'Week' ? week[i] : month(i));
    const runs = [];
    for (let i = 0; i < bars; i++) { const k = id(i); if (k === null) continue; if (runs.length && runs[runs.length - 1].k === k) runs[runs.length - 1].to = i; else runs.push({ k, from: i, to: i }); }
    runs.slice(-show).forEach((r, i, all) => profile({ from: r.from, to: r.to, rows, area: area / 100, width: width / 100, side: 'left', lines, carry, label: i === all.length - 1 }));

    // The previous period's levels, for alerts.
    const poc = blank(), top = blank(), bottom = blank();
    for (let k = Math.max(1, runs.length - 40); k < runs.length; k++) { const p = volumeByPrice(runs[k - 1].from, runs[k - 1].to, rows, area / 100), end = k + 1 < runs.length ? runs[k + 1].from : bars; if (p) for (let i = runs[k].from; i < end; i++) { poc[i] = p.pocPrice; top[i] = p.areaHigh; bottom[i] = p.areaLow; } }
    alertWhen("Price touched the previous busiest price", test((i) => i > 0 && low[i] <= poc[i] && high[i] >= poc[i] && !(low[i - 1] <= poc[i] && high[i - 1] >= poc[i])));
    alertWhen('Closed above the previous value area', crossUp(close, top)); alertWhen('Closed below the previous value area', crossDown(close, bottom));
  },
};

// ------------------------------------------------------------------ trend
S.ema = {
  name: 'EMA', group: 'Trend', tags: 'exponential moving average',
  about: 'Exponential moving average. Can also show a higher timeframe on this chart.',
  run({ title, input, ema, higher, plot, close, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 21, { min: 1, max: 1000 });
    const src = input.source('Source', 'close');
    const tf = input('Timeframe', 'Chart', { options: ['Chart', '5m', '15m', '30m', '1h', '4h', '1D'] });
    title('EMA', { short: `EMA ${len}${tf === 'Chart' ? '' : ' ' + tf}` });
    const line = tf === 'Chart' ? ema(src, len) : higher(tf, (b) => ema(b.close, len));
    plot('EMA', line);
    alertWhen('Price crossed above the EMA', crossUp(close, line));
    alertWhen('Price crossed below the EMA', crossDown(close, line));
  },
};

S.ribbon = {
  name: 'EMA ribbon', group: 'Trend', tags: 'ema cross 9 21 50 100 200 multiple moving averages golden death',
  about: 'Up to five EMAs at once, shaded by which of the first two is on top. Set a length to 0 to hide it.',
  run({ title, input, ema, plot, fill, mark, close, crossUp, crossDown, test, alertWhen }) {
    const lens = [input('EMA 1', 9, { min: 1, max: 1000 }), input('EMA 2', 21, { min: 1, max: 1000 }), input('EMA 3', 50, { min: 0, max: 1000 }), input('EMA 4', 100, { min: 0, max: 1000 }), input('EMA 5', 200, { min: 0, max: 1000 })];
    const signals = input('Mark crosses', true);
    title('EMA ribbon', { short: 'EMA ribbon' });
    const colors = ['blue', 'teal', 'violet', 'sky', 'gold'], lines = lens.map((n) => (n ? ema(close, n) : null));
    const drawn = lines.map((s, i) => s && plot(`EMA ${lens[i]}`, s, { key: `ema${i + 1}`, color: colors[i], width: i > 2 ? 2 : 1 }));
    fill(drawn[0], drawn[1], { up: 'bull', down: 'bear', opacity: 0.14 });
    const up = crossUp(lines[0], lines[1]), down = crossDown(lines[0], lines[1]);
    if (signals) {
      mark(up, { at: 'below', shape: 'up', color: 'bull' });
      mark(down, { at: 'above', shape: 'down', color: 'bear' });
    }
    const live = lines.filter(Boolean), order = (i, dir) => live.every((s, k) => !k || (s[i] === s[i] && dir * (live[k - 1][i] - s[i]) > 0));
    alertWhen('EMA 1 crossed above EMA 2', up);
    alertWhen('EMA 1 crossed below EMA 2', down);
    alertWhen('All EMAs lined up bullish', test((i) => i > 0 && order(i, 1) && !order(i - 1, 1)));
    alertWhen('All EMAs lined up bearish', test((i) => i > 0 && order(i, -1) && !order(i - 1, -1)));
    const slow = live[live.length - 1];
    alertWhen('Price crossed above the slowest EMA', crossUp(close, slow));
    alertWhen('Price crossed below the slowest EMA', crossDown(close, slow));
  },
};

S.ma = {
  name: 'Moving average', group: 'Trend', tags: 'sma wma hma dema tema kama rma smoothed hull simple weighted',
  about: 'Any type of moving average: simple, weighted, Hull, double, triple, adaptive.',
  run({ title, input, ma, plot, close, crossUp, crossDown, alertWhen }) {
    const type = input('Type', 'SMA', { options: ['SMA', 'EMA', 'WMA', 'HMA', 'RMA', 'DEMA', 'TEMA', 'KAMA'] });
    const len = input('Length', 50, { min: 1, max: 1000 });
    const src = input.source('Source', 'close');
    title('Moving average', { short: `${type} ${len}` });
    const line = ma(type, src, len);
    plot('Average', line);
    alertWhen('Price crossed above it', crossUp(close, line));
    alertWhen('Price crossed below it', crossDown(close, line));
  },
};

S.supertrend = {
  name: 'Supertrend', group: 'Trend', tags: 'atr trailing stop trend follow',
  about: 'A trailing line set a few ATRs from price. It flips side when price closes through it.',
  run({ title, input, supertrend, plot, mark, test, alertWhen, bars }) {
    const len = input('ATR length', 10, { min: 1, max: 200 }), mult = input('Distance (x ATR)', 3, { min: 0.5, max: 20, step: 0.1 });
    title('Supertrend', { short: `Supertrend ${len}, ${mult}` });
    const { line, dir } = supertrend(len, mult);
    plot('Line', line, { colors: (i) => (dir[i] > 0 ? 'bull' : 'bear') });
    const up = test((i) => i > 0 && dir[i] === 1 && dir[i - 1] === -1), down = test((i) => i > 0 && dir[i] === -1 && dir[i - 1] === 1);
    mark(up, { at: 'below', shape: 'up', color: 'bull' });
    mark(down, { at: 'above', shape: 'down', color: 'bear' });
    alertWhen('Flipped up', up); alertWhen('Flipped down', down);
  },
};

S.chandelier = {
  name: 'Chandelier stop', group: 'Trend', tags: 'atr trailing stop exit',
  about: 'A stop that trails the highest high or lowest low by a few ATRs and never loosens.',
  run({ title, input, atr, highest, lowest, close, high, low, bars, blank, plot, test, alertWhen }) {
    const len = input('Lookback', 22, { min: 2, max: 200 }), mult = input('Distance (x ATR)', 3, { min: 0.5, max: 10, step: 0.1 });
    title('Chandelier stop', { short: `Chandelier ${len}, ${mult}` });
    const a = atr(len), hh = highest(high, len), ll = lowest(low, len), stop = blank(), dir = new Int8Array(bars);
    let d = 1, long = NaN, short = NaN;
    for (let i = 0; i < bars; i++) {
      if (a[i] !== a[i] || hh[i] !== hh[i]) continue;
      const l = hh[i] - mult * a[i], s = ll[i] + mult * a[i], pc = close[i - 1];
      long = long === long && pc > long ? Math.max(l, long) : l;
      short = short === short && pc < short ? Math.min(s, short) : s;
      if (d < 0 && close[i] > short) { d = 1; long = l; } else if (d > 0 && close[i] < long) { d = -1; short = s; }
      dir[i] = d; stop[i] = d > 0 ? long : short;
    }
    plot('Stop', stop, { style: 'step', colors: (i) => (dir[i] > 0 ? 'bull' : 'bear') });
    alertWhen('Flipped up', test((i) => i > 0 && dir[i] === 1 && dir[i - 1] === -1));
    alertWhen('Flipped down', test((i) => i > 0 && dir[i] === -1 && dir[i - 1] === 1));
  },
};

S.trendtable = {
  name: 'Trend table', group: 'Trend', tags: 'multi timeframe mtf dashboard bias alignment',
  about: 'The trend on five timeframes at a glance: price against its 20 and 50 EMA, plus RSI.',
  run({ title, input, resample, ema, rsi, timeframe, table }) {
    const fast = input('Fast EMA', 20, { min: 2, max: 200 }), slow = input('Slow EMA', 50, { min: 3, max: 400 });
    title('Trend table');
    const sec = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1D': 86400, '1W': 604800 };
    const rows = [['', 'Trend', 'RSI']];
    for (const tf of Object.keys(sec)) {
      if (sec[tf] < timeframe || rows.length > 5) continue;
      const b = resample(tf), k = b.count - 1;
      if (b.count < slow + 5) { rows.push([tf, { text: 'Too few bars', color: 'muted' }, '']); continue; }
      const f = ema(b.close, fast)[k], s = ema(b.close, slow)[k], r = rsi(b.close, 14)[k], c = b.close[k];
      const up = c > f && f > s, down = c < f && f < s;
      rows.push([tf, { text: up ? 'Up' : down ? 'Down' : 'Mixed', color: up ? 'bull' : down ? 'bear' : 'muted' }, r.toFixed(0)]);
    }
    table(rows, { title: 'Trend' });
  },
};

S.ichimoku = {
  name: 'Ichimoku cloud', group: 'Trend', tags: 'kumo tenkan kijun senkou chikou',
  about: 'Conversion and base lines with a cloud projected ahead of price.',
  run({ title, input, midline, map2, plot, fill, close, crossUp, crossDown, alertWhen }) {
    const a = input('Conversion', 9, { min: 1, max: 200 }), b = input('Base', 26, { min: 1, max: 300 }), c = input('Span B', 52, { min: 1, max: 500 }), ahead = input('Shift', 26, { min: 0, max: 200 });
    title('Ichimoku cloud', { short: `Ichimoku ${a}, ${b}, ${c}` });
    const conv = midline(a), base = midline(b);
    plot('Conversion', conv, { color: 'blue', width: 1 });
    plot('Base', base, { color: 'gold', width: 1 });
    plot('Lagging', close, { color: 'muted', width: 1, offset: -ahead, legend: false, scale: false });
    const s1 = plot('Span A', map2(conv, base, (x, y) => (x + y) / 2), { color: 'bull', width: 1, offset: ahead }), s2 = plot('Span B', midline(c), { color: 'bear', width: 1, offset: ahead });
    fill(s1, s2, { up: 'bull', down: 'bear', opacity: 0.12 });
    alertWhen('Conversion crossed above base', crossUp(conv, base));
    alertWhen('Conversion crossed below base', crossDown(conv, base));
  },
};

S.psar = {
  name: 'Parabolic SAR', group: 'Trend', tags: 'stop and reverse',
  about: 'Dots that trail price and speed up as the move goes on.',
  run({ title, input, psar, plot, test, alertWhen }) {
    const a = input('Start', 0.02, { min: 0.001, max: 0.5, step: 0.005 }), b = input('Step', 0.02, { min: 0.001, max: 0.5, step: 0.005 }), m = input('Limit', 0.2, { min: 0.01, max: 1, step: 0.01 });
    title('Parabolic SAR', { short: 'PSAR' });
    const { sar, dir } = psar(a, b, m);
    plot('SAR', sar, { style: 'dots', colors: (i) => (dir[i] > 0 ? 'bull' : 'bear') });
    alertWhen('Flipped up', test((i) => i > 0 && dir[i] === 1 && dir[i - 1] === -1));
    alertWhen('Flipped down', test((i) => i > 0 && dir[i] === -1 && dir[i - 1] === 1));
  },
};

S.adx = {
  name: 'ADX and DI', group: 'Trend', tags: 'directional movement index dmi trend strength',
  about: 'ADX says how strong the trend is, whichever way it points. DI+ and DI- say which side leads.',
  run({ title, input, adx, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 14, { min: 1, max: 200 }), line = input('Strong trend above', 25, { min: 5, max: 60 });
    title('ADX and DI', { pane: 'own', short: `ADX ${len}`, digits: 1 });
    const r = adx(len);
    plot('ADX', r.adx, { color: 'ink' });
    plot('DI+', r.plus, { color: 'bull', width: 1 }); plot('DI-', r.minus, { color: 'bear', width: 1 });
    level(line);
    alertWhen('Trend got strong', crossUp(r.adx, line));
    alertWhen('DI+ crossed above DI-', crossUp(r.plus, r.minus));
    alertWhen('DI+ crossed below DI-', crossDown(r.plus, r.minus));
  },
};

S.linreg = {
  name: 'Regression channel', group: 'Trend', tags: 'linear regression trend channel deviation',
  about: 'A best-fit line through the last bars, with parallel lines a set deviation away.',
  run({ title, input, linreg, bars, line }) {
    const len = input('Bars', 100, { min: 10, max: 2000 }), mult = input('Deviations', 2, { min: 0.5, max: 5, step: 0.1 });
    const src = input.source('Source', 'close');
    title('Regression channel', { short: `Regression ${len}` });
    if (bars < len) return;
    const { value, slope, dev } = linreg(src, len), i = bars - 1, from = i - len + 1, a = value[i] - slope[i] * (len - 1), b = value[i], d = dev[i] * mult;
    line({ from, a, to: i, b, color: 'blue', width: 2 });
    line({ from, a: a + d, to: i, b: b + d, color: 'blue' });
    line({ from, a: a - d, to: i, b: b - d, color: 'blue' });
  },
};

S.zigzag = {
  name: 'Zigzag', group: 'Trend', tags: 'swing legs waves',
  about: 'Joins the major swings and ignores moves smaller than the size you set. The last leg can still change.',
  run({ title, input, atr, mul, zigzag, line, mark }) {
    const mult = input('Smallest swing (x ATR)', 4, { min: 0.5, max: 30, step: 0.5 }), labels = input('Show the size of each leg', true);
    title('Zigzag', { short: `Zigzag ${mult}` });
    const pts = zigzag(mul(atr(14), mult));
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      line({ from: a.i, a: a.p, to: b.i, b: b.p, color: 'violet', width: 2, dash: Boolean(b.open) });
      if (labels) mark(b.i, { at: b.up ? 'above' : 'below', shape: 'text', color: 'muted', text: `${b.p > a.p ? '+' : ''}${((b.p / a.p - 1) * 100).toFixed(2)}%` });
    }
  },
};

S.aroon = {
  name: 'Aroon', group: 'Trend', tags: 'trend age new high low',
  about: 'How recently price made its highest high and lowest low. 100 means just now.',
  run({ title, input, sinceExtreme, high, low, map, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 14, { min: 1, max: 200 });
    title('Aroon', { pane: 'own', short: `Aroon ${len}`, range: [0, 100], digits: 0 });
    const up = map(sinceExtreme(high, len, true), (x) => 100 * (len - x) / len), dn = map(sinceExtreme(low, len, false), (x) => 100 * (len - x) / len);
    plot('Up', up, { color: 'bull' }); plot('Down', dn, { color: 'bear' });
    level(50);
    alertWhen('Up crossed above down', crossUp(up, dn)); alertWhen('Up crossed below down', crossDown(up, dn));
  },
};

// ------------------------------------------------------------------ momentum
S.rsi = {
  name: 'RSI', group: 'Momentum', tags: 'relative strength index divergence overbought oversold',
  about: 'Speed of recent gains against losses, 0 to 100. Can mark divergences, which confirm a few bars late.',
  run({ title, input, rsi, ema, plot, level, fill, line, swingHigh, swingLow, high, low, bars, test, crossUp, crossDown, alertWhen, blank }) {
    const len = input('Length', 14, { min: 1, max: 200 }), src = input.source('Source', 'close');
    const top = input('Overbought', 70, { min: 50, max: 100 }), bottom = input('Oversold', 30, { min: 0, max: 50 });
    const smooth = input('Show its average', true), div = input('Show divergences', true);
    title('RSI', { pane: 'own', short: `RSI ${len}`, range: [0, 100], digits: 1 });
    const r = rsi(src, len);
    fill(blank().fill(top), blank().fill(bottom), { color: 'violet', opacity: 0.05 });
    if (smooth) plot('Average', ema(r, 14), { color: 'gold', width: 1 });
    plot('RSI', r, { color: 'violet' });
    level(top); level(50, { color: 'muted/50' }); level(bottom);
    const bull = new Set(), bear = new Set();
    if (div) {
      const side = (flags, price, isLow) => {
        let prev = -1;
        for (let i = 0; i < bars; i++) {
          if (!flags[i]) continue;
          if (prev >= 0 && i - prev <= 60 && (isLow ? price[i] < price[prev] && r[i] > r[prev] && r[prev] < 45 : price[i] > price[prev] && r[i] < r[prev] && r[prev] > 55)) {
            line({ from: prev, a: r[prev], to: i, b: r[i], color: isLow ? 'bull' : 'bear', width: 2, label: isLow ? 'Bull div' : 'Bear div', labelAt: isLow ? 'below' : 'above' });
            if (i + 5 < bars) (isLow ? bull : bear).add(i + 5);
          }
          prev = i;
        }
      };
      side(swingLow(5, 5, r), low, true); side(swingHigh(5, 5, r), high, false);
    }
    alertWhen('Rose above overbought', crossUp(r, top)); alertWhen('Fell below oversold', crossDown(r, bottom));
    alertWhen('Climbed back above oversold', crossUp(r, bottom)); alertWhen('Dropped back below overbought', crossDown(r, top));
    alertWhen('Bullish divergence', test((i) => bull.has(i))); alertWhen('Bearish divergence', test((i) => bear.has(i)));
  },
};

S.macd = {
  name: 'MACD', group: 'Momentum', tags: 'moving average convergence divergence histogram signal',
  about: 'The distance between a fast and a slow EMA, its signal line, and the gap between the two as columns.',
  run({ title, input, macd, plot, level, crossUp, crossDown, alertWhen }) {
    const a = input('Fast', 12, { min: 1, max: 200 }), b = input('Slow', 26, { min: 2, max: 400 }), s = input('Signal', 9, { min: 1, max: 100 }), src = input.source('Source', 'close');
    title('MACD', { pane: 'own', short: `MACD ${a}, ${b}, ${s}` });
    const m = macd(src, a, b, s);
    plot('Histogram', m.hist, { style: 'columns', colors: (i) => (m.hist[i] >= 0 ? (m.hist[i] >= m.hist[i - 1] ? 'bull' : 'bull/45') : m.hist[i] <= m.hist[i - 1] ? 'bear' : 'bear/45') });
    plot('MACD', m.line, { color: 'blue' }); plot('Signal', m.signal, { color: 'gold' });
    level(0, { dash: false });
    alertWhen('MACD crossed above signal', crossUp(m.line, m.signal)); alertWhen('MACD crossed below signal', crossDown(m.line, m.signal));
    alertWhen('MACD crossed above zero', crossUp(m.line, 0)); alertWhen('MACD crossed below zero', crossDown(m.line, 0));
  },
};

S.stoch = {
  name: 'Stochastic', group: 'Momentum', tags: 'k d oscillator overbought oversold',
  about: 'Where the close sits inside the recent high-low range.',
  run({ title, input, stoch, plot, level, crossUp, crossDown, alertWhen, all, below, above }) {
    const len = input('Length', 14, { min: 1, max: 200 }), k = input('Smooth K', 3, { min: 1, max: 50 }), d = input('Smooth D', 3, { min: 1, max: 50 });
    title('Stochastic', { pane: 'own', short: `Stoch ${len}, ${k}, ${d}`, range: [0, 100], digits: 1 });
    const s = stoch(len, k, d);
    plot('K', s.k, { color: 'blue' }); plot('D', s.d, { color: 'gold' });
    level(80); level(20);
    alertWhen('K crossed above D below 20', all(crossUp(s.k, s.d), below(s.k, 20))); alertWhen('K crossed below D above 80', all(crossDown(s.k, s.d), above(s.k, 80)));
  },
};

S.stochrsi = {
  name: 'Stochastic RSI', group: 'Momentum', tags: 'stoch rsi',
  about: 'A stochastic of the RSI. Faster and noisier than either one.',
  run({ title, input, rsi, highest, lowest, map, sma, close, plot, level, crossUp, crossDown, alertWhen }) {
    const r = input('RSI length', 14, { min: 1, max: 200 }), len = input('Stochastic length', 14, { min: 1, max: 200 }), k = input('Smooth K', 3, { min: 1, max: 50 }), d = input('Smooth D', 3, { min: 1, max: 50 });
    title('Stochastic RSI', { pane: 'own', short: `Stoch RSI ${r}, ${len}`, range: [0, 100], digits: 1 });
    const x = rsi(close, r), hh = highest(x, len), ll = lowest(x, len), kk = sma(map(x, (v, i) => (hh[i] === ll[i] ? 50 : 100 * (v - ll[i]) / (hh[i] - ll[i]))), k), dd = sma(kk, d);
    plot('K', kk, { color: 'blue' }); plot('D', dd, { color: 'gold' });
    level(80); level(20);
    alertWhen('K crossed above D', crossUp(kk, dd)); alertWhen('K crossed below D', crossDown(kk, dd));
  },
};

S.cci = {
  name: 'CCI', group: 'Momentum', tags: 'commodity channel index',
  about: 'How far price is from its average, measured in typical deviations.',
  run({ title, input, cci, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 20, { min: 2, max: 200 });
    title('CCI', { pane: 'own', short: `CCI ${len}`, digits: 1 });
    const x = cci(len);
    plot('CCI', x, { color: 'teal' }); level(100); level(0, { color: 'muted/50' }); level(-100);
    alertWhen('Rose above 100', crossUp(x, 100)); alertWhen('Fell below -100', crossDown(x, -100));
  },
};

S.williams = {
  name: 'Williams %R', group: 'Momentum', tags: 'percent r',
  about: 'The stochastic turned upside down, from -100 to 0.',
  run({ title, input, williams, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 14, { min: 1, max: 200 });
    title('Williams %R', { pane: 'own', short: `%R ${len}`, range: [-100, 0], digits: 1 });
    const x = williams(len);
    plot('%R', x, { color: 'violet' }); level(-20); level(-80);
    alertWhen('Rose above -20', crossUp(x, -20)); alertWhen('Fell below -80', crossDown(x, -80));
  },
};

S.roc = {
  name: 'Rate of change', group: 'Momentum', tags: 'roc momentum percent',
  about: 'Percent change over the last bars.',
  run({ title, input, roc, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 10, { min: 1, max: 400 }), src = input.source('Source', 'close');
    title('Rate of change', { pane: 'own', short: `ROC ${len}`, digits: 2 });
    const x = roc(src, len);
    plot('ROC', x, { color: 'blue' }); level(0, { dash: false });
    alertWhen('Crossed above zero', crossUp(x, 0)); alertWhen('Crossed below zero', crossDown(x, 0));
  },
};

S.awesome = {
  name: 'Awesome oscillator', group: 'Momentum', tags: 'ao median price',
  about: 'A 5-bar average of the midpoint minus a 34-bar one.',
  run({ title, input, sma, sub, hl2, plot, crossUp, crossDown, alertWhen }) {
    const a = input('Fast', 5, { min: 1, max: 100 }), b = input('Slow', 34, { min: 2, max: 300 });
    title('Awesome oscillator', { pane: 'own', short: `AO ${a}, ${b}` });
    const x = sub(sma(hl2, a), sma(hl2, b));
    plot('AO', x, { style: 'columns', colors: (i) => (x[i] >= x[i - 1] ? 'bull' : 'bear') });
    alertWhen('Crossed above zero', crossUp(x, 0)); alertWhen('Crossed below zero', crossDown(x, 0));
  },
};

S.trix = {
  name: 'TRIX', group: 'Momentum', tags: 'triple ema',
  about: 'Percent change of a triple-smoothed EMA. Slow, and quiet in noise.',
  run({ title, input, trix, ema, close, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 15, { min: 1, max: 200 }), s = input('Signal', 9, { min: 1, max: 100 });
    title('TRIX', { pane: 'own', short: `TRIX ${len}`, digits: 4 });
    const x = trix(close, len), sig = ema(x, s);
    plot('TRIX', x, { color: 'blue' }); plot('Signal', sig, { color: 'gold', width: 1 }); level(0, { dash: false });
    alertWhen('Crossed above signal', crossUp(x, sig)); alertWhen('Crossed below signal', crossDown(x, sig));
  },
};

// ------------------------------------------------------------------ volatility
S.bollinger = {
  name: 'Bollinger Bands', group: 'Volatility', tags: 'bb deviation bands',
  about: 'A moving average with bands a set number of standard deviations away.',
  run({ title, input, ma, stdev, map2, plot, fill, close, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 20, { min: 2, max: 400 }), mult = input('Deviations', 2, { min: 0.1, max: 10, step: 0.1 }), type = input('Average', 'SMA', { options: ['SMA', 'EMA', 'WMA'] }), src = input.source('Source', 'close');
    title('Bollinger Bands', { short: `BB ${len}, ${mult}` });
    const m = ma(type, src, len), d = stdev(src, len), hi = map2(m, d, (a, b) => a + mult * b), lo = map2(m, d, (a, b) => a - mult * b);
    plot('Middle', m, { color: 'gold', width: 1 });
    const a = plot('Upper', hi, { color: 'sky', width: 1 }), b = plot('Lower', lo, { color: 'sky', width: 1 });
    fill(a, b, { color: 'sky', opacity: 0.07 });
    alertWhen('Closed above the upper band', crossUp(close, hi)); alertWhen('Closed below the lower band', crossDown(close, lo));
  },
};

S.keltner = {
  name: 'Keltner Channels', group: 'Volatility', tags: 'kc atr channel',
  about: 'An EMA with bands set by average true range.',
  run({ title, input, ema, atr, map2, plot, fill, close, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 20, { min: 1, max: 400 }), a = input('ATR length', 10, { min: 1, max: 200 }), mult = input('Distance (x ATR)', 2, { min: 0.1, max: 10, step: 0.1 });
    title('Keltner Channels', { short: `KC ${len}, ${mult}` });
    const m = ema(close, len), r = atr(a), hi = map2(m, r, (x, y) => x + mult * y), lo = map2(m, r, (x, y) => x - mult * y);
    plot('Middle', m, { color: 'teal', width: 1 });
    fill(plot('Upper', hi, { color: 'teal', width: 1 }), plot('Lower', lo, { color: 'teal', width: 1 }), { color: 'teal', opacity: 0.07 });
    alertWhen('Closed above the upper band', crossUp(close, hi)); alertWhen('Closed below the lower band', crossDown(close, lo));
  },
};

S.donchian = {
  name: 'Donchian Channels', group: 'Volatility', tags: 'breakout highest lowest turtle',
  about: 'The highest high and lowest low of the last bars.',
  run({ title, input, highest, lowest, high, low, close, shift, map2, plot, fill, above, below, alertWhen }) {
    const len = input('Length', 20, { min: 1, max: 400 });
    title('Donchian Channels', { short: `Donchian ${len}` });
    const hi = highest(high, len), lo = lowest(low, len);
    plot('Middle', map2(hi, lo, (a, b) => (a + b) / 2), { color: 'gold', width: 1 });
    fill(plot('Upper', hi, { color: 'blue', width: 1 }), plot('Lower', lo, { color: 'blue', width: 1 }), { color: 'blue', opacity: 0.06 });
    alertWhen('Closed above the previous channel', above(close, shift(hi, 1))); alertWhen('Closed below the previous channel', below(close, shift(lo, 1)));
  },
};

S.atr = {
  name: 'ATR', group: 'Volatility', tags: 'average true range',
  about: 'Average true range: how far a bar usually travels.',
  run({ title, input, atr, plot }) {
    const len = input('Length', 14, { min: 1, max: 200 });
    title('ATR', { pane: 'own', short: `ATR ${len}` });
    plot('ATR', atr(len), { color: 'teal' });
  },
};

S.squeeze = {
  name: 'Volatility squeeze', group: 'Volatility', tags: 'squeeze bollinger inside keltner momentum compression breakout',
  about: 'Dark dots mean Bollinger Bands are inside Keltner Channels, so the market is coiled. The columns show which way it leans.',
  run({ title, input, sma, stdev, atr, midline, linreg, map, close, plot, test, crossUp, alertWhen }) {
    const len = input('Length', 20, { min: 5, max: 200 }), bb = input('Bollinger deviations', 2, { min: 0.5, max: 5, step: 0.1 }), kc = input('Keltner distance (x ATR)', 1.5, { min: 0.5, max: 5, step: 0.1 });
    title('Volatility squeeze', { pane: 'own', short: `Squeeze ${len}` });
    const m = sma(close, len), d = stdev(close, len), a = atr(len), mid = midline(len);
    const lean = linreg(map(close, (x, i) => x - (mid[i] + m[i]) / 2), len).value, tight = test((i) => bb * d[i] < kc * a[i]);
    plot('Lean', lean, { style: 'columns', colors: (i) => (lean[i] >= 0 ? (lean[i] >= lean[i - 1] ? 'bull' : 'bull/45') : lean[i] <= lean[i - 1] ? 'bear' : 'bear/45') });
    plot('Squeeze', map(close, (_, i) => (m[i] === m[i] ? 0 : NaN)), { style: 'dots', width: 3, colors: (i) => (tight[i] ? 'ink' : 'muted/40'), legend: false });
    alertWhen('Squeeze started', test((i) => i > 0 && tight[i] && !tight[i - 1])); alertWhen('Squeeze released', test((i) => i > 0 && !tight[i] && tight[i - 1]));
  },
};

S.bandwidth = {
  name: 'Band width', group: 'Volatility', tags: 'bollinger bandwidth',
  about: 'Distance between the Bollinger Bands as a percent of price. Low readings mean a quiet market.',
  run({ title, input, sma, stdev, close, map2, lowest, plot, test, alertWhen }) {
    const len = input('Length', 20, { min: 2, max: 400 }), mult = input('Deviations', 2, { min: 0.1, max: 10, step: 0.1 }), look = input('Quietest of the last', 120, { min: 10, max: 2000 });
    title('Band width', { pane: 'own', short: `Band width ${len}`, digits: 3 });
    const w = map2(stdev(close, len), sma(close, len), (d, m) => 200 * mult * d / m), lo = lowest(w, look);
    plot('Width', w, { color: 'sky' }); plot('Low', lo, { color: 'muted', width: 1 });
    alertWhen('Quietest in the lookback', test((i) => i > 0 && w[i] === lo[i] && w[i - 1] !== lo[i - 1]));
  },
};

S.choppiness = {
  name: 'Choppiness', group: 'Volatility', tags: 'chop index range trend',
  about: 'High means sideways, low means trending. It does not say which way.',
  run({ title, input, choppiness, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 14, { min: 2, max: 200 });
    title('Choppiness', { pane: 'own', short: `Chop ${len}`, range: [0, 100], digits: 1 });
    const x = choppiness(len);
    plot('Chop', x, { color: 'sky' }); level(61.8); level(38.2);
    alertWhen('Turned choppy', crossUp(x, 61.8)); alertWhen('Turned trending', crossDown(x, 38.2));
  },
};

// ------------------------------------------------------------------ volume
S.volume = {
  name: 'Volume', group: 'Volume', tags: 'vol bars average',
  about: 'Volume columns at the foot of the price pane, with an average.',
  run({ title, input, volume, open, close, sma, plot, note, hasVolume }) {
    const len = input('Average length', 20, { min: 1, max: 400 }), avg = input('Show the average', true);
    title('Volume', { pane: 'under', short: 'Volume', digits: 0 });
    if (!hasVolume) { note('None reported for this market'); return; }
    plot('Volume', volume, { style: 'columns', colors: (i) => (close[i] >= open[i] ? 'up/28' : 'down/38') });
    if (avg) plot('Average', sma(volume, len), { color: 'muted', width: 1, legend: false });
  },
};

S.relvolume = {
  name: 'Relative volume', group: 'Volume', tags: 'rvol unusual spike',
  about: 'Volume against what is usual for that time of day. 2 means twice the normal amount.',
  run({ title, input, hasVolume, note, volume, day, time, timeframe, sma, shift, bars, blank, plot, level, crossUp, alertWhen }) {
    const days = input('Days to average', 10, { min: 3, max: 60 }), hot = input('Unusual above', 2, { min: 1.1, max: 20, step: 0.1 });
    title('Relative volume', { pane: 'own', short: 'Relative volume', digits: 2 });
    if (!hasVolume) { note('Needs volume, and this market reports none on this feed'); return; }
    const recent = shift(sma(volume, 30), 1), r = blank(), slots = new Map();
    for (let i = 0, start = 0; i < bars; i++) {
      if (!i || day[i] !== day[i - 1]) start = time[i];
      const slot = Math.round((time[i] - start) / (timeframe || 60)), past = slots.get(slot) || [];
      const usual = timeframe < 86400 && past.length >= 3 ? past.reduce((a, x) => a + x, 0) / past.length : recent[i];
      if (usual > 0) r[i] = volume[i] / usual;
      past.push(volume[i]); if (past.length > days) past.shift();
      slots.set(slot, past);
    }
    plot('Relative volume', r, { style: 'columns', colors: (i) => (r[i] >= hot ? 'gold' : 'muted/55') });
    level(1); level(hot, { color: 'gold' });
    alertWhen('Unusual volume', crossUp(r, hot));
  },
};

S.delta = {
  name: 'Volume delta (estimated)', group: 'Volume', tags: 'cvd cumulative buying selling pressure order flow',
  about: 'Splits each bar into buying and selling by where it closed in its range. An estimate, not real order flow.',
  run({ title, input, hasVolume, note, volume, high, low, close, map, day, bars, blank, plot, level }) {
    const mode = input('Show', 'Per bar', { options: ['Per bar', 'Running total', 'Running total, daily'] });
    title('Volume delta (estimated)', { pane: 'own', short: 'Est. delta', digits: 0 });
    if (!hasVolume) { note('Needs volume, and this market reports none on this feed'); return; }
    const d = map(close, (c, i) => (high[i] === low[i] ? 0 : volume[i] * (2 * c - high[i] - low[i]) / (high[i] - low[i])));
    if (mode === 'Per bar') { plot('Delta', d, { style: 'columns', colors: (i) => (d[i] >= 0 ? 'bull' : 'bear') }); return; }
    const total = blank();
    for (let i = 0, s = 0; i < bars; i++) { if (mode.endsWith('daily') && i && day[i] !== day[i - 1]) s = 0; s += d[i]; total[i] = s; }
    plot('Total', total, { color: 'blue' }); level(0, { dash: false });
  },
};

S.obv = {
  name: 'OBV', group: 'Volume', tags: 'on balance volume',
  about: 'Adds volume on up bars and takes it away on down bars.',
  run({ title, input, hasVolume, note, obv, ema, plot }) {
    const len = input('Average length', 21, { min: 1, max: 400 });
    title('OBV', { pane: 'own', short: 'OBV', digits: 0 });
    if (!hasVolume) { note('Needs volume, and this market reports none on this feed'); return; }
    const x = obv();
    plot('OBV', x, { color: 'blue' }); plot('Average', ema(x, len), { color: 'gold', width: 1 });
  },
};

S.mfi = {
  name: 'Money flow index', group: 'Volume', tags: 'mfi volume rsi',
  about: 'An RSI that also weighs volume.',
  run({ title, input, hasVolume, note, mfi, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 14, { min: 1, max: 200 });
    title('Money flow index', { pane: 'own', short: `MFI ${len}`, range: [0, 100], digits: 1 });
    if (!hasVolume) { note('Needs volume, and this market reports none on this feed'); return; }
    const x = mfi(len);
    plot('MFI', x, { color: 'teal' }); level(80); level(20);
    alertWhen('Rose above 80', crossUp(x, 80)); alertWhen('Fell below 20', crossDown(x, 20));
  },
};

S.cmf = {
  name: 'Chaikin money flow', group: 'Volume', tags: 'cmf accumulation distribution',
  about: 'Whether volume came in near the highs or near the lows.',
  run({ title, input, hasVolume, note, cmf, plot, level, crossUp, crossDown, alertWhen }) {
    const len = input('Length', 20, { min: 1, max: 200 });
    title('Chaikin money flow', { pane: 'own', short: `CMF ${len}`, digits: 3 });
    if (!hasVolume) { note('Needs volume, and this market reports none on this feed'); return; }
    const x = cmf(len);
    plot('CMF', x, { color: 'teal' }); level(0, { dash: false });
    alertWhen('Crossed above zero', crossUp(x, 0)); alertWhen('Crossed below zero', crossDown(x, 0));
  },
};

// ------------------------------------------------------------------ helpers
// The body of a study as an editable script.
export function sourceOf(id) {
  const text = S[id].run.toString(), open = text.indexOf('{', text.indexOf(')')) + 1;
  const lines = text.slice(open, text.lastIndexOf('}')).replace(/^\n/, '').replace(/\s+$/, '').split('\n');
  const pad = Math.min(...lines.filter((x) => x.trim()).map((x) => x.match(/^ */)[0].length));
  return `// ${S[id].name}. ${S[id].about}\n\n${lines.map((x) => x.slice(pad)).join('\n')}\n`;
}
export const TIMEFRAME_CHOICES = TF;
