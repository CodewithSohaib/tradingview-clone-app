// The chart: one canvas for bars, studies and drawings, a second on top for the
// crosshair. Time runs by bar number, so closed hours take no space.
import { Emitter, clamp, fmt, fmtBig, fmtPct, autoDigits, now, tfSec, MONTHS, DAYS, two, h as make } from '../util.js';
import { TA } from '../ta.js';
import { color, textOn } from '../theme.js';
import { emptyBars, futureTimes, tradingDay } from '../bars.js';
import { DrawLayer } from './draw.js';

const TIME_H = 28, TAG_H = 20, FUTURE = 700, MIN_SPACE = 0.35, MAX_SPACE = 140;
const FACE = 'Inter, "Segoe UI", system-ui, sans-serif';
export const FONT = `500 13px ${FACE}`;
const BOLD = `600 13px ${FACE}`;
export const none = (v) => v === undefined || v !== v;

export class Chart extends Emitter {
  constructor(host) {
    super();
    this.host = host;
    this.base = make('canvas', { class: 'cv' });
    this.over = make('canvas', { class: 'cv over', tabIndex: -1 });
    host.append(this.base, this.over);
    this.g = this.base.getContext('2d'); this.o = this.over.getContext('2d');
    this.bars = emptyBars(); this.future = []; this.tf = '15m'; this.sec = 900; this.info = { digits: 2, roll: { tz: 'UTC', hour: 24 } };
    this.type = 'candles'; this.mode = 'lin'; this.manual = null; this.spacing = 9; this.right = 0; this.pad = 8;
    this.studies = []; this.compare = []; this.alerts = []; this.sizes = {}; this.panes = [this.pane('main')];
    this.tz = 'local'; this.prefs = { grid: true, days: true, countdown: true };
    this.axisW = 64; this.cross = null; this.ghost = null; this.pointers = new Map(); this.drag = null; this.pick = null;
    this.finger = false; this.plus = null; this.lastTap = null;
    this.draw = new DrawLayer(this);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.bind();
  }
  destroy() { this.resize.disconnect(); cancelAnimationFrame(this.raf); cancelAnimationFrame(this.raf2); this.dead = true; this.draw.detach(); this.base.remove(); this.over.remove(); }
  pane(id, study = null) { return { id, study, y: 0, h: 0, min: 0, max: 1, digits: 2 }; }
  get main() { return this.panes[0]; }
  get count() { return this.bars.t.length; }

  // ------------------------------------------------------------ data
  // tf: a timeframe id such as "15m"
  setBars(bars, { tf, info, reset = false, shift = 0 } = {}) {
    // The feed may hand over the same object with more bars in it, so remember the old count.
    const before = this.known || 0, following = this.right >= before - 1.5 || !before;
    this.bars = bars; this.known = bars.t.length;
    if (tf) { this.tf = tf; this.sec = tfSec(tf); }
    if (info) this.info = info;
    this.pack = null;
    this.future = futureTimes(bars, this.tf, FUTURE);
    this.weigh();
    if (reset || !before) this.latest();
    else if (shift) this.right += shift;
    else if (following && this.count > before) this.right += this.count - before;
    this.clampView();
    this.invalidate();
  }
  latest() { cancelAnimationFrame(this.glide); this.right = this.count - 1 + this.pad; this.manual = null; this.clampView(); this.invalidate(); this.emit('view'); }
  get atLatest() { return this.right >= this.count - 1 && this.right < this.count + this.pad * 2.5; }

