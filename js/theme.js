// Turns colour names into real colours for the canvas, following the current look.
const NAMES = ['plate', 'ink', 'muted', 'grid', 'edge', 'tag', 'tagtext', 'up', 'down', 'bull', 'bear', 'blue', 'teal', 'violet', 'green', 'sky', 'gold', 'pink', 'red'];
const ALIAS = { orange: 'gold', yellow: 'gold', brass: 'gold', purple: 'violet', magenta: 'pink', gray: 'muted', grey: 'muted', black: 'ink', white: 'ink', cyan: 'sky', cobalt: 'blue', olive: 'green' };
export const SERIES = ['blue', 'teal', 'violet', 'green', 'sky', 'gold', 'pink'];

const values = {};
let memo = new Map();
const listeners = new Set();

export function refreshTheme() {
  const css = getComputedStyle(document.documentElement);
  for (const n of NAMES) values[n] = css.getPropertyValue(`--${n}`).trim() || '#888888';
  memo = new Map();
  for (const fn of listeners) fn();
}
export const onTheme = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

function rgb(hex) {
  let s = hex.replace('#', '');
  if (s.length === 3) s = [...s].map((x) => x + x).join('');
  const n = parseInt(s.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
// "bull", "bull/40" (40% strength), "#2255cc" or "#2255cc/40"
export function color(name, alpha = 1) {
  const key = name + '|' + alpha;
  let out = memo.get(key);
  if (out) return out;
  const [base, pct] = String(name || 'ink').split('/');
  const n = base.toLowerCase(), hex = n[0] === '#' && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(n) ? n : values[ALIAS[n] || n] || values.ink;
  const a = alpha * (pct ? Math.min(100, Math.max(0, Number(pct))) / 100 : 1);
  out = a >= 1 ? hex : `rgba(${rgb(hex).join(',')},${a})`;
  memo.set(key, out);
  return out;
}
// Black or white text, whichever reads better on `name`.
export function textOn(name) {
  const [r, g, b] = rgb(color(String(name).split('/')[0])).map((x) => { const v = x / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#0d0f11' : '#ffffff';
}

// Candle colours the user can choose from. `null` keeps the look's own ink and red.
export const CANDLES = {
  ink: { name: 'Ink and red', light: null, dark: null },
  classic: { name: 'Green and red', light: { up: '#0b8a4a', down: '#d92c20', bull: '#0b8a4a', bear: '#d92c20' }, dark: { up: '#2fbf71', down: '#ff5a4d', bull: '#2fbf71', bear: '#ff5a4d' } },
  safe: { name: 'Blue and orange', light: { up: '#1f4fd0', down: '#d86a00', bull: '#1f4fd0', bear: '#d86a00' }, dark: { up: '#5b8cff', down: '#f0862e', bull: '#5b8cff', bear: '#f0862e' } },
};
let candle = 'ink';
export function applyCandles(id) {
  if (id) candle = CANDLES[id] ? id : 'ink';
  const root = document.documentElement, set = CANDLES[candle][root.dataset.mode === 'dark' ? 'dark' : 'light'];
  for (const k of ['up', 'down', 'bull', 'bear']) { if (set) root.style.setProperty(`--${k}`, set[k]); else root.style.removeProperty(`--${k}`); }
  refreshTheme();
}
export function watchTheme() {
  new MutationObserver(() => applyCandles()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] });
  document.fonts?.ready.then(refreshTheme);
}
