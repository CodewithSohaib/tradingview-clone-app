// Live candles and quotes from the MetaTrader 5 terminal on this computer: the same
// numbers the terminal shows, straight from the user's broker. It only reads prices.
// No order function is called anywhere, and account details are never requested.
import { TA } from '../ta.js';
import { now, tfSec } from '../util.js';
import { emptyBars, push } from '../bars.js';
import { MARKETS } from '../catalog.js';
import { FeedError } from './yahoo.js';

// Runs under the user's own Python with the official MetaTrader5 package.
// One JSON request per line in, one JSON answer per line out.
export const BRIDGE = String.raw`
import sys, json
def say(x):
    sys.stdout.write(json.dumps(x, separators=(",", ":")) + "\n")
    sys.stdout.flush()
try:
    import MetaTrader5 as mt5
except ImportError:
    say({"id": 0, "error": "nopackage"})
    sys.exit(3)
if not mt5.initialize():
    say({"id": 0, "error": "noterminal", "detail": str(mt5.last_error())})
    sys.exit(4)
TF = {"1m": mt5.TIMEFRAME_M1, "5m": mt5.TIMEFRAME_M5, "15m": mt5.TIMEFRAME_M15, "30m": mt5.TIMEFRAME_M30, "1h": mt5.TIMEFRAME_H1, "1D": mt5.TIMEFRAME_D1}
def rows(r):
    if r is None:
        raise RuntimeError("no data (%s)" % (mt5.last_error(),))
    return [[int(x["time"]), float(x["open"]), float(x["high"]), float(x["low"]), float(x["close"]), int(x["real_volume"]) or int(x["tick_volume"])] for x in r]
def bars(q):
    mt5.symbol_select(q["s"], True)
    if q.get("before"):
        return rows(mt5.copy_rates_from(q["s"], TF[q["tf"]], int(q["before"]), int(q["n"])))
    return rows(mt5.copy_rates_from_pos(q["s"], TF[q["tf"]], 0, int(q["n"])))
def seconds(q):
    # Candles of a few seconds, put together from the broker's own ticks.
    import numpy as np
    mt5.symbol_select(q["s"], True)
    step = int(q["step"]); now = mt5.symbol_info_tick(q["s"])
    end = int(q["before"]) if q.get("before") else (int(now.time) + 1 if now else 0)
    r = mt5.copy_ticks_range(q["s"], end - int(q["span"]), end, mt5.COPY_TICKS_ALL)
    if r is None or len(r) == 0:
        return []
    p = np.where(r["bid"] > 0, r["bid"], r["last"]); ok = p > 0; p = p[ok]
    k = (r["time"][ok] // step) * step
    if len(k) == 0:
        return []
    cut = np.flatnonzero(np.diff(k)) + 1; a = np.concatenate(([0], cut)); b = np.concatenate((cut, [len(k)]))
    hi = np.maximum.reduceat(p, a); lo = np.minimum.reduceat(p, a)
    return [[int(k[i]), float(p[i]), float(h), float(l), float(p[j - 1]), int(j - i)] for i, j, h, l in zip(a, b, hi, lo)]
def quotes(q):
    out = []
    for s in q["list"]:
        mt5.symbol_select(s, True)
        t = mt5.symbol_info_tick(s)
        d = mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_D1, 0, 2)
        if t is None or d is None or len(d) == 0:
            continue
        row = [s, float(t.bid or t.last), float(t.ask), float(t.time_msc) / 1000.0, float(d[-2]["close"]) if len(d) > 1 else None, float(d[-1]["high"]), float(d[-1]["low"])]
        if q.get("spark"):
            m = mt5.copy_rates_from_pos(s, mt5.TIMEFRAME_M15, 0, 96)
            start = int(d[-1]["time"])
            row.append([float(x["close"]) for x in m if int(x["time"]) >= start] if m is not None else [])
        out.append(row)
    return out
def symbols(q):
    return [[s.name, s.digits, s.description, bool(s.visible)] for s in (mt5.symbols_get() or [])]
JOBS = {"bars": bars, "quotes": quotes, "symbols": symbols, "seconds": seconds}
info = mt5.terminal_info()
say({"id": 0, "ok": {"name": info.name if info else "MetaTrader 5", "company": info.company if info else ""}})
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    q = json.loads(line)
    try:
        say({"id": q["id"], "r": JOBS[q["do"]](q)})
    except Exception as e:
        say({"id": q["id"], "error": "failed", "detail": str(e)})
mt5.shutdown()
`;

