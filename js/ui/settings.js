// Settings, the price source, shortcuts, and the list of things on a chart.
import { h, span, now, TF_GROUPS, readTf, tfName, tfSec, touch } from '../util.js';
import { mkt } from '../market.js';
import { market as find } from '../catalog.js';
import { platform } from '../platform.js';
import { store } from '../store.js';
import { TOOLS } from '../chart/draw.js';
import { studyInfo } from '../study-host.js';
import { CANDLES, color } from '../theme.js';
import { icon, toolIcon } from './icons.js';
import { dialog, field, choose, toast, confirm, menu, closeMenu } from './overlay.js';
import { phoneDialog, joinDialog, awayDialog, awayGaps, APP_PAGE } from './phone.js';

const ZONES = [['local', touch ? 'This phone' : 'This computer'], ['UTC', 'UTC'], ['America/New_York', 'New York'], ['America/Chicago', 'Chicago'], ['Europe/London', 'London'], ['Europe/Berlin', 'Frankfurt'], ['Asia/Dubai', 'Dubai'], ['Asia/Karachi', 'Karachi'], ['Asia/Kolkata', 'Mumbai'], ['Asia/Singapore', 'Singapore'], ['Asia/Tokyo', 'Tokyo'], ['Australia/Sydney', 'Sydney']];

export function settingsDialog(app) {
  const p = app.prefs, set = (k, v) => { app.setPref(k, v); if (k === 'bg') { app.alerts.refresh(); if (v && awayGaps().length) awayDialog(app); } }, sw = (k, def = true) => h('input', { type: 'checkbox', id: `pref-${k}`, checked: p[k] ?? def, onchange: (e) => set(k, e.target.checked) });
  const file = h('input', { type: 'file', id: 'restore-file', accept: '.json,application/json', hidden: true, onchange: async () => { try { const n = store.restore(await file.files[0].text()); toast(`${n} items restored.`); d.close(); } catch (e) { toast(e.message); } file.value = ''; } });
  let look = null;
  try { look = localStorage.getItem('assay:look'); } catch { /* storage is off */ }
  const d = dialog({
    title: 'Settings', width: 520, body: [
      h('div', { class: 'sect', style: { paddingTop: '4px' } }, 'Look'),
      field('Light or dark', choose('pref-look', look || 'auto', [['auto', 'Same as the system'], ['light', 'Light'], ['dark', 'Dark']], (v) => { try { if (v === 'auto') localStorage.removeItem('assay:look'); else localStorage.setItem('assay:look', v); } catch { /* storage is off */ } window.assayLook?.(); })),
      field('Candle colours', choose('pref-candles', p.candles || 'ink', Object.entries(CANDLES).map(([k, v]) => [k, v.name]), (v) => set('candles', v))),
      h('div', { class: 'sect' }, 'Charts'),
      field('Clock', choose('pref-tz', p.tz || 'local', ZONES, (v) => set('tz', v)), 'The time shown under the charts. Sessions always follow their own city.'),
      field('Grid lines', sw('grid')), field('Lines between days', sw('days')), field('Countdown to the bar close', sw('countdown')),
      h('div', { class: 'sect' }, 'Alerts'),
      field('Play a sound', h('span', { class: 'ctl' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => { app.alerts.ringReady(); app.alerts.ring(); } }, 'Test'), sw('sound'))),
      platform.phone ? field('Keep checking when Assay is closed', sw('bg'), awayGaps().length ? 'Android has to allow this first.' : 'A small silent note shows while this phone is watching alerts.') : null,
      platform.phone ? h('div', null, h('button', { type: 'button', class: 'btn soft', onclick: () => awayDialog(app) }, 'Phone permissions')) : null,
      platform.inApp ? h('div', { class: 'sect' }, 'Phone') : null,
      platform.inApp ? field('Charts and alerts on your phone', h('button', { type: 'button', class: 'btn soft', onclick: () => phoneDialog(app) }, 'Connect a phone')) : null,
      platform.inApp ? field('Desktop permissions', h('button', { type: 'button', class: 'btn', style: { background: 'var(--frame)' }, onclick: () => platform.desktop.permissions.manage().catch(() => {}) }, 'Open')) : null,
      h('div', { class: 'sect' }, 'Your work'),
      h('p', { class: 'note' }, 'Layouts, drawings, alerts and scripts save by themselves. A backup file moves them somewhere else.'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', paddingTop: '8px' } },
        h('button', { type: 'button', class: 'btn', style: { background: 'var(--frame)' }, onclick: () => platform.save('assay-backup.json', store.dump()).then(() => toast('Backup saved.'), (e) => { if (e.code !== 'declined') toast(e.message || 'Could not save the file.'); }) }, icon('download'), 'Save a backup'),
        h('button', { type: 'button', class: 'btn', style: { background: 'var(--frame)' }, onclick: () => file.click() }, icon('upload'), 'Restore a backup'), file,
        h('button', { type: 'button', class: 'btn quiet neg', onclick: async () => { if (await confirm('Clear everything?', `Layouts, drawings, alerts, scripts and settings ${platform.phone ? 'on this phone ' : ''}go back to how they were on day one. This cannot be undone.${app.link ? ' Your PC keeps its own.' : ''}`, 'Clear everything')) { if (app.link) app.forgetPc(); store.clear(); setTimeout(() => location.reload(), 1500); } } }, 'Clear everything')),
      h('p', { class: 'note', style: { paddingTop: '16px' } }, 'Assay shows prices and draws charts. It never places trades. Nothing here is financial advice.', platform.phone ? ` Version ${platform.phone.state.version}.` : ''),
    ], actions: [{ label: 'Done', main: true }],
  });
}

