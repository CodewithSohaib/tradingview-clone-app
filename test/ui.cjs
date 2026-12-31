// Drives the app in a real browser. `node server.mjs` must be running.
// node test/ui.cjs all   (or one suite: tools1, tools2, draw, charts, alerts, scripts, app, live, mt5, claude, saved, phone, touch, link, away)
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const URL0 = process.env.ASSAY_URL || 'http://localhost:4173/?plain=1', SHOTS = process.env.ASSAY_SHOTS || null;
const suites = {};

async function open(b, opt = {}) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, ...opt }), p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(`${e.message} ${(e.stack || '').split('\n').slice(1, 3).join(' ')}`));
  p.on('console', (m) => { if (m.type() === 'error') p.errors.push(m.text()); });
  if (!opt.saved) await p.addInitScript(() => { if (!localStorage.getItem('assay:v1:prefs')) localStorage.setItem('assay:v1:prefs', JSON.stringify({ at: 1, data: { source: 'sample' } })); });
  await p.goto(opt.url || URL0);
  await p.waitForFunction(() => window.assay?.cells.every((c) => c.chart.count > 0), null, { timeout: 15000 });
  await p.waitForTimeout(300);
  return p;
}
const calm = (p) => assert.deepEqual(p.errors, []);
const shot = (p, name) => (SHOTS ? p.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
// Page position of a bar and price on the active chart: i counts back from the newest bar, f is a share of the pane height.
const spot = (p, back, f) => p.evaluate(([back, f]) => { const c = assay.active.chart, r = c.over.getBoundingClientRect(); return { x: r.left + c.xOf(c.count - 1 - back), y: r.top + c.main.y + c.main.h * f }; }, [back, f]);
const drawn = (p) => p.evaluate(() => assay.active.chart.draw.items.map((d) => ({ ...d, pts: d.pts.map((q) => ({ ...q })) })));
async function drag(p, a, b, steps = 6) { await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(b.x, b.y, { steps }); await p.mouse.up(); }

// Every drawing tool once, in two halves that run side by side.
const everyTool = (half) => async (b) => {
  const p = await open(b);
  await p.evaluate(() => assay.setLayout('one'));
  const tools = await p.evaluate(async () => { const m = await import('/js/chart/draw.js'); return Object.entries(m.TOOLS).map(([k, t]) => [k, t.n === Infinity ? 4 : t.n, Boolean(t.temp), Boolean(t.free), Boolean(t.write), t.n === Infinity]); });
  let made = 0; assert.ok(tools.length >= 74); const need = tools.filter((_, i) => i % 2 === half);
  for (const [id, n, temp, free, write, open_] of need) {
    await p.evaluate((x) => assay.pickTool(x), id);
    const at = async (k) => spot(p, 60 - k * Math.min(14, 56 / n), 0.3 + (k % 2) * 0.25);
    if (free) { const a = await at(0), c = await at(2); await drag(p, a, c, 14); } else for (let k = 0; k < Math.max(1, n); k++) { const q = await at(k); await p.mouse.move(q.x, q.y); await p.mouse.click(q.x, q.y); }
    if (open_) await p.keyboard.press('Enter');
    if (write) { await p.waitForSelector('.typing'); await p.keyboard.type('Weekly level'); await p.keyboard.press('Enter'); }
    await p.waitForFunction(([n, temp]) => { const L = assay.active.chart.draw; return temp ? L.draft?.done : L.items.length === n; }, [made + 1, temp], { timeout: 3000 }).catch(() => {});
    const list = await drawn(p);
    if (temp) { assert.ok(await p.evaluate(() => assay.active.chart.draw.draft?.done), `${id} shows a reading`); await p.keyboard.press('Escape'); } else { made++; assert.equal(list.length, made, `${id} was not drawn`); assert.equal(list.at(-1).type, id); }
    assert.equal(await p.evaluate(() => assay.active.chart.draw.tool), null, `${id}: tool put down after drawing`);
  }
  // Every tool gives finite shapes, can be found under the pointer, and survives being drawn on a chart with one bar.
  const odd = await p.evaluate(async () => { const c = assay.active.chart, L = c.draw, bad = []; for (const d of L.items) { const s = L.shapes(d); if (!s.length) bad.push(`${d.type} draws nothing`); for (const x of s) { const v = x.k === 'poly' ? x.pts.flatMap((q) => [q.x, q.y]) : x.k === 'seg' ? [x.x1, x.y1, x.x2, x.y2] : x.k === 'text' ? [x.x, x.y] : [x.x0, x.wide]; if (v.some((q) => !Number.isFinite(q))) bad.push(`${d.type} ${x.k} not finite`); } const pt = s.find((x) => x.k === 'seg' && Math.hypot(x.x2 - x.x1, x.y2 - x.y1) > 1), po = s.find((x) => x.k === 'poly' && (x.stroke || x.solid) && x.pts.length > 1), t = s.find((x) => x.k === 'text' && x.big), hit = pt ? L.hits(d, (pt.x1 + pt.x2) / 2, (pt.y1 + pt.y2) / 2) : po ? L.hits(d, (po.pts[0].x + po.pts[1].x) / 2, (po.pts[0].y + po.pts[1].y) / 2) : t ? L.hits(d, t.x + 5, t.y) : false; if (!hit) bad.push(`${d.type} cannot be clicked`); } const keep = c.bars; c.bars = Object.fromEntries(Object.entries(keep).map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, 1) : v])); try { c.paint(); } catch (e) { bad.push(`one bar: ${e.message}`); } c.bars = keep; c.latest(); c.paint(); return bad; });
  assert.deepEqual(odd, []);
  await shot(p, `draw-all-${half}`);
  // Undo everything, redo everything.
  for (let i = 0; i < made; i++) await p.keyboard.press('Control+z');
  assert.equal((await drawn(p)).length, 0);
  for (let i = 0; i < made; i++) await p.keyboard.press('Control+y');
  const back = await drawn(p), words = new Set(tools.filter((t) => t[4]).map((t) => t[0])); assert.equal(back.length, made); assert.ok(back.filter((d) => words.has(d.type)).every((d) => d.text === 'Weekly level'));
  calm(p);
};
suites.tools1 = everyTool(0); suites.tools2 = everyTool(1);

suites.draw = async (b) => {
  const p = await open(b);
  await p.evaluate(() => assay.setLayout('one'));
  // Draw a line by dragging, move one end, move the whole, copy, lock, delete.
  await p.keyboard.press('Alt+t');
  await drag(p, await spot(p, 50, 0.3), await spot(p, 20, 0.6));
  let [d] = await drawn(p); assert.equal(d.type, 'trend');
  const p0 = d.pts.map((q) => q.p);
  await drag(p, await spot(p, 20, 0.6), await spot(p, 20, 0.4)); [d] = await drawn(p);
  assert.ok(Math.abs(d.pts[0].p - p0[0]) < 1e-6 && d.pts[1].p > p0[1], 'only one end moved');
  const mid = await p.evaluate(() => { const L = assay.active.chart.draw, d = L.items[0], a = L.spot(d.pts[0]), c = L.spot(d.pts[1]), r = assay.active.chart.over.getBoundingClientRect(); return { x: r.left + (a.x + c.x) / 2, y: r.top + (a.y + c.y) / 2 }; });
  const t0 = d.pts.map((q) => q.t); await drag(p, mid, { x: mid.x + 45, y: mid.y + 50 }); [d] = await drawn(p);
  assert.ok(d.pts[0].t > t0[0] && d.pts[1].t > t0[1], 'whole line moved in time');
  await p.keyboard.press('Control+d'); assert.equal((await drawn(p)).length, 2);
  await p.keyboard.press('Delete'); assert.equal((await drawn(p)).length, 1);
  await p.mouse.click(mid.x + 45, mid.y + 50); await p.click('.inspect [title=Lock]'); [d] = await drawn(p); assert.equal(d.locked, true);
  const was = JSON.stringify(d.pts); await drag(p, { x: mid.x + 45, y: mid.y + 50 }, { x: mid.x - 60, y: mid.y }); assert.equal(JSON.stringify((await drawn(p))[0].pts), was, 'locked line stays');
  // A line keeps its place in time and price on another timeframe, and after a reload.
  const keep = (await drawn(p))[0].pts[0]; await p.evaluate(() => assay.setTf('1h')); await p.waitForTimeout(700);
  const off = await p.evaluate((q) => { const c = assay.active.chart; return Math.abs(c.timeAt(c.indexOf(q.t)) - q.t); }, keep); assert.ok(off < 3600, `line start is ${off} s off on 1h`);
  await p.waitForTimeout(700); await p.reload(); await p.waitForFunction(() => window.assay?.active?.chart.count > 0); await p.waitForTimeout(300);
  assert.equal((await drawn(p)).length, 1, 'drawing survives a reload'); assert.equal(await p.evaluate(() => assay.active.state.tf), '1h');
  // Fixed range profile: right numbers, from finer bars than the chart's, and rows can be changed.
  await p.evaluate(() => { const L = assay.active.chart.draw; L.book.items = []; L.book.commit(); assay.setTf('15m'); }); await p.waitForTimeout(600); await p.keyboard.press('Alt+p'); for (const k of [70, 30]) { const q = await spot(p, k, 0.5); await p.mouse.move(q.x, q.y); await p.mouse.click(q.x, q.y); }
  await p.waitForFunction(() => assay.active.fines.get('1m')?.state === 'ready', null, { timeout: 6000 }); await p.waitForTimeout(200);
  const vp = await p.evaluate(async () => { const c = assay.active.chart, d = c.draw.items[0], f = c.profileOf(Math.min(...d.pts.map((q) => q.t)), Math.max(...d.pts.map((q) => q.t)), 60, 0.7), fine = c.fine(d.pts[0].t), t0 = Math.min(...d.pts.map((q) => q.t)), t1 = Math.max(...d.pts.map((q) => q.t)) + 900; let v = 0, hi = -1e9, lo = 1e9; fine.t.forEach((t, i) => { if (t >= t0 && t < t1) { v += fine.v[i]; hi = Math.max(hi, fine.h[i]); lo = Math.min(lo, fine.l[i]); } }); return [f.total, v, f.hi, hi, f.lo, lo, f.pocPrice > f.areaLow && f.pocPrice < f.areaHigh]; });
  assert.ok(Math.abs(vp[0] - vp[1]) < 1e-6 * vp[1] && vp[2] === vp[3] && vp[4] === vp[5] && vp[6], JSON.stringify(vp)); await p.selectOption('.inspect [title=Rows]', '160'); assert.equal((await drawn(p))[0].rows, 160); await shot(p, 'range-profile');
  // Long position keeps its reward ratio readable and its sides honest.
  await p.keyboard.press('Alt+l'); const e = await spot(p, 40, 0.5); await p.mouse.click(e.x, e.y); d = (await drawn(p)).at(-1);
  assert.ok(d.stop < d.pts[0].p && d.target > d.pts[0].p); assert.ok(Math.abs((d.target - d.pts[0].p) / (d.pts[0].p - d.stop) - 2) < 0.05, 'starts at 2 to 1');
  calm(p);
};