const SAY = {
  nopython: 'Python was not found. Install it from python.org (tick "Add python.exe to PATH"), then try again.',
  nopackage: 'Python is here, but it needs the MetaTrader5 package.',
  noterminal: 'MetaTrader 5 did not answer. Open the terminal, sign in, then try again.',
  stopped: 'The link to MetaTrader 5 stopped.',
  system: 'MetaTrader 5 can only be read on Windows.',
};
const NY = 'America/New_York';

// spawn(command, args) must return something shaped like Node's ChildProcess.
export class Bridge {
  constructor(spawn) { this.spawn = spawn; this.jobs = new Map(); this.next = 1; this.proc = null; this.hello = null; }
  start() {
    if (this.hello) return this.hello;
    const code = `import base64;exec(base64.b64decode('${btoa(unescape(encodeURIComponent(BRIDGE)))}').decode())`;
    const attempt = (cmd, args) => new Promise((res, rej) => {
      let buf = '', ready = false, err = '';
      const p = this.spawn(cmd, [...args, '-u', '-c', code]);
      const quit = (e) => { if (!ready) rej(e); else { this.hello = null; this.proc = null; for (const j of this.jobs.values()) { clearTimeout(j.timer); j.rej(new FeedError('offline', SAY.stopped)); } this.jobs.clear(); } ready = true; };
      p.stdout.on('data', (s) => {
        buf += s;
        for (let k = buf.indexOf('\n'); k >= 0; k = buf.indexOf('\n')) {
          const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
          if (!line) continue;
          let m; try { m = JSON.parse(line); } catch { continue; }
          if (m.id === 0) { if (m.ok) { ready = true; this.proc = p; res(m.ok); } else quit(Object.assign(new FeedError(m.error, SAY[m.error] || m.detail), { detail: m.detail })); continue; }
          const j = this.jobs.get(m.id);
          if (!j) continue;
          this.jobs.delete(m.id); clearTimeout(j.timer);
          if (m.error) j.rej(new FeedError('nodata', m.detail)); else j.res(m.r);
        }
      });
      p.stderr.on('data', (s) => { err += s; });
      p.on('error', (e) => quit(/EPERM/.test(e.message) ? new FeedError('denied', 'Assay is not allowed to start programs yet.') : new FeedError('nopython', SAY.nopython)));
      p.on('close', (c) => quit(new FeedError(c === 9009 || /not found|was not found/i.test(err) ? 'nopython' : 'offline', c === 9009 || /not found/i.test(err) ? SAY.nopython : err.trim().split('\n').pop() || SAY.stopped)));
    });
    this.hello = attempt('python', []).catch((e) => (e.code === 'nopython' ? attempt('py', ['-3']).catch((f) => { throw f.code === 'offline' ? e : f; }) : Promise.reject(e))).catch((e) => { this.hello = null; throw e; });
    return this.hello;
  }
  async ask(what, wait = 20000) {
    await this.start();
    return new Promise((res, rej) => {
      const id = this.next++, timer = setTimeout(() => { this.jobs.delete(id); rej(new FeedError('offline', 'MetaTrader 5 took too long to answer.')); }, wait);
      this.jobs.set(id, { res, rej, timer });
      Promise.resolve(this.proc.stdin.write(`${JSON.stringify({ ...what, id })}\n`)).catch((e) => { this.jobs.delete(id); clearTimeout(timer); rej(new FeedError('offline', e.message)); });
    });
  }
  stop() { try { Promise.resolve(this.proc?.stdin.end()).catch(() => {}); this.proc?.kill?.()?.catch?.(() => {}); } catch { /* already gone */ } this.proc = null; this.hello = null; }
}

// Picks the broker's name for each market: shown in Market Watch first, then the shortest.
export function matchNames(list, own = {}) {
  const map = new Map(), byName = new Map(list.map((s) => [s[0], s]));
  for (const m of MARKETS) {
    if (own[m.id] && byName.has(own[m.id])) { map.set(m.id, own[m.id]); continue; }
    const fit = list.filter((s) => m.mt5.test(s[0]) && !/_\w?\d{2,}$|micro|mini/i.test(s[0]));
    fit.sort((a, b) => Number(b[3]) - Number(a[3]) || a[0].length - b[0].length || a[0].localeCompare(b[0]));
    if (fit[0]) map.set(m.id, fit[0][0]);
  }
  return map;
}