// ---------- where prices come from ----------
export function sourceDialog(app) {
  const body = h('div');
  let d = null, busy = '', problem = null;
  const draw = () => {
    const phone = platform.phone, on = mkt.feed.id, id = app.active.state.market, lag = mkt.lag(id), win = platform.os === 'win32';
    const card = (id, name, note, button) => h('div', { class: `src ${on === id ? 'on' : ''}` }, h('b', null, name), h('span', { class: 'note' }, note), on === id ? h('span', { class: 'btn', style: { pointerEvents: 'none' } }, icon('check'), 'In use') : button);
    const use = (id, label = 'Use this') => h('button', { type: 'button', class: 'btn main', disabled: Boolean(busy), onclick: () => go(id) }, busy === id ? 'Connecting' : label);
    const k = app.link, lost = phone && k && app.prefs.source === 'pc' && on !== 'pc', yahoo = 'Free, and not official. Gold and index prices are exchange futures that arrive 10 minutes late or more; forex is close to live. 1 minute and longer.';
    const kids = [phone ? h('div', { class: 'srcs' },
      card('pc', 'My PC', !k ? 'Your broker\u2019s live prices from MetaTrader 5 on your PC, down to 1 second. The PC has to be on with Assay open, and this phone on the same Wi-Fi.' : k.refused ? `${k.pc.name} has a new code, so this phone has to be connected again.` : lost ? `${k.pc.name} is out of reach right now, so you see Yahoo prices. Assay goes back to it by itself.` : `${k.pc.name}, with the prices and drawings Assay has there.`, k && !k.refused ? use('pc', lost ? 'Try now' : 'Use this') : h('button', { type: 'button', class: 'btn main', onclick: () => joinDialog(app, () => d.close()) }, 'Connect')),
      card('yahoo', 'Yahoo Finance', yahoo, use('yahoo')), card('sample', 'Made-up prices', 'Test data that moves, down to 1 second. Not the real market: never trade on it.', use('sample'))) : h('div', { class: 'srcs' },
      card('mt5', 'MetaTrader 5', 'Your broker\u2019s own live candles, the same ones your terminal shows, down to 1 second. Windows, with the terminal open and Python installed.', platform.inApp && win ? use('mt5') : h('span', { class: 'dim' }, platform.inApp ? 'Windows only' : 'Desktop app')),
      card('yahoo', 'Yahoo Finance', yahoo, platform.canFetch ? use('yahoo') : h('span', { class: 'dim' }, 'Desktop app')),
      card('saved', 'Saved prices', 'Real prices from one moment, kept with the app. They do not move.', use('saved')),
      card('sample', 'Made-up prices', 'Test data that moves, down to 1 second. Not the real market: never trade on it.', use('sample')))];
    if (problem) kids.push(h('div', { class: 'outcome bad', style: { marginTop: '10px' } }, h('span', { class: 'grow' }, problem.message), problem.code === 'nopackage' ? h('button', { type: 'button', onclick: install }, 'Run "pip install MetaTrader5"') : null));
    if (!platform.canFetch) {
      const st = platform.installState;
      if (touch) kids.push(h('div', { class: 'sect' }, 'Live prices on a phone'), h('p', null, 'A web page may not read market prices by itself. On an Android phone the Assay app can: open ', h('b', { class: 'pick-text' }, APP_PAGE), ' and tap assay.apk.'));
      else kids.push(h('div', { class: 'sect' }, 'Getting live prices'), h('p', null, 'A web page may not read market prices by itself, so live data runs in the desktop version of Assay.'),
        st === 'available' ? h('p', { style: { paddingTop: '10px' } }, h('button', { type: 'button', class: 'btn main', onclick: () => platform.install.request().then((r) => { platform.installState = r === 'installed' ? 'installed' : st; draw(); }).catch(() => {}) }, icon('window'), 'Install Assay on this computer'))
          : st === 'installed' ? h('p', { style: { paddingTop: '10px' } }, h('button', { type: 'button', class: 'btn main', onclick: () => platform.install.open?.() }, icon('window'), 'Open the desktop version'))
            : h('ol', { class: 'steps' }, h('li', null, 'Open this page in the Claude desktop app for Windows or Mac.'), h('li', null, 'Choose Install as app from the menu of this artifact.'), h('li', null, 'Open Assay from your apps and pick a price source here.')));
    }
    if (phone && k) kids.push(h('p', { style: { paddingTop: '12px' } }, h('button', { type: 'button', class: 'btn soft', onclick: () => joinDialog(app, () => d.close()) }, 'Connect another PC'), ' ', h('button', { type: 'button', class: 'btn quiet', onclick: async () => { if (await confirm(`Forget ${k.pc.name}?`, 'This phone goes back to Yahoo prices. Drawings and scripts stay on both, but no longer follow each other.', 'Forget')) { app.forgetPc(); draw(); } } }, `Forget ${k.pc.name}`)));
    if (on === 'yahoo' && lag !== null) kids.push(h('p', { class: 'note', style: { paddingTop: '12px' } }, `The newest ${find(id).name} price is ${span(lag)} old right now.`));
    if (on === 'mt5') {
      const f = mkt.feed, names = f.names(), list = f.symbols().map((x) => x[0]), about = f.about();
      kids.push(h('p', { class: 'note', style: { paddingTop: '12px' } }, `Connected to ${about.name || 'MetaTrader 5'}${about.company ? `, ${about.company}` : ''}. Assay only reads prices and cannot place orders.`),
        field('4-hour candles start at', choose('mt5-anchor', app.prefs.anchor || 'open', [['open', 'the market open'], ['midnight', 'broker midnight']], (v) => { app.setPref('anchor', v); go('mt5'); }), 'The market open is 18:00 New York for gold and indices. Broker midnight matches the H4 bars inside MetaTrader.'),
        h('div', { class: 'sect' }, 'Names at your broker'), h('datalist', { id: 'mt5-names' }, list.slice(0, 4000).map((x) => h('option', { value: x }))),
        ...app.strips.ids.filter((id) => !find(id).custom).map((id) => field(find(id).name, h('input', { type: 'text', id: `name-${id}`, value: names.get(id) || '', placeholder: 'Not found', list: 'mt5-names', spellcheck: false, onchange: (e) => { const v = e.target.value.trim(); if (v && !list.includes(v)) { toast('Your broker has no symbol with that exact name.'); return; } app.setPref('names', { ...app.prefs.names, [id]: v || undefined }); go('mt5'); } }))));
    }
    body.replaceChildren(...kids);
    body.querySelectorAll('input[list]').forEach((x) => x.setAttribute('list', 'mt5-names'));
  };
  async function go(id) { busy = id; problem = null; draw(); try { await app.useSource(id); if (mkt.feed.live) toast(`Prices now come from ${mkt.feed.name}.`); } catch (e) { problem = e; } busy = ''; if (d && body.isConnected) draw(); }
  async function install() {
    problem = { message: 'Installing the MetaTrader5 package. This can take a minute.' }; draw();
    try { const r = await platform.desktop.childProcess.exec('python -m pip install --user MetaTrader5', { timeout: 240000 }); if (r.code) throw new Error(r.stderr.trim().split('\n').pop() || 'pip did not finish.'); await go('mt5'); } catch (e) { problem = { message: `That did not work: ${e.message}` }; draw(); }
  }
  draw();
  const off = [platform.on('change', draw), mkt.on('status', () => { if (!busy) draw(); })];
  d = dialog({ title: 'Price source', width: 620, body, onClose: () => off.forEach((f) => f()), actions: [{ label: 'Done', main: true }] });
}