suites.charts = async (b) => {
  const p = await open(b);
  const view = () => p.evaluate(() => { const c = assay.active.chart; return { right: c.right, spacing: c.spacing, n: c.count, manual: c.manual, atLatest: c.atLatest }; });
  await p.evaluate(() => assay.setLayout('one')); await p.waitForTimeout(200);
  // Pan, zoom, scale drag, resets.
  const a = await view(); await drag(p, await spot(p, 60, 0.75), await spot(p, 30, 0.75)); let v = await view(); assert.ok(v.right < a.right - 20, 'dragging right shows older bars');
  await p.waitForSelector('.jump'); await p.click('.jump'); v = await view(); assert.ok(v.atLatest); assert.equal(await p.$('.jump'), null);
  const q = await spot(p, 40, 0.5), before = await p.evaluate((x) => { const c = assay.active.chart; return c.iOf(x - c.over.getBoundingClientRect().left); }, q.x);
  await p.mouse.move(q.x, q.y); await p.mouse.wheel(0, -400); await p.waitForTimeout(100); const after = await p.evaluate((x) => { const c = assay.active.chart; return c.iOf(x - c.over.getBoundingClientRect().left); }, q.x);
  assert.ok((await view()).spacing > a.spacing * 1.3, 'wheel zooms'); assert.ok(Math.abs(before - after) < 0.01, 'zoom holds the bar under the pointer');
  const ax = await p.evaluate(() => { const c = assay.active.chart, r = c.over.getBoundingClientRect(); return { x: r.left + c.plotW + 20, y: r.top + 200 }; });
  await drag(p, ax, { x: ax.x, y: ax.y + 80 }); assert.ok((await view()).manual, 'price scale is set by hand'); await p.mouse.dblclick(ax.x, ax.y); assert.equal((await view()).manual, null);
  // Older bars load when scrolling far back, and the view does not jump.
  const n0 = (await view()).n; await p.evaluate(() => { const c = assay.active.chart; c.right = 60; c.moved(); }); await p.waitForFunction((n) => assay.active.chart.count > n, n0, { timeout: 5000 });
  const j = await p.evaluate(() => { const c = assay.active.chart; return c.right; }); assert.ok(j > 1000, `view moved along with the added bars (${j})`);
  // When a bar closes and a new one starts, a chart at the newest bar scrolls along and one looking back stays put.
  const follow = await p.evaluate(async () => { const c = assay.active, k = c.chart, b = c.full, add = () => { const n = b.t.length - 1; for (const x of ['o', 'h', 'l', 'c', 'v']) b[x].push(b[x][n]); b.t.push(b.t[n] + 900); c.feed({ type: 'update', bars: b, added: 1 }); }; k.latest(); const a = k.right; add(); const r1 = k.right - a; k.right = 500; add(); const r2 = k.right - 500; for (let i = 0; i < 2; i++) for (const x of ['t', 'o', 'h', 'l', 'c', 'v']) b[x].pop(); c.feed({ type: 'update', bars: b, added: 0 }); k.latest(); return [r1, r2]; }); assert.deepEqual(follow, [1, 0]);
  // Every timeframe and every chart type and scale draws without an error.
  await p.evaluate(() => { while (assay.active.state.studies.length) assay.active.removeStudy(assay.active.state.studies[0].uid); for (const r of ['volume', 'ribbon', 'rsi']) assay.active.addStudy(r); });
  for (const tf of ['1s', '5s', '10s', '15s', '30s', '45s', '1m', '2m', '3m', '5m', '10m', '15m', '30m', '45m', '1h', '2h', '3h', '4h', '6h', '8h', '12h', '1D', '2D', '3D', '1W', '2W', '1M', '3M', '6M', '1Y', '90m', '7m']) {
    await p.evaluate((t) => assay.setTf(t), tf); await p.waitForFunction((t) => assay.active.state.tf === t && assay.active.chart.count > 0 && assay.active.chart.tf === t, tf, { timeout: 8000 });
    await p.waitForTimeout(40); if (['10s', '1Y', '1W'].includes(tf)) await shot(p, `tf-${tf}`);
  }
  await p.evaluate(() => assay.setTf('15m')); await p.waitForTimeout(300);
  for (const t of ['hollow', 'bars', 'heikin', 'line', 'area', 'baseline', 'candles']) { await p.evaluate((x) => assay.active.setType(x), t); await p.waitForTimeout(60); if (t !== 'candles') await shot(p, `type-${t}`); }
  for (const s of ['log', 'pct', 'lin']) { await p.evaluate((x) => assay.active.setScale(x), s); await p.waitForTimeout(80); const ticks = await p.evaluate(() => assay.active.chart.main.ticks.length); assert.ok(ticks > 3 && ticks < 40, `${s} has ${ticks} price labels`); }
  // Typing changes the timeframe and the market.
  await p.mouse.move(q.x, q.y); await p.keyboard.type('90'); await p.keyboard.press('Enter'); await p.waitForTimeout(500); assert.equal(await p.evaluate(() => assay.active.state.tf), '90m');
  await p.keyboard.type('eurusd'); await p.waitForTimeout(250); await p.keyboard.press('Enter'); await p.waitForTimeout(500); assert.equal(await p.evaluate(() => assay.active.state.market), 'EURUSD');
  // Every study runs in the page on a market with volume and on one without.
  for (const m of ['GOLD', 'EURUSD']) {
    await p.evaluate((x) => { assay.active.setMarket(x); assay.setTf('15m'); }, m); await p.waitForTimeout(500);
    await p.evaluate(() => { assay.active.chart.latest(); }); const bad = await p.evaluate(async () => { const { STUDIES } = await import('/js/studies.js'), c = assay.active, out = []; for (const id of Object.keys(STUDIES)) { const s = c.addStudy(id); c.chart.paint(); if (c.results.get(s.uid).error) out.push(`${id}: ${c.results.get(s.uid).error.message}`); if (id === 'ichimoku') await new Promise((r) => requestAnimationFrame(r)); c.removeStudy(s.uid); } return out; });
    assert.deepEqual(bad, []);
  }
  // Layouts: every one fits, and going back finds the same charts.
  const ids = await p.evaluate(() => assay.state.cells.map((c) => c.id));
  for (const l of ['two', 'stack', 'lead', 'three', 'four', 'lead3', 'six', 'one', 'lead']) { await p.evaluate((x) => assay.setLayout(x), l); await p.waitForTimeout(350); const s = await p.evaluate(() => assay.cells.map((c) => [c.el.hidden, c.chart.W, c.chart.H])); assert.ok(s.every(([h, w, k]) => h || (w > 200 && k > 90)), `${l} ${JSON.stringify(s)}`); await shot(p, `layout-${l}`); }
  assert.deepEqual((await p.evaluate(() => assay.state.cells.map((c) => c.id))).slice(0, 3), ids.slice(0, 3));
  // Crosshair follows on the other charts; compare and replay work.
  const g = await spot(p, 20, 0.5); await p.mouse.move(g.x, g.y); await p.waitForTimeout(100); assert.ok(await p.evaluate(() => assay.cells[1].chart.ghost), 'crosshair shows on the second chart');
  await p.evaluate(() => { assay.activate(assay.cells[0], true); assay.active.setCompare('SILVER'); }); await p.waitForTimeout(700); assert.ok(await p.evaluate(() => assay.active.chart.percent && assay.active.chart.compare[0].aligned.some((x) => x === x)), 'comparison drawn in percent'); await shot(p, 'compare'); await p.evaluate(() => assay.active.setCompare('SILVER'));
  await p.evaluate(() => assay.active.startReplay(assay.active.full.t.length - 200)); const r0 = await p.evaluate(() => assay.active.chart.count); await p.click('.replaybar [title="Forward one bar"]'); await p.click('.replaybar [title="Forward one bar"]'); assert.equal(await p.evaluate(() => assay.active.chart.count), r0 + 2); await p.click('.replaybar [title=Play]'); await p.waitForTimeout(2300); assert.ok(await p.evaluate(() => assay.active.chart.count) >= r0 + 3, 'replay plays'); await shot(p, 'replay'); await p.click('.replaybar [title="Leave replay"]'); assert.ok(await p.evaluate(() => assay.active.chart.count) > r0 + 100);
  calm(p);
};

