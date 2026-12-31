// Everything about using Assay on a phone: connecting it to a PC, from either side, and
// getting alerts while the app is closed.
import { h, now } from '../util.js';
import { mkt } from '../market.js';
import { platform } from '../platform.js';
import { PcLink, PORT, keyOf, tidyCode, showCode } from '../link.js';
import { icon } from './icons.js';
import { dialog, field, toast } from './overlay.js';

// Where the Android app can be downloaded.
export const APP_PAGE = 'github.com/CodewithSohaib/tradingview-clone-app/releases';

const btn = (label, onclick, main = false, more = {}) => h('button', { type: 'button', class: `btn ${main ? 'main' : 'soft'}`, onclick, ...more }, label);
const steps = (...list) => h('ol', { class: 'steps' }, list.map((x) => h('li', null, x)));
const wrong = (text, ...more) => h('div', { class: 'outcome bad', style: { margin: '10px 0' } }, h('span', { class: 'grow' }, text), ...more);

// ---------- on the PC ----------
export function phoneDialog(app) {
  const H = app.host, body = h('div');
  let test = '';
  const turn = async (on) => {
    if (!on) { H.stop(); return; }
    try { if (await platform.allowed() !== 'granted') await platform.request(['full-access']); await H.start(); } catch { /* shown in the dialog */ }
  };
  const draw = () => {
    const on = H.state === 'on', p = H.phone, near = p && now() - p.at < 40, w = H.where;
    body.replaceChildren(
      field('Let my phone use the prices on this PC', h('input', { type: 'checkbox', id: 'phone-on', checked: on || H.state === 'starting', onchange: (e) => turn(e.target.checked) })),
      ...(H.error ? [wrong(H.error.message)] : []),
      ...(on ? [
        h('div', { class: 'paircode' }, h('b', { class: 'num' }, showCode(H.own.code)), btn('New code', () => H.newCode().catch(() => {})), h('span', { class: 'note' }, `${w.name}, address ${w.host}${w.port === PORT ? '' : `:${w.port}`}`)),
        steps(h('span', null, 'If the phone has no Assay yet: open ', h('b', { class: 'pick-text' }, APP_PAGE), ' on it and tap assay.apk.'), 'Put the phone on the same Wi-Fi as this PC.', 'In Assay on the phone, tap the price source at the top and choose My PC.', 'Type the code above.'),
        h('p', { class: 'note' }, 'Windows may ask whether Python may use your network. Choose Allow, or the phone cannot reach this PC.'),
        h('p', { style: { paddingTop: '10px' } }, near ? `Connected now: ${p.model || 'your phone'}. It shows the prices from ${mkt.feed.name}, like this PC.` : 'No phone is connected right now.'),
      ] : [h('p', { class: 'note' }, 'Your phone then shows the same live prices as this PC, on your home Wi-Fi, while Assay is open here. It also shares your drawings, scripts and market list. Needs Python, like MetaTrader 5 does.')]),
      h('div', { class: 'sect' }, 'Alerts on your phone'),
      field('Send alerts from this PC to my phone', h('input', { type: 'checkbox', id: 'push-on', checked: Boolean(H.pushInfo()), onchange: (e) => { H.setPush(e.target.checked); test = ''; } })),
      ...(H.pushInfo() ? [
        steps('On the phone, install ntfy from the Play Store. It is free.', h('span', null, 'In Assay on the phone, open Alerts and choose ntfy setup. Or add this topic in ntfy by hand: ', h('b', { class: 'num pick-text' }, H.own.topic)), 'In ntfy, switch on Instant delivery for it, so nothing waits while the phone sleeps.'),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 0' } }, btn('Send a test', async () => { test = 'Sending'; draw(); test = await H.send({ title: 'Assay can reach this phone', text: 'Alerts from your PC arrive like this one.' }) ? 'Sent. It should be on your phone now.' : 'ntfy.sh could not be reached.'; draw(); }), h('span', { class: 'note' }, test)),
        h('p', { class: 'note' }, 'Alert texts pass through ntfy.sh, a free public service. Only someone who knows the random name above could read them.'),
      ] : [h('p', { class: 'note' }, 'They arrive anywhere, also with Assay closed on the phone. This PC has to stay on with Assay open.')]),
    );
  };
  draw(); H.look();
  const off = H.on('change', draw);
  dialog({ title: 'Assay on your phone', width: 520, body, onClose: off, actions: [{ label: 'Done', main: true }] });
}

