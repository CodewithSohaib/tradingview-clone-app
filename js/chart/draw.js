// Making, moving, painting and finding drawings. What each tool looks like is in tools.js.
import { uid, clamp, copy } from '../util.js';
import { color, textOn } from '../theme.js';
import { TOOLS } from './tools.js';
import { FONT } from './chart.js';
export { TOOLS, TOOL_GROUPS, toolsIn } from './tools.js';

const near = (px, py, a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? clamp(((px - a.x) * dx + (py - a.y) * dy) / l, 0, 1) : 0;
  return Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
};
function inside(px, py, pts) { let hit = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) hit = !hit; } return hit; }

// The drawings of one market, shared by every chart that shows it. Keeps undo steps.
export class DrawBook {
  constructor(items = [], onSave = () => {}) { this.items = items; this.onSave = onSave; this.undos = []; this.redos = []; this.layers = new Set(); this.last = JSON.stringify(items); }
  replace(items) { this.items = items; this.last = JSON.stringify(items); this.refresh(); }
  commit() {
    const s = JSON.stringify(this.items);
    if (s === this.last) return;
    this.undos.push(this.last); if (this.undos.length > 80) this.undos.shift();
    this.redos = []; this.last = s;
    this.onSave(this.items); this.refresh();
  }
  step(from, to) {
    if (!from.length) return false;
    to.push(this.last); this.last = from.pop(); this.items = JSON.parse(this.last);
    this.onSave(this.items); this.refresh();
    return true;
  }
  undo() { return this.step(this.undos, this.redos); }
  redo() { return this.step(this.redos, this.undos); }
  refresh() { for (const l of this.layers) { if (l.selected && !this.items.some((d) => d.id === l.selected)) l.select(null); l.chart.invalidate(); l.chart.emit('drawings'); } }
}

export class DrawLayer {
  constructor(chart) { this.chart = chart; this.book = new DrawBook(); this.tool = null; this.draft = null; this.selected = null; this.over = null; this.magnet = false; this.visible = true; this.styles = {}; this.grab = null; }
  attach(book) { this.detach(); this.book = book; book.layers.add(this); this.select(null); this.draft = null; this.chart.invalidate(); }
  detach() { this.book.layers.delete(this); }
  get items() { return this.book.items; }
  get current() { return this.items.find((d) => d.id === this.selected) || null; }
  select(id) { if (this.selected === id) return; this.selected = id; this.chart.invalidate(); this.chart.emit('select', this.current); }
  deselect() { this.select(null); if (this.draft?.temp) { this.draft = null; this.chart.invalidateOver(); } }
  setTool(id) { this.tool = id; this.draft = null; if (id) this.select(null); this.chart.over.style.cursor = id ? 'crosshair' : 'default'; this.chart.invalidateOver(); }
  // Backs out of whatever is in progress. Returns whether there was anything.
  cancel() {
    if (this.draft) { const temp = this.draft.temp; this.draft = null; this.grab = null; this.chart.invalidateOver(); if (!temp) this.chart.emit('tool-done', false); return true; }
    if (this.tool) { this.chart.emit('tool-done', false); return true; }
    return false;
  }
  remove(id = this.selected) { const i = this.items.findIndex((d) => d.id === id); if (i < 0) return; this.items.splice(i, 1); if (this.selected === id) this.select(null); this.book.commit(); }
  update(id, patch) { const d = this.items.find((x) => x.id === id); if (!d) return; Object.assign(d, patch); if (patch.color || patch.width || patch.dash !== undefined || patch.fill !== undefined) this.styles[d.type] = { color: d.color, width: d.width, dash: d.dash, fill: d.fill }; this.book.commit(); this.chart.emit('select', this.current); }
  clone(id = this.selected) {
    const d = this.items.find((x) => x.id === id);
    if (!d) return;
    const e = copy(d), dy = (this.chart.main.max - this.chart.main.min) * 0.04, ch = this.chart, lift = (p) => ch.back(ch.up(p) + dy);
    e.id = uid(); e.pts.forEach((p) => { p.p = lift(p.p); }); for (const k of ['stop', 'target']) if (e[k] !== undefined) e[k] = lift(e[k]);
    this.items.push(e); this.book.commit(); this.select(e.id);
  }