suites.alerts = async (b) => {
  const p = await open(b);
  const price = () => p.evaluate(() => assay.active.price().price);
  // From the chart's own menu.
  const m = await spot(p, 25, 0.25); await p.mouse.click(m.x, m.y, { button: 'right' }); await p.click('.menu >> text=/^Alert at/'); await p.waitForTimeout(200);
  let list = await p.evaluate(() => assay.alerts.list); assert.equal(list.length, 1); assert.equal(list[0].kind, 'price'); assert.equal(await p.evaluate(() => assay.active.chart.alerts.length), 1);
  // Drag the alert line to a new price.
  const y = await p.evaluate(() => { const c = assay.active.chart, r = c.over.getBoundingClientRect(); return { x: r.left + 240, y: r.top + c.yOf(c.alerts[0].price) }; }); const l0 = list[0].price; await drag(p, y, { x: y.x, y: y.y + 60 }); await p.waitForTimeout(100); list = await p.evaluate(() => assay.alerts.list); assert.ok(list[0].price < l0, 'alert follows the drag');
  await shot(p, 'alert-line');
  // Fires once when price passes through it, in the right direction, and logs it.
  const fire = (from, to, level, op = 'cross', repeat = 'once') => p.evaluate(async ([from, to, level, op, repeat]) => { const { mkt } = await import('/js/market.js'); const a = { id: 'x' + Math.random().toString(36).slice(2), market: 'COPPER', kind: 'price', op, price: level, repeat, note: '', active: true, created: Date.now() / 1000, seen: Date.now() / 1000, side: Math.sign(from - level) }; assay.alerts.save(a); const n = assay.alerts.log.length, q = (x) => mkt.emit('quote', { id: 'COPPER', price: x, high: Math.max(from, x), low: Math.min(from, x), time: Date.now() / 1000 }); q(from); q(to); const hits = assay.alerts.log.length - n; q(from); q(to); const again = assay.alerts.log.length - n; const on = assay.alerts.get(a.id).active; assay.alerts.remove(a.id); return [hits, again, on]; }, [from, to, level, op, repeat]);
  assert.deepEqual(await fire(5, 5.2, 5.1), [1, 1, false]); assert.deepEqual(await fire(5.2, 5, 5.1), [1, 1, false]); assert.deepEqual(await fire(5, 5.2, 5.1, 'down'), [0, 1, false]); assert.deepEqual(await fire(5, 5.2, 5.1, 'up'), [1, 1, false]); assert.deepEqual(await fire(5, 5.05, 5.1), [0, 0, true]); assert.deepEqual(await fire(5, 5.2, 5.1, 'cross', 'every'), [1, 3, true]);
  // A spike between two looks is still caught through the day's high.
  assert.equal(await p.evaluate(async () => { const { mkt } = await import('/js/market.js'); const a = { id: 'spike', market: 'COPPER', kind: 'price', op: 'cross', price: 5.1, repeat: 'once', active: true, created: 1, seen: Date.now() / 1000, side: -1 }; assay.alerts.save(a); const n = assay.alerts.log.length; mkt.emit('quote', { id: 'COPPER', price: 5, high: 5.02, low: 4.9 }); mkt.emit('quote', { id: 'COPPER', price: 5.01, high: 5.15, low: 4.9 }); const r = assay.alerts.log.length - n; assay.alerts.remove('spike'); return r; }), 1);
  assert.ok(await p.$('.toast.alert'), 'a message is on screen'); await shot(p, 'alert-fired');
  // A study alert, made through the dialog.
  await p.keyboard.press('Alt+a'); await p.selectOption('#alert-kind', 'study'); await p.waitForTimeout(400); await p.selectOption('#alert-study', 'orderblocks'); await p.waitForTimeout(400);
  const ev = await p.$$eval('#alert-event option', (o) => o.map((x) => x.textContent)); assert.ok(ev.includes('Price returned to a bullish order block'), ev.join()); await p.selectOption('#alert-event', 'Price returned to a bullish order block'); await shot(p, 'alert-study'); await p.click('text=Set alert'); await p.waitForTimeout(200);
  list = await p.evaluate(() => assay.alerts.list); const st = list.find((a) => a.kind === 'study'); assert.equal(st.event, 'Price returned to a bullish order block'); assert.equal(st.study.ref, 'orderblocks');
  // A study alert goes off when its event is on the last finished bar, and only once per bar.
  const got = await p.evaluate(async () => { const { runtime } = {}; const { compute } = await import('/js/study-host.js'); const { pack } = await import('/js/bars.js'); const { mkt } = await import('/js/market.js'); const bars = await mkt.bars('GOLD', '15m'), info = mkt.info('GOLD'); const cut = (n) => Object.fromEntries(['t', 'o', 'h', 'l', 'c', 'v'].map((k) => [k, bars[k].slice(0, n)])); const out = compute('ribbon', pack(bars, info.roll, 900), {}, { tf: 900, market: info }), e = out.alerts.find((x) => x.name === 'EMA 1 crossed above EMA 2').values; const at = e.lastIndexOf(1); const a = { id: 'sty', market: 'GOLD', kind: 'study', tf: '15m', study: { ref: 'ribbon', values: {} }, event: 'EMA 1 crossed above EMA 2', repeat: 'every', active: true, created: 1, seen: bars.t[at] - 1 }; localStorage.removeItem('assay:v1:alert-sty'); assay.alerts.run.set('sty', { need: 'GOLD|15m' }); const store = (await import('/js/store.js')).store; store.set('alert-sty', a); const n = assay.alerts.log.length; await assay.alerts.onBars('sty', cut(at + 1)); const early = assay.alerts.log.length - n; await assay.alerts.onBars('sty', cut(at + 2)); const hit = assay.alerts.log.length - n; await assay.alerts.onBars('sty', cut(at + 2)); const twice = assay.alerts.log.length - n; assay.alerts.remove('sty'); return [early, hit, twice]; });
  assert.deepEqual(got, [0, 1, 1], 'waits for the bar to close, fires once');
  // An alert on a trendline.
  await p.keyboard.press('Alt+h'); const h = await spot(p, 30, 0.6); await p.mouse.click(h.x, h.y); await p.click('.inspect [title^="Alert when"]'); await p.click('text=Set alert'); await p.waitForTimeout(150); list = await p.evaluate(() => assay.alerts.list); assert.equal(list.filter((a) => a.kind === 'line').length, 1);
  await p.click('#head-bell'); await p.waitForTimeout(300); await shot(p, 'alert-panel'); const items = await p.$$eval('#panel .item b', (x) => x.map((y) => y.textContent)); assert.ok(items.length >= 3 && items.some((x) => /touches a line/.test(x)), items.join(' | '));
  await p.evaluate(() => { const L = assay.active.chart.draw; L.remove(L.items[0].id); }); await p.waitForTimeout(1500); assert.match(await p.evaluate(() => assay.alerts.detail(assay.alerts.list.find((a) => a.kind === 'line'))), /deleted/);
  assert.ok(await price()); calm(p);
};

suites.scripts = async (b) => {
  const p = await open(b);
  await p.click('#head-code'); await p.waitForSelector('#script-code'); await p.waitForTimeout(900);
  assert.match(await p.textContent('.outcome'), /Runs\. My EMA cross: 2 lines, marks, 2 alert events/);
  const put = async (code) => { await p.click('#script-code'); await p.keyboard.press('Control+a'); await p.evaluate((c) => document.execCommand('insertText', false, c), code); await p.waitForTimeout(700); return p.textContent('.outcome'); };
  assert.match(await put('title("X");\nconst a = ema(close, 9;\nplot("A", a);'), /^Line 2: /, 'syntax error names its line');
  assert.match(await put('title("X");\nconst a = ema(close, 9);\n\nplot("A", nothere);'), /^Line 4: nothere is not defined/);
  assert.match(await put('title("X");\nplot("A", "close");'), /^Line 2: plot "A" needs a series/);
  await p.click('#script-code'); await p.keyboard.press('Control+a'); await p.evaluate(() => document.execCommand('insertText', false, 'title("Loop");\nwhile (true) {}')); await p.waitForFunction(() => /never ends/.test(document.querySelector('.outcome').textContent), null, { timeout: 9000 });
  assert.match(await put('title("X");\nplot("A", close);\ntry { document.title = "x"; } catch (e) { note("no page: " + e.name); }\nnote("network: " + [typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof importScripts, typeof Object.getPrototypeOf(self).fetch].join());'), /no page: ReferenceError/, 'a script cannot reach the page');
  assert.equal(await p.evaluate(async () => (await (await import('/js/study-host.js')).tryCode('title("n"); note([typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof importScripts, typeof self.constructor.prototype.fetch].join())')).notes[0]), 'undefined,undefined,undefined,undefined,undefined', 'a script has no way onto the network');
  assert.match(await put('title("Up closes", { pane: "price" });\nconst n = input("Bars in a row", 3, { min: 1, max: 10 });\nconst up = test(i => { if (i < n) return false; for (let k = 0; k < n; k++) if (close[i - k] <= open[i - k]) return false; return true; });\nmark(up, { at: "below", shape: "up", color: "bull", text: "Run" });\nplot("Slow", higher("1h", b => ema(b.close, 10)), { color: "gold" });\nalertWhen("Run of up closes", up);'), /Runs\. Up closes: 1 line, marks, 1 alert event/);
  await p.click('text=Run on chart'); await p.waitForTimeout(300); if (await p.$('#ask-text')) { await p.fill('#ask-text', 'Up closes'); await p.click('.dialog footer .main'); } await p.waitForTimeout(900);
  const res = await p.evaluate(() => { const c = assay.active, s = c.state.studies.find((x) => x.ref.startsWith('script:')), r = c.results.get(s.uid); return { err: r?.error?.message, marks: r?.out?.marks.length, plots: r?.out?.plots.length }; }); assert.equal(res.err, undefined); assert.ok(res.marks > 5); assert.equal(res.plots, 1); await shot(p, 'script-on-chart');
  // Its settings work like a built-in study's, and its events can raise alerts.
  await p.evaluate(() => { const c = assay.active, s = c.state.studies.find((x) => x.ref.startsWith('script:')); assay.studySettings(c, s.uid); }); await p.fill('#in-bars_in_a_row', '1'); await p.waitForTimeout(500); const more = await p.evaluate(() => { const c = assay.active, s = c.state.studies.find((x) => x.ref.startsWith('script:')); return c.results.get(s.uid).out.marks.length; }); assert.ok(more > res.marks * 2, `${res.marks} -> ${more}`); await p.click('.dialog footer .main');
  // Any built-in study opens as an editable copy that gives the same answer.
  const same = await p.evaluate(async () => { const { sourceOf, STUDIES } = await import('/js/studies.js'), { runCode, compute } = await import('/js/study-host.js'), c = assay.active, env = { tf: 900, market: { kind: 'metal', digits: 1, open: ['08:20', 'America/New_York'] } }, bad = []; for (const id of Object.keys(STUDIES)) { const a = compute(id, c.data, {}, env); let x; try { x = await runCode('t-' + id, sourceOf(id), c.data, {}, env); } catch (e) { bad.push(`${id}: line ${e.line} ${e.message}`); continue; } const j = (o) => JSON.stringify({ ...o, plots: o.plots.map((q) => [q.key, [...q.values.slice(-50)].map((v) => (v === v ? +v.toPrecision(9) : null))]), fills: o.fills.length }); if (j(a) !== j(x)) bad.push(`${id}: different result`); } return bad; });
  assert.deepEqual(same, []);
  await p.evaluate(() => assay.openCode('fvg')); await p.waitForTimeout(700); assert.match(await p.inputValue('#script-code'), /Fair value gaps/); assert.match(await p.textContent('.outcome'), /^Runs/); await shot(p, 'script-fvg');
  calm(p);
};

suites.app = async (b) => {
  const p = await open(b);
  // Screener: loads, filters, opens a chart.
  await p.click('#views >> text=Screener'); await p.waitForFunction(() => assay.screener.at > 0, null, { timeout: 20000 }); assert.equal(await p.$$eval('.stable tbody tr', (r) => r.length), 48);
  await p.click('.sbar >> text=Filter'); await p.click('.menu >> text=Strong uptrend'); await p.waitForTimeout(200); const kept = await p.evaluate(() => [...document.querySelectorAll('.stable tbody tr')].map((r) => assay.screener.rows.get(r.dataset.id)).every((r) => r.trend === 1 && r.adx > 25)); assert.ok(kept); assert.equal(await p.$$eval('.chip', (c) => c.length), 2); await shot(p, 'screener-filter');
  await p.click('.stable th >> text=RSI'); const sorted = await p.evaluate(() => [...document.querySelectorAll('.stable tbody tr')].map((r) => assay.screener.rows.get(r.dataset.id).rsi)); assert.deepEqual(sorted, [...sorted].sort((a, c) => c - a));
  for (const x of await p.$$('.chip button[aria-label^=Remove]')) { await (await p.$('.chip button[aria-label^=Remove]')).click(); } await p.click('.stable tbody tr:nth-child(3)'); await p.waitForTimeout(500); assert.equal(await p.evaluate(() => assay.state.view), 'charts'); assert.equal(await p.evaluate(() => assay.active.state.tf), '1h');
  // Strips: add, reorder, remove; survives a reload.
  await p.click('#strips [title="Add a market"]'); await p.fill('#market-find', 'chfjpy'); await p.waitForTimeout(200); await p.keyboard.press('Enter'); await p.keyboard.press('Escape'); assert.ok((await p.evaluate(() => assay.strips.ids)).includes('CHFJPY'));
  await p.evaluate(() => { assay.stripsUi.reorder('CHFJPY', 0); assay.stripsUi.remove('DXY'); }); await p.waitForTimeout(300);
  // Settings change the look and the clock.
  await p.click('#head-gear'); await p.selectOption('#pref-look', 'dark'); assert.equal(await p.evaluate(() => document.documentElement.dataset.mode), 'dark'); await p.selectOption('#pref-candles', 'classic'); assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--up').trim()), '#2fbf71'); await p.selectOption('#pref-tz', 'America/New_York'); await p.keyboard.press('Escape'); await p.waitForTimeout(700); await shot(p, 'dark-green');
  const ny = await p.evaluate(() => { const c = assay.active.chart; return c.timeText(Date.UTC(2026, 0, 5, 14, 30) / 1000); }); assert.match(ny, /09:30$/);
  await p.reload(); await p.waitForFunction(() => window.assay?.active?.chart.count > 0); const s = await p.evaluate(() => [assay.strips.ids[0], assay.strips.ids.includes('DXY'), document.documentElement.dataset.mode, assay.prefs.tz]); assert.deepEqual(s, ['CHFJPY', false, 'dark', 'America/New_York']);
  // Backup and restore round trip.
  const n = await p.evaluate(async () => { const { store } = await import('/js/store.js'), text = store.dump(); store.set('strips', { ids: ['GOLD'] }); store.restore(text); return store.get('strips').ids.length; }); assert.ok(n > 5);
  // Every dialog, menu and panel opens and closes.
  await p.click('.source'); await p.waitForSelector('.srcs'); await shot(p, 'source'); await p.keyboard.press('Escape'); await p.click('#head-help'); await p.keyboard.press('Escape'); await p.click('#console [title="Drawings and studies on this chart"]'); await p.waitForTimeout(200); await shot(p, 'objects'); await p.click('#panel [title=Close]');
  await p.click('#console [title="Every timeframe"]'); await p.waitForTimeout(150); await shot(p, 'timeframes'); await p.fill('#tf-own', '13m'); await p.keyboard.press('Enter'); await p.waitForTimeout(400); assert.equal(await p.evaluate(() => assay.active.state.tf), '13m');
  await p.click('#console [title="Picture of this chart"]'); await p.click('text=Show the numbers as a table'); await p.waitForSelector('.datatable'); assert.ok((await p.$$('.datatable tr')).length > 200); await shot(p, 'table'); await p.keyboard.press('Escape');
  assert.equal(await p.$('.veil'), null);
  calm(p);
  // Small windows: nothing sticks out sideways.
  for (const [w, k, name] of [[720, 900, 'pane'], [400, 800, 'phone'], [1100, 700, 'laptop']]) { const q = await open(b, { saved: true, viewport: { width: w, height: k }, hasTouch: name === 'phone', isMobile: name === 'phone' }); const wide = await q.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(wide[0] <= wide[1], `${name} is ${wide[0]} wide in ${wide[1]}`); assert.ok(await q.evaluate(() => { const c = assay.active.chart; return c.W > 200 && c.H > 200; }), name); await shot(q, `size-${name}`); await q.evaluate(() => assay.setView('screener')); await q.waitForTimeout(200); await shot(q, `size-${name}-screener`); const w2 = await q.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.ok(w2 <= 0, `${name} screener`); calm(q); await q.close(); }
};