// ---------- on the phone: connecting to a PC ----------
export function joinDialog(app, then = () => {}) {
  const body = h('div'), code = h('input', { type: 'text', id: 'pc-code', placeholder: '8 letters and digits', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxLength: 12 }), host = h('input', { type: 'text', id: 'pc-host', placeholder: '192.168.1.20', autocomplete: 'off', spellcheck: false });
  let list = null, pick = null, busy = false, problem = '';
  const draw = () => body.replaceChildren(
    h('p', null, 'On your PC, open Assay, then Settings, and choose Connect a phone. It shows a code.'),
    h('div', { class: 'sect' }, 'Your PC'),
    ...(list === null ? [h('p', { class: 'note' }, 'Looking on this Wi-Fi')] : list.length ? list.map((p) => h('label', { class: 'field' }, h('span', null, h('b', null, p.name), h('span', { class: 'note', style: { display: 'block' } }, p.host)), h('span', { class: 'ctl' }, h('input', { type: 'radio', name: 'pc', checked: p === pick, onchange: () => { pick = p; } })))) : [h('p', { class: 'note' }, 'No PC answered. Type the address that stands under the code, or look again.'), field('Address', host), btn('Look again', look)]),
    h('div', { class: 'sect' }, 'Code'), code,
    problem ? wrong(problem) : '',
  );
  async function look() { list = null; draw(); list = await platform.phone.find(); pick = list[0] || null; draw(); }
  async function go() {
    const c = tidyCode(code.value), [name, port] = host.value.trim().split(':'), at = pick || (name ? { host: name, port: Number(port) || PORT, name } : null);
    if (busy) return;
    if (!at) { problem = 'Type the address of your PC.'; draw(); return; }
    if (c.length !== 8) { problem = 'The code has 8 letters and digits.'; draw(); return; }
    busy = true; problem = ''; draw(); d.box.querySelector('footer .main').textContent = 'Connecting';
    try {
      const pc = { host: at.host, port: at.port, name: at.name, key: await keyOf(c) }, hi = await new PcLink((x) => platform.phone.net(x), pc).hi(8);
      if (app.link) app.forgetPc();
      app.joinPc({ ...pc, name: hi.name || pc.name }); await app.useSource('pc');
      d.close(); toast(`This phone now shows ${mkt.feed.name}.`); then();
    } catch (e) { problem = e.code === 'code' ? 'That code is not right. Look at the PC again.' : 'The PC did not answer. Check that both are on the same Wi-Fi, and that Windows lets Python use the network.'; draw(); d.box.querySelector('footer .main').textContent = 'Connect'; }
    busy = false;
  }
  draw();
  const d = dialog({ title: 'Connect to my PC', width: 460, body, actions: [{ label: 'Cancel' }, { label: 'Connect', main: true, action: () => { go(); return false; } }] });
  look();
}