  // ---------- geometry ----------
  box() { const m = this.chart.main; return { w: this.chart.plotW, y: m.y, h: m.h }; }
  spot(p) { return { x: this.chart.xOf(this.chart.indexOf(p.t)), y: this.chart.yOf(p.p) }; }
  shapes(d) { const P = d.pts.map((p) => this.spot(p)), t = TOOLS[d.type]; if (!t || P.some((p) => !Number.isFinite(p.x + p.y))) return []; if (P.length < (t.min || (t.n === Infinity || t.free ? 1 : t.plan ? 2 : t.n))) return P.length > 1 ? [{ k: 'poly', pts: P, stroke: true }] : []; return t.shapes(P, d, this.box(), this.chart); }
  handles(d) {
    const P = d.pts.map((p) => this.spot(p));
    if (TOOLS[d.type]?.plan) { const x1 = Math.max(P[1].x, P[0].x + 24); return [{ x: P[0].x, y: P[0].y, k: 0 }, { x: x1, y: P[0].y, k: 'edge' }, { x: P[0].x, y: this.chart.yOf(d.target), k: 'target' }, { x: P[0].x, y: this.chart.yOf(d.stop), k: 'stop' }]; }
    if (TOOLS[d.type]?.free) return [];
    return P.map((p, k) => ({ ...p, k }));
  }
  point(x, y, e, free = false) {
    const ch = this.chart, i = Math.round(ch.iOf(x));
    let p = ch.pOf(y);
    const snap = this.magnet !== Boolean(e && (e.ctrlKey || e.metaKey));
    if (snap && !free && i >= 0 && i < ch.count) {
      let best = 14;
      for (const k of ['h', 'l', 'o', 'c']) { const v = ch.bars[k][i], g = Math.abs(ch.yOf(v) - y); if (g < best) { best = g; p = v; } }
    }
    return { t: ch.timeAt(i), p: Number(p.toPrecision(10)) };
  }