// ---------- the desktop app, stood in for ----------
const path = require('node:path');
async function desktop(b, { os = 'win32', grant = 'prompt', py = true, db = {} } = {}) {
  const { server, state } = await import('./fake/yahoo.mjs'), own = !server.listening; if (own) await new Promise((r) => server.listen(0, '127.0.0.1', r)); const at = `http://127.0.0.1:${server.address().port}`;
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }), p = await ctx.newPage(), procs = new Map(), calls = []; ctx.setDefaultTimeout(12000); let over = false;
  p.errors = []; p.on('pageerror', (e) => p.errors.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') p.errors.push(m.text()); });
  await p.exposeFunction('__spawn', (id, cmd, args) => {
    if (over) return;
    calls.push([cmd, args]);
    const real = cmd === 'curl.exe' ? 'curl' : cmd === 'python' && py ? process.env.ASSAY_PY || 'python3' : cmd === 'curl' ? 'curl' : 'missing-program', list = args.map((x) => x.replace('https://query1.finance.yahoo.com', at).replace(/^https:\/\/ntfy\.sh\/$/, `${at}/ntfy`));
    const c = spawn(real, list, { env: { ...process.env, PYTHONPATH: path.join(__dirname, 'fake') } }), tell = (...x) => p.evaluate((y) => window.__proc(...y), [id, ...x]).catch(() => {});
    procs.set(id, c); c.stdout.setEncoding('utf8'); c.stdout.on('data', (d) => tell('out', d)); c.stderr.on('data', (d) => tell('err', String(d))); c.on('error', (e) => tell('error', `ENOENT: ${e.message}`)); c.on('close', (k) => tell('close', k));
  });
  await p.exposeFunction('__write', (id, t) => { procs.get(id)?.stdin.write(t); }); await p.exposeFunction('__kill', (id) => { procs.get(id)?.kill(); });
  await p.addInitScript(({ os, grant, db }) => {
    const live = new Map(), perm = { 'full-access': grant, notifications: grant, 'menu-bar': grant, overlay: 'unavailable', shortcuts: 'unavailable' }; let n = 0;
    window.__seen = { notes: [], icon: null, tray: null, badge: null, saved: [], asked: 0, writes: 0 }; window.__perm = perm;
    window.__proc = (id, kind, x) => { const l = live.get(id); if (!l) return; for (const f of l[kind] || []) f(kind === 'error' ? new Error(x) : x); };
    const docs = new Map(Object.entries(JSON.parse(sessionStorage.getItem('fakedb') || 'null') || db)), subs = new Set(), snap = (cached) => ({ metadata: { fromCache: cached, hasPendingWrites: false }, docs: [...docs].map(([id, d]) => ({ id, exists: true, data: () => d })), docChanges: () => [] }), tell = () => { sessionStorage.setItem('fakedb', JSON.stringify(Object.fromEntries(docs))); for (const f of subs) f(snap(false)); };
    window.__docs = docs;
    const caps = {
      desktop: {
        install: { state: async () => 'installed' }, permissions: { state: async (k) => (k ? perm[k] : { ...perm }), request: async (names) => { window.__seen.asked++; for (const k of names) if (perm[k] === 'prompt') perm[k] = window.__answer || 'granted'; return { ...perm }; }, manage: async () => {} },
        window: { setOptions: async (o) => ({ applied: 'now', reloading: false, options: o }), show: async () => {} }, Menu: { setApplicationMenu: async () => {} }, os: { platform: async () => os },
        app: { dock: { setIcon: async (x) => { window.__seen.icon = x; return { written: true }; }, setBadge: async (x) => { window.__seen.badge = x; return true; } } }, notification: { show: async (x) => { window.__seen.notes.push(x.body); } }, tray: { set: async (x) => { window.__seen.tray = x; return true; } }, fs: {}, shell: {},
        childProcess: { exec: async () => ({ stdout: '', stderr: '', code: 0 }), spawn: (cmd, args) => { const id = ++n, l = { out: [], err: [], error: [], close: [] }; live.set(id, l); if (perm['full-access'] !== 'granted') setTimeout(() => l.error.forEach((f) => f(new Error('EPERM: not allowed'))), 0); else window.__spawn(id, cmd, args); return { pid: Promise.resolve(id), stdout: { on: (_, f) => l.out.push(f) }, stderr: { on: (_, f) => l.err.push(f) }, stdin: { write: (t) => window.__write(id, t), end: async () => {} }, on: (k, f) => (l[k] || (l[k] = [])).push(f), kill: async () => window.__kill(id) }; } },
      },
      db: { collection: () => ({ onSnapshot: (f) => { subs.add(f); setTimeout(() => f(snap(true)), 5); setTimeout(() => f(snap(false)), 60); return () => subs.delete(f); }, doc: (id) => ({ set: async (d) => { window.__seen.writes++; docs.set(id, structuredClone(d)); tell(); }, delete: async () => { docs.delete(id); tell(); } }) }) },
      user: { id: async () => 'u_test' }, downloads: { save: async (x) => { window.__seen.saved.push(x.filename); return { status: 'saved' }; } },
      sample: Object.assign(async (text, o) => { window.__asked = text; const code = 'title("Three red bars", { pane: "price" });\nconst n = input("Bars", 3, { min: 1, max: 9 });\nconst f = test(i => { for (let k = 0; k < n; k++) if (!(close[i - k] < open[i - k])) return false; return true; });\nmark(f, { at: "above", shape: "down", color: "bear" });\nalertWhen("Three red bars", f);'; o.onText({ text: code.slice(0, 40), delta: '' }); return { text: '```js\n' + code + '\n```', truncated: false }; }, {}),
    };
    window.claude = { use: async (k) => caps[k] ?? null };
  }, { os, grant, db });
  await p.goto(URL0); p.state = state; p.calls = calls; p.stop = async () => { over = true; await ctx.close(); for (const c of procs.values()) c.kill(); if (!own) return; server.closeAllConnections(); await new Promise((r) => server.close(r)); };
  return p;
}
suites.saved = async (b) => {
  // What the web preview shows: real saved prices, plainly marked, that never move.
  const p = await open(b, { saved: true }); assert.equal(await source(p), 'saved'); await p.waitForSelector('.source.fake'); assert.match(await p.textContent('.source'), /^Not live\. Saved \d+ \w{3}, \d\d:\d\d/); assert.match(await p.textContent('.clock'), /Not live.*Real price, saved/);
  const fs = require('node:fs'), want = Object.fromEntries(fs.readFileSync(`${__dirname}/../data/index.csv`, 'utf8').trim().split('\n').slice(1).map((l) => l.split(',')).map((r) => [r[0], +r[1]]));
  const got = await p.evaluate(async () => { const { mkt } = await import('/js/market.js'); return Object.fromEntries([...mkt.quotes].map(([k, q]) => [k, q.price])); }); assert.ok(Object.keys(got).length >= 13); for (const [k, v] of Object.entries(got)) assert.equal(v, want[k], k);
  assert.equal(await p.evaluate(() => assay.active.chart.bars.c.at(-1)), +fs.readFileSync(`${__dirname}/../data/GOLD.csv`, 'utf8').split('\n').filter((l) => l.startsWith('15m,')).at(-1).split(',')[5]); await shot(p, 'saved');
  for (const tf of ['5m', '30m', '4h', '1D', '1W', '1Y']) { await p.evaluate((t) => assay.setTf(t), tf); await p.waitForFunction((t) => assay.active.chart.tf === t && assay.active.chart.count > 10, tf, { timeout: 8000 }); } await shot(p, 'saved-1Y');
  await p.evaluate(() => assay.setTf('5s')); await p.waitForSelector('.wait >> text=need MetaTrader 5'); await p.evaluate(() => { assay.setTf('15m'); assay.setView('screener'); }); await p.waitForFunction(() => assay.screener.at > 0, null, { timeout: 25000 }); assert.equal(await p.$$eval('.stable tbody tr', (r) => r.length), 48); await shot(p, 'saved-screener'); calm(p);
};
const source = (p) => p.evaluate(async () => (await import('/js/market.js')).mkt.feed.id);