// ---------- on the phone: alerts while Assay is closed ----------
export const awayGaps = () => { const s = platform.phone.state; return [...(s.notes === 'granted' ? [] : ['notes']), ...(s.battery ? [] : ['battery'])]; };
export function awayDialog(app) {
  const p = platform.phone, body = h('div');
  const draw = () => {
    const s = p.state, line = (name, note, ok, what, label = 'Allow') => h('div', { class: 'perm' }, h('div', null, h('b', null, name), h('div', { class: 'note' }, note)), ok ? h('span', { class: 'ok' }, icon('check'), 'Allowed') : btn(label, () => p.ask(what).then(draw), true));
    body.replaceChildren(
      h('p', null, 'This phone checks your alerts about once a minute, also when Assay is closed. Android asks your permission for two things.'),
      line('Notifications', 'So an alert can ring. A small silent note also shows that Assay is watching.', s.notes === 'granted', 'notes', s.notes === 'denied' ? 'Open settings' : 'Allow'),
      line('Running in the background', 'Without it, Android stops the checks soon after the screen goes dark.', s.battery, 'battery'),
      h('p', { class: 'note', style: { padding: '12px 0 8px' } }, 'Some phones still close apps to save battery. If alerts stop while the screen is off, open Assay in the phone\u2019s settings and allow autostart or unrestricted battery use.'),
      btn('Open the phone\u2019s settings', () => p.raw.ask('app')),
    );
  };
  draw();
  const off = p.on('state', draw);
  dialog({ title: 'Alerts when Assay is closed', width: 460, body, onClose: () => { off(); app.alerts.refresh(); }, actions: [{ label: 'Done', main: true }] });
}
// The line under the phone's own alerts: does it work, and if not, what to press.
export function awayNote(app) {
  if (!app.alerts.list.some((a) => a.active)) return null;
  if (app.prefs.bg === false) return h('p', { style: { paddingTop: '10px' } }, btn('Keep checking when Assay is closed', () => { app.setPref('bg', true); app.alerts.refresh(); if (awayGaps().length) awayDialog(app); }));
  return awayGaps().length ? wrong('Android will not let these ring while Assay is closed yet.', h('button', { type: 'button', onclick: () => awayDialog(app) }, 'Fix this')) : null;
}

export function pushNote(app) {
  return h('p', { style: { paddingTop: '10px' } }, h('span', { class: 'note', style: { display: 'block', paddingBottom: '8px' } }, app.link.push ? 'With Assay closed they reach this phone through the ntfy app.' : 'With Assay closed they do not reach this phone yet.'), btn(app.link.push ? 'ntfy setup' : 'Get them when Assay is closed', () => pushDialog(app), !app.link.push));
}
function pushDialog(app) {
  const p = platform.phone, k = app.link, body = h('div');
  let say = '';
  const run = async (f) => { try { say = await f() || ''; } catch (e) { say = e.message; } draw(); };
  const row = (n, text, label, f) => h('div', { class: 'perm' }, h('div', null, h('b', null, `${n}. ${text}`)), btn(label, () => run(f), n === 1));
  const draw = () => body.replaceChildren(
    h('p', null, `${k.pc.name} watches your alerts and sends them here through ntfy, a free notification app. They arrive anywhere, as long as the PC is on with Assay open.`),
    row(1, 'Install ntfy', 'Open the Play Store', () => { p.raw.open('market://details?id=io.heckel.ntfy'); }),
    row(2, 'Connect it to your PC', 'Connect ntfy', async () => { const x = await k.ask({ do: 'push', on: true }, 10); k.push = x; app.alerts.emit('change'); return p.raw.open(`ntfy://ntfy.sh/${x.topic}?display=Assay`) ? '' : 'ntfy is not installed yet.'; }),
    row(3, 'Try it', 'Send a test', async () => { await k.ask({ do: 'push', test: true }, 50); return 'Sent. It should ring in a moment.'; }),
    say ? h('p', { style: { padding: '10px 0' } }, say) : '',
    h('p', { class: 'note', style: { paddingTop: '10px' } }, 'In ntfy, switch on Instant delivery for Assay, so alerts are not held back while the phone sleeps. The alert texts pass through ntfy.sh, a free public service; the address is a long random name that only your two devices know.'),
  );
  draw();
  dialog({ title: 'Alerts from your PC', width: 460, body, actions: [{ label: 'Done', main: true }] });
}