  // ---------- painting ----------
  render(g) { if (!this.visible) return; for (const d of this.items) if (!d.hidden) this.paint(g, d, d.id === this.over); const s = this.current; if (s && !s.hidden) this.paintHandles(g, s); }
  renderOver(g) { if (!this.draft) return; g.save(); g.beginPath(); const b = this.box(); g.rect(0, b.y, b.w, b.h); g.clip(); this.paint(g, this.draft); this.paintHandles(g, this.draft); g.restore(); }
  paint(g, d, hot = false) {
    const c = color(d.color || 'blue'), w = (d.width || 2) + (hot ? 0.75 : 0), box = this.box();
    g.save(); g.lineJoin = 'round'; g.lineCap = 'round';
    for (const s of this.shapes(d)) {
      const tint = s.color ? color(s.color) : c;
      g.globalAlpha = s.soft ? 0.45 : 1;
      if (s.k === 'rows') { this.paintRows(g, s); continue; }
      if (s.k === 'seg') { g.strokeStyle = tint; g.lineWidth = s.w || (s.thin ? Math.max(1, w - 1) : w); g.setLineDash(s.dash || d.dash ? [6, 5] : []); g.beginPath(); const flat = s.y1 === s.y2, y = flat ? this.chart.px(s.y1) : 0; g.moveTo(s.x1, flat ? y : s.y1); g.lineTo(s.x2, flat ? y : s.y2); g.stroke(); g.setLineDash([]); }
      if (s.k === 'poly' && s.pts.length) {
        g.beginPath(); g.moveTo(s.pts[0].x, s.pts[0].y);
        if (s.smooth) for (let i = 1; i < s.pts.length; i++) { const a = s.pts[i - 1], b = s.pts[i]; g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2); } else for (const p of s.pts.slice(1)) g.lineTo(p.x, p.y);
        if (s.close) g.closePath();
        if (s.solid) { g.fillStyle = tint; g.fill(); } else if (s.fill && d.fill !== 0) { g.fillStyle = s.color ? color(s.color, s.strong ? 0.16 : 0.12) : color(d.color || 'blue', (d.fill ?? 0.1) * (s.faint ? 0.5 : 1)); g.fill(); }
        if (s.stroke) { g.strokeStyle = tint; g.lineWidth = s.thin ? Math.max(1, w - 1) : w; g.setLineDash(d.dash || s.dashed ? [6, 5] : []); g.stroke(); g.setLineDash([]); }
      }
      if (s.k === 'text') this.paintText(g, s, d, box);
    }
    g.globalAlpha = 1;
    if (d.text && !TOOLS[d.type].write && !TOOLS[d.type].plan) { const P = d.pts.map((p) => this.spot(p)), a = P[0], b = P[1] || P[0]; this.chart.text(g, d.text, TOOLS[d.type].level ? box.w - 10 : (a.x + b.x) / 2, (TOOLS[d.type].level ? a.y : Math.min(a.y, b.y)) - 11, { align: TOOLS[d.type].level ? 'right' : 'center', color: d.color || 'blue' }); }
    g.restore();
  }
  // Volume by price: up volume then down volume, stronger inside the value area.
  paintRows(g, { f, x0, wide }) {
    const ch = this.chart;
    for (let r = 0; r < f.sum.length; r++) {
      const y1 = ch.yOf(f.lo + r * f.size), y0 = ch.yOf(f.lo + (r + 1) * f.size), k = wide / f.sum[f.poc], up = f.up[r] * k, all = f.sum[r] * k, inside = r >= f.from && r <= f.to, h = Math.max(1, y1 - y0 - (y1 - y0 > 3 ? 1 : 0));
      g.fillStyle = color('bull', inside ? 0.55 : 0.25); g.fillRect(x0, y0, up, h); g.fillStyle = color('bear', inside ? 0.5 : 0.22); g.fillRect(x0 + up, y0, all - up, h);
    }
  }
  paintText(g, s, d, box) {
    if (s.shy) { this.chart.text(g, s.text, s.x, s.y, { align: s.align, shy: true }); return; }
    g.font = s.big ? `500 ${d.size || 15}px Inter, system-ui, sans-serif` : s.strong ? FONT.replace('500 13px', '600 15px') : FONT; g.textBaseline = 'middle';
    const lines = String(s.text).split('\n'), lh = s.big ? (d.size || 15) * 1.35 : 17, w = Math.max(...lines.map((t) => g.measureText(t).width));
    let x = s.x, align = s.align;
    if (align === 'left' && s.flip && x + w + 8 > box.w) { x = s.flip; align = 'right'; }
    if (align === 'right' && x - w < 4) { if (s.flip && s.flip + w < box.w) { x = s.flip; align = 'left'; } else { x = Math.max(4, Math.min(x + 12, box.w - w - 4)); align = 'left'; s.y -= 9; } }
    if (align === 'center') x = clamp(x, w / 2 + 6, Math.max(w / 2 + 6, box.w - w / 2 - 6));
    const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x, H = lh * lines.length;
    if (s.plate) {
      const pad = 7; g.fillStyle = s.fillPlate ? color(s.fillPlate) : color('plate', 0.92); this.chart.plate(g, left - pad, s.y - lh / 2 - 2, w + pad * 2, H + 4); g.fill();
      if (!s.fillPlate) { g.strokeStyle = color(d.color || 'blue'); g.lineWidth = 1; g.stroke(); }
    }
    g.textAlign = 'left'; g.fillStyle = s.fillPlate ? textOn(s.fillPlate) : s.big ? color('ink') : color('ink');
    if (!s.plate) { g.lineWidth = 4; g.strokeStyle = color('plate', 0.85); lines.forEach((t, i) => g.strokeText(t, left, s.y + i * lh)); }
    lines.forEach((t, i) => g.fillText(t, left, s.y + i * lh));
    s.rect = [left - 8, s.y - lh / 2 - 4, w + 16, H + 8];
  }
  paintHandles(g, d) {
    if (d.type === 'measure') return;
    const r = this.chart.finger ? 7 : 4.5;
    for (const h of this.handles(d)) { g.beginPath(); g.rect(h.x - r, h.y - r, 2 * r, 2 * r); g.fillStyle = color('plate'); g.fill(); g.strokeStyle = color(d.locked ? 'muted' : 'ink'); g.lineWidth = 2; g.stroke(); }
  }

  // ---------- finding things ----------
  hits(d, x, y) {
    const reach = this.chart.finger ? 16 : 7;
    for (const s of this.shapes(d)) {
      if (s.k === 'seg' && near(x, y, { x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }) < reach) return true;
      if (s.k === 'poly') {
        for (let i = 1; i < s.pts.length; i++) if ((s.stroke || s.solid) && near(x, y, s.pts[i - 1], s.pts[i]) < reach) return true;
        if (s.close && s.stroke && near(x, y, s.pts.at(-1), s.pts[0]) < reach) return true;
        if ((s.strong || (s.fill && s.stroke && d.fill > 0.02)) && inside(x, y, s.pts)) return true;
      }
      if (s.k === 'rows' && x > s.x0 && x < s.x0 + s.wide && y < this.chart.yOf(s.f.lo) && y > this.chart.yOf(s.f.hi)) return true;
      if (s.k === 'text' && s.big) { const g = this.chart.g; g.font = `500 ${d.size || 15}px Inter, system-ui, sans-serif`; const ls = String(s.text).split('\n'), lh = (d.size || 15) * 1.35, w = Math.max(...ls.map((t) => g.measureText(t).width)); const x0 = s.align === 'right' ? s.x - w : s.x; if (x > x0 - 8 && x < x0 + w + 8 && y > s.y - lh / 2 - 4 && y < s.y - lh / 2 + lh * ls.length + 4) return true; }
    }
    return false;
  }
  at(x, y) { if (!this.visible) return null; for (let i = this.items.length - 1; i >= 0; i--) if (!this.items[i].hidden && this.hits(this.items[i], x, y)) return this.items[i]; return null; }
  handleAt(x, y) { const d = this.current; return d && !d.locked && !d.hidden && this.visible ? this.handles(d).map((h) => [Math.hypot(h.x - x, h.y - y), h]).filter((h) => h[0] < (this.chart.finger ? 24 : 10)).sort((a, b) => a[0] - b[0])[0]?.[1] ?? null : null; }
  // Whether a finger here scrolls the chart rather than grabbing something.
  passes(x, y) { return !this.tool && !this.draft && !this.handleAt(x, y) && (!this.selected || this.at(x, y)?.id !== this.selected); }
  // The point being placed or moved right now.
  held() { const g = this.grab, d = g?.d, p = g?.kind === 'place' ? this.draft?.pts.at(-1) : g?.kind === 'handle' ? (typeof g.k === 'number' ? d.pts[g.k] : g.k === 'edge' ? d.pts[1] : { t: d.pts[0].t, p: d[g.k] }) : null; return p ? this.spot(p) : null; }
  hover(x, y, e) {
    if (this.tool || (this.draft && !this.draft.temp)) { if (this.draft) this.move(x, y, e); return 'crosshair'; }
    if (this.handleAt(x, y)) return 'grab';
    const d = this.at(x, y), id = d ? d.id : null;
    if (id !== this.over) { this.over = id; this.chart.invalidate(); }
    return d ? (d.locked ? 'pointer' : 'move') : null;
  }

  // ---------- making and moving ----------
  start(type, a) {
    const t = TOOLS[type], s = { ...t.look, ...this.styles[type] }, d = { id: uid(), type, pts: [a], color: s.color || 'blue', width: s.width || 2, dash: s.dash || false };
    if (t.fill) d.fill = s.fill ?? 0.1;
    if (t.temp) d.temp = true;
    return d;
  }
  finish(d) {
    this.draft = null; this.grab = null;
    if (d.temp) { this.draft = d; d.done = true; this.chart.emit('tool-done', true); this.chart.invalidateOver(); return; }
    // Text counts as one step: it is saved once the words are in.
    this.items.push(d); if (TOOLS[d.type].write) this.chart.invalidate(); else this.book.commit();
    this.select(d.id);
    this.chart.emit('tool-done', true);
    if (TOOLS[d.type].write) this.chart.emit('edit-text', d);
  }
  down(x, y, e) {
    const type = this.tool, ch = this.chart;
    if (this.draft?.done) { this.draft = null; ch.invalidateOver(); }
    if (type) {
      const t = TOOLS[type], a = this.point(x, y, e, t.free || t.write);
      this.press = { x, y };
      if (t.free) { this.draft = this.start(type, a); this.grab = { kind: 'brush' }; return true; }
      if (t.plan) {
        const d = this.start(type, a), step = (ch.main.max - ch.main.min) * 0.09, i = ch.indexOf(a.t), go = (k) => Number(ch.back(ch.up(a.p) + k * step * t.plan).toFixed(ch.info.digits));
        a.p = Number(a.p.toFixed(ch.info.digits)); d.pts.push({ t: ch.timeAt(i + Math.max(8, Math.round(190 / ch.spacing))), p: a.p }); d.stop = go(-1); d.target = go(2);
        this.finish(d); return true;
      }
      // With a finger the new line stays in hand until it is let go, so it can be put exactly right.
      if (t.n === 1) { const d = this.start(type, a); this.finish(d); if (ch.finger && !t.write && !d.temp) this.grab = { kind: 'handle', k: 0, d, before: copy(d) }; return true; }
      if (!this.draft) { this.draft = this.start(type, a); this.draft.pts.push({ ...a }); this.grab = { kind: 'place' }; ch.invalidateOver(); return true; }
      // A later click fixes the point that was following the pointer.
      this.draft.pts[this.draft.pts.length - 1] = this.bend(x, y, e);
      if (this.draft.pts.length >= t.n) { this.finish(this.draft); return true; }
      this.draft.pts.push({ ...a }); this.grab = { kind: 'place' }; ch.invalidateOver();
      return true;
    }
    const hd = this.handleAt(x, y);
    if (hd) { this.grab = { kind: 'handle', k: hd.k, d: this.current, before: copy(this.current), dx: hd.x - x, dy: hd.y - y }; return true; }
    const d = this.at(x, y);
    if (!d) return false;
    this.select(d.id);
    if (!d.locked) this.grab = { kind: 'body', d, before: copy(d), x, y, i0: ch.iOf(x), v0: ch.up(ch.pOf(y)) }; else this.grab = { kind: 'none' };
    if (e.altKey && !d.locked) { const twin = copy(d); twin.id = uid(); this.items.push(twin); }
    return true;
  }
  // Holding Shift keeps a line level.
  bend(x, y, e) { const p = this.point(x, y, e), pts = this.draft.pts; if (e?.shiftKey && pts.length > 1) p.p = pts[pts.length - 2].p; return p; }
  move(x, y, e) {
    const g = this.grab, ch = this.chart;
    if (this.draft && !this.draft.done && (!g || g.kind === 'place')) { this.draft.pts[this.draft.pts.length - 1] = this.bend(x, y, e); ch.invalidateOver(); return; }
    if (!g) return;
    if (g.kind === 'brush') { const p = this.point(x, y, e, true), exact = { t: p.t, p: ch.pOf(y) }, last = this.spot(this.draft.pts.at(-1)); if (Math.hypot(last.x - x, last.y - y) > 4) this.draft.pts.push(exact); ch.invalidateOver(); return; }
    if (g.kind === 'handle') {
      // The end keeps its distance to the finger, so it does not jump when it is taken.
      const p = this.point(x + (g.dx || 0), y + (g.dy || 0), e), d = g.d, tidy = Number(p.p.toFixed(ch.info.digits));
      if (g.k === 'stop' || g.k === 'target') { const side = TOOLS[d.type].plan * (g.k === 'target' ? 1 : -1); if ((tidy - d.pts[0].p) * side > 0) d[g.k] = tidy; }
      else if (g.k === 'edge') d.pts[1].t = p.t;
      else if (TOOLS[d.type].plan) { const shift = tidy - d.pts[0].p; d.pts[0] = { t: p.t, p: tidy }; d.pts[1].p = tidy; d.stop = Number((d.stop + shift).toFixed(ch.info.digits)); d.target = Number((d.target + shift).toFixed(ch.info.digits)); }
      else { if (e?.shiftKey && d.pts.length > 1) p.p = d.pts[g.k ? g.k - 1 : 1].p; d.pts[g.k] = p; }
      ch.invalidate(); return;
    }
    if (g.kind === 'body') {
      const di = Math.round(ch.iOf(x) - g.i0), dv = ch.up(ch.pOf(y)) - g.v0, lift = (p) => Number(ch.back(ch.up(p) + dv).toPrecision(10));
      if (Math.hypot(x - g.x, y - g.y) < 3) return;
      g.d.pts = g.before.pts.map((p) => ({ t: ch.timeAt(ch.indexOf(p.t) + di), p: lift(p.p) }));
      for (const k of ['stop', 'target']) if (g.before[k] !== undefined) g.d[k] = Number(lift(g.before[k]).toFixed(ch.info.digits));
      ch.invalidate();
    }
  }
  up(x, y, e, cancelled) {
    const g = this.grab;
    this.grab = null;
    if (cancelled && g?.before) { Object.assign(g.d, g.before); this.chart.invalidate(); return; }
    // The phone took the touch away, for its back gesture for example: draw nothing and keep the tool ready.
    if (cancelled && this.draft && !this.draft.done) { if (g?.kind === 'brush' || this.draft.pts.length <= 2) this.draft = null; this.chart.invalidateOver(); return; }
    if (g?.kind === 'brush') { if (this.draft.pts.length > 2) this.finish(this.draft); else this.draft = null; this.chart.invalidateOver(); return; }
    if (g?.kind === 'place' && this.draft && this.press) {
      // Dragging works as well as clicking twice.
      const t = TOOLS[this.draft.type];
      if (Math.hypot(x - this.press.x, y - this.press.y) > 8) { if (this.draft.pts.length >= t.n) this.finish(this.draft); else this.draft.pts.push({ ...this.draft.pts.at(-1) }); }
      return;
    }
    if (g?.kind === 'handle' || g?.kind === 'body') { this.book.commit(); this.chart.emit('select', this.current); }
  }
  dbl(x, y) {
    if (this.draft && TOOLS[this.draft.type].n === Infinity) { this.endPath(); return true; }
    const d = this.at(x, y);
    if (!d) return false;
    this.select(d.id); this.chart.emit('edit-drawing', d);
    return true;
  }
  endPath() {
    const d = this.draft;
    if (!d || TOOLS[d.type].n !== Infinity) return false;
    const S = d.pts.map((p) => this.spot(p)), apart = this.chart.finger ? 20 : 0.01;
    d.pts = d.pts.filter((p, i) => !i || Math.hypot(S[i].x - S[i - 1].x, S[i].y - S[i - 1].y) > apart);
    if (d.pts.length > 1) this.finish(d); else { this.draft = null; this.chart.emit('tool-done', false); }
    return true;
  }
  // Price of a line drawing at a time, for alerts on drawings.
  static priceAt(d, t, chartIndex) {
    const [a, b] = d.pts;
    if (TOOLS[d.type]?.level) return a.p;
    if (!TOOLS[d.type]?.line || !b) return NaN;
    const i0 = chartIndex(a.t), i1 = chartIndex(b.t), i = chartIndex(t);
    if (i0 === i1) return NaN;
    if (['trend', 'info', 'angle'].includes(d.type) && !d.ahead && i > Math.max(i0, i1)) return NaN;
    return a.p + ((b.p - a.p) * (i - i0)) / (i1 - i0);
  }
}