suites.live = async (b) => {
  const p = await desktop(b);
  try {
    // First start: asks before it does anything, then shows Yahoo's numbers.
    await p.waitForSelector('text=Turn on live prices'); assert.equal(p.calls.length, 0, 'nothing runs before the person agrees'); await shot(p, 'live-ask'); assert.match(await p.evaluate(() => window.__seen.icon), /^data:image\/png/);
    await p.click('.dialog footer .main'); await p.waitForFunction(() => document.querySelector('.source.live'), null, { timeout: 15000 }); await p.waitForFunction(() => assay.cells.every((c) => c.chart.count > 100), null, { timeout: 15000 }); assert.equal(await source(p), 'yahoo');
    assert.ok(p.calls.every(([c, a]) => c === 'curl.exe' && !a.includes('--compressed')), 'uses Windows\' own curl'); assert.match(await p.textContent('.source'), /Yahoo Finance\s+10 min old/); assert.match(await p.textContent('.who'), /COMEX futures/); await shot(p, 'live-yahoo');
    const d = await p.evaluate(async () => { const { mkt } = await import('/js/market.js'); const out = {}; for (const tf of ['1m', '15m', '4h', '1D', '1W', '1M', '1Y']) { const x = await mkt.bars('GOLD', tf); out[tf] = { n: x.t.length, up: x.t.every((t, i) => !i || t > x.t[i - 1]), grid: x.t.every((t) => t % 60 === 0), ok: x.h.every((h, i) => h >= Math.max(x.o[i], x.c[i])), last: x.t.at(-1) }; } return out; });
    for (const [tf, x] of Object.entries(d)) assert.ok(x.n > 3 && x.up && x.grid && x.ok, `${tf} ${JSON.stringify(x)}`); assert.equal(d['1D'].last % 86400, 0); assert.ok(d['15m'].last % 900 === 0, 'the row between two bars was folded in');
    // The chart keeps up: a new quote moves the last candle, and the next bar request finds new bars.
    const moved = await p.evaluate(async () => { const { mkt } = await import('/js/market.js'), s = [...mkt.series.values()].find((x) => x.id === 'GOLD' && x.base === '15m'), n = s.bars.t.length - 1, t = s.bars.t[n]; mkt.nudge({ id: 'GOLD', price: 9999, time: t + 5 }); const a = assay.active.chart.bars.c.at(-1); mkt.nudge({ id: 'GOLD', price: 9998, time: t + 905 }); const b = [assay.active.chart.bars.t.at(-1) - t, assay.active.chart.bars.o.at(-1)]; for (const k of ['t', 'o', 'h', 'l', 'c', 'v']) s.bars[k].pop(); s.bars.h[n] = 0; const got = await mkt.feed.latest(s.m, '15m'); s.polledAt = 0; return [a, ...b, got.t.length, got.t.at(-1) - t]; }); assert.deepEqual(moved.slice(0, 3), [9999, 900, 9998]); assert.ok(moved[3] > 3 && moved[4] >= 0, `bar updates arrive (${moved})`); await p.waitForFunction(() => assay.active.chart.bars.h.at(-1) < 9000 && assay.active.chart.bars.h.at(-1) > 4000, null, { timeout: 8000 });
    // Seconds are not on Yahoo, and the app says so.
    await p.evaluate(() => assay.setTf('10s')); await p.waitForSelector('.wait'); assert.match(await p.textContent('.wait'), /shorter than 1 minute need MetaTrader 5/); await shot(p, 'live-seconds'); await p.evaluate(() => assay.setTf('15m')); await p.waitForFunction(() => assay.active.chart.count > 100);
    // Search reaches markets outside the list; a dead one says so.
    await p.keyboard.press('Control+k'); await p.fill('#market-find', 'tesla'); await p.waitForSelector('.pickrow >> text=Tesla, Inc.'); await p.click('.pickrow >> text=Tesla, Inc.'); await p.waitForFunction(() => assay.active.state.market === 'TSLA' && assay.active.chart.count > 50); await p.evaluate(async () => { (await import('/js/catalog.js')).addMarket({ id: 'NOPE', name: 'Gone', yahoo: 'NOPE', custom: true }); assay.active.setMarket('NOPE'); }); await p.waitForSelector('.wait >> text=delisted'); await p.evaluate(() => assay.active.setMarket('GOLD'));
    // Too many requests: it waits, says so, and recovers.
    p.state.mode = 'busy'; await p.evaluate(async () => { const { mkt } = await import('/js/market.js'); mkt.quotesAt = 0; }); await p.waitForSelector('.source.bad', { timeout: 6000 }); assert.match(await p.textContent('.source'), /limiting requests/); const h = p.state.hits.length; await p.waitForTimeout(2500); assert.ok(p.state.hits.length - h <= 2, 'stops asking while limited'); p.state.mode = 'ok'; await p.evaluate(async () => { const { mkt } = await import('/js/market.js'); mkt.hold = 0; mkt.quotesAt = 0; }); await p.waitForSelector('.source.live', { timeout: 6000 });
    // A desktop note when an alert goes off, a badge, a saved picture.
    await p.evaluate(async () => { const { mkt } = await import('/js/market.js'), q = mkt.quotes.get('GOLD'); const a = assay.alerts.quick('GOLD', q.price * 1.001); mkt.setQuote({ id: 'GOLD', price: q.price * 1.002, high: q.price * 1.002 }); }); await p.waitForTimeout(150); assert.match((await p.evaluate(() => window.__seen.notes))[0], /GOLD rose to/); assert.equal(await p.evaluate(() => window.__seen.badge), '1');
    await p.evaluate(() => assay.snapshot('save')); await p.waitForTimeout(300); assert.match((await p.evaluate(() => window.__seen.saved))[0], /^assay-GOLD-15m\.png$/);
    // Work is kept in the shared store, one entry per thing, and comes back in a fresh browser.
    await p.evaluate(() => { assay.setLayout('four'); assay.active.setMarket('US30'); assay.setStrips(['GOLD', 'EURUSD']); }); await p.waitForTimeout(1900); const ids = await p.evaluate(() => [...window.__docs.keys()]); assert.ok(ids.includes('prefs') && ids.includes('layout') && ids.some((x) => x.startsWith('alert-')), ids.join()); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.waitForFunction(() => window.assay?.prefs.source === 'yahoo', null, { timeout: 8000 }); assert.equal(await p.evaluate(() => assay.alerts.list.length), 1); await p.waitForTimeout(1200); assert.deepEqual(await p.evaluate(() => [assay.state.layout, assay.active.state.market, assay.strips.ids.length, JSON.parse(window.__docs.get('layout').json).layout]), ['four', 'US30', 2, 'four'], 'a new device takes the saved layout instead of overwriting it'); const w = await p.evaluate(() => window.__seen.writes); await p.waitForTimeout(1500); assert.ok(await p.evaluate(() => window.__seen.writes) - w <= 2, 'does not write in a loop');
    calm(p);
  } finally { await p.stop(); }
};

