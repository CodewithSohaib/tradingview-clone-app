// Starts Assay and joins its parts together.
import { Emitter, h, debounce, copy, fmt, span, two, now, readTf, uid, parseTf, tfName, touch, MONTHS } from './util.js';
import { applyCandles, onTheme, watchTheme, SERIES } from './theme.js';
import { mkt } from './market.js';
import { addMarket, allMarkets, customMarkets, DEFAULT_STRIPS, market as find } from './catalog.js';
import { store } from './store.js';
import { platform } from './platform.js';
import { sampleFeed } from './feed/sample.js';
import { savedFeed } from './feed/saved.js';
import { yahooFeed, FeedError } from './feed/yahoo.js';
import { mt5Feed, Bridge } from './feed/mt5.js';
import { pcFeed } from './feed/pc.js';
import { PcLink, SHARED } from './link.js';
import { PhoneHost } from './host.js';
import { Alerts } from './alerts.js';
import { TOOLS } from './chart/draw.js';
import { none } from './chart/chart.js';
import { Cell, book, reloadBooks } from './ui/cell.js';
import { Strips, Readout, Console, LAYOUTS } from './ui/desk.js';
import { marketSearch, studyPicker, studySettings } from './ui/pickers.js';
import { scriptPanel } from './ui/scripts.js';
import { Screener } from './ui/screener.js';
import { settingsDialog, sourceDialog, shortcutsDialog, objectsPanel, tfMenu } from './ui/settings.js';
import { joinDialog, awayDialog, awayGaps, awayNote, pushNote } from './ui/phone.js';
import { icon } from './ui/icons.js';
import { menu, dialog, dialogOpen, toast, closeMenu, closeTop, ownLists } from './ui/overlay.js';

const $ = (id) => document.getElementById(id);
const study = (ref, i, values = {}) => ({ uid: uid(), ref, values, style: {}, color: SERIES[i], hidden: false });
const small = Math.min(innerWidth, innerHeight) < 560;
const DEFAULT_PINS = small ? ['1m', '5m', '15m', '1h', '4h', '1D'] : ['1s', '30s', '1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M', '1Y'];

function starter() {
  const cell = (market, tf, studies, folded = true) => ({ id: uid(), market, tf, type: 'candles', scale: 'lin', spacing: 9, studies, compare: [], sizes: {}, folded });
  return {
    layout: innerWidth > 1100 ? 'lead' : 'one', active: 0, view: 'charts', sync: { cross: true, market: false, tf: false },
    cells: [
      cell('GOLD', '15m', [study('volume', 0), study('ribbon', 0, { ema_3: 0, ema_4: 0, mark_crosses: false }), study('orderblocks', 1, { blocks_per_side: 2 }), study('fvg', 2, { open_gaps_per_side: 1 }), study('rsi', 3)], small),
      cell('NAS100', '5m', [study('volume', 0), study('vwap', 1), study('structure', 2, { label_the_swings: false })]),
      cell('US500', '1h', [study('volume', 0), study('supertrend', 1)]),
    ],
  };
}