export function mt5Feed(bridge, prefs = {}) {
  let list = [], names = new Map(), byName = new Map(), shift = null, sparkAt = 0, about = {};
  const FIRST = { '1m': 4000, '5m': 5000, '15m': 5000, '30m': 5000, '1h': 5000, '1D': 2500, '1Dx': 12000 }, SPAN = { '1s': 7200, '5s': 43200 }, native = (tf) => (tf === '1Dx' ? '1D' : tf);
  const rule = (t) => TA.tzOffset(NY, t) + 25200;
  // Terminal times are the broker's wall clock. Most brokers run on New York time plus
  // seven hours, summer time included; anything else is measured from a fresh quote.
  const toUtc = (raw) => (shift !== null ? raw - shift : raw - rule(raw - rule(raw)));
  const toRaw = (t) => (shift !== null ? t + shift : t + rule(t));
  const nameOf = (m) => { const n = m.mt5name || names.get(m.id); if (!n) throw new FeedError('nodata', `Your broker does not list ${m.name}, or calls it something else. Set its name under Price source.`); return n; };
  const shape = (rows, tf) => { const out = emptyBars(), daily = tfSec(tf) >= 86400; for (const r of rows) push(out, daily ? Math.floor(r[0] / 86400) * 86400 : toUtc(r[0]), r[1], r[2], r[3], r[4], r[5]); out.daily = daily; return out; };
  const feed = {
    id: 'mt5', name: 'MetaTrader 5', live: true, seconds: true, pollBars: () => 1, pollQuotes: 1,
    async open() {
      about = await bridge.start();
      list = await bridge.ask({ do: 'symbols' }, 40000);
      byName = new Map(list.map((s) => [s[0], s])); names = matchNames(list, prefs.names);
      const probe = ['EURUSD', 'GOLD', 'US500', 'NAS100'].map((id) => names.get(id)).filter(Boolean), q = await bridge.ask({ do: 'quotes', list: probe }), newest = Math.max(...q.map((x) => x[3]), 0), gap = newest - now(), round = Math.round(gap / 900) * 900;
      shift = Math.abs(gap - round) < 90 && Math.abs(round) <= 50400 && round !== rule(now()) ? round : null;
      return { ...about, names, offset: shift ?? rule(now()) };
    },
    about: () => about, names: () => names, symbols: () => list,
    info: (m) => ({ roll: { tz: NY, hour: prefs.anchor === 'midnight' || m.kind === 'fx' ? 17 : 18 }, digits: byName.get(m.mt5name || names.get(m.id))?.[1] ?? m.digits, detail: names.get(m.id) || m.mt5name || 'not at your broker', volume: true }),
    async history(m, tf) { return shape(await bridge.ask(SPAN[tf] ? { do: 'seconds', s: nameOf(m), step: tfSec(tf), span: SPAN[tf] } : { do: 'bars', s: nameOf(m), tf: native(tf), n: FIRST[tf] }, 60000), tf); },
    async older(m, tf, before) {
      if (SPAN[tf]) { for (let k = 0, end = toRaw(before); k < 12; k++, end -= SPAN[tf]) { const r = await bridge.ask({ do: 'seconds', s: nameOf(m), step: tfSec(tf), span: SPAN[tf], before: Math.floor(end) }, 60000); if (r.length) return shape(r, tf); } return emptyBars(); }
      const raw = tfSec(tf) >= 86400 ? before : toRaw(before);
      return shape(await bridge.ask({ do: 'bars', s: nameOf(m), tf: native(tf), n: 5000, before: raw - 1 }, 45000), tf);
    },
    async latest(m, tf) { return shape(await bridge.ask(SPAN[tf] ? { do: 'seconds', s: nameOf(m), step: tfSec(tf), span: Math.max(20, tfSec(tf) * 4) } : { do: 'bars', s: nameOf(m), tf: native(tf), n: 4 }), tf); },
    async quotes(ms) {
      const have = ms.filter((m) => m.mt5name || names.get(m.id)), back = new Map(have.map((m) => [nameOf(m), m.id])), t = now(), spark = t - sparkAt > 30 || have.some((m) => !feed.seen.has(m.id));
      if (spark) sparkAt = t;
      return (await bridge.ask({ do: 'quotes', list: [...back.keys()], spark })).map((r) => { const id = back.get(r[0]), time = toUtc(r[3]); feed.seen.add(id); return { id, price: r[1], ask: r[2], time, prev: r[4] ?? undefined, high: Math.max(r[5], r[1]), low: Math.min(r[6], r[1]), open: t - time < 900, ...(r[7] ? { spark: r[7] } : {}) }; });
    },
    seen: new Set(),
    async search(text) { const s = text.toLowerCase(); return list.filter((x) => x[0].toLowerCase().includes(s) || String(x[2]).toLowerCase().includes(s)).slice(0, 30).map((x) => ({ id: x[0], name: x[2] || x[0], detail: about.company || 'your broker', market: { id: x[0], name: x[2] || x[0], mt5name: x[0], digits: x[1], custom: true } })); },
    close() { bridge.stop(); },
  };
  return feed;
}
export { SAY as MT5_HELP };
