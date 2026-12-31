// Real prices saved at one moment, for looking around where live prices cannot be
// fetched (a web page may not call a price service). Nothing here moves.
import { emptyBars, push } from '../bars.js';
import { FeedError } from './yahoo.js';
import { tfName } from '../util.js';

const MAIN = ['15m', '1h', '1D'], COARSER = { '1m': '5m', '5m': '15m', '30m': '1h' };
const files = new Map();
function file(name) {
  if (!files.has(name)) {
    const job = fetch(new URL(`../../data/${name}.csv`, import.meta.url)).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.text(); });
    job.catch(() => files.delete(name));
    files.set(name, job);
  }
  return files.get(name);
}
// Rows are: timeframe, minutes since 1970, open, high, low, close, volume.
function parse(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const [tf, t, o, h, l, c, v] = line.split(',');
    if (!c) continue;
    push(out[tf] || (out[tf] = emptyBars()), t * 60, +o, +h, +l, +c, +v || 0);
  }
  return out;
}
export function savedFeed() {
  const lost = () => new FeedError('nodata', 'The saved prices did not load. Reload the page to try again.');
  const feed = {
    id: 'saved', name: 'Saved prices', live: false, seconds: false, savedAt: null, pollBars: () => Infinity, pollQuotes: Infinity,
    info: (m) => ({ roll: m.roll, digits: m.digits, detail: m.yahooKind, volume: m.kind !== 'fx' }),
    async history(m, tf) {
      const all = parse(await file(MAIN.includes(tf) ? m.id : `${m.id}-more`).catch(() => { throw m.custom ? new FeedError('nodata', `${m.name} is not among the saved prices.`) : lost(); })), b = all[tf];
      if (!b) throw new FeedError('nodata', `There are no saved ${tfName(tf)} candles for ${m.name}.`, { use: COARSER[tf] || '15m' });
      b.daily = tf.startsWith('1D');
      return b;
    },
    async older() { return emptyBars(); },
    async latest() { return emptyBars(); },
    async quotes(list) {
      const [head, ...rows] = (await file('index').catch(() => { throw lost(); })).trim().split('\n');
      feed.savedAt = Number(head.split(',')[1]);
      const at = new Map(rows.map((r) => { const [id, price, prev, high, low, time, spark] = r.split(','); return [id, { id, price: +price, prev: +prev || undefined, high: +high || undefined, low: +low || undefined, time: +time, open: undefined, spark: spark ? spark.split(' ').map(Number) : [] }]; }));
      return list.map((m) => at.get(m.id)).filter(Boolean);
    },
    async search() { return []; },
  };
  return feed;
}
