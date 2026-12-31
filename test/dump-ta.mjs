// Writes indicator values for random bars so another library can check them.
import { TA } from '../js/ta.js';
import { writeFileSync } from 'node:fs';
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const g = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const n = 1500, o = [], h = [], l = [], c = [], v = [];
let p = 2000;
for (let i = 0; i < n; i++) {
  const a = p, b = a * (1 + 0.004 * g());
  o.push(a); c.push(b); h.push(Math.max(a, b) * (1 + 0.002 * Math.abs(g()))); l.push(Math.min(a, b) * (1 - 0.002 * Math.abs(g()))); v.push(Math.round(1000 + 4000 * rnd()));
  p = b * (1 + 0.0003 * g());
}
const F = (x) => Float64Array.from(x), O = F(o), H = F(h), L = F(l), C = F(c), V = F(v);
const macd = TA.macd(C, 12, 26, 9), st = TA.stoch(H, L, C, 14, 3, 3), adx = TA.adx(H, L, C, 14), sar = TA.psar(H, L), lr = TA.linreg(C, 20);
const out = {
  sma: TA.sma(C, 20), ema: TA.ema(C, 21), wma: TA.wma(C, 14), dema: TA.dema(C, 20), tema: TA.tema(C, 20), kama: TA.kama(C, 30), rsi: TA.rsi(C, 14), atr: TA.atr(H, L, C, 14),
  stdev: TA.stdev(C, 20), macd: macd.line, macdsig: macd.signal, stochk: st.k, stochd: st.d, cci: TA.cci(H, L, C, 20), adx: adx.adx, plus: adx.plus, minus: adx.minus,
  roc: TA.roc(C, 10), mom: TA.mom(C, 10), willr: TA.williams(H, L, C, 14), obv: TA.obv(C, V), mfi: TA.mfi(H, L, C, V, 14), highest: TA.highest(H, 20), lowest: TA.lowest(L, 20),
  sar: sar.sar, linreg: lr.value, slope: lr.slope, trix: TA.trix(C, 15), aroonup: TA.map(TA.sinceExtreme(H, 14, true), (x) => 100 * (14 - x) / 14), aroondn: TA.map(TA.sinceExtreme(L, 14, false), (x) => 100 * (14 - x) / 14),
};
const j = { o, h, l, c, v, out: Object.fromEntries(Object.entries(out).map(([k, a]) => [k, Array.from(a, (x) => (x === x ? x : null))])) };
writeFileSync(process.argv[2], JSON.stringify(j));
