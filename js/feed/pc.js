// The PC's live prices, on the phone: whatever source Assay uses there, usually MetaTrader 5.
import { emptyBars } from '../bars.js';
import { tfSec } from '../util.js';

export function pcFeed(link, hi) {
  const f = hi.feed, quick = f.id === 'mt5', step = (tf) => (quick ? (tfSec(tf) < 3600 ? 1 : 3) : 15), newest = new Map();
  const id = (m) => (m.custom ? { id: m.id, name: m.name, yahoo: m.yahoo, mt5name: m.mt5name, digits: m.digits, label: m.label, tz: m.tz, yahooKind: m.yahooKind, custom: true } : m.id);
  const ask = async (m, tf, more) => { const b = await link.ask({ do: 'bars', m: id(m), tf, ...more }, 60); b.daily = tf.startsWith('1D'); if (b.t.length && !more.before) newest.set(m.id + tf, b.t.at(-1)); return b; };
  return {
    id: 'pc', name: `${f.name} on ${link.pc.name}`, short: quick ? 'MT5' : f.name, live: f.live, seconds: f.seconds, gen: f.gen, source: f.id, savedAt: f.savedAt,
    pollBars: step, pollQuotes: quick ? 1 : 10, reach: () => 900,
    info: (m) => hi.infos[m.id] || { roll: m.roll, digits: m.digits, detail: m.mt5name || m.yahooKind, volume: true },
    history: (m, tf) => ask(m, tf, {}),
    // Asks from the last bar the phone has, so nothing can be missed in between.
    latest: (m, tf) => ask(m, tf, { since: newest.get(m.id + tf) || 0 }),
    async older(m, tf, before) { const b = await ask(m, tf, { before }); return b.t.length ? b : emptyBars(); },
    quotes: (ms) => link.ask({ do: 'quotes', list: ms.map(id) }),
    search: (text) => link.ask({ do: 'search', text }),
  };
}