suites.mt5 = async (b) => {
  const p = await desktop(b, { grant: 'granted' });
  try {
    await p.waitForSelector('.source.live', { timeout: 15000 }); await p.click('.source'); await p.click('.src:first-child .btn'); await p.waitForFunction(() => /MetaTrader 5/.test(document.querySelector('.source').textContent), null, { timeout: 20000 }); await p.waitForFunction(() => assay.cells.every((c) => c.chart.count > 1000 && c.chart.atLatest), null, { timeout: 12000 }); await shot(p, 'mt5-source'); assert.ok(await p.evaluate(() => { const r = document.querySelector('.dialog').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'dialog fits the window'); assert.match(await p.evaluate(() => assay.stripsUi.rows.get('SILVER').textContent), /Not at your broker\u2013/); assert.match(await p.textContent('.dialog'), /Connected to Fake terminal, Fake Broker Ltd/); assert.equal(await p.inputValue('#name-GOLD'), 'XAUUSD.r'); await p.keyboard.press('Escape');
    await p.waitForFunction(() => assay.active.chart.count > 1000); assert.match(await p.textContent('.source'), /live/); assert.match(await p.textContent('.who'), /XAUUSD\.r/);
    for (const tf of ['1s', '5s', '30s', '1m', '4h', '1D', '1Y']) { await p.evaluate((t) => assay.setTf(t), tf); await p.waitForFunction((t) => assay.active.chart.tf === t && assay.active.chart.count > 5, tf, { timeout: 12000 }); await p.waitForTimeout(150); if (tf === '5s') await shot(p, 'mt5-5s'); }
    // Seconds keep arriving.
    await p.evaluate(() => assay.setTf('1s')); await p.waitForFunction(() => assay.active.chart.count > 100); const n = await p.evaluate(() => assay.active.chart.bars.t.at(-1)); await p.waitForTimeout(3500); const m = await p.evaluate(() => assay.active.chart.bars.t.at(-1)); assert.ok(m - n >= 2 && Date.now() / 1000 - m < 5, `moved ${m - n} s, ${Date.now() / 1000 - m} s behind`);
    // A market the broker lacks says so. The program that runs is only ever python with our reader.
    await p.evaluate(() => assay.active.setMarket('JP225')); await p.waitForSelector('.wait >> text=does not list'); const py = p.calls.filter((c) => c[0] === 'python'); assert.equal(py.length, 1); assert.deepEqual(py[0][1].slice(0, 2), ['-u', '-c']);
    calm(p);
  } finally { await p.stop(); }
  // Without Python the message says what to install, and the old source keeps working.
  const q = await desktop(b, { grant: 'granted', py: false }); try { await q.waitForSelector('.source.live', { timeout: 15000 }); await q.click('.source'); await q.click('.src:first-child .btn'); await q.waitForSelector('.outcome.bad', { timeout: 15000 }); assert.match(await q.textContent('.outcome.bad'), /Python was not found/); assert.equal(await source(q), 'yahoo'); await shot(q, 'mt5-nopython'); } finally { await q.stop(); }
};

suites.claude = async (b) => {
  // Saying no leaves the app on simulated prices with a clear way back.
  const p = await desktop(b, { os: 'darwin' }); try {
    await p.waitForSelector('text=Turn on live prices'); await p.evaluate(() => { window.__answer = 'denied'; }); await p.click('.dialog footer .main'); await p.waitForSelector('.srcs'); assert.equal(await source(p), 'saved'); assert.match(await p.textContent('.src:first-child'), /Windows only/); await p.keyboard.press('Escape');
    // Claude writes a script from plain words.
    await p.click('#head-code'); await p.waitForSelector('#script-wish'); await p.fill('#script-wish', 'mark three red bars in a row'); await p.click('text=Write it'); await p.waitForFunction(() => /Three red bars/.test(document.querySelector('.outcome').textContent), null, { timeout: 6000 }); assert.match(await p.inputValue('#script-code'), /^title\("Three red bars"/); const ask = await p.evaluate(() => window.__asked); assert.match(ask, /swingHigh\(5, 5\)/); assert.match(ask, /mark three red bars in a row/); await shot(p, 'script-ask'); calm(p);
  } finally { await p.stop(); }
};

// ---------- the Android app, stood in for ----------
// The page's own side of it: requests go out through Node, as they do through the real app.
const http = require('node:http');
const send = ({ url, body, sign, wait }) => new Promise((res) => {
  const q = http.request(url, { method: body === undefined ? 'GET' : 'POST', timeout: (wait || 25) * 1000, headers: { ...(body === undefined ? {} : { 'Content-Length': Buffer.byteLength(body) }), ...(sign ? { 'X-Sign': sign } : {}) } }, (r) => { const parts = []; r.on('data', (x) => parts.push(x)); r.on('end', () => res([r.statusCode, r.headers['x-sign'] || '-', Buffer.concat(parts).toString()])); r.on('error', () => res([0, '-', ''])); });
  q.on('error', () => res([0, '-', ''])); q.on('timeout', () => q.destroy()); q.end(body);
});
async function phone(b, { state = {}, wide = false, at = null, port = 0 } = {}) {
  const { devices } = require('playwright');
  let own = null; if (!at) { const { server } = await import('./fake/yahoo.mjs'); if (!server.listening) await new Promise((r) => server.listen(0, '127.0.0.1', r)); own = server; at = `http://127.0.0.1:${server.address().port}`; }
  const ctx = await b.newContext({ ...devices[wide ? 'Pixel 7 landscape' : 'Pixel 7'], deviceScaleFactor: 1.5 }), p = await ctx.newPage(); ctx.setDefaultTimeout(9000); p.errors = []; p.air = true; p.pc = null;
  p.on('pageerror', (e) => p.errors.push(`${e.message} ${(e.stack || '').split('\n').slice(1, 3).join(' ')}`)); p.on('console', (m) => { if (m.type() === 'error') p.errors.push(m.text()); });
  await p.addInitScript(({ state }) => {
    const s = { version: '1.0', code: 1, sdk: 35, maker: 'Google', model: 'Pixel 7', notes: 'ask', battery: false, watching: false, away: false, dark: false, ...state, ...JSON.parse(sessionStorage.getItem('shell') || '{}') }, stash = new Map(); let n = 0;
    const seen = window.__shell = { state: s, notes: [], watch: null, rests: [], opened: [], saved: [], asked: [], ready: 0, ntfy: false };
    window.__take = (id) => { const x = stash.get(Number(id)); stash.delete(Number(id)); return x; };
    const tell = (name, x) => setTimeout(() => window.assayShell(name, x), 0), set = (x) => { Object.assign(s, x); sessionStorage.setItem('shell', JSON.stringify({ notes: s.notes, battery: s.battery })); tell('state', { ...s }); };
    window.AssayPhone = {
      state: () => JSON.stringify(s), stash: (x) => { stash.set(++n, x); return n; }, ready: () => { seen.ready++; }, note: (x) => { seen.notes.push(JSON.parse(x)); }, look: (x) => { seen.dark = x; }, watch: (x) => { seen.watch = JSON.parse(x); }, rest: (x) => { seen.rests.push(JSON.parse(x)); },
      find: () => tell('found', window.__found || []), ask: (what) => { seen.asked.push(what); set(what === 'notes' ? { notes: 'granted' } : what === 'battery' ? { battery: true } : {}); }, open: (u) => { seen.opened.push(u); return !u.startsWith('ntfy:') || seen.ntfy; },
      save: (name, type, data) => { seen.saved.push([name, type, atob(data).length]); tell('saved', { ok: true }); },
    };
  }, { state });
  await p.route('**/net?id=*', async (route) => {
    const what = JSON.parse(await p.evaluate((id) => window.__take(id), new URL(route.request().url()).searchParams.get('id')).catch(() => 'null'));
    if (!what) { await route.abort().catch(() => {}); return; }
    const home = !what.url.startsWith('https:'), [code, sign, text] = (home ? p.home !== false : p.air) ? await send({ ...what, url: what.url.replace('https://query1.finance.yahoo.com', at) }) : [0, '-', ''];
    await route.fulfill({ status: 200, contentType: 'text/plain', body: `${code} ${sign}\n${text}` }).catch(() => {});
  });
  await p.goto(URL0); p.stop = async () => { await ctx.close(); if (own) { own.closeAllConnections(); await new Promise((r) => own.close(r)); } };
  p.shell = (name, x) => p.evaluate(([name, x]) => window.assayShell(name, x), [name, x]);
  return p;
}
const live = (p, id) => p.waitForFunction((id) => assay.mkt.feed.id === id && !assay.mkt.error && assay.active.chart.count > 100, id, { timeout: 15000 });
// Fingers, by the browser's own touch events.
async function finger(p, points, { hold = 0, up = true } = {}) {
  const c = p.cdp || (p.cdp = await p.context().newCDPSession(p)), say = (type, q) => c.send('Input.dispatchTouchEvent', { type, touchPoints: q ? [{ x: q.x, y: q.y }] : [] });
  await say('touchStart', points[0]); if (hold) await p.waitForTimeout(hold);
  for (let i = 1; i < points.length; i++) for (let k = 1; k <= 6; k++) await say('touchMove', { x: points[i - 1].x + ((points[i].x - points[i - 1].x) * k) / 6, y: points[i - 1].y + ((points[i].y - points[i - 1].y) * k) / 6 });
  if (up) await say('touchEnd');
}

suites.phone = async (b) => {
  const p = await phone(b);
  try {
    // Opens on live prices by itself, with the few timeframes that fit.
    await live(p, 'yahoo'); assert.match(await p.textContent('.source'), /^Yahoo/); assert.equal(await p.evaluate(() => window.__shell.ready), 1); assert.deepEqual(await p.evaluate(() => [assay.cells.length, assay.pins.join()]), [1, '1m,5m,15m,1h,4h,1D']); await shot(p, 'phone');
    // Yahoo's gold is late, and the phone says so in words. Forex is not, so there the line is gone.
    assert.match(await p.innerText('.clock'), /^1\d min old\s+Yahoo Finance is late with this price$/); await p.evaluate(() => assay.active.setMarket('EURUSD')); await live(p, 'yahoo'); await p.waitForFunction(() => !document.querySelector('.clock').offsetParent); await p.evaluate(() => assay.active.setMarket('GOLD')); await live(p, 'yahoo');
    // An alert set by touch: tap the chart, the plus, the first line. The phone then asks for what it needs, once.
    const q = await spot(p, 12, 0.35); await finger(p, [q]); await p.waitForTimeout(120); const plus = await p.evaluate(() => { const c = assay.active.chart, r = c.over.getBoundingClientRect(); return c.plus && { x: r.left + c.plus.x, y: r.top + c.plus.y }; }); assert.ok(plus, 'a plus stands beside the price'); await shot(p, 'phone-plus'); await finger(p, [plus]); await p.tap('.menu >> text=/^Alert at/'); await p.waitForSelector('.dialog >> text=Running in the background'); await shot(p, 'phone-away'); assert.deepEqual(await p.evaluate(() => window.__shell.watch), { on: true, n: 1 });
    await p.tap('.perm >> nth=0 >> button'); await p.waitForFunction(() => document.querySelectorAll('.perm .ok').length === 1); await p.tap('.perm >> nth=1 >> button'); await p.waitForFunction(() => document.querySelectorAll('.perm .ok').length === 2); await p.tap('.dialog footer .main'); assert.deepEqual(await p.evaluate(() => window.__shell.asked), ['notes', 'battery']);
    // Closed: the page goes quiet, looks once per call, and rings through the phone.
    const hits = async () => (await import('./fake/yahoo.mjs')).state.hits.length; await p.shell('away'); await p.waitForTimeout(1500); let n = await hits(); await p.waitForTimeout(2500); assert.equal(await hits(), n, 'asks for nothing by itself while closed');
    await p.evaluate(() => { const a = assay.alerts.list[0], q = assay.alerts.m.quotes.get('GOLD'); assay.alerts.save({ ...a, price: q.price + 5, side: 1, src: 'yahoo' }); assay.alerts.reset(a.id); }); await p.shell('beat'); await p.waitForFunction(() => window.__shell.rests.length === 1, null, { timeout: 8000 }); const r = await p.evaluate(() => window.__shell);
    assert.equal(r.notes.length, 1); assert.match(r.notes[0].title, /^GOLD fell to/); assert.match(r.notes[0].text, /^The price is 1\d min old$/); assert.equal(r.notes[0].market, 'GOLD'); assert.match(r.rests[0].text, /Checked at \d\d:\d\d/); assert.ok([60, 300].includes(r.rests[0].next)); assert.deepEqual(r.watch, { on: false, n: 0 }, 'nothing left to watch'); assert.equal(await p.evaluate(() => Boolean(document.querySelector('.toast.alert') || assay.alerts.ringing)), false, 'the page itself stays silent'); assert.ok(await hits() - n <= 2, 'one round is one or two requests');
    // Opening it again catches up at once, and a tap on the note opens that chart.
    n = await hits(); await p.shell('back'); await p.shell('show', { market: 'EURUSD', tf: '1h' }); await p.waitForFunction(() => assay.active.state.market === 'EURUSD' && assay.active.state.tf === '1h' && assay.active.chart.count > 50, null, { timeout: 8000 }); assert.ok(await hits() > n); await p.shell('show', { market: 'constructor', tf: '<b>' }); assert.equal(await p.evaluate(() => assay.active.state.market), 'EURUSD');
    // A study alert is judged while closed too.
    await p.evaluate(() => { const now = Date.now() / 1000; assay.alerts.save({ id: 'st', market: 'EURUSD', kind: 'study', tf: '15m', study: { ref: 'rsi', values: {} }, plot: 'rsi', plotName: 'RSI', op: 'cross', value: 1000, repeat: 'every', active: true, created: now, seen: 0, note: '' }); }); await p.waitForTimeout(800); await p.shell('away'); await p.shell('beat'); await p.waitForFunction(() => window.__shell.rests.length === 2, null, { timeout: 8000 }); assert.ok(await p.evaluate(() => assay.alerts.get('st').seen > 1e9), 'the bar was judged'); assert.equal(await p.evaluate(() => assay.alerts.get('st').problem), undefined); await p.shell('back');
    // The back button closes one thing at a time, then lets go.
    await p.evaluate(() => { assay.togglePanel('alerts'); assay.search(); }); await p.waitForSelector('.dialog'); await shot(p, 'phone-search'); const back = () => p.evaluate(() => window.assayBack()); assert.equal(await back(), true); assert.equal(await p.$('.dialog'), null); assert.equal(await back(), true); assert.equal(await p.evaluate(() => assay.panelId), null); await p.evaluate(() => assay.setView('screener')); assert.equal(await back(), true); assert.equal(await p.evaluate(() => assay.state.view), 'charts'); await p.evaluate(() => assay.active.chart.clearCross()); assert.equal(await back(), false);
    // Lists open as the app's own menu, with groups, and still report the choice.
    await p.tap('#head-gear'); await p.tap('#pref-candles'); await p.waitForSelector('.menu >> text=Green and red'); assert.equal(await p.$$eval('.menu button.on', (x) => x.map((y) => y.textContent).join()), 'Ink and red'); await p.tap('.menu >> text=Green and red'); assert.deepEqual(await p.evaluate(() => [assay.prefs.candles, document.querySelector('#pref-candles').value, Boolean(document.querySelector('.menu'))]), ['classic', 'classic', false]); await back(); await p.evaluate(() => assay.alerts.create()); await p.tap('#alert-market'); await p.waitForSelector('.menu .cap'); assert.ok(await p.$$eval('.menu button', (x) => x.length) >= 48); await shot(p, 'phone-list'); await p.tap('.menu >> text=/^USD.JPY/'); assert.equal(await p.inputValue('#alert-market'), 'USDJPY'); await back();
    // Pictures and backups go through the phone.
    await p.evaluate(() => assay.snapshot('save')); await p.waitForFunction(() => window.__shell.saved.length === 1); const f = await p.evaluate(() => window.__shell.saved[0]); assert.match(f[0], /^assay-EURUSD-1h\.png$/); assert.equal(f[1], 'image/png'); assert.ok(f[2] > 5000);
    // Without a connection it says so and comes back by itself.
    p.air = false; await p.evaluate(async () => { const { mkt } = await import('/js/market.js'); mkt.quotesAt = 0; }); await p.waitForSelector('.source.bad', { timeout: 6000 }); p.air = true; await p.waitForSelector('.source.live', { timeout: 15000 });
    await p.tap('.source'); await p.waitForSelector('.src'); assert.deepEqual(await p.$$eval('.src b', (x) => x.map((y) => y.textContent)), ['My PC', 'Yahoo Finance', 'Made-up prices']); await shot(p, 'phone-source'); await back(); await p.tap('#head-bell'); await p.waitForTimeout(250); await shot(p, 'phone-alerts'); calm(p);
  } finally { await p.stop(); }
  // Started by the phone after a restart, with nobody looking: only the alerts' market is asked for.
  const h = await phone(b, { state: { away: true, notes: 'granted', battery: true } }); try { await h.waitForFunction(() => window.__shell.ready === 1); await h.evaluate(() => assay.alerts.save({ id: 'a1', market: 'GBPUSD', kind: 'price', op: 'cross', price: 1, side: 1, src: 'yahoo', repeat: 'once', note: '', active: true, created: 1, seen: 1 })); await h.shell('beat'); await h.waitForFunction(() => window.__shell.rests.length === 1, null, { timeout: 8000 }); assert.deepEqual(await h.evaluate(async () => [...(await import('/js/market.js')).mkt.quotes.keys()]), ['GBPUSD']); assert.equal(await h.evaluate(() => assay.active.chart.count), 0); await h.shell('back'); await live(h, 'yahoo'); calm(h); } finally { await h.stop(); }
};

// A PC with MetaTrader and a phone, joined by the real Python program on this machine's own network.
async function pcAndPhone(b, pc) {
    await pc.waitForSelector('.source.live', { timeout: 15000 }); await pc.evaluate(() => assay.useSource('mt5')); await pc.waitForFunction(() => /MetaTrader 5/.test(document.querySelector('.source').textContent) && assay.cells.every((c) => c.chart.count > 1000), null, { timeout: 20000 });
    await pc.click('#head-gear'); await pc.click('text=Connect a phone'); await pc.check('#phone-on'); await pc.waitForSelector('.paircode', { timeout: 15000 }); const code = (await pc.textContent('.paircode b')).trim(), at = await pc.evaluate(() => assay.host.where); assert.match(code, /^[A-HJ-NP-Z2-9]{4} [A-HJ-NP-Z2-9]{4}$/); await shot(pc, 'link-pc');
    const p = await phone(b, { at: `http://127.0.0.1:${(await import('./fake/yahoo.mjs')).server.address().port}` }); await live(p, 'yahoo');
    return { p, code, at };
}
suites.link = async (b) => {
  const pc = await desktop(b, { grant: 'granted' }), { state } = await import('./fake/yahoo.mjs'); let p, code, at;
  try {
    ({ p, code, at } = await pcAndPhone(b, pc));
    // A drawing made on the phone before the two met must survive, next to the PC's own.
    await p.evaluate(() => { const L = assay.active.chart.draw; L.items.push({ id: 'ph1', type: 'hline', pts: [{ t: 1.79e9, p: 4300 }], color: 'blue', width: 2, dash: false }); L.book.commit(); }); await pc.evaluate(() => { const L = assay.active.chart.draw; L.items.push({ id: 'pc1', type: 'hline', pts: [{ t: 1.79e9, p: 4310 }], color: 'red', width: 2, dash: false }); L.book.commit(); assay.setStrips(['GOLD', 'NAS100', 'EURUSD']); });
    await p.evaluate((at) => { window.__found = [{ host: '127.0.0.1', port: at.port, name: at.name }]; }, at); await p.tap('.source'); await p.tap('.src:first-child .btn'); await p.waitForSelector('input[name=pc]'); await p.fill('#pc-code', 'WRNG2345'); await shot(p, 'link-join'); await p.tap('.dialog >> nth=1 >> footer >> .main'); await p.waitForSelector('.outcome.bad', { timeout: 15000 }); assert.match(await p.textContent('.outcome.bad'), /code is not right/); assert.equal(await source(p), 'yahoo');
    await p.fill('#pc-code', code.toLowerCase()); await p.tap('.dialog >> nth=1 >> footer >> .main'); await live(p, 'pc'); assert.match(await p.textContent('.source'), /^MT5/); assert.match(await p.textContent('.who'), /XAUUSD\.r/); assert.equal(await p.evaluate(() => assay.link.pc.key.length), 64);
    // The same candles on both, to the last one, and seconds work on the phone.
    const bars = (x) => x.evaluate(async () => { const { mkt } = await import('/js/market.js'), b = (await mkt.load('GOLD', '15m')).bars, k = b.t.length - 2; return [b.t[k], b.o[k], b.h[k], b.l[k], b.c[k], b.v[k], b.t[k - 300], b.c[k - 300]].map((x) => Number(x.toFixed(4))); }); assert.deepEqual(await bars(p), await bars(pc)); await p.evaluate(() => assay.setTf('5s')); await p.waitForFunction(() => assay.active.chart.tf === '5s' && assay.active.chart.count > 100, null, { timeout: 12000 }); const n = await p.evaluate(() => assay.active.chart.bars.t.at(-1)); await p.waitForFunction((n) => assay.active.chart.bars.t.at(-1) > n && Date.now() / 1000 - assay.active.chart.bars.t.at(-1) < 12, n, { timeout: 15000 }); await shot(p, 'link-phone-5s'); await p.evaluate(() => assay.setTf('15m'));
    // Work travels both ways: drawings and the market list. Nothing from before is lost.
    const lines = (x) => x.evaluate(async () => (await import('/js/ui/cell.js')).book('GOLD').items.map((d) => d.id).sort().join()); await p.waitForFunction(() => assay.book('GOLD').items.length === 2, null, { timeout: 10000 }); await pc.waitForFunction(() => assay.book('GOLD').items.length === 2, null, { timeout: 10000 }); assert.equal(await lines(p), 'pc1,ph1'); assert.equal(await lines(pc), 'pc1,ph1'); assert.deepEqual(await p.evaluate(() => assay.strips.ids), ['GOLD', 'NAS100', 'EURUSD']);
    await p.evaluate(async () => { const B = (await import('/js/ui/cell.js')).book('GOLD'); B.items = B.items.filter((d) => d.id !== 'pc1'); B.commit(); }); await pc.waitForFunction(() => assay.book('GOLD').items.map((d) => d.id).join() === 'ph1', null, { timeout: 10000 }); assert.equal(await pc.evaluate(() => assay.active.state.tf === '15m' && assay.cells.length === 3), true, 'the PC keeps its own layout');
    // A phone whose clock runs an hour ahead does not freeze the PC's later edits out.
    await p.evaluate(() => { const real = Date.now; Date.now = () => real() + 3600e3; assay.setStrips(['GOLD', 'EURUSD']); Date.now = real; }); await pc.waitForFunction(() => assay.strips.ids.length === 2, null, { timeout: 10000 }); await pc.evaluate(() => assay.setStrips(['GOLD', 'EURUSD', 'GBPUSD'])); await p.waitForFunction(() => assay.strips.ids.length === 3, null, { timeout: 10000 });
    // An alert set on the phone now lives on the PC. When it goes off there, the phone shows it and ntfy carries it.
    await p.evaluate(() => { const q = assay.active.price().price; assay.alerts.quick('GOLD', Number((q * 1.01).toFixed(2))); }); await pc.waitForFunction(() => assay.alerts.list.length === 1, null, { timeout: 8000 }); assert.equal(await p.evaluate(() => assay.alerts.list.length), 0); await p.waitForFunction(() => assay.active.chart.alerts.length === 1); assert.deepEqual(await p.evaluate(() => window.__shell.watch), { on: false, n: 0 });
    await p.tap('#head-bell'); await p.waitForSelector('.pgroup'); await shot(p, 'link-alerts'); await p.tap('text=Get them when Assay is closed'); await p.tap('.perm >> nth=1 >> button'); await p.waitForFunction(() => window.__shell.opened.length === 1, null, { timeout: 8000 }); const opened = await p.evaluate(() => window.__shell.opened[0]); assert.match(opened, /^ntfy:\/\/ntfy\.sh\/assay-[a-z0-9]{14}\?display=Assay$/); await p.waitForSelector('text=ntfy is not installed yet.'); await p.tap('.perm >> nth=2 >> button'); await p.waitForSelector('text=It should ring in a moment', { timeout: 8000 }); assert.equal(state.pushes.length, 1); assert.equal(opened.includes(state.pushes[0].topic), true); await shot(p, 'link-ntfy'); await p.evaluate(() => { window.assayBack(); window.assayBack(); });
    await pc.evaluate(async () => { const { mkt } = await import('/js/market.js'), a = assay.alerts.list[0], q = mkt.quotes.get('GOLD'); mkt.setQuote({ id: 'GOLD', price: a.price + 1, high: a.price + 1, low: q.low }); }); await p.waitForSelector('.toast.alert', { timeout: 9000 }); assert.match(await p.textContent('.toast.alert'), /GOLD rose to/); const end = Date.now() + 6000; while (state.pushes.length < 2 && Date.now() < end) await p.waitForTimeout(100); assert.match(state.pushes[1].title, /GOLD rose to/); assert.equal(state.pushes[1].click, 'assay://show?m=GOLD'); assert.ok(!('tf' in state.pushes[1])); calm(pc);
  } finally { await p?.stop(); await pc.stop(); }
};
suites.away = async (b) => {
  const pc = await desktop(b, { grant: 'granted' }); let p, code, at;
  // Another program holds the usual port when the PC's side starts, and lets go of it later.
  const plug = require('node:net').createServer().on('error', () => {}).listen(4180, '0.0.0.0');
  try {
    ({ p, code, at } = await pcAndPhone(b, pc)); await p.evaluate(async ([code, at]) => { const { keyOf } = await import('/js/link.js'); assay.joinPc({ host: '127.0.0.1', port: at.port, name: at.name, key: await keyOf(code) }); await assay.useSource('pc'); assay.book('GOLD').items.push({ id: 'ph1', type: 'hline', pts: [{ t: 1.79e9, p: 4300 }], color: 'blue', width: 2, dash: false }); assay.book('GOLD').commit(); }, [code, at]); await live(p, 'pc'); await p.evaluate(() => { assay.alerts.quick('GOLD', Number((assay.active.price().price * 1.01).toFixed(2))); }); await pc.waitForFunction(() => assay.alerts.list.length === 1, null, { timeout: 8000 });
    // Away from home: Yahoo takes over, the alert stays with the PC, and the PC is found again by itself.
    p.home = false; await live(p, 'yahoo'); await p.waitForFunction(() => /out of reach/.test(document.getElementById('toasts').textContent)); await p.evaluate(() => assay.alerts.quick('GOLD', 1)); assert.deepEqual(await p.evaluate(() => [assay.alerts.list.length, assay.alerts.pcList.length, window.__shell.watch.on]), [1, 1, true]); await p.evaluate(() => { assay.closePanel(); assay.openPanel('alerts'); }); await shot(p, 'link-away'); p.home = true; await live(p, 'pc');
    // The PC moved to another address: the phone calls out, tries its code there, and remembers the new place.
    await p.evaluate((at) => { window.__found = [{ host: '127.0.0.1', port: 9, name: 'Another PC' }, { host: '127.0.0.1', port: at.port, name: at.name }]; assay.link.pc.port = 1; }, at); await p.waitForFunction((n) => assay.link.pc.port === n && assay.link.up && assay.mkt.feed.id === 'pc' && !assay.mkt.error, at.port, { timeout: 20000 }); assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('assay:pc')).port), at.port);
    // The phone's own alert keeps following Yahoo's prices, not the PC's. A new code locks the phone out.
    assert.equal(await p.evaluate(() => assay.alerts.m !== assay.mkt && assay.alerts.m.feed.id), 'yahoo'); plug.close(); const told = () => p.waitForFunction(() => /has a new code/.test(document.getElementById('toasts').textContent), null, { timeout: 30000 }); await pc.evaluate(() => assay.host.newCode()); assert.equal(await pc.evaluate(() => assay.host.where.port), at.port, 'the PC keeps its port, which the phone remembers'); await told(); assert.equal(await source(p), 'yahoo');
    // Connected again, and now the PC comes back with a new code at another port: the phone finds it by its name and says the same.
    const join = async () => { const c = await pc.evaluate(() => assay.host.own.code), w = await pc.evaluate(() => assay.host.where); await p.evaluate(async ([c, w]) => { document.getElementById('toasts').replaceChildren(); const { keyOf } = await import('/js/link.js'); assay.forgetPc(); assay.joinPc({ host: '127.0.0.1', port: w.port, name: w.name, key: await keyOf(c) }); await assay.useSource('pc'); }, [c, w]); await live(p, 'pc'); }; await join();
    await pc.evaluate((port) => { assay.host.own.port = port; return assay.host.newCode(); }, at.port + 9); const moved = await pc.evaluate(() => assay.host.where); assert.equal(moved.port, at.port + 9); await p.evaluate((w) => { window.__found = [{ host: '127.0.0.1', port: w.port, name: w.name }]; }, moved); await told(); assert.equal(await p.evaluate(() => assay.link.pc.port), moved.port); assert.equal(await source(p), 'yahoo');
    // Forgetting the PC leaves the drawings where they are.
    await p.evaluate(() => { assay.forgetPc(); }); assert.equal(await p.evaluate(() => assay.book('GOLD').items.map((d) => d.id).join()), 'ph1'); assert.equal(await p.evaluate(() => localStorage.getItem('assay:pc')), null); p.errors = p.errors.filter((x) => !/403/.test(x)); calm(p); calm(pc);
  } finally { await p?.stop(); await pc.stop(); }
};