// ---------- timeframes ----------
export function tfMenu(app, at) {
  const box = h('div', { style: { width: '268px' } });
  let edit = false;
  const input = h('input', { type: 'text', id: 'tf-own', placeholder: 'Any: 7m, 90m, 2D', 'aria-label': 'Any timeframe', autocomplete: 'off' });
  const own = () => { const id = readTf(input.value); if (!id) { toast('Type a number and a unit, such as 90m, 2h, 10s or 3D.'); return; } if (edit) { pin(id); input.value = ''; } else { closeMenu(); app.setTf(id); } };
  const pin = (id) => { const l = app.pins.includes(id) ? app.pins.filter((x) => x !== id) : [...app.pins, id]; l.sort((a, b) => tfSec(a) - tfSec(b)); app.setPref('tfs', l); draw(); };
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') own(); if (e.key === 'Escape') closeMenu(); });
  const draw = () => {
    const extra = app.pins.filter((x) => !TF_GROUPS.some((g) => g[1].includes(x)));
    box.replaceChildren(...[...TF_GROUPS, ...(extra.length ? [['Yours', extra]] : [])].map(([g, ids]) => h('div', null, h('div', { class: 'cap', style: { padding: '6px 0 0' } }, g), h('div', { class: 'pills', style: { paddingTop: '4px' } }, ids.map((id) => h('span', { role: 'button', tabIndex: 0, title: tfName(id), class: `pill ${(edit ? app.pins.includes(id) : id === app.active.state.tf) ? 'on' : ''}`, style: { display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }, onclick: () => { if (edit) pin(id); else { closeMenu(); app.setTf(id); } }, onkeydown: (e) => { if (e.key === 'Enter') e.currentTarget.click(); } }, id))))),
      h('div', { style: { display: 'flex', gap: '6px', paddingTop: '12px' } }, input, h('span', { role: 'button', tabIndex: 0, class: 'btn main', onclick: own }, edit ? 'Pin' : 'Go')),
      h('label', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 0 4px', cursor: 'pointer' } }, h('input', { type: 'checkbox', id: 'tf-edit', checked: edit, onchange: (e) => { edit = e.target.checked; draw(); } }), 'Choose which ones sit on the bar'));
  };
  draw();
  menu(at, [{ node: box }]);
  if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
}

export function shortcutsDialog() {
  if (touch) {
    const g = [['Move the chart', 'Drag'], ['Zoom', 'Pinch'], ['Read a bar', 'Tap it, or hold and slide'], ['Alert or line at a price', 'Tap, then the plus by the price'], ['Stretch the prices', 'Drag the price scale'], ['Reset the price scale', 'Double-tap it'], ['Move a drawing', 'Tap it, then drag'], ['Change market', 'Tap its name'], ['Remove a market from the strip', 'Hold it']];
    dialog({ title: 'By touch', width: 480, body: h('div', { class: 'keys' }, g.map(([a, b]) => [h('span', null, a), h('kbd', null, b)])), actions: [{ label: 'Done', main: true }] });
    return;
  }
  const k = [['Find a market', 'Type its name'], ['Change the timeframe', 'Type a number'], ['Add a study', '/'], ['New alert', 'Alt+A'], ['Trend line', 'Alt+T'], ['Horizontal line', 'Alt+H'], ['Vertical line', 'Alt+V'], ['Fibonacci', 'Alt+F'], ['Rectangle', 'Alt+R'], ['Parallel channel', 'Alt+C'], ['Long or short position', 'Alt+L, Alt+S'], ['Measure', 'Alt+M'], ['Volume profile, anchored VWAP', 'Alt+P, Alt+W'], ['Text, brush', 'Alt+N, Alt+B'], ['Level line while drawing', 'Hold Shift'], ['Snap to a candle', 'Hold Ctrl'], ['Copy a drawing', 'Alt+drag'], ['Delete what is selected', 'Delete'], ['Undo, redo', 'Ctrl+Z, Ctrl+Y'], ['Scroll, zoom', 'Arrow keys, + and \u2212'], ['Jump to the newest bar', 'End'], ['Fill the desk with one chart', 'Double-click'], ['Reset the price scale', 'Double-click the scale'], ['Leave a tool, close a window', 'Esc']];
  dialog({ title: 'Shortcuts', width: 480, body: h('div', { class: 'keys' }, k.map(([a, b]) => [h('span', null, a), h('kbd', null, b)])), actions: [{ label: 'Done', main: true }] });
}

// ---------- things on the chart ----------
export function objectsPanel(app, body) {
  const draw = () => {
    const c = app.active, L = c.chart.draw, st = c.state.studies;
    const b = (ic, t, f) => h('button', { type: 'button', class: 'icon', title: t, 'aria-label': t, onclick: f }, icon(ic));
    body.replaceChildren(
      h('div', { class: 'psec' }, h('p', { class: 'note' }, `${find(c.state.market).label}, ${c.state.tf}. Drawings belong to the market and show on every timeframe.`)),
      h('div', { class: 'psec', style: { paddingBottom: '4px' } }, h('h3', { style: { padding: 0 } }, 'Drawings')),
      ...(L.items.length ? L.items.slice().reverse().map((d) => h('div', { class: `item ${d.hidden ? 'off' : ''}` }, h('span', { style: { color: color(d.color || 'ink'), display: 'flex' } }, toolIcon(d.type, 'lines')), h('button', { type: 'button', style: { textAlign: 'left' }, onclick: () => { L.select(d.id); c.chart.goTo(d.pts[0].t); } }, h('b', null, d.text || TOOLS[d.type]?.name || d.type), h('div', { class: 'sub' }, c.chart.timeText(d.pts[0].t))),
        h('span', { class: 'acts' }, b(d.hidden ? 'eyeoff' : 'eye', d.hidden ? 'Show' : 'Hide', () => L.update(d.id, { hidden: !d.hidden })), b(d.locked ? 'lock' : 'unlock', d.locked ? 'Unlock' : 'Lock', () => L.update(d.id, { locked: !d.locked })), b('trash', 'Delete', () => L.remove(d.id))))) : [h('p', { class: 'empty' }, 'Nothing drawn here yet. Pick a tool from the bottom bar.')]),
      h('div', { class: 'psec', style: { padding: '18px 16px 4px' } }, h('h3', { style: { padding: 0 } }, 'Studies')),
      ...(st.length ? st.map((x) => h('div', { class: `item ${x.hidden ? 'off' : ''}` }, icon('study'), h('button', { type: 'button', style: { textAlign: 'left' }, onclick: () => app.studySettings(c, x.uid) }, h('b', null, c.results.get(x.uid)?.out?.short || studyInfo(x.ref).name), h('div', { class: 'sub' }, studyInfo(x.ref).group)),
        h('span', { class: 'acts' }, b(x.hidden ? 'eyeoff' : 'eye', x.hidden ? 'Show' : 'Hide', () => c.changeStudy(x.uid, { hidden: !x.hidden })), b('gear', 'Settings', () => app.studySettings(c, x.uid)), b('trash', 'Remove', () => c.removeStudy(x.uid))))) : [h('p', { class: 'empty' }, 'No studies on this chart.')]),
    );
  };
  draw();
  const subs = [app.on('active', draw), app.on('things', draw)];
  return () => subs.forEach((f) => f());
}
export const lastUpdate = () => (mkt.okAt ? span(now() - mkt.okAt) : null);
