// Small helpers shared by every module.
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
export const now = () => Date.now() / 1000;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Fingers instead of a mouse: phones and tablets.
// Some phones report a mouse, so the phone app always counts as touch.
export const touch = typeof matchMedia === 'function' && (Boolean(globalThis.AssayPhone) || matchMedia('(pointer: coarse)').matches);
export const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

// JSON with nothing but plain letters in it, so no program on the way can mangle it.
export const ascii = (x) => JSON.stringify(x).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// Element builder. Text always goes in as text, never as markup.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [a, b] of Object.entries(v)) { if (a.startsWith('--')) el.style.setProperty(a, b); else el.style[a] = b; }
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list' && k !== 'form' && k !== 'role') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

export class Emitter {
  #subs = new Map();
  on(type, fn) {
    if (!this.#subs.has(type)) this.#subs.set(type, new Set());
    this.#subs.get(type).add(fn);
    return () => this.#subs.get(type)?.delete(fn);
  }
  emit(type, ...args) {
    for (const fn of [...(this.#subs.get(type) || [])]) {
      try { fn(...args); } catch (e) { console.error(`${type} handler failed`, e); }
    }
  }
}

export function debounce(fn, ms) {
  let t;
  const run = (...a) => { clearTimeout(t); t = setTimeout(() => { t = null; fn(...a); }, ms); };
  run.flush = (...a) => { if (t) { clearTimeout(t); t = null; fn(...a); } };
  return run;
}

// ---------- numbers ----------
const nf = new Map();
function numberFormat(digits) {
  if (!nf.has(digits)) nf.set(digits, new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  return nf.get(digits);
}
const MINUS = '\u2212';
export function fmt(v, digits = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '\u2013';
  const s = numberFormat(digits).format(v);
  return s[0] === '-' ? (/[1-9]/.test(s) ? MINUS : '') + s.slice(1) : s;
}
export function fmtSigned(v, digits = 2) {
  if (!Number.isFinite(v)) return '\u2013';
  const s = numberFormat(digits).format(Math.abs(v));
  return Number(s.replace(/,/g, '')) === 0 ? s : (v > 0 ? '+' : MINUS) + s;
}
export const fmtPct = (v, digits = 2) => (Number.isFinite(v) ? `${fmtSigned(v, digits)}%` : '\u2013');
export function fmtBig(v) {
  if (!Number.isFinite(v)) return '\u2013';
  const a = Math.abs(v), s = v < 0 ? MINUS : '';
  if (a >= 1e9) return `${s}${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${s}${(a / 1e3).toFixed(1)}K`;
  return fmt(v, a < 10 && a % 1 ? 2 : 0);
}
// Enough decimals to tell neighbouring values apart.
export function autoDigits(v) {
  const a = Math.abs(v);
  if (!Number.isFinite(a) || a === 0) return 2;
  if (a >= 1000) return 1;
  if (a >= 10) return 2;
  if (a >= 1) return 3;
  return Math.min(8, 2 + Math.ceil(-Math.log10(a)));
}
export function span(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec} s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  if (sec < 129600) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86400)} days`;
}

// ---------- timeframes ----------
// Any whole number of seconds, minutes, hours, days, weeks, months or years: "10s", "90m", "1Y".
export const TF_GROUPS = [
  ['Seconds', ['1s', '5s', '10s', '15s', '30s', '45s']], ['Minutes', ['1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m']],
  ['Hours', ['1h', '2h', '3h', '4h', '6h', '8h', '12h']], ['Days and longer', ['1D', '2D', '3D', '1W', '2W', '1M', '3M', '6M', '1Y']],
];
const UNIT = { s: 1, m: 60, h: 3600, D: 86400, W: 604800, M: 2592000, Y: 31536000 };
const UNIT_NAME = { s: 'second', m: 'minute', h: 'hour', D: 'day', W: 'week', M: 'month', Y: 'year' };
export function parseTf(id) { const m = /^(\d+)([smhDWMY])x?$/.exec(id); return m ? { n: Number(m[1]), unit: m[2] } : { n: 15, unit: 'm' }; }
export const tfSec = (id) => { const { n, unit } = parseTf(id); return n * UNIT[unit]; };
export const tfName = (id) => { const { n, unit } = parseTf(id); return `${n} ${UNIT_NAME[unit]}${n === 1 ? '' : 's'}`; };
export const TFS = TF_GROUPS.flatMap((g) => g[1]).map((id) => ({ id, sec: tfSec(id) }));
// Reads what people type: "5", "90m", "4H", "d", "2w", "1mo", "yearly". Returns an id or null.
export function readTf(text) {
  const m = /^(\d*)\s*([a-z]*)$/i.exec(String(text).trim());
  if (!m || (!m[1] && !m[2])) return null;
  const w = m[2], l = w.toLowerCase();
  const unit = !w ? 'm' : w === 'M' || /^mo/.test(l) ? 'M' : /^s/.test(l) ? 's' : /^m/.test(l) ? 'm' : /^h/.test(l) ? 'h' : /^d/.test(l) ? 'D' : /^w/.test(l) ? 'W' : /^y/.test(l) ? 'Y' : null;
  let n = Number(m[1] || 1);
  if (!unit || !n) return null;
  if (unit === 's' && n % 60 === 0) return readTf(`${n / 60}m`);
  if (unit === 'm' && n % 60 === 0) return readTf(`${n / 60}h`);
  if (unit === 'h' && n % 24 === 0) return readTf(`${n / 24}d`);
  if (unit === 'M' && n % 12 === 0) return readTf(`${n / 12}y`);
  const most = { s: 59, m: 1439, h: 23, D: 30, W: 26, M: 60, Y: 20 }[unit];
  return n > most ? null : `${n}${unit}`;
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const two = (x) => String(x).padStart(2, '0');

// ---------- a clock that keeps running while the window is hidden ----------
const beats = new Set();
let started = false;
function beat() { for (const fn of [...beats]) { try { fn(); } catch (e) { console.error(e); } } }
export function everySecond(fn) {
  beats.add(fn);
  if (!started) {
    started = true;
    try {
      const w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'], { type: 'text/javascript' })));
      w.onmessage = beat;
      w.onerror = () => { w.terminate(); setInterval(beat, 1000); };
    } catch { setInterval(beat, 1000); }
  }
  return () => beats.delete(fn);
}

// Runs jobs a few at a time, newest request for a key wins its place in the queue.
export function pool(limit) {
  let busy = 0;
  const queue = [];
  const next = () => {
    while (busy < limit && queue.length) {
      const job = queue.shift();
      busy++;
      Promise.resolve().then(job.fn).then(job.res, job.rej).finally(() => { busy--; next(); });
    }
  };
  return (fn, first = false) => new Promise((res, rej) => { queue[first ? 'unshift' : 'push']({ fn, res, rej }); next(); });
}