suites.touch = async (b) => {
  const p = await phone(b);
  try {
    await live(p, 'yahoo'); const right = () => p.evaluate(() => assay.active.chart.right), items = () => drawn(p), view = () => p.evaluate(() => { const c = assay.active.chart; return [c.right, c.spacing]; });
    // A drag scrolls, a tap reads a bar, holding reads while sliding and leaves the chart where it is.
    const r0 = await right(); await finger(p, [await spot(p, 20, 0.5), await spot(p, 8, 0.5)]); await p.waitForTimeout(500); assert.ok(await right() < r0 - 5, 'scrolled back'); await p.evaluate(() => assay.active.chart.latest());
    let v = await view(); const a = await spot(p, 20, 0.5), c = await spot(p, 10, 0.6); await finger(p, [a, c], { hold: 420 }); assert.deepEqual(await view(), v); const cross = await p.evaluate(() => ({ i: assay.active.chart.cross.i, n: assay.active.chart.count, menu: Boolean(document.querySelector('.menu')) })); assert.equal(cross.n - 1 - cross.i, 10, 'the crosshair followed the finger'); assert.equal(cross.menu, false);
    // Pinching zooms.
    const cd = p.cdp, mid = await spot(p, 15, 0.5), two = (type, d) => cd.send('Input.dispatchTouchEvent', { type, touchPoints: d === null ? [] : [{ x: mid.x - d, y: mid.y, id: 1 }, { x: mid.x + d, y: mid.y, id: 2 }] }); await two('touchStart', 30); for (const d of [40, 55, 70, 90]) await two('touchMove', d); await two('touchEnd', null); assert.ok((await view())[1] > v[1] * 1.8, 'zoomed in'); await p.evaluate(() => { assay.active.chart.spacing = 9; assay.active.chart.latest(); });
    // Drawing with one finger: a line by dragging, with the magnifier, then its end moved from well beside the handle.
    await p.evaluate(() => { assay.setMagnet(false); assay.pickTool('trend'); }); const s0 = await spot(p, 25, 0.35), s1 = await spot(p, 8, 0.7); await finger(p, [s0, s1], { up: false }); await p.waitForTimeout(80); await shot(p, 'touch-loupe'); await p.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); let [d] = await items(); assert.equal(d.type, 'trend'); const was = d.pts.map((q) => q.p);
    await finger(p, [{ x: s1.x + 14, y: s1.y + 10 }, { x: s1.x + 14, y: s1.y - 70 }]); [d] = await items(); assert.ok(d.pts[1].p > was[1] && Math.abs(d.pts[0].p - was[0]) < 1e-6, 'a fat finger still catches the end'); const gone = await p.evaluate(() => { const c = assay.active.chart, d = c.draw.items[0]; return c.yOf(d.pts[1].p) + c.over.getBoundingClientRect().top; }); assert.ok(Math.abs(gone - (s1.y - 80)) < 2, `moved by as much as the finger: ${gone - s1.y + 80}`);
    // A finger that lifts somewhere it was never seen moving to: the line still goes there.
    await p.evaluate(() => { assay.active.chart.draw.deselect(); assay.pickTool('trend'); }); const j0 = await spot(p, 24, 0.3), j1 = await spot(p, 6, 0.6); await p.evaluate(([a, b]) => { const o = assay.active.chart.over, say = (type, q) => o.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: q.x, clientY: q.y })); say('pointerdown', a); say('pointermove', { x: a.x + 12, y: a.y + 6 }); say('pointerup', b); }, [j0, j1]); d = (await items()).at(-1); const ends = await p.evaluate((d) => { const c = assay.active.chart; return d.pts.map((q) => c.count - 1 - Math.round(c.indexOf(q.t))); }, d); assert.deepEqual(ends, [24, 6]); await p.evaluate(() => { const c = assay.active.chart; c.draw.remove(c.draw.items.at(-1).id); c.draw.select(c.draw.items[0].id); }); [d] = await items();
    // Not selected, the line lets the chart scroll; one tap selects it, then it moves.
    await p.evaluate(() => { const c = assay.active.chart; c.draw.deselect(); c.latest(); }); const on = await p.evaluate(() => { const c = assay.active.chart, d = c.draw.items[0], a = c.draw.spot(d.pts[0]), b = c.draw.spot(d.pts[1]), r = c.over.getBoundingClientRect(); return { x: r.left + (a.x + b.x) / 2, y: r.top + (a.y + b.y) / 2 }; }), pts = JSON.stringify(d.pts), r1 = await right(); await finger(p, [on, { x: on.x + 60, y: on.y }]); await p.waitForTimeout(450); assert.equal(JSON.stringify((await items())[0].pts), pts); assert.ok(await right() < r1); await p.evaluate(() => assay.active.chart.latest()); await finger(p, [{ x: on.x, y: on.y + 9 }]); assert.equal(await p.evaluate(() => assay.active.chart.draw.selected), d.id); await shot(p, 'touch-selected'); await p.waitForTimeout(400); await finger(p, [on, { x: on.x, y: on.y + 50 }]); assert.notEqual(JSON.stringify((await items())[0].pts), pts, 'now it moves');
    // A touch that the phone takes away draws nothing, and the tool stays ready.
    await p.evaluate(() => { assay.active.chart.draw.deselect(); assay.pickTool('trend'); }); const many = (await items()).length; await finger(p, [await spot(p, 20, 0.3), await spot(p, 15, 0.4)], { up: false }); await p.cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); assert.deepEqual([(await items()).length, await p.evaluate(() => assay.active.chart.draw.tool)], [many, 'trend']); await p.evaluate(() => assay.pickTool(null));
    // A level can be set exactly before the finger lifts. A shape with many corners ends with a double tap.
    await p.evaluate(() => assay.pickTool('hline')); const h0 = await spot(p, 20, 0.3), h1 = await spot(p, 20, 0.5); await finger(p, [h0, h1]); const want = await p.evaluate((y) => { const c = assay.active.chart; return c.pOf(y - c.over.getBoundingClientRect().top); }, h1.y); d = (await items()).at(-1); assert.equal(d.type, 'hline'); assert.ok(Math.abs(d.pts[0].p - want) < 0.2, `${d.pts[0].p} instead of ${want}`);
    await p.evaluate(() => { assay.active.chart.draw.deselect(); assay.pickTool('polygon'); }); assert.match(await p.textContent('#toasts'), /Tap each corner\. Double-tap to finish/); for (const [k, f] of [[28, 0.2], [18, 0.25], [14, 0.45]]) { await finger(p, [await spot(p, k, f)]); await p.waitForTimeout(380); } const z = await spot(p, 24, 0.55); await finger(p, [z]); await p.waitForTimeout(90); await finger(p, [{ x: z.x + 3, y: z.y + 2 }]); d = (await items()).at(-1); assert.equal(d.type, 'polygon'); assert.equal(d.pts.length, 4);
    // Double-tapping the price scale fits it again.
    await p.evaluate(() => { const c = assay.active.chart; c.draw.deselect(); c.squeeze(2); }); const ax = await p.evaluate(() => { const c = assay.active.chart, r = c.over.getBoundingClientRect(); return { x: r.left + c.plotW + 25, y: r.top + 160 }; }); await finger(p, [ax]); await p.waitForTimeout(90); await finger(p, [ax]); assert.equal(await p.evaluate(() => assay.active.chart.manual), null); await p.waitForTimeout(400); assert.equal(await p.$('.menu'), null, 'and opens no menu'); await shot(p, 'touch-done'); calm(p);
  } finally { await p.stop(); }
  // Held sideways the chart keeps most of the height.
  const w = await phone(b, { wide: true }); try { await live(w, 'yahoo'); const f = await w.evaluate(() => [document.querySelector('.cell').clientHeight / innerHeight, document.querySelector('#console').getBoundingClientRect().bottom <= innerHeight + 1, document.documentElement.scrollWidth <= innerWidth]); assert.ok(f[0] > 0.62 && f[1] && f[2], f.join()); await shot(w, 'touch-wide'); calm(w); } finally { await w.stop(); }
};