class App extends Emitter {
  constructor() {
    super();
    this.mkt = mkt; this.book = book;
    document.documentElement.classList.toggle('touch', touch);
    this.prefs = store.get('prefs', {});
    for (const m of store.get('markets', { list: [] }).list) addMarket(m);
    this.state = this.sound(store.get('layout')) || starter();
    this.strips = store.get('strips', { ids: DEFAULT_STRIPS });
    this.cells = []; this.max = null; this.panelId = null; this.tray = null;
    // link: the PC this phone takes prices from. host: the phone link of this PC.
    this.link = null; this.host = null; this.mindAt = 0;
    // The layout is saved once the user changes it, never just because the app opened.
    this.asOpened = JSON.stringify(this.state);
    this.save = debounce(() => { if (JSON.stringify(this.state) !== this.asOpened) { this.asOpened = null; store.set('layout', this.state); } }, 500);
    applyCandles(this.prefs.candles || 'ink'); watchTheme();
    this.alerts = new Alerts(this);
    this.build();
    this.stripsUi = new Strips(this, $('strips')); this.readout = new Readout(this, $('readout')); this.console = new Console(this, $('console')); this.screener = new Screener(this, $('screener'));
    new ResizeObserver(() => { const was = this.tight; this.arrangeSoon = this.arrangeSoon || requestAnimationFrame(() => { this.arrangeSoon = 0; const t = this.tooTight(); if (t !== was) this.arrange(); }); }).observe($('plates'));
    this.head(); this.setView(this.state.view, true); this.activate(this.active, true);
    onTheme(() => { for (const c of this.cells) { c.chart.invalidate(); c.rowMemo = ''; c.rows(); } this.readout.draw(); this.stripsUi.refresh(); });
    this.alerts.on('change', () => { this.levels(); this.count(); this.readout.draw(); });
    this.alerts.start(); this.count();
    mkt.on('status', () => this.status()); mkt.on('source', () => { this.status(); for (const c of this.cells) c.restart(); this.stripsUi.draw(); this.readout.draw(); }); mkt.on('quotes', () => { this.status(); this.trayUpdate(); }); mkt.on('clock', () => { for (const c of this.cells) if (c.chart.sec <= 86400 && c.chart.count) c.chart.invalidate(); });
    store.on('remote', (ids) => this.pulled(ids));
    addEventListener('keydown', (e) => this.keys(e));
    addEventListener('beforeunload', () => { this.save.flush(); store.sync(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.save.flush(); else for (const c of this.cells) c.chart.invalidate(); });
    this.connect();
  }
  // Saved layouts from older versions or broken storage must still open.
  sound(s) {
    if (!s || !Array.isArray(s.cells) || !s.cells.length || !LAYOUTS[s.layout]) return null;
    s = copy(s);
    s.sync = { cross: true, market: false, tf: false, ...s.sync }; s.view = s.view === 'screener' ? 'screener' : 'charts';
    for (const c of s.cells) { c.id = c.id || uid(); c.market = c.market || 'GOLD'; c.tf = readTf(c.tf) || '15m'; c.studies = (c.studies || []).filter((x) => x && x.ref); c.compare = c.compare || []; c.sizes = c.sizes || {}; }
    s.active = Math.min(s.active || 0, LAYOUTS[s.layout].cells.length - 1, s.cells.length - 1);
    return s;
  }
  get active() { return this.cells[this.state.active] || this.cells[0]; }
  get pins() { return this.prefs.tfs?.length ? this.prefs.tfs : DEFAULT_PINS; }
  setPref(k, v) {
    this.prefs = { ...this.prefs, [k]: v }; store.set('prefs', this.prefs); this.alerts.prefs = this.prefs;
    if (k === 'candles') applyCandles(v);
    if (['tz', 'grid', 'days', 'countdown'].includes(k)) for (const c of this.cells) { this.tune(c); c.chart.weigh(); c.chart.invalidate(); }
    if (k === 'tfs') this.console.draw();
  }
  setStrips(ids) { this.strips = { ...this.strips, ids }; store.set('strips', this.strips); }
  rememberMarkets() { store.set('markets', { list: customMarkets() }); }

  // ------------------------------------------------------------ charts
  build() {
    const { cells } = LAYOUTS[this.state.layout], pool = this.state.cells, more = ['GOLD', 'NAS100', 'US500', 'EURUSD', 'GBPUSD', 'USDJPY'];
    while (pool.length < cells.length) { const m = more.find((x) => !pool.some((c) => c.market === x)) || 'GOLD'; pool.push({ id: uid(), market: m, tf: this.active?.state.tf || '15m', type: 'candles', scale: 'lin', spacing: 9, studies: [study('volume', 0)], compare: [], sizes: {} }); }
    for (const c of this.cells) if (!pool.slice(0, cells.length).includes(c.state)) c.destroy();
    this.cells = pool.slice(0, cells.length).map((s) => this.cells.find((c) => c.state === s && !c.chart.dead) || this.make(s));
    if (this.state.active >= this.cells.length) this.state.active = 0;
    this.arrange();
  }
  make(state) {
    const c = new Cell(this, state);
    this.tune(c);
    c.on('opened', () => { c.chart.alerts = this.alerts?.levels(state.market) || []; if (c === this.active) this.follow(); mkt.want('charts', this.cells.map((x) => x.state.market)); });
    c.on('bars', () => { if (c === this.active) this.readout?.draw(); });
    c.on('replay', () => { if (c === this.active) { this.readout.draw(); this.console.draw(); } });
    c.on('studies', () => this.emit('things'));
    c.chart.on('drawings', () => { if (c === this.active) { this.console?.draw(); this.emit('things'); } });
    return c;
  }
  tune(c) { const p = this.prefs; c.chart.tz = p.tz || 'local'; c.chart.prefs = { grid: p.grid !== false, days: p.days !== false, countdown: p.countdown !== false }; c.chart.draw.magnet = p.magnet ?? touch; }
  tooTight() { const box = $('plates'), places = LAYOUTS[this.state.layout].cells; return this.cells.length > 1 && box.clientWidth > 0 && (Math.min(...places.map((p) => p[2])) * box.clientWidth < 290 || Math.min(...places.map((p) => p[3])) * box.clientHeight < 130); }
  arrange() {
    const box = $('plates'), places = LAYOUTS[this.state.layout].cells;
    this.tight = this.tooTight();
    const solo = this.max && this.cells.includes(this.max) ? this.max : this.tight ? this.active : null, one = Boolean(solo), unit = (v) => Math.round(v * 600);
    box.classList.toggle('many', this.cells.length > 1 && !one);
    box.style.gridTemplateColumns = one ? 'minmax(0, 1fr)' : cut(places.flatMap(([x, , w]) => [x, x + w])); box.style.gridTemplateRows = one ? 'minmax(0, 1fr)' : cut(places.flatMap(([, y, , k]) => [y, y + k]));
    const xs = lines(places.flatMap(([x, , w]) => [x, x + w])), ys = lines(places.flatMap(([, y, , k]) => [y, y + k]));
    box.replaceChildren(...this.cells.map((c, i) => {
      const [x, y, w, k] = places[i], at = (l, v) => l.findIndex((q) => Math.abs(q - unit(v)) < 2) + 1;
      c.el.style.gridArea = one ? '1 / 1' : `${at(ys, y)} / ${at(xs, x)} / ${at(ys, y + k)} / ${at(xs, x + w)}`;
      c.el.hidden = one && c !== solo;
      c.setButtons(this.cells.length > 1, Boolean(this.max), this.tight && !this.max);
      return c.el;
    }));
    function lines(v) { return [...new Set(v.map(unit))].sort((a, b) => a - b).filter((q, i, l) => !i || q - l[i - 1] > 2); }
    function cut(v) { const l = lines(v); return l.slice(1).map((q, i) => `minmax(0, ${q - l[i]}fr)`).join(' '); }
  }
  setLayout(id) { this.max = null; this.state.layout = id; this.build(); this.activate(this.active, true); this.save(); mkt.want('charts', this.cells.map((c) => c.state.market)); }
  next() { this.activate(this.cells[(this.state.active + 1) % this.cells.length]); }
  maximize(c) { if (this.cells.length < 2 && !this.max) return; this.max = this.max ? null : c; this.arrange(); this.activate(c); }
  activate(c, force) {
    const i = this.cells.indexOf(c);
    if (i < 0 || (i === this.state.active && !force)) return;
    const tool = this.active?.chart.draw.tool;
    this.state.active = i;
    if (this.tight && c.el.hidden) this.arrange();
    this.cells.forEach((x, k) => { x.el.classList.toggle('on', k === i); if (k !== i && x.chart.draw.tool) x.chart.draw.setTool(null); });
    if (tool && !c.chart.draw.tool) c.chart.draw.setTool(tool);
    this.follow(); this.save(); this.emit('active');
  }
  follow() { this.stripsUi?.mark(); this.readout?.draw(); this.status(); this.console?.draw(); this.emit('active'); if (this.state.sync.market && this.console) this.spread('market'); }
  spread(what) { const s = this.active.state; for (const c of this.cells) if (c !== this.active) { if (what === 'market') c.setMarket(s.market); if (what === 'tf') c.setTf(s.tf); } }
  setTf(tf) { this.active.setTf(tf); if (this.state.sync.tf) this.spread('tf'); this.console.draw(); this.readout.draw(); }
  show(market, tf) { this.setView('charts'); const c = this.cells.find((x) => x.state.market === market) || this.active; this.activate(c, true); c.setMarket(market); if (tf) c.setTf(tf); this.console.draw(); if (innerWidth < 960) this.closePanel(); }
  syncCross(from, x) {
    if (!this.state.sync.cross) return;
    for (const c of this.cells) if (c !== from) c.chart.setGhost(x ? { time: x.time, price: c.state.market === from.state.market ? x.price : null } : null);
  }
  levels() { for (const c of this.cells) { c.chart.alerts = this.alerts.levels(c.state.market); c.chart.invalidate(); } this.stripsUi?.refresh(); }

  // ------------------------------------------------------------ tools
  pickTool(id) { this.setView('charts'); for (const c of this.cells) c.chart.draw.setTool(c === this.active ? id : null); this.console.draw(); if (id && TOOLS[id].hint) toast(touch ? TOOLS[id].hint.replace('Double-click or Enter', 'Double-tap').replace(/Click/g, 'Tap') : TOOLS[id].hint, { ms: 3500 }); }
  toolDone(cell) { if (this.console.keep && cell.chart.draw.tool && !cell.chart.draw.draft?.done) { cell.chart.draw.select(null); return; } if (cell.chart.draw.tool) { cell.chart.draw.tool = null; cell.chart.over.style.cursor = 'default'; } this.console.draw(); }
  setMagnet(on) { for (const c of this.cells) c.chart.draw.magnet = on; this.setPref('magnet', on); this.console.draw(); }
  search(mode, first) { marketSearch(this, mode, first); }
  studies() { studyPicker(this); }
  studySettings(cell, id) { studySettings(this, cell, id); }
  openCode(ref) { this.openPanel('scripts', ref); }
  chartMenu(cell, m) {
    this.activate(cell);
    const d = mkt.info(cell.state.market).digits, L = cell.chart.draw, own = m.pane.study;
    const items = [];
    if (m.drawing) { L.select(m.drawing.id); items.push({ caption: TOOLS[m.drawing.type].name }, { label: 'Duplicate', icon: 'copy', action: () => L.clone(m.drawing.id) }, { label: m.drawing.locked ? 'Unlock' : 'Lock', icon: 'lock', action: () => L.update(m.drawing.id, { locked: !m.drawing.locked }) }, { label: 'Delete', icon: 'trash', danger: true, keys: 'Del', action: () => L.remove(m.drawing.id) }, '-'); }
    if (m.alert) items.push({ label: 'Edit this alert', icon: 'bell', action: () => this.alerts.edit(m.alert.id) }, { label: 'Delete this alert', icon: 'trash', danger: true, action: () => this.alerts.remove(m.alert.id) }, '-');
    if (m.price !== null) items.push({ label: `Alert at ${fmt(m.price, d)}`, icon: 'bell', action: () => this.alerts.quick(cell.state.market, m.price) }, { label: `Line at ${fmt(m.price, d)}`, icon: 'hline', action: () => { L.items.push({ id: uid(), type: 'hline', pts: [{ t: m.time, p: m.price }], color: 'blue', width: 2, dash: false }); L.book.commit(); } }, { label: `Copy ${fmt(m.price, d)}`, icon: 'copy', action: () => navigator.clipboard.writeText(String(m.price)).then(() => toast('Price copied.', { ms: 1800 }), () => toast('Copying is not allowed here.')) });
    if (own) items.push({ label: 'Study settings', icon: 'gear', action: () => this.studySettings(cell, own.uid) }, { label: 'Remove this study', icon: 'close', danger: true, action: () => cell.removeStudy(own.uid) });
    items.push('-', { label: 'Add a study', icon: 'study', action: () => this.studies() }, { label: 'Jump to the newest bar', icon: 'latest', action: () => cell.chart.latest() }, { label: 'Fit the price scale', icon: 'refresh', disabled: !cell.chart.manual, action: () => { cell.chart.manual = null; cell.chart.invalidate(); } });
    menu({ x: m.cx, y: m.cy }, items);
  }
  async snapshot(how) {
    const c = this.active, m = find(c.state.market), d = new Date(), pic = c.chart.picture(`${m.label}, ${c.state.tf}`, `${m.name}  ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}${mkt.feed.live ? '' : mkt.from === 'sample' ? '  Made-up prices' : `  Prices saved ${stamp(mkt.feed.savedAt)}`}`), blob = await new Promise((r) => pic.toBlob(r, 'image/png'));
    try {
      if (how === 'copy') { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Image copied.', { ms: 2000 }); } else { await platform.save(`assay-${m.id.replace(/[^\w-]/g, '')}-${c.state.tf}.png`, blob); toast(platform.phone ? 'Image saved in Downloads.' : 'Image saved.', { ms: 2500 }); }
    } catch (e) { if (e.code !== 'declined') toast(how === 'copy' ? 'Copying images is not allowed here. Try saving it.' : 'Saving files is not available here.'); }
  }
  async saveCsv() { const c = this.active; try { await platform.save(`assay-${c.state.market.replace(/[^\w-]/g, '')}-${c.state.tf}.csv`, c.csv()); toast(platform.phone ? 'Numbers saved in Downloads.' : 'Numbers saved.', { ms: 2500 }); } catch (e) { if (e.code !== 'declined') toast('Saving files is not available here. The table view lets you copy them.'); } }
  dataTable() {
    const c = this.active, b = c.chart.bars, n = b.t.length, from = Math.max(0, n - 300), dg = mkt.info(c.state.market).digits, plots = c.state.studies.flatMap((s) => { const o = c.results.get(s.uid)?.out; return o && !s.hidden ? o.plots.filter((p) => p.legend && !p.offset).map((p) => [`${o.short} ${p.name === o.name || p.name === 'EMA' ? '' : p.name}`.trim(), p.values, o.pane === 'price' ? dg : o.digits ?? 2]) : []; });
    const rows = [];
    for (let i = n - 1; i >= from; i--) rows.push(h('tr', null, h('td', null, c.chart.timeText(b.t[i])), [b.o, b.h, b.l, b.c].map((s) => h('td', null, fmt(s[i], dg))), h('td', null, fmt(b.v[i], 0)), plots.map((p) => h('td', null, none(p[1][i]) ? '' : fmt(p[1][i], p[2])))));
    dialog({ title: `${find(c.state.market).label}, ${tfName(c.state.tf)} bars`, width: 900, body: [h('p', { class: 'note', style: { paddingBottom: '8px' } }, `Newest ${n - from} of ${n} bars, newest first.`), h('div', { class: 'scroll', tabIndex: 0 }, h('table', { class: 'datatable' }, h('thead', null, h('tr', null, ['Time', 'Open', 'High', 'Low', 'Close', 'Volume', ...plots.map((p) => p[0])].map((x) => h('th', null, x)))), h('tbody', null, rows)))], actions: [{ label: 'Copy as CSV', action: () => { navigator.clipboard.writeText(c.csv()).then(() => toast('Numbers copied.', { ms: 2000 }), () => toast('Copying is not allowed here.')); return false; } }, { label: 'Done', main: true }] });
  }

  // ------------------------------------------------------------ views, panels, header
  setView(v, first) {
    if (this.state.view === v && !first) return;
    this.state.view = v; const s = v === 'screener';
    $('screener').hidden = !s; for (const id of ['readout', 'plates', 'console']) $(id).hidden = s;
    this.head(); this.save();
    if (s) this.screener.open(); else mkt.want('screener', []);
  }
  openPanel(id, target) {
    this.closePanel();
    const box = $('panel'), name = { alerts: 'Alerts', scripts: 'Scripts', objects: 'On this chart' }[id], body = h('div', { class: id === 'scripts' ? '' : 'pbody', style: id === 'scripts' ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } : null });
    box.replaceChildren(h('div', { class: 'phead' }, h('h2', null, name), h('button', { type: 'button', class: 'icon', title: 'Close', 'aria-label': 'Close', onclick: () => this.closePanel() }, icon('close'))), body);
    box.classList.toggle('wide', id === 'scripts'); box.hidden = false; this.panelId = id;
    this.panelOff = id === 'alerts' ? this.alerts.panel(body) : id === 'scripts' ? scriptPanel(this, body, target) : objectsPanel(this, body);
    if (id === 'alerts') { this.alerts.unread = 0; this.count(); }
    this.head(); this.console.draw();
  }
  closePanel() { if (!this.panelId) return; this.panelOff?.(); this.panelOff = null; this.panelId = null; $('panel').hidden = true; $('panel').replaceChildren(); this.head(); this.console.draw(); }
  togglePanel(id) { if (this.panelId === id) this.closePanel(); else this.openPanel(id); }
  head() {
    $('views').replaceChildren(...[['charts', 'Charts'], ['screener', 'Screener']].map(([id, n]) => h('button', { type: 'button', class: `tab ${this.state.view === id ? 'on' : ''}`, 'aria-pressed': String(this.state.view === id), onclick: () => this.setView(id) }, n)));
    const b = (ic, t, f, on) => h('button', { type: 'button', class: `icon ${on ? 'on' : ''}`, id: `head-${ic}`, title: t, 'aria-label': t, onclick: f }, icon(ic));
    this.pill = h('button', { type: 'button', class: 'source', title: 'Price source', onclick: () => sourceDialog(this) }, h('i'), h('span'));
    $('headtools').replaceChildren(this.pill, b('bell', 'Alerts', () => this.togglePanel('alerts'), this.panelId === 'alerts'), b('code', 'Scripts', () => this.togglePanel('scripts'), this.panelId === 'scripts'), b('gear', 'Settings', () => settingsDialog(this)), b('help', 'Shortcuts', () => shortcutsDialog()));
    this.status(); this.count();
  }
  count() { const el = $('head-bell'), n = this.alerts?.unread || 0; if (!el) return; el.querySelector('.count')?.remove(); if (n) el.append(h('span', { class: 'count' }, n > 9 ? '9+' : String(n))); if (platform.desktop) platform.desktop.app.dock.setBadge(n ? String(n) : '').catch(() => {}); }
  status() {
    if (!this.pill) return;
    const f = mkt.feed, e = mkt.error, from = mkt.from, id = this.active?.state.market, lag = id ? mkt.lag(id) : null, shut = id && mkt.quotes.get(id)?.open === false, t = this.pill.lastChild;
    this.pill.className = `source ${e ? 'bad' : f.live ? 'live' : f.id === 'wait' ? '' : 'fake'} ${platform.phone && !e ? 'brief' : ''}`;
    t.replaceChildren(e ? e.message : f.live ? (platform.phone && f.short) || f.name : f.id === 'wait' ? 'Connecting' : from === 'sample' ? 'Made-up prices, not real' : `Not live. Saved ${stamp(f.savedAt)}`, !e && f.live && (lag !== null || shut) ? h('span', { class: 'dim' }, shut ? '  market closed' : lag < 60 ? '  live' : `  ${span(lag)} old`) : '');
  }

  // ------------------------------------------------------------ prices
  async connect() {
    if (platform.phone) { this.phoneStart(); return; }
    if (this.prefs.source === 'sample') this.useSource('sample'); else if (platform.proxy && this.prefs.source !== 'saved') this.useSource(this.prefs.source || 'yahoo').catch(() => {});
    platform.on('change', () => this.status());
    platform.on('desktop', () => this.desktop());
    platform.start(store);
  }
  async useSource(id) {
    const old = mkt.feed;
    if (platform.phone && id !== 'sample') {
      if (id === 'pc') mkt.setFeed(pcFeed(this.link, await this.link.hi(6))); else mkt.setFeed(yahooFeed(platform.fetcher()));
      this.setPref('source', id); this.console.draw(); this.readout.draw(); return;
    }
    if (id === 'sample' || id === 'saved') { mkt.setFeed(id === 'saved' ? savedFeed() : sampleFeed()); old.close?.(); this.setPref('source', id); this.console.draw(); return; }
    if (platform.inApp && await platform.allowed() !== 'granted') {
      const r = await platform.request(['full-access']);
      if (r?.['full-access'] !== 'granted') throw new FeedError('denied', 'Assay needs your permission to download prices. Allow full access when the app asks, or turn it on under Settings, Desktop permissions.');
    }
    if (id === 'yahoo') { const f = yahooFeed(platform.fetcher()); await f.quotes([find('GOLD')]); mkt.setFeed(f); }
    if (id === 'mt5') { old.id === 'mt5' && old.close(); const f = mt5Feed(new Bridge((cmd, args) => platform.desktop.childProcess.spawn(cmd, args)), { names: this.prefs.names, anchor: this.prefs.anchor }); await f.open(); mkt.setFeed(f); }
    if (old !== mkt.feed) old.close?.();
    this.setPref('source', id); this.console.draw(); this.readout.draw();
  }
  async desktop() {
    const d = platform.desktop, c = document.createElement('canvas'); c.width = c.height = 256;
    drawIcon(c.getContext('2d'));
    d.app.dock.setIcon(c.toDataURL('image/png')).catch(() => {});
    d.window.setOptions({ width: 1480, height: 920, minWidth: 420, minHeight: 480 }).catch(() => {});
    d.Menu.setApplicationMenu([{ role: 'editMenu' }, { label: 'Chart', submenu: [{ label: 'Find a market', accelerator: 'CmdOrCtrl+K', click: () => this.search() }, { label: 'Add a study', accelerator: 'CmdOrCtrl+I', click: () => this.studies() }, { label: 'New alert', accelerator: 'CmdOrCtrl+Shift+A', click: () => this.alerts.create() }] }]).catch(() => {});
    this.host = new PhoneHost(this);
    this.host.on('unsent', (x) => toast(`${x.title}. ntfy.sh could not be reached.`, { title: 'Not sent to your phone', ms: 15000 }));
    if (this.host.own.on && await platform.allowed() === 'granted') this.host.start().catch((e) => toast(e.message, { title: 'Your phone cannot connect' }));
    const want = this.prefs.source || 'yahoo';
    if (want === 'sample' || want === 'saved') return;
    const go = () => this.useSource(want).then(() => this.trayUpdate(true)).catch((e) => { sourceDialog(this); toast(e.message); });
    if (await platform.allowed() === 'granted') { go(); return; }
    dialog({ title: 'Turn on live prices', width: 460, body: [h('p', null, `Assay fetches prices by running a small download program on this computer, so Claude will ask you to allow full access.`), h('p', { class: 'note', style: { paddingTop: '10px' } }, 'It downloads prices, saves the files you ask for, and never places trades. Until you allow it, you see saved prices that do not move.')], actions: [{ label: 'Not now' }, { label: 'Turn on live prices', main: true, action: () => { go(); } }] });
  }
  // The tray icon keeps alerts running while the window is out of the way.
  async trayUpdate(force) {
    if (!platform.desktop || (!this.tray && !force) || (await platform.allowed('menu-bar')) !== 'granted') return;
    const t = Date.now(); if (!force && t - this.tray < 5000) return; this.tray = t;
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.scale(0.25, 0.25); drawIcon(g, true);
    const line = (id) => { const q = mkt.quotes.get(id); return q ? `${find(id).label}  ${fmt(q.price, mkt.info(id).digits)}  ${fmt(q.pct, 2)}%` : null; }, rows = this.strips.ids.slice(0, 6).map(line).filter(Boolean);
    platform.desktop.tray.set({ icon: c.toDataURL('image/png'), iconIsTemplate: platform.os === 'darwin', toolTip: rows[0]?.slice(0, 98) || 'Assay', menu: [...rows.map((label, i) => ({ label, click: () => { platform.desktop.window.show().catch(() => {}); this.show(this.strips.ids[i]); } })), { type: 'separator' }, { label: 'Show Assay', click: () => platform.desktop.window.show().catch(() => {}) }] }).catch(() => {});
  }

  // ------------------------------------------------------------ on a phone
  phoneStart() {
    const p = platform.phone;
    p.on('away', () => this.rest(true)); p.on('back', () => this.rest(false));
    p.on('beat', async () => { try { await this.alerts.beat(); } catch (e) { console.warn('Alert check:', e); } p.raw.rest(JSON.stringify(this.restNote())); });
    p.on('show', (x) => { const m = allMarkets().find((y) => y.id === x.market); if (m) this.show(m.id, x.tf ? readTf(x.tf) : null); });
    p.on('stopped', () => { this.setPref('bg', false); this.alerts.refresh(); });
    p.on('state', () => this.alerts.emit('change'));
    window.assayBack = () => this.back();
    ownLists();
    const look = () => p.raw.look(document.documentElement.dataset.mode === 'dark');
    onTheme(look); look();
    if (p.state.away) this.rest(true);
    this.joinPc();
    mkt.on('clock', () => this.mindPc());
    const want = this.prefs.source;
    if (want === 'sample') this.useSource('sample');
    else if (want === 'pc' && this.link && !mkt.quiet) this.link.hi(3).then((hi) => mkt.setFeed(pcFeed(this.link, hi)), () => mkt.setFeed(yahooFeed(platform.fetcher())));
    else mkt.setFeed(yahooFeed(platform.fetcher()));
    p.raw.ready();
  }
  // The app went to the back or came to the front. In the back only the alerts keep working.
  rest(on) {
    for (const m of [mkt, this.alerts.side]) if (m) { if (on) m.quiet = true; else m.wake(); }
    if (on) { this.save.flush(); store.push.flush(); return; }
    this.mindAt = 0; this.readout.draw(); for (const c of this.cells) c.chart.invalidate();
  }
  // What the phone's small permanent note says, and in how many seconds to look again.
  restNote() {
    const m = this.alerts.m, live = this.alerts.list.filter((a) => a.active), d = new Date(m.okAt * 1000), shut = live.length > 0 && live.every((a) => m.quotes.get(a.market)?.open === false);
    return { text: !m.okAt ? 'No connection yet' : m.error ? `No answer since ${two(d.getHours())}:${two(d.getMinutes())}` : `${shut ? 'Market closed. ' : ''}Checked at ${two(d.getHours())}:${two(d.getMinutes())}`, next: shut ? 300 : 60 };
  }
  // The phone's back button closes the top thing first. Returns whether there was one.
  back() {
    const c = this.active, L = c.chart.draw;
    if (closeTop()) return true;
    if (this.panelId) { this.closePanel(); return true; }
    if (this.state.view !== 'charts') { this.setView('charts'); return true; }
    if (L.cancel()) return true;
    if (c.replay || c.chart.pick) { c.exitReplay(); this.console.draw(); return true; }
    if (L.selected) { L.deselect(); return true; }
    if (c.chart.cross) { c.chart.clearCross(); return true; }
    if (this.max) { this.maximize(this.max); return true; }
    return false;
  }
  // After setting an alert that this phone has to watch: is it allowed to?
  awayCheck() { if (platform.phone && this.prefs.bg !== false && awayGaps().length && !this.prefs.awayAsked) { this.setPref('awayAsked', true); awayDialog(this); } }
  awayNote() { return platform.phone ? awayNote(this) : null; }
  pushNote() { return platform.phone && this.link ? pushNote(this) : null; }

  // ---------- the PC this phone is connected to ----------
  keepPc(pc) { try { localStorage.setItem('assay:pc', JSON.stringify(pc)); } catch { /* storage is off */ } }
  joinPc(pc) {
    if (pc) this.keepPc(pc); else { try { pc = JSON.parse(localStorage.getItem('assay:pc')); } catch { /* unreadable */ } }
    if (!pc) return;
    const k = this.link = new PcLink((x) => platform.phone.net(x), pc);
    k.on('alerts', (fresh) => { this.alerts.fromPc(fresh); this.levels(); this.count(); });
    k.on('reach', () => this.alerts.emit('change'));
    const met = k.on('news', () => { met(); pc.met = true; this.keepPc(pc); });
    // The first time the PC's work wins, but nothing drawn or added on the phone is lost.
    const both = (key, mine, theirs) => { const more = (mine[key] || []).filter((x) => !(theirs[key] || []).some((y) => y.id === x.id)); return more.length ? { ...theirs, [key]: [...(theirs[key] || []), ...more] } : null; };
    store.connect(k.collection, { share: SHARED, first: !pc.met, join: (id, mine, theirs) => (id.startsWith('draw-') ? both('items', mine, theirs) : id === 'markets' ? both('list', mine, theirs) : null) });
    this.mindAt = 0;
  }
  forgetPc() { store.disconnect(); this.link = null; try { localStorage.removeItem('assay:pc'); } catch { /* storage is off */ } if (this.prefs.source === 'pc') this.useSource('yahoo'); this.alerts.refresh(); this.levels(); }
  // The router may have given the PC a new address: call out, and see who knows our code.
  async seekPc(k) {
    let at = null;
    for (const x of await platform.phone.find()) {
      if (x.host === k.pc.host && x.port === k.pc.port) continue;
      // One that has this PC's name but refuses the code will do if none takes it: asked again there, it says why.
      try { await new PcLink(k.net, { ...k.pc, host: x.host, port: x.port }).hi(3); at = x; break; } catch (e) { if (e.code === 'code' && x.name === k.pc.name) at = at || x; }
    }
    if (at) { k.pc.host = at.host; k.pc.port = at.port; this.keepPc(k.pc); this.mindAt = 0; }
  }
  // Keeps up with the PC. Out of its reach the phone shows Yahoo's prices and keeps looking for it.
  async mindPc() {
    const k = this.link, t = now(), on = mkt.feed.id === 'pc';
    if (!k || this.minding || mkt.quiet || t - this.mindAt < (k.up || on ? 3 : 12)) return;
    this.minding = true; this.mindAt = t;
    try {
      await k.news(); k.missed = 0;
      if (this.link !== k || this.prefs.source !== 'pc' || (on && mkt.feed.gen === k.feed.gen)) return;
      const hi = await k.hi();
      mkt.setFeed(pcFeed(k, hi)); this.console.draw();
      if (!on) toast(`Showing ${mkt.feed.name}.`, { ms: 3500 });
    } catch (e) {
      const code = e.code === 'code';
      if (code && !k.told) { k.told = true; toast(e.message, { ms: 9000, label: 'Connect', action: () => joinDialog(this) }); }
      if (!code) { k.missed = (k.missed || 0) + 1; if (k.missed % 4 === 2) await this.seekPc(k); }
      if (mkt.feed.id !== 'pc' || (!code && now() - mkt.okAt < 9)) return;
      mkt.setFeed(yahooFeed(platform.fetcher())); this.console.draw();
      if (!code) toast(`${k.pc.name} is out of reach. Showing Yahoo prices until it is back.`, { ms: 8000 });
    } finally { this.minding = false; }
  }

  // Work saved from another window arrived.
  pulled(ids) {
    if (ids.includes('prefs')) { this.prefs = store.get('prefs', {}); applyCandles(this.prefs.candles || 'ink'); this.cells.forEach((c) => this.tune(c)); }
    if (ids.includes('markets')) for (const m of store.get('markets', { list: [] }).list) addMarket(m);
    if (ids.includes('strips')) { this.strips = store.get('strips', { ids: DEFAULT_STRIPS }); this.stripsUi.draw(); }
    if (ids.some((x) => x.startsWith('draw-'))) reloadBooks();
    if (ids.includes('layout')) { const s = this.sound(store.get('layout')); if (s) { for (const c of this.cells) c.destroy(); this.cells = []; const view = this.state.view; this.state = s; s.view = view; this.asOpened = JSON.stringify(s); this.build(); this.activate(this.active, true); } } else if (ids.some((x) => x.startsWith('script-'))) for (const c of this.cells) c.compute();
    this.alerts.refresh(); this.console.draw();
  }

  // ------------------------------------------------------------ keyboard
  keys(e) {
    if (dialogOpen() || e.defaultPrevented || e.target.closest?.('input, textarea, select, .menu')) return;
    const c = this.active, L = c.chart.draw, ctrl = e.ctrlKey || e.metaKey, k = e.key;
    if (this.state.view !== 'charts') return;
    const did = () => e.preventDefault();
    if (ctrl && !e.altKey) {
      if (k.toLowerCase() === 'z') { did(); if (e.shiftKey) L.book.redo(); else L.book.undo(); } else if (k.toLowerCase() === 'y') { did(); L.book.redo(); } else if (k.toLowerCase() === 'k') { did(); this.search(); } else if (k.toLowerCase() === 'd' && L.selected) { did(); L.clone(); }
      return;
    }
    if (e.altKey) { const code = e.code.replace('Key', ''), t = Object.entries(TOOLS).find(([, x]) => x.key === code); if (code === 'A') { did(); this.alerts.create(); } else if (t) { did(); this.pickTool(t[0]); } return; }
    const press = { Escape: () => { closeMenu(); if (!L.cancel()) { if (c.chart.pick) c.exitReplay(); else if (L.selected) L.deselect(); else if (this.max) this.maximize(this.max); } }, Delete: () => L.remove(), Backspace: () => L.remove(), Enter: () => L.endPath(), ArrowLeft: () => (c.replay && e.shiftKey ? c.step(-1) : c.chart.pan(e.shiftKey ? 300 : 60)), ArrowRight: () => (c.replay && e.shiftKey ? c.step(1) : c.chart.pan(e.shiftKey ? -300 : -60)), ArrowUp: () => c.chart.zoomAt(c.chart.plotW, 1.15), ArrowDown: () => c.chart.zoomAt(c.chart.plotW, 1 / 1.15), '+': () => c.chart.zoomAt(c.chart.plotW, 1.2), '=': () => c.chart.zoomAt(c.chart.plotW, 1.2), '-': () => c.chart.zoomAt(c.chart.plotW, 1 / 1.2), End: () => c.chart.latest(), Home: () => { c.chart.right = c.chart.plotW / c.chart.spacing; c.chart.moved(); }, '/': () => this.studies(), '?': () => shortcutsDialog() }[k];
    if (press && !(e.target.closest?.('button, [role=button]') && ['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(k))) { did(); press(); return; }
    if (/^\d$/.test(k)) { did(); this.typeTf(k); } else if (/^[a-z^]$/i.test(k)) { did(); this.search(undefined, k.toUpperCase()); }
  }
  typeTf(first) {
    const out = h('p', { class: 'note', style: { paddingTop: '8px' } }), input = h('input', { type: 'text', id: 'tf-type', autocomplete: 'off', 'aria-label': 'Timeframe', style: { minHeight: '46px', fontSize: '22px' }, oninput: () => say() });
    const say = () => { const id = readTf(input.value); out.textContent = id ? tfName(id) : 'A number, then s, m, h, D, W, M or Y'; };
    dialog({ title: 'Timeframe', width: 320, body: [input, out], actions: [{ label: 'Go', main: true, action: () => { const id = readTf(input.value); if (!id) return false; this.setTf(id); return true; } }] });
    input.value = first; input.setSelectionRange(1, 1); say();
  }
  tfMenu(at) { tfMenu(this, at); }
}

export const stamp = (t) => { if (!t) return 'earlier'; const d = new Date(t * 1000); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${two(d.getHours())}:${two(d.getMinutes())}`; };

// The app's mark: a punched plate with one candle up and one down.
function drawIcon(g, small = false) {
  const plate = (x, y, s, k) => { g.beginPath(); g.moveTo(x + k, y); g.lineTo(x + s - k, y); g.lineTo(x + s, y + k); g.lineTo(x + s, y + s - k); g.lineTo(x + s - k, y + s); g.lineTo(x + k, y + s); g.lineTo(x, y + s - k); g.lineTo(x, y + k); g.closePath(); };
  if (!small) { g.fillStyle = '#0d0f11'; plate(8, 8, 240, 56); g.fill(); }
  g.fillStyle = small ? '#000' : '#ffffff'; g.fillRect(82, 48, 12, 160); g.fillRect(62, 88, 52, 84);
  g.fillStyle = small ? '#000' : '#e8251a'; g.fillRect(162, 48, 12, 160); g.fillRect(142, 72, 52, 84);
}

window.assay = new App();
export { book, parseTf };