  // ------------------------------------------------------------ coordinates
  xOf(i) { return this.plotW - (this.right - i) * this.spacing; }
  iOf(x) { return this.right - (this.plotW - x) / this.spacing; }
  up(p) { return this.mode === 'log' ? Math.log(Math.max(p, 1e-9)) : p; }
  back(v) { return this.mode === 'log' ? Math.exp(v) : v; }
  yOf(p, pane = this.main) { return pane.y + pane.h * (1 - ((pane.id === 'main' ? this.up(p) : p) - pane.min) / (pane.max - pane.min || 1)); }
  pOf(y, pane = this.main) { const v = pane.min + (1 - (y - pane.y) / pane.h) * (pane.max - pane.min); return pane.id === 'main' ? this.back(v) : v; }
  timeAt(i) {
    const n = this.count, k = Math.round(i);
    if (!n) return 0;
    if (k < 0) return this.bars.t[0] + k * this.sec;
    if (k < n) return this.bars.t[k];
    const f = this.future[k - n];
    return f !== undefined ? f : (this.future.at(-1) ?? this.bars.t[n - 1]) + (k - n - this.future.length + 1) * this.sec;
  }
  indexOf(t) {
    const T = this.bars.t, n = T.length;
    if (!n) return 0;
    if (this.sec >= 86400 && t % 86400) t = tradingDay(t, this.info.roll) * 86400;
    if (t < T[0]) return (t - T[0]) / this.sec;
    const find = (a) => { let lo = 0, hi = a.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m] <= t) lo = m; else hi = m - 1; } return lo; };
    if (!this.future.length || t < this.future[0]) return find(T);
    if (t <= this.future.at(-1)) return n + find(this.future);
    return n + this.future.length - 1 + (t - this.future.at(-1)) / this.sec;
  }
  range() { return [Math.max(0, Math.floor(this.iOf(0))), Math.min(this.count - 1, Math.ceil(this.iOf(this.plotW)))]; }
  wall(t) { return new Date((t + (this.sec >= 86400 ? 0 : TA.tzOffset(this.tz, t))) * 1000); }
  timeText(t) {
    const d = this.wall(t), date = `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    return this.sec >= 86400 ? date : `${date}  ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${this.sec < 60 ? `:${two(d.getUTCSeconds())}` : ''}`;
  }

  // ------------------------------------------------------------ view
  fit() {
    const W = this.host.clientWidth, H = this.host.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!W || !H || (W === this.W && H === this.H && dpr === this.dpr)) return;
    this.W = W; this.H = H; this.dpr = dpr;
    for (const c of [this.base, this.over]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = `${W}px`; c.style.height = `${H}px`; }
    this.plotW = W - this.axisW;
    this.clampView();
    this.paint();
  }
  clampView() {
    const n = this.count, wide = (this.plotW || 600) / this.spacing;
    this.right = clamp(this.right, Math.min(n - 1, 4), n - 1 + Math.min(FUTURE - 20, Math.max(this.pad, wide * 0.85)));
  }
  zoomAt(x, factor) {
    const i = this.iOf(x);
    this.spacing = clamp(this.spacing * factor, Math.max(MIN_SPACE, this.plotW / Math.max(60, this.count * 1.6)), MAX_SPACE);
    this.right = i + (this.plotW - x) / this.spacing;
    this.moved();
  }
  pan(px) { this.right -= px / this.spacing; this.moved(); }
  moved() {
    this.clampView();
    this.invalidate();
    this.emit('view');
    if (this.count && this.iOf(0) < 25) this.emit('need-older');
  }
  goTo(t) { this.right = this.indexOf(t) + this.plotW / this.spacing / 2; this.moved(); }
  setMode(mode) { this.mode = mode; this.manual = null; this.invalidate(); }

  // ------------------------------------------------------------ painting
  invalidate() { if (!this.raf && !this.dead) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
  invalidateOver() { if (!this.raf2 && !this.raf && !this.dead) this.raf2 = requestAnimationFrame(() => { this.raf2 = 0; this.paintOver(); }); }
  px(v) { return Math.round(v * this.dpr) / this.dpr; }
  get hair() { return Math.max(1, Math.floor(this.dpr)) / this.dpr; }

  layout() {
    const own = this.studies.filter((s) => s.out?.pane === 'own' && !s.hidden), same = own.length === this.panes.length - 1 && own.every((s, k) => this.panes[k + 1].id === s.uid);
    if (!same) this.panes = [this.main, ...own.map((s) => this.panes.find((p) => p.id === s.uid) || this.pane(s.uid, s))];
    own.forEach((s, k) => { this.panes[k + 1].study = s; });
    const weight = (p) => this.sizes[p.id] ?? (p.id === 'main' ? Math.max(2.6, own.length * 1.35) : 1);
    const total = this.panes.reduce((a, p) => a + weight(p), 0), H = this.H - TIME_H;
    let y = 0;
    this.panes.forEach((p, k) => { p.y = y; p.h = k === this.panes.length - 1 ? H - y : Math.round(H * weight(p) / total); y += p.h; });
  }
  scale() {
    const [a, b] = this.range(), { h, l, c } = this.bars, m = this.main;
    let lo = Infinity, hi = -Infinity;
    const lines = this.type === 'line' || this.type === 'area' || this.type === 'baseline', src = this.type === 'heikin' ? this.heikin() : null;
    for (let i = a; i <= b; i++) {
      const H = lines ? c[i] : src ? src.h[i] : h[i], L = lines ? c[i] : src ? src.l[i] : l[i];
      if (H > hi) hi = H; if (L < lo) lo = L;
    }
    if (hi < lo) { lo = 0; hi = 1; }
    const room = Math.max(hi - lo, Math.abs(hi) * 1e-5, 1e-9);
    let hi2 = hi, lo2 = lo;
    for (const s of this.studies) {
      if (s.hidden || !s.out || s.out.pane !== 'price') continue;
      for (const p of s.out.plots) {
        if (!p.scale || !this.look(s, p).show) continue;
        for (let i = Math.max(0, a - p.offset); i <= b - p.offset; i++) { const v = p.values[i]; if (v > hi2) hi2 = v; if (v < lo2) lo2 = v; }
      }
    }
    // Studies may widen the view, but never squash the bars into a corner.
    hi = Math.min(hi2, hi + room * 0.7); lo = Math.max(lo2, lo - room * 0.7);
    this.basePrice = c[a] || c[0] || 1;
    for (const q of this.compare) {
      if (!q.aligned) continue;
      q.first = NaN;
      for (let i = a; i <= b; i++) { const v = q.aligned[i]; if (none(v)) continue; if (none(q.first)) q.first = v; const s = this.basePrice * v / q.first; if (s > hi) hi = s; if (s < lo) lo = s; }
    }
    const under = this.studies.some((s) => !s.hidden && s.out?.pane === 'under' && s.out.plots.length);
    if (this.manual) { m.min = this.manual.min; m.max = this.manual.max; } else {
      const x = this.up(lo), y = this.up(hi), span = Math.max(y - x, Math.abs(y) * 1e-6, 1e-9);
      m.max = y + span * 0.1; m.min = x - span * (under ? 0.24 : 0.09);
    }
    m.digits = this.info.digits;
    for (const p of this.panes.slice(1)) {
      const out = p.study.out;
      let x = Infinity, y = -Infinity;
      for (const q of out.plots) { if (!this.look(p.study, q).show || !q.scale) continue; for (let i = Math.max(0, a - q.offset); i <= b - q.offset; i++) { const v = q.values[i]; if (v < x) x = v; if (v > y) y = v; } if (q.style === 'columns') { x = Math.min(x, q.base); y = Math.max(y, q.base); } }
      if (y < x) { x = 0; y = 1; }
      if (out.range) { x = Math.min(x, out.range[0]); y = Math.max(y, out.range[1]); }
      const span = y - x || Math.abs(y) || 1;
      p.min = x - span * 0.08; p.max = y + span * 0.12;
      p.digits = out.digits ?? autoDigits(span / 3);
    }
  }
  heikin() {
    if (!this.pack?.ha) { const b = this.bars; this.pack = { ha: TA.heikin(b.o, b.h, b.l, b.c) }; }
    return this.pack.ha;
  }
  // The colour, width and visibility of one plot after the user's changes.
  look(s, p) {
    const u = s.style?.[p.key] || {};
    return { color: u.color || p.color || s.color || 'blue', width: u.width || p.width, dash: u.dash ?? p.dash, show: u.show ?? p.show };
  }

  paint() {
    if (this.dead || !this.W) return;
    const g = this.g;
    this.layout();
    this.scale();
    this.fitAxis();
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = color('plate'); g.fillRect(0, 0, this.W, this.H);
    g.lineJoin = 'round'; g.lineCap = 'butt';
    this.tags = [];
    const ticks = this.timeTicks();
    for (const p of this.panes) {
      g.save();
      g.beginPath(); g.rect(0, p.y, this.plotW, p.h); g.clip();
      this.paintGrid(g, p, ticks);
      if (this.count) (p.id === 'main' ? this.paintMain(g, p) : this.paintOwn(g, p));
      g.restore();
      this.paintPriceAxis(g, p);
    }
    g.fillStyle = color('edge');
    for (const p of this.panes.slice(1)) g.fillRect(0, this.px(p.y), this.W, this.hair);
    this.paintTimeAxis(g, ticks);
    this.paintTags(g);
    this.paintOver();
    this.emit('painted');
  }

  fitAxis() {
    const g = this.g; g.font = FONT;
    let w = 46;
    for (const p of this.panes) for (const v of [this.pOf(p.y, p), this.pOf(p.y + p.h, p)]) w = Math.max(w, g.measureText(this.axisText(v, p)).width + 22);
    if (this.info.digits > 3 && !this.compare.length && this.mode !== 'pct') w = Math.max(w, 78);
    w = Math.ceil(w);
    if (w > this.axisW || w < this.axisW - 10) { this.axisW = w; this.plotW = this.W - w; this.clampView(); }
    this.plotW = this.W - this.axisW;
  }
  get percent() { return this.mode === 'pct' || this.compare.some((q) => q.aligned); }
  axisText(v, p) {
    if (p.id === 'main') return this.percent ? fmtPct((v / this.basePrice - 1) * 100) : fmt(v, p.digits);
    return Math.abs(v) >= 1e4 ? fmtBig(v) : fmt(v, p.digits);
  }
  nice(raw) { const m = 10 ** Math.floor(Math.log10(raw)), k = raw / m; return (k <= 1 ? 1 : k <= 2 ? 2 : k <= 2.5 ? 2.5 : k <= 5 ? 5 : 10) * m; }
  priceTicks(p) {
    const out = [], gap = p.id === 'main' ? 46 : 30, most = 60;
    if (p.id === 'main' && this.percent) {
      const at = (y) => (this.pOf(y, p) / this.basePrice - 1) * 100, lo = at(p.y + p.h), hi = at(p.y), step = this.nice((hi - lo) / Math.max(1, p.h / gap));
      for (let v = Math.ceil(lo / step) * step; v <= hi && out.length < most; v += step) out.push(this.basePrice * (1 + v / 100));
      return out;
    }
    if (p.id === 'main' && this.mode === 'log') {
      let y = p.y + p.h, last = this.pOf(y, p);
      while (y > p.y && out.length < most) {
        const step = this.nice(Math.max(this.pOf(y - gap, p) - last, 1e-9)), v = Math.ceil((last + step * 0.2) / step) * step, yy = this.yOf(v, p);
        if (yy >= y - gap * 0.6 && out.length) { y -= gap * 0.6; last = this.pOf(y, p); continue; }
        out.push(v); y = yy; last = v;
      }
      return out;
    }
    const lo = this.pOf(p.y + p.h, p), hi = this.pOf(p.y, p), step = Math.max(this.nice((hi - lo) / Math.max(1, p.h / gap)), 10 ** -p.digits);
    for (let v = Math.ceil(lo / step) * step; v <= hi && out.length < most; v += step) out.push(v);
    return out;
  }

  // ---------- time labels ----------
  weigh() {
    const n = this.count, total = n + this.future.length, lists = Array.from({ length: 14 }, () => []), daily = this.sec >= 86400;
    let q = null;
    this.dayStarts = [];
    for (let i = 0; i < total; i++) {
      const d = this.wall(i < n ? this.bars.t[i] : this.future[i - n]), Y = d.getUTCFullYear(), M = d.getUTCMonth(), D = d.getUTCDate(), H = d.getUTCHours(), m = d.getUTCMinutes(), s = d.getUTCSeconds();
      let w = 0;
      if (q) {
        if (Y !== q.Y) w = 13;
        else if (daily) w = Math.floor(M / 3) !== Math.floor(q.M / 3) ? 12 : M !== q.M ? 11 : d.getUTCDay() < q.wd ? 6 : 3;
        else if (M !== q.M) w = 12;
        else if (D !== q.D) w = 11;
        else if (H !== q.H) w = H % 12 === 0 ? 10 : H % 6 === 0 ? 9 : H % 3 === 0 ? 8 : 7;
        else if (m !== q.m) w = m % 30 === 0 ? 6 : m % 15 === 0 ? 5 : m % 5 === 0 ? 4 : 3;
        else w = s % 30 === 0 ? 2 : s % 10 === 0 ? 1 : 0;
        if (!daily && D !== q.D && i <= n) this.dayStarts.push(i);
      }
      lists[w].push(i);
      q = { Y, M, D, H, m, wd: d.getUTCDay() };
    }
    this.weights = lists; this.tickMemo = null;
  }
  timeTicks() {
    const gap = Math.max(1, Math.ceil(74 / this.spacing));
    if (this.tickMemo?.gap !== gap) {
      let marks = [], seen = 0;
      const total = this.count + this.future.length;
      for (let w = 13; w >= 0; w--) {
        seen += this.weights[w].length;
        // Skip a level that would only fit here and there; it makes ragged labels.
        if (!this.weights[w].length || (marks.length && total / seen < gap * 0.95 && total / marks.length < gap * 4)) continue;
        const out = [];
        let a = 0, left = -Infinity;
        for (const i of this.weights[w]) {
          while (a < marks.length && marks[a].i < i) { left = marks[a].i; out.push(marks[a++]); }
          if (i - left >= gap && (a >= marks.length || marks[a].i - i >= gap)) { out.push({ i, w }); left = i; }
        }
        while (a < marks.length) out.push(marks[a++]);
        marks = out;
      }
      this.tickMemo = { gap, marks };
    }
    const from = this.iOf(-40), to = this.iOf(this.plotW + 40);
    return this.tickMemo.marks.filter((x) => x.i >= from && x.i <= to);
  }
  tickText({ i, w }) {
    const d = this.wall(this.timeAt(i));
    if (w === 13) return String(d.getUTCFullYear());
    if (this.sec >= 86400) return w >= 11 ? MONTHS[d.getUTCMonth()] : String(d.getUTCDate());
    if (w === 12) return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
    if (w === 11) return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()}`;
    return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${w < 3 ? `:${two(d.getUTCSeconds())}` : ''}`;
  }
  paintGrid(g, p, ticks) {
    if (this.prefs.grid) {
      g.fillStyle = color('grid');
      p.ticks = this.priceTicks(p);
      for (const v of p.ticks) g.fillRect(0, this.px(this.yOf(v, p)), this.plotW, this.hair);
      for (const t of ticks) g.fillRect(this.px(this.xOf(t.i)), p.y, this.hair, p.h);
    } else p.ticks = this.priceTicks(p);
    if (this.prefs.days && this.sec < 14400 && this.dayStarts) {
      g.fillStyle = color('edge');
      for (const i of this.dayStarts) { const x = this.xOf(i) - this.spacing / 2; if (x > 0 && x < this.plotW && this.spacing * 86400 / this.sec > 90) g.fillRect(this.px(x), p.y, this.hair, p.h); }
    }
  }
  paintPriceAxis(g, p) {
    g.font = FONT; g.fillStyle = color('muted'); g.textAlign = 'left'; g.textBaseline = 'middle';
    for (const v of p.ticks) { const y = this.yOf(v, p); if (y > p.y + 9 && y < p.y + p.h - 9) g.fillText(this.axisText(v, p), this.plotW + 9, y); }
  }
  paintTimeAxis(g, ticks) {
    const y = this.H - TIME_H;
    g.fillStyle = color('plate'); g.fillRect(0, y, this.W, TIME_H);
    g.fillStyle = color('edge'); g.fillRect(0, this.px(y), this.W, this.hair); g.fillRect(this.px(this.plotW), 0, this.hair, y);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const t of ticks) {
      const x = this.xOf(t.i);
      if (x < 22 || x > this.plotW - 22) continue;
      const strong = t.w >= 11 && !(this.sec >= 31536000);
      g.font = strong ? BOLD : FONT; g.fillStyle = color(strong ? 'ink' : 'muted');
      g.fillText(this.tickText(t), x, y + TIME_H / 2 + 0.5);
    }
  }

  // ---------- panes ----------
  paintMain(g, p) {
    const [a, b] = this.range(), live = this.studies.filter((s) => !s.hidden && s.out && s.out.pane !== 'own');
    this.labels = []; this.stack = new Map();
    for (const s of live) this.paintBack(g, p, s, a, b);
    for (const s of live) if (s.out.pane === 'under') this.paintUnder(g, p, s, a, b);
    for (const s of live) for (const f of s.out.profiles) this.paintProfile(g, p, f, a, b);
    const paint = live.map((s) => s.out.paint).filter(Boolean).at(-1);
    if (this.type === 'line' || this.type === 'area' || this.type === 'baseline') this.paintLine(g, p, a, b); else this.paintBars(g, a, b, paint);
    for (const q of this.compare) this.paintCompare(g, p, q, a, b);
    for (const s of live) if (s.out.pane === 'price') this.paintPlots(g, p, s, a, b);
    for (const s of live) this.paintFront(g, p, s, a, b);
    this.draw.render(g);
    this.paintAlerts(g, p);
    this.paintLast(g, p);
  }
  paintOwn(g, p) {
    const [a, b] = this.range(), s = p.study;
    this.labels = []; this.stack = new Map();
    this.paintBack(g, p, s, a, b);
    this.paintPlots(g, p, s, a, b);
    this.paintFront(g, p, s, a, b);
    const n = this.count - 1;
    s.out.plots.filter((q) => q.legend && this.look(s, q).show).slice(0, 2).reverse().forEach((q) => { const v = q.values[n - q.offset]; if (!none(v)) this.tags.push({ y: this.yOf(v, p), pane: p, text: this.axisText(v, p), fill: this.plotColor(s, q, n), low: true }); });
  }
  plotColor(s, p, i) { const u = s.style?.[p.key]?.color; if (p.colors && !u) { const k = p.colors.idx[i]; if (k) return p.colors.list[k - 1].split('/')[0]; } return this.look(s, p).color; }

  // Candle width that keeps wicks centred on whole pixels.
  body() {
    const d = this.dpr, wick = Math.max(1, Math.floor(d)), full = this.spacing * d;
    let w = full < 3.2 * d ? wick : Math.max(wick + 2, Math.floor(full * 0.74));
    if (full > 40 * d) w = Math.floor(Math.min(full * 0.8, full - 8 * d));
    if ((w - wick) % 2) w--;
    return { w: Math.max(wick, w), wick };
  }
  paintBars(g, a, b, paint) {
    const s = this.type === 'heikin' ? this.heikin() : this.bars, { o, h, l, c } = s, d = this.dpr, { w, wick } = this.body(), p = this.main;
    const groups = new Map(), hollow = this.type === 'hollow', ohlc = this.type === 'bars', thin = w === wick, half = (w - wick) / 2;
    const Y = (v) => Math.round(this.yOf(v, p) * d);
    // Zoomed far out, several bars share one pixel column.
    const stride = Math.max(1, Math.floor(0.8 / this.spacing));
    for (let i = a; i <= b; i += stride) {
      let O = o[i], H = h[i], L = l[i], C = c[i];
      for (let k = 1; k < stride && i + k <= b; k++) { if (h[i + k] > H) H = h[i + k]; if (l[i + k] < L) L = l[i + k]; C = c[i + k]; }
      const up = C >= O, key = paint?.idx[i] ? paint.list[paint.idx[i] - 1] : up ? 'up' : 'down';
      let r = groups.get(key);
      if (!r) groups.set(key, r = { fill: [], open: [] });
      const cx = Math.round(this.xOf(i) * d), x = cx - Math.floor(wick / 2), yh = Y(H), yl = Y(L), yo = Y(O), yc = Y(C), top = Math.min(yo, yc), bh = Math.max(wick, Math.abs(yo - yc));
      if (thin) { r.fill.push(x, yh, wick, Math.max(wick, yl - yh)); continue; }
      if (ohlc) {
        r.fill.push(x, yh, wick, Math.max(wick, yl - yh), x - half, yo - Math.floor(wick / 2), half, wick, x + wick, yc - Math.floor(wick / 2), half, wick);
        continue;
      }
      if (hollow && up && bh > wick * 2) {
        r.fill.push(x, yh, wick, top - yh, x, top + bh, wick, yl - top - bh, x - half, top, w, wick, x - half, top + bh - wick, w, wick, x - half, top, wick, bh, x + half, top, wick, bh);
        continue;
      }
      r.fill.push(x, yh, wick, Math.max(wick, yl - yh), x - half, top, w, bh);
    }
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
    for (const [key, r] of groups) { g.fillStyle = color(key); for (let k = 0; k < r.fill.length; k += 4) if (r.fill[k + 3] > 0) g.fillRect(r.fill[k], r.fill[k + 1], r.fill[k + 2], r.fill[k + 3]); }
    g.restore();
  }
  trace(g, p, get, a, b) {
    const step = Math.max(1, Math.floor(0.5 / this.spacing));
    let pen = false;
    for (let i = a; i <= b; i += step) { const v = get(i); if (none(v)) { pen = false; continue; } const x = this.xOf(i), y = this.yOf(v, p); if (pen) g.lineTo(x, y); else { g.moveTo(x, y); pen = true; } }
  }
  paintLine(g, p, a, b) {
    const c = this.bars.c, from = Math.max(0, a - 1), get = (i) => c[i];
    if (b < from) return;
    const area = (yBase, fill) => { g.beginPath(); this.trace(g, p, get, from, b); g.lineTo(this.xOf(b), yBase); g.lineTo(this.xOf(from), yBase); g.closePath(); g.fillStyle = fill; g.fill(); };
    if (this.type === 'baseline') {
      const y = this.yOf(this.basePrice, p);
      for (const [name, y0, h] of [['bull', p.y, y - p.y], ['bear', y, p.y + p.h - y]]) {
        if (h <= 0) continue;
        g.save(); g.beginPath(); g.rect(0, y0, this.plotW, h); g.clip();
        area(y, color(name, 0.12)); g.beginPath(); this.trace(g, p, get, from, b); g.strokeStyle = color(name); g.lineWidth = 2; g.stroke(); g.restore();
      }
      return;
    }
    if (this.type === 'area') area(p.y + p.h, color('blue', 0.1));
    g.beginPath(); this.trace(g, p, get, from, b); g.strokeStyle = color(this.type === 'area' ? 'blue' : 'up'); g.lineWidth = 2; g.stroke();
  }
  paintCompare(g, p, q, a, b) {
    if (!q.aligned || none(q.first)) return;
    const get = (i) => (none(q.aligned[i]) ? NaN : this.basePrice * q.aligned[i] / q.first);
    g.beginPath(); this.trace(g, p, get, Math.max(0, a - 1), b); g.strokeStyle = color(q.color); g.lineWidth = 2; g.stroke();
    const v = get(this.count - 1);
    if (!none(v)) this.tags.push({ y: this.yOf(v, p), pane: p, text: this.axisText(v, p), fill: q.color, low: true });
  }
  paintUnder(g, p, s, a, b) {
    let top = 0;
    for (const q of s.out.plots) if (this.look(s, q).show) for (let i = a; i <= b; i++) if (q.values[i] > top) top = q.values[i];
    if (!top) return;
    this.paintPlots(g, { ...p, id: 'under', y: p.y + p.h * 0.83, h: p.h * 0.17, min: 0, max: top }, s, a, b);
  }
  paintPlots(g, p, s, a, b) {
    const d = this.dpr;
    for (const f of s.out.fills) if (f.show) this.paintFill(g, p, f, a, b);
    for (const q of s.out.plots) {
      const k = this.look(s, q);
      if (!k.show) continue;
      const v = q.values, off = q.offset, from = Math.max(off, a - 1), to = Math.min(v.length - 1 + off, Math.ceil(this.iOf(this.plotW)) + 1), own = !s.style?.[q.key]?.color && q.colors;
      const tint = (i) => { const c = own ? own.idx[i - off] : 0; return c ? own.list[c - 1] : k.color; };
      if (q.style === 'columns') {
        const { w } = this.body(), y0 = Math.round(this.yOf(q.base, p) * d), groups = new Map();
        for (let i = from; i <= to; i++) { const x = v[i - off]; if (none(x)) continue; const y = Math.round(this.yOf(x, p) * d), key = tint(i); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(Math.round(this.xOf(i) * d) - Math.floor(w / 2), Math.min(y, y0), Math.max(1, Math.abs(y - y0))); }
        g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
        for (const [key, r] of groups) { g.fillStyle = color(key); for (let j = 0; j < r.length; j += 3) g.fillRect(r[j], r[j + 1], w, r[j + 2]); }
        g.restore();
        continue;
      }
      if (q.style === 'dots') {
        const r = clamp(this.spacing * 0.22, 1.2, 1 + k.width * 0.7);
        for (let i = from; i <= to; i++) { const x = v[i - off]; if (none(x)) continue; g.fillStyle = color(tint(i)); g.beginPath(); g.arc(this.xOf(i), this.yOf(x, p), r, 0, 6.3); g.fill(); }
        continue;
      }
      g.lineWidth = k.width; g.setLineDash(k.dash ? [5, 4] : []);
      if (q.style === 'area') { g.beginPath(); this.trace(g, p, (i) => v[i - off], from, to); g.lineTo(this.xOf(to), this.yOf(q.base, p)); g.lineTo(this.xOf(from), this.yOf(q.base, p)); g.closePath(); g.fillStyle = color(k.color, 0.1); g.fill(); }
      if (!own && q.style !== 'step') { g.beginPath(); this.trace(g, p, (i) => v[i - off], from, to); g.strokeStyle = color(k.color); g.stroke(); g.setLineDash([]); continue; }
      // One stroke per run of the same colour. A line that changes side starts afresh.
      let run = null, px = 0, py = 0;
      const flush = () => { if (run) { g.strokeStyle = color(run); g.stroke(); } run = null; };
      for (let i = from; i <= to; i++) {
        const z = v[i - off];
        if (none(z)) { flush(); continue; }
        const x = this.xOf(i), y = this.yOf(z, p), t = tint(i);
        if (run && run !== t) flush();
        if (!run) { g.beginPath(); g.moveTo(x, y); run = t; } else if (q.style === 'step') { g.lineTo(px + (x - px) / 2, py); g.lineTo(px + (x - px) / 2, y); g.lineTo(x, y); } else g.lineTo(x, y);
        px = x; py = y;
      }
      flush();
      g.setLineDash([]);
    }
  }
  paintFill(g, p, f, a, b) {
    const off = f.offset, from = Math.max(off, a - 1), to = Math.min(f.a.length - 1 + off, Math.ceil(this.iOf(this.plotW)) + 1);
    let A = [], B = [], side = 0;
    const flush = () => {
      if (A.length > 1) {
        g.beginPath(); A.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); for (let i = B.length - 1; i >= 0; i--) g.lineTo(B[i][0], B[i][1]); g.closePath();
        g.fillStyle = color(f.up ? (side >= 0 ? f.up : f.down) : f.color || 'blue', f.opacity); g.fill();
      }
      A = []; B = [];
    };
    for (let i = from; i <= to; i++) {
      const u = f.a[i - off], w = f.b[i - off];
      if (none(u) || none(w)) { flush(); side = 0; continue; }
      const x = this.xOf(i), ya = this.yOf(u, p), yb = this.yOf(w, p), sg = Math.sign(u - w);
      if (f.up && side && sg && sg !== side && A.length) {
        const [x0, a0] = A.at(-1), b0 = B.at(-1)[1], t = (a0 - b0) / ((a0 - b0) - (ya - yb)), cx = x0 + (x - x0) * t, cy = a0 + (ya - a0) * t;
        A.push([cx, cy]); B.push([cx, cy]); flush(); A.push([cx, cy]); B.push([cx, cy]);
      }
      if (sg) side = sg;
      A.push([x, ya]); B.push([x, yb]);
    }
    flush();
  }
  // Shading and zones sit behind the bars.
  paintBack(g, p, s, a, b) {
    for (const z of s.out.shades) { if (z.to < a || z.from > b) continue; const x0 = this.xOf(z.from) - this.spacing / 2, x1 = this.xOf(z.to) + this.spacing / 2; g.fillStyle = color(z.color, z.opacity); g.fillRect(x0, p.y, x1 - x0, p.h); }
    for (const z of s.out.boxes) {
      const x0 = this.xOf(z.from) - this.spacing / 2, x1 = z.to === null ? this.plotW : this.xOf(z.to) + this.spacing / 2;
      if (x1 < 0 || x0 > this.plotW) continue;
      const y0 = this.yOf(z.top, p), y1 = this.yOf(z.bottom, p);
      if (y1 < p.y || y0 > p.y + p.h) continue;
      g.fillStyle = color(z.color, z.opacity); g.fillRect(x0, y0, x1 - x0, Math.max(1, y1 - y0));
      if (z.outline) { g.fillStyle = color(z.color, 0.55); g.fillRect(x0, this.px(y0), x1 - x0, this.hair); g.fillRect(x0, this.px(y1), x1 - x0, this.hair); }
      if (z.mid) { g.strokeStyle = color(z.color, 0.6); g.lineWidth = 1; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(x0, (y0 + y1) / 2); g.lineTo(x1, (y0 + y1) / 2); g.stroke(); g.setLineDash([]); }
    }
    for (const v of s.out.levels) {
      const y = this.yOf(v.value, p);
      g.strokeStyle = color(v.color, 0.7); g.lineWidth = 1; g.setLineDash(v.dash ? [4, 4] : []); g.beginPath(); g.moveTo(0, this.px(y) + this.hair / 2); g.lineTo(this.plotW, this.px(y) + this.hair / 2); g.stroke(); g.setLineDash([]);
    }
  }
  paintFront(g, p, s, a, b) {
    for (const z of s.out.segs) {
      const to = z.to === null ? this.iOf(this.plotW) : z.to;
      if (to < a - 1 || z.from > b + 1) continue;
      const x0 = this.xOf(z.from), x1 = z.to === null ? this.plotW : this.xOf(z.to), y0 = this.yOf(z.a, p), y1 = this.yOf(z.b, p), flat = z.a === z.b;
      g.strokeStyle = color(z.color); g.lineWidth = z.width; g.setLineDash(z.dash ? [5, 4] : []); g.beginPath();
      g.moveTo(x0, flat ? this.px(y0) : y0); g.lineTo(x1, flat ? this.px(y1) : y1); g.stroke(); g.setLineDash([]);
      if (!z.label) continue;
      if (z.labelAt === 'end') this.text(g, z.label, Math.min(x1, this.plotW) - 6, y1 - 9, { align: 'right', color: z.color });
      else if (Math.abs(x1 - x0) > 26 || this.spacing > 5) this.text(g, z.label, (Math.max(x0, 0) + Math.min(x1, this.plotW)) / 2, (y0 + y1) / 2 + (z.labelAt === 'below' ? 11 : -9), { color: z.color });
    }
    for (const z of s.out.boxes) {
      if (!z.label) continue;
      const x0 = this.xOf(z.from) - this.spacing / 2, x1 = Math.min(this.plotW, z.to === null ? this.plotW : this.xOf(z.to) + this.spacing / 2), y0 = this.yOf(z.top, p), y1 = this.yOf(z.bottom, p), w = x1 - Math.max(0, x0);
      if (x1 < 0 || x0 > this.plotW || y1 < p.y || y0 > p.y + p.h || w < 40) continue;
      const tall = y1 - y0 >= 17;
      if (z.to === null) {
        // Keep clear of the buttons in the top corner.
        const top = p.y + 40, mid = tall ? (Math.max(y0, p.y) + Math.min(y1, p.y + p.h)) / 2 : y0 - 8;
        if (mid >= top || y1 > top + 6) this.text(g, z.label, x1 - 8, Math.max(mid, top), { align: 'right', color: z.color, shy: true });
      } else this.text(g, z.label, Math.max(0, x0) + 5, y0 + (tall ? 10 : -8), { align: 'left', color: z.color, shy: true });
    }
    this.paintMarks(g, p, s, a, b);
  }
  // Text with a halo of the background, so it stays readable over bars.
  text(g, str, x, y, { align = 'center', color: tint = 'ink', font = FONT, shy = false } = {}) {
    g.font = font;
    const w = g.measureText(str).width, x0 = align === 'right' ? x - w : align === 'left' ? x : x - w / 2, r = [x0 - 2, y - 8, w + 4, 16];
    if (shy && this.labels.some((q) => r[0] < q[0] + q[2] && r[0] + r[2] > q[0] && r[1] < q[1] + q[3] && r[1] + r[3] > q[1])) return false;
    this.labels.push(r);
    g.textAlign = align; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = color('plate', 0.85); g.strokeText(str, x, y);
    g.fillStyle = color(tint); g.fillText(str, x, y);
    return true;
  }
  paintMarks(g, p, s, a, b) {
    const { h, l } = this.bars, r = clamp(this.spacing * 0.42, 3.5, 6), names = this.spacing > 2.4;
    for (const m of s.out.marks) {
      if (m.i < a || m.i > b) continue;
      const x = this.xOf(m.i), above = m.at === 'above', own = p.id !== 'main';
      const ref = m.price !== undefined && !none(m.price) ? m.price : own ? s.out.plots[0]?.values[m.i] : above ? h[m.i] : l[m.i];
      if (none(ref)) continue;
      const key = m.i + m.at, used = this.stack.get(key) || 0, dir = above ? -1 : 1;
      let y = this.yOf(ref, p) + (m.at === 'price' ? 0 : dir * (r + 5 + used)), grow = 0;
      g.fillStyle = g.strokeStyle = color(m.color);
      g.beginPath();
      if (m.shape === 'up') { g.moveTo(x, y - r); g.lineTo(x + r, y + r * 0.8); g.lineTo(x - r, y + r * 0.8); g.closePath(); g.fill(); }
      else if (m.shape === 'down') { g.moveTo(x, y + r); g.lineTo(x + r, y - r * 0.8); g.lineTo(x - r, y - r * 0.8); g.closePath(); g.fill(); }
      else if (m.shape === 'diamond') { g.moveTo(x, y - r * 1.15); g.lineTo(x + r * 1.15, y); g.lineTo(x, y + r * 1.15); g.lineTo(x - r * 1.15, y); g.closePath(); g.fill(); }
      else if (m.shape === 'cross') { g.lineWidth = 2; g.moveTo(x - r * 0.8, y - r * 0.8); g.lineTo(x + r * 0.8, y + r * 0.8); g.moveTo(x + r * 0.8, y - r * 0.8); g.lineTo(x - r * 0.8, y + r * 0.8); g.stroke(); }
      else if (m.shape === 'flag') { g.fillRect(x - 0.75, y - r * 1.4, 1.5, r * 2.8); g.moveTo(x, y - r * 1.4); g.lineTo(x + r * 1.6, y - r * 0.6); g.lineTo(x, y + r * 0.2); g.fill(); }
      else if (m.shape !== 'text') { g.arc(x, y, r * 0.8, 0, 6.3); g.fill(); }
      if (m.shape !== 'text') grow = r * 2 + 2;
      if (m.text && names) { const ty = m.shape === 'text' ? y + dir * 2 : y + dir * (r + 9); if (this.text(g, m.text, x, ty, { color: m.shape === 'text' ? m.color : 'ink', shy: true })) grow += 16; }
      this.stack.set(key, used + grow);
    }
  }
  // Volume by price between two bar times, from the finest bars at hand.
  profileOf(t0, t1, rows, share) {
    const n = this.count;
    if (!n) return null;
    const { tz, hour } = this.info.roll, day = this.sec >= 86400, real = (t) => (day ? t - (24 - hour) * 3600 - TA.tzOffset(tz, t) : t);
    t1 = Math.min(t1, this.bars.t[n - 1]);
    let b = this.fine?.(real(t0)) || this.bars, from = real(t0), end = real(t1) + this.sec;
    if (b === this.bars) { from = t0; end = t1 + this.sec; }
    const T = b.t, first = (t) => { let lo = 0, hi = T.length; while (lo < hi) { const m = (lo + hi) >> 1; if (T[m] < t) lo = m + 1; else hi = m; } return lo; }, i0 = first(from), i1 = first(end) - 1;
    if (i1 < i0) return null;
    const key = `${i0}|${i1}|${rows}|${share}|${T[0]}|${T.length}|${i1 === T.length - 1 ? `${b.c[i1]}|${b.v[i1]}` : ''}`, memo = this.profiles || (this.profiles = new Map());
    if (memo.has(key)) return memo.get(key);
    const f = TA.profile(b, i0, i1, rows, share);
    if (memo.size > 150) memo.delete(memo.keys().next().value);
    memo.set(key, f);
    return f;
  }
  paintProfile(g, p, f, a, b) {
    const T = this.bars.t, whole = f.from === null, i0 = whole ? a : f.from, i1 = whole ? b : f.to;
    if (i1 < a - (f.carry ? 1e9 : 0) || i0 > b || i1 >= this.count) return;
    const r = this.profileOf(T[i0], T[i1], Math.min(f.rows, Math.max(8, Math.floor(p.h / 2))), f.area);
    if (!r) return;
    const X0 = whole ? 0 : this.xOf(i0) - this.spacing / 2, X1 = whole ? this.plotW : this.xOf(i1) + this.spacing / 2, wide = (X1 - X0) * f.width, right = f.side === 'right', scale = wide / r.sum[r.poc];
    if (X1 > 0) for (let k = 0; k < r.sum.length; k++) {
      const y1 = this.yOf(r.lo + k * r.size, p), y0 = this.yOf(r.lo + (k + 1) * r.size, p), all = r.sum[k] * scale, up = r.up[k] * scale, inside = k >= r.from && k <= r.to, h = Math.max(1, y1 - y0 - (y1 - y0 > 3 ? 1 : 0));
      const put = (from, w, name, s) => { g.fillStyle = color(name, s); g.fillRect(right ? X1 - from - w : X0 + from, y0, w, h); };
      put(0, up, 'bull', inside ? 0.4 : 0.18); put(up, all - up, 'bear', inside ? 0.36 : 0.16);
    }
    const line = (price, to, name, dash) => { const y = this.px(this.yOf(price, p)) + this.hair / 2; g.strokeStyle = color(name); g.lineWidth = dash ? 1 : 1.5; g.setLineDash(dash ? [4, 4] : []); g.beginPath(); g.moveTo(X0, y); g.lineTo(to, y); g.stroke(); g.setLineDash([]); };
    let end = X1;
    if (f.carry) { let k = i1 + 1; while (k < this.count && !(this.bars.l[k] <= r.pocPrice && this.bars.h[k] >= r.pocPrice)) k++; end = k >= this.count ? this.plotW : this.xOf(k); }
    line(r.pocPrice, end, 'red', false);
    if (f.lines && X1 > 0) { line(r.areaHigh, X1, 'ink', true); line(r.areaLow, X1, 'ink', true); }
    const room = !right && X1 < this.plotW - 96;
    if (f.label) for (const [price, name] of [[r.pocPrice, 'POC'], [r.areaHigh, 'VAH'], [r.areaLow, 'VAL']]) this.text(g, `${name} ${fmt(price, p.digits)}`, right ? 8 : room ? X1 + 6 : Math.min(X1, this.plotW) - 6, this.yOf(price, p) - (room && name !== 'POC' ? 0 : 9), { align: right || room ? 'left' : 'right', shy: true });
  }
  paintAlerts(g, p) {
    for (const x of this.alerts) {
      const price = this.drag?.kind === 'alert' && this.drag.id === x.id ? this.drag.price : x.price, y = this.yOf(price, p);
      if (y < p.y - 2 || y > p.y + p.h + 2) continue;
      g.strokeStyle = color('red', x.active ? 0.9 : 0.4); g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, this.px(y) + this.hair / 2); g.lineTo(this.plotW, this.px(y) + this.hair / 2); g.stroke(); g.setLineDash([]);
      this.tags.push({ y, pane: p, text: fmt(price, p.digits), outline: 'red', bell: true, low: true });
    }
  }
  paintLast(g, p) {
    const n = this.count - 1, c = this.bars.c[n], up = c >= this.bars.o[n], y = this.yOf(c, p), name = up ? 'up' : 'down';
    if (y > p.y && y < p.y + p.h) { g.strokeStyle = color(name, 0.75); g.lineWidth = 1; g.setLineDash([1, 3]); g.beginPath(); g.moveTo(Math.max(0, this.xOf(n)), this.px(y) + this.hair / 2); g.lineTo(this.plotW, this.px(y) + this.hair / 2); g.stroke(); g.setLineDash([]); }
    this.tags.push({ y, pane: p, text: this.axisText(c, p), fill: name, sub: this.prefs.countdown && !this.replaying ? this.countdown() : '' });
  }
  countdown() {
    if (!this.count || this.sec > 86400 || this.info.quiet) return '';
    const last = this.bars.t.at(-1), t = now();
    let left;
    if (this.sec < 86400) left = last + this.sec - t; else { const { tz, hour } = this.info.roll; left = 86400 - ((t + TA.tzOffset(tz, t) + (24 - hour) * 3600) % 86400); if (tradingDay(t, this.info.roll) * 86400 !== last) return ''; }
    if (left <= 0 || left > this.sec) return '';
    const H = Math.floor(left / 3600), M = Math.floor(left / 60) % 60, S = Math.floor(left % 60);
    return H ? `${H}:${two(M)}:${two(S)}` : `${two(M)}:${two(S)}`;
  }

  // Axis tags are punched plates: square with two cut corners.
  plate(g, x, y, w, h) { const k = 4; g.beginPath(); g.moveTo(x + k, y); g.lineTo(x + w, y); g.lineTo(x + w, y + h); g.lineTo(x + k, y + h); g.lineTo(x, y + h - k); g.lineTo(x, y + k); g.closePath(); }
  paintTags(g) {
    const placed = [];
    for (const t of [...this.tags].sort((a, b) => (a.low ? 1 : 0) - (b.low ? 1 : 0))) {
      const p = t.pane, H = t.sub ? TAG_H + 16 : TAG_H, y0 = clamp(t.y - TAG_H / 2, p.y, p.y + p.h - H);
      if (t.low && (t.y < p.y || t.y > p.y + p.h || (!t.bell && placed.some(([a, b]) => y0 < b && y0 + H > a)))) continue;
      placed.push([y0, y0 + H]);
      const x = this.plotW + 1, w = this.axisW - 1;
      this.plate(g, x, y0, w, H);
      g.fillStyle = t.outline ? color('plate') : color(t.fill); g.fill();
      if (t.outline) { g.strokeStyle = color(t.outline); g.lineWidth = 1.5; g.stroke(); }
      g.font = BOLD; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = t.outline ? color('ink') : textOn(t.fill);
      if (t.bell) { this.bell(g, x + 9, y0 + TAG_H / 2, color('red')); g.fillStyle = color('ink'); g.fillText(t.text, x + 17, y0 + TAG_H / 2 + 0.5, w - 19); } else g.fillText(t.text, x + 8, y0 + TAG_H / 2 + 0.5, w - 10);
      if (t.sub) { g.font = FONT; g.globalAlpha = 0.8; g.fillText(t.sub, x + 8, y0 + TAG_H + 6, w - 10); g.globalAlpha = 1; }
    }
  }
  bell(g, x, y, c) { g.fillStyle = c; g.beginPath(); g.moveTo(x - 5, y + 3); g.quadraticCurveTo(x - 3.4, y + 1.4, x - 3.4, y - 1); g.quadraticCurveTo(x - 3.4, y - 5, x, y - 5); g.quadraticCurveTo(x + 3.4, y - 5, x + 3.4, y - 1); g.quadraticCurveTo(x + 3.4, y + 1.4, x + 5, y + 3); g.closePath(); g.fill(); g.beginPath(); g.arc(x, y + 4.2, 1.5, 0, 6.3); g.fill(); }

  // Under a finger: a magnifier beside it, since the finger hides the very bar it points at.
  loupe(g, x, y) {
    const r = 48, k = 12, s = r / 2, d = this.dpr, X = clamp(x, r + 6, Math.max(r + 6, this.plotW - r - 6)), Y = y > 2.7 * r ? y - 2 * r : y + 2 * r;
    g.save(); g.beginPath();
    for (const [a, b] of [[-r + k, -r], [r - k, -r], [r, -r + k], [r, r - k], [r - k, r], [-r + k, r], [-r, r - k], [-r, -r + k]]) g.lineTo(X + a, Y + b);
    g.closePath(); g.save(); g.clip(); g.fillStyle = color('plate'); g.fill();
    g.drawImage(this.base, (x - s) * d, (y - s) * d, 2 * s * d, 2 * s * d, X - r, Y - r, 2 * r, 2 * r);
    g.save(); g.translate(X, Y); g.scale(2, 2); g.translate(-x, -y); this.draw.renderOver(g); g.restore();
    g.fillStyle = color('red'); g.fillRect(X - r, Y - 0.75, 2 * r, 1.5); g.fillRect(X - 0.75, Y - r, 1.5, 2 * r);
    g.restore(); g.strokeStyle = color('ink'); g.lineWidth = 2; g.stroke(); g.restore();
  }

  paintOver() {
    if (!this.W) return;
    this.plus = null;
    const g = this.o, c = this.cross || this.ghost;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, this.W, this.H);
    this.draw.renderOver(g);
    if (this.pick) { const x = this.xOf(Math.round(this.pick.i ?? this.count - 1)); g.fillStyle = color('red'); g.fillRect(this.px(x) - 1, 0, 2, this.H - TIME_H); g.fillStyle = color('plate', 0.6); g.fillRect(x + 1, 0, Math.max(0, this.plotW - x), this.H - TIME_H); }
    if (!c || !this.count) return;
    const x = this.xOf(c.i), hair = this.hair, bottom = this.H - TIME_H;
    g.fillStyle = color('muted', 0.8);
    if (x >= 0 && x <= this.plotW) {
      g.fillRect(this.px(x), 0, hair, bottom);
      g.font = BOLD;
      const s = this.timeText(this.timeAt(c.i)), w = g.measureText(s).width + 18, x0 = clamp(x - w / 2, 0, this.plotW - w);
      g.fillStyle = color('tag'); this.plate(g, x0, bottom + 3, w, TIME_H - 6); g.fill();
      g.fillStyle = color('tagtext'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, x0 + w / 2 + 1, bottom + TIME_H / 2 + 0.5);
    }
    if (c.y === undefined || c.y === null) return;
    const p = this.paneAt(c.y);
    g.fillStyle = color('muted', 0.8); g.fillRect(0, this.px(c.y), this.plotW, hair);
    const y0 = clamp(c.y - TAG_H / 2, p.y, p.y + p.h - TAG_H);
    g.fillStyle = color('tag'); this.plate(g, this.plotW + 1, y0, this.axisW - 1, TAG_H); g.fill();
    g.font = BOLD; g.fillStyle = color('tagtext'); g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(this.axisText(this.pOf(c.y, p), p), this.plotW + 9, y0 + TAG_H / 2 + 0.5, this.axisW - 11);
    if (!this.finger || c !== this.cross || p.id !== 'main') return;
    if (this.drag?.kind === 'draw') { const q = this.draw.held(); if (q) this.loupe(g, q.x, q.y); return; }
    if (this.drag || this.draw.tool) return;
    // The plus beside the price: alert, line or copy at this level.
    const y1 = clamp(c.y, p.y + 19, p.y + p.h - 19), x1 = this.plotW - 22;
    this.plus = { x: x1, y: y1, at: c.y };
    g.fillStyle = color('ink'); this.plate(g, x1 - 17, y1 - 17, 34, 34); g.fill();
    g.strokeStyle = color('plate'); g.lineWidth = 2; g.beginPath(); g.moveTo(x1 - 7, y1); g.lineTo(x1 + 7, y1); g.moveTo(x1, y1 - 7); g.lineTo(x1, y1 + 7); g.stroke();
  }

  // ------------------------------------------------------------ pointer
  paneAt(y) { return this.panes.find((p) => y >= p.y && y < p.y + p.h) || this.panes.at(-1); }
  local(e) { const r = this.over.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  zone(x, y) {
    if (y >= this.H - TIME_H) return x < this.plotW ? 'time' : 'corner';
    for (const p of this.panes.slice(1)) if (Math.abs(y - p.y) < (this.finger ? 11 : 5)) return 'split';
    return x >= this.plotW ? 'price' : 'plot';
  }
  setCross(x, y) {
    const i = clamp(Math.round(this.iOf(x)), 0, this.count + this.future.length - 1);
    this.cross = { i, y };
    this.invalidateOver();
    this.emit('cross', { i, time: this.timeAt(i), price: this.paneAt(y).id === 'main' ? this.pOf(y) : null });
  }
  clearCross() { if (!this.cross) return; this.cross = null; this.invalidateOver(); this.emit('cross', null); }
  setGhost(g) {
    if (!g) { if (this.ghost) { this.ghost = null; this.invalidateOver(); } return; }
    const i = this.indexOf(g.time);
    this.ghost = i < 0 ? null : { i: Math.round(i), y: g.price === null || g.price === undefined ? null : this.yOf(g.price) };
    this.invalidateOver();
  }
  alertAt(x, y) { return x < this.plotW ? this.alerts.find((a) => Math.abs(this.yOf(a.price) - y) < (this.finger ? 12 : 5)) : null; }

  bind() {
    const c = this.over, on = (t, f, o) => c.addEventListener(t, f, o);
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.release(e));
    on('pointercancel', (e) => this.release(e, true));
    on('pointerleave', (e) => { if (!this.drag && e.pointerType !== 'touch') this.clearCross(); });
    on('wheel', (e) => this.wheel(e), { passive: false });
    on('contextmenu', (e) => {
      e.preventDefault();
      if (this.finger) return;      // holding a finger down reads the chart; the plus button opens the menu
      const { x, y } = this.local(e);
      if (this.draw.cancel()) return;
      this.openMenu(x, y, e.clientX, e.clientY);
    });
    on('dblclick', (e) => { if (!this.finger) { const { x, y } = this.local(e); this.twice(x, y); } });
  }
  // A double click, or a double tap.
  twice(x, y) {
    const z = this.zone(x, y);
    if (z === 'price' || z === 'corner') { clearTimeout(this.axisClick); this.manual = null; this.invalidate(); this.emit('view'); } else if (z === 'time') this.latest();
    else if (z === 'plot' && !this.draw.dbl(x, y)) this.emit('maximize');
  }
  openMenu(x, y, cx, cy) {
    const p = this.paneAt(y), main = p.id === 'main';
    this.emit('menu', { cx, cy, pane: p, price: main ? Number(this.pOf(y).toFixed(this.info.digits)) : null, time: this.timeAt(this.iOf(Math.min(x, this.plotW))), drawing: main ? this.draw.at(x, y) : null, alert: main ? this.alertAt(x, y) : null });
  }
  wheel(e) {
    e.preventDefault();
    this.emit('focus');
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit, { x, y } = this.local(e);
    if (e.shiftKey && !dx) return this.pan(-dy);
    if (Math.abs(dx) > Math.abs(dy)) return this.pan(-dx);
    if (this.zone(x, y) === 'price' && this.paneAt(y).id === 'main') return this.squeeze(Math.exp(dy * 0.0012));
    this.zoomAt(Math.min(x, this.plotW), Math.exp(-dy * (e.ctrlKey ? 0.009 : 0.0014)));
  }
  squeeze(f, from = null) {
    const m = from || this.main, mid = (m.min + m.max) / 2, half = ((m.max - m.min) / 2) * f;
    this.manual = { min: mid - half, max: mid + half };
    this.invalidate(); this.emit('view');
  }
  down(e) {
    const { x, y } = this.local(e), finger = this.finger = e.pointerType === 'touch';
    this.emit('focus');
    cancelAnimationFrame(this.glide);
    this.at = { x, y };
    this.pointers.set(e.pointerId, { x, y });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      clearTimeout(this.hold); this.draw.cancel();
      this.drag = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: (a.x + b.x) / 2 };
      return;
    }
    if (e.button !== 0 || !this.count) return;
    try { this.over.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const z = this.zone(x, y), p = this.paneAt(y), start = { x, y, right: this.right, spacing: this.spacing, min: this.main.min, max: this.main.max, moved: false };
    if (finger && this.plus && Math.abs(x - this.plus.x) < 28 && Math.abs(y - this.plus.y) < 26) { this.drag = { kind: 'plus', at: this.plus.at, ...start }; return; }
    if (this.pick) { this.pick.i = Math.round(this.iOf(x)); this.emit('picked', clamp(this.pick.i, 0, this.count - 1)); return; }
    if (z === 'price') { this.drag = { kind: 'price', pane: p, ...start }; return; }
    if (z === 'time') { this.drag = { kind: 'time', ...start }; return; }
    if (z === 'split') { const k = this.panes.findIndex((q) => Math.abs(y - q.y) < (finger ? 11 : 5) && q !== this.main); this.drag = { kind: 'split', k, heights: this.panes.map((q) => q.h), ...start }; return; }
    if (z !== 'plot') return;
    if (finger) this.setCross(x, y);
    // A finger first picks a drawing, then moves it; otherwise it scrolls the chart.
    if (p.id === 'main' && !(finger && this.draw.passes(x, y)) && this.draw.down(x, y, e)) { this.drag = { kind: 'draw' }; return; }
    const al = p.id === 'main' && !this.draw.tool && this.alertAt(x, y);
    if (al) { this.drag = { kind: 'alert', id: al.id, price: al.price, ...start }; return; }
    this.drag = { kind: 'pan', ...start, vx: 0, lastX: x, lastT: e.timeStamp, touch: finger };
    if (finger) { this.clearCross(); this.hold = setTimeout(() => { if (this.drag?.kind === 'pan' && !this.drag.moved) { this.drag = { kind: 'look' }; this.setCross(x, y); try { navigator.vibrate?.(8); } catch { /* no buzzer */ } } }, 320); }
  }
  move(e) {
    const { x, y } = this.local(e), d = this.drag;
    this.at = { x, y };
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x, y });
    if (this.pick && !d) { this.pick.i = clamp(Math.round(this.iOf(x)), 0, this.count - 1); this.over.style.cursor = 'col-resize'; this.invalidateOver(); return; }
    if (!d) {
      if (e.pointerType === 'touch' || !this.count) return;
      const z = this.zone(x, y);
      if (z === 'plot') this.setCross(x, y); else this.clearCross();
      const c = z === 'plot' ? (this.paneAt(y).id === 'main' && this.draw.hover(x, y, e)) || (this.paneAt(y).id === 'main' && this.alertAt(x, y) && !this.draw.tool ? 'ns-resize' : 'crosshair') : z === 'price' ? 'ns-resize' : z === 'time' ? 'ew-resize' : z === 'split' ? 'row-resize' : 'default';
      this.over.style.cursor = c;
      return;
    }
    if (d.x !== undefined && Math.hypot(x - d.x, y - d.y) > (this.finger ? 8 : 4)) d.moved = true;
    switch (d.kind) {
      case 'pinch': { if (this.pointers.size < 2) return; const [a, b] = [...this.pointers.values()], dist = Math.hypot(a.x - b.x, a.y - b.y), mid = (a.x + b.x) / 2; if (d.dist > 10 && dist > 10) this.zoomAt(mid, dist / d.dist); this.pan(mid - d.mid); d.dist = dist; d.mid = mid; break; }
      case 'pan':
        if (!d.moved) return;
        clearTimeout(this.hold);
        this.over.style.cursor = 'grabbing';
        this.right = d.right - (x - d.x) / this.spacing;
        if (this.manual) { const k = ((y - d.y) / this.main.h) * (d.max - d.min); this.manual = { min: d.min + k, max: d.max + k }; }
        if (e.timeStamp > d.lastT) { d.vx = 0.7 * d.vx + 0.3 * ((x - d.lastX) / (e.timeStamp - d.lastT)); d.lastX = x; d.lastT = e.timeStamp; }
        if (!d.touch) this.setCross(x, y);
        this.moved();
        break;
      case 'price': if (d.moved && d.pane.id === 'main') this.squeeze(Math.exp((y - d.y) * 0.006), d); break;
      case 'time': if (d.moved) { this.spacing = clamp(d.spacing * Math.exp((d.x - x) * -0.005), MIN_SPACE, MAX_SPACE); this.right = d.right; this.moved(); } break;
      case 'split': {
        const a = d.heights[d.k - 1], b = d.heights[d.k], dy = clamp(y - d.y, 60 - a, b - 44);
        const hs = d.heights.slice(); hs[d.k - 1] = a + dy; hs[d.k] = b - dy;
        this.panes.forEach((q, k) => { this.sizes[q.id] = hs[k] / 100; });
        this.invalidate(); break;
      }
      case 'alert': d.price = Number(this.pOf(clamp(y, this.main.y, this.main.y + this.main.h)).toFixed(this.info.digits)); this.setCross(x, y); this.invalidate(); break;
      case 'draw': this.draw.move(x, y, e); this.setCross(x, y); break;
      case 'look': this.setCross(x, y); break;
      default:
    }
  }
  release(e, cancelled = false) {
    const d = this.drag, { x, y } = this.local(e);
    // A busy phone may only say where the finger was lifted, not how it got there.
    if (d && !cancelled && d.kind !== 'pinch' && this.at && Math.hypot(x - this.at.x, y - this.at.y) > 0.5) this.move(e);
    this.pointers.delete(e.pointerId);
    clearTimeout(this.hold);
    if (!d) return;
    if (d.kind === 'pinch') { if (this.pointers.size < 2) this.drag = null; return; }
    this.drag = null;
    if (this.finger) {
      this.invalidateOver();
      if (d.kind === 'plus') { if (!d.moved && !cancelled) this.openMenu(this.plotW - 1, d.at, e.clientX, e.clientY); return; }
      const t = this.lastTap, still = !cancelled && !d.moved && d.kind !== 'look';
      this.lastTap = still ? { x, y, at: e.timeStamp } : null;
      if (still && t && e.timeStamp - t.at < 320 && Math.hypot(x - t.x, y - t.y) < 28) { this.lastTap = null; if (d.kind === 'draw') this.draw.up(x, y, e, cancelled); this.twice(x, y); return; }
    }
    this.over.style.cursor = this.draw.tool ? 'crosshair' : 'default';
    if (d.kind === 'draw') this.draw.up(x, y, e, cancelled);
    if (d.kind === 'split') this.emit('sizes', this.sizes);
    if (d.kind === 'alert') { if (d.moved && !cancelled) this.emit('alert-move', d.id, d.price); else if (!cancelled) this.emit('alert-open', d.id); this.invalidate(); }
    // Wait a moment: a second click means "reset the scale", not "open the menu".
    if (d.kind === 'price' && !d.moved && !cancelled && d.pane.id === 'main') { clearTimeout(this.axisClick); this.axisClick = setTimeout(() => this.openMenu(x, y, e.clientX, e.clientY), 280); }
    if (d.kind === 'pan') {
      if (!d.moved) { const hit = d.touch && !cancelled && this.draw.at(x, y); if (hit) { this.draw.select(hit.id); return; } this.draw.deselect(); if (d.touch && !cancelled) this.setCross(x, y); this.emit('tap'); return; }
      if (d.touch && Math.abs(d.vx) > 0.25 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        let v = d.vx * 16;
        const run = () => { v *= 0.94; this.pan(v); if (Math.abs(v) > 0.4) this.glide = requestAnimationFrame(run); };
        this.glide = requestAnimationFrame(run);
      }
    }
  }

  // ------------------------------------------------------------ picture
  picture(title, sub) {
    const c = document.createElement('canvas'), top = 46, d = this.dpr;
    c.width = this.base.width; c.height = this.base.height + top * d;
    const g = c.getContext('2d');
    g.fillStyle = color('plate'); g.fillRect(0, 0, c.width, c.height);
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = color('ink'); g.font = `600 17px "Inter Tight", ${FACE}`; g.textBaseline = 'middle'; g.fillText(title, 14, top / 2);
    const w = g.measureText(title).width; g.font = FONT; g.fillStyle = color('muted'); g.fillText(sub, 14 + w + 14, top / 2 + 1);
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.base, 0, top * d);
    return c;
  }
}