if (require.main === module) (async () => {
  const want = process.argv[2] || 'all';
  if (want === 'all') {
    // The long ones first, and only as many at once as the machine can carry.
    const long = ['app', 'away', 'scripts', 'link', 'live', 'mt5', 'phone', 'charts'], names = [...long, ...Object.keys(suites).filter((n) => !long.includes(n))], t0 = Date.now(), codes = [];
    const one = (n) => new Promise((r) => { const t = Date.now(); let out = ''; const c = spawn(process.execPath, [__filename, n], { env: process.env }); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; }); c.on('close', (k) => { console.log(`${k ? 'FAIL' : 'ok  '} ${n}  ${((Date.now() - t) / 1000).toFixed(0)} s${k ? `\n${out.split('\n').slice(0, 24).join('\n')}` : ''}`); codes.push(k); r(); }); });
    await Promise.all(Array.from({ length: Math.max(3, require('node:os').cpus().length + 2) }, async () => { while (names.length) await one(names.shift()); }));
    console.log(`${codes.length} suites, ${((Date.now() - t0) / 1000).toFixed(0)} s`); process.exit(codes.some(Boolean) ? 1 : 0);
  }
  const b = await chromium.launch(); try { await suites[want](b); } finally { await b.close(); }
  process.exit(0);
})().catch((e) => { console.error(e.message); console.error((e.stack || '').split('\n').filter((l) => l.includes('ui.cjs')).slice(0, 3).join('\n')); process.exit(1); });
module.exports = { desktop };
