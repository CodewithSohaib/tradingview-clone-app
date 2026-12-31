// Drives the real Android app on a phone that adb can reach (a virtual one will do).
// First: android/build.sh debug. Then: node test/android.cjs
const { _android, chromium } = require('playwright');
const { execFileSync, spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const path = require('node:path'), fs = require('node:fs');
const PKG = 'io.github.codewithsohaib.assay', SHOTS = process.env.ASSAY_SHOTS || path.join(__dirname, '../android/build/shots'), HOST = process.env.ASSAY_HOST || '10.0.2.2';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', timeout: 90000, maxBuffer: 1 << 26 }), sh = (c) => adb('shell', c), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 20000) => { const end = Date.now() + ms; for (;;) { let x; try { x = await f(); } catch (e) { x = null; } if (x) return x; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(500); } };
let device, page, bad = 0, n = 0;
const js = (f, a) => page.evaluate(f, a), shot = async (name) => { try { await device.screenshot({ path: path.join(SHOTS, `${String(++n).padStart(2, '0')}-${name}.png`) }); } catch (e) { console.log(`no picture: ${e.message}`); } };
async function attach() { page = await (await device.webView({ pkg: PKG }, { timeout: 60000 })).page(); page.setDefaultTimeout(20000); await page.waitForFunction(() => window.assay && window.AssayPhone, null, { timeout: 60000 }); }
const only = process.env.ASSAY_STEPS ? new RegExp(process.env.ASSAY_STEPS) : null;
// Every process of Assay that ended without this test ending it, with what the phone wrote around that moment.
const ended = new Set(), told = new Set(), quit = () => { ended.add(pid()); sh(`am force-stop ${PKG}`); }, roomy = () => { try { adb('logcat', '-G', '16M'); } catch { /* then it keeps less */ } };
function losses() {
  const log = adb('logcat', '-d', '-b', 'main,system,crash,events').split('\n'), when = (l) => { const m = /^\d\d-\d\d (\d\d):(\d\d):(\d\d\.\d+)/.exec(l); return m ? m[1] * 3600 + m[2] * 60 + Number(m[3]) : -1; }, out = new Map();
  for (const l of log) { const m = /am_(?:proc_died|crash|anr)\b.*?\[(\d+),(\d+),/.exec(l), id = m && (m[1] === '0' ? m[2] : m[1]); if (m && l.includes(PKG) && !ended.has(id) && !out.has(id)) out.set(id, when(l)); }
  return [...out].map(([id, t]) => ({ id, play: log.some((l) => /am_kill/.test(l) && l.includes(`,${id},`) && /depends on provider com\.google\.android\.gms/.test(l)), lines: log.filter((l) => when(l) >= t - 3 && when(l) <= t + 1 && (l.includes(PKG) || l.includes(` ${id} `) || /AndroidRuntime|\bDEBUG\b|\blibc\b|lowmemory|Activity(Task)?Manager|WebView/.test(l)) && !/cr_Aw|tile_manager/.test(l)).slice(-90).map((l) => l.slice(6, 250)) }));
}
async function tidy() { try { sh('cmd statusbar collapse; settings put system user_rotation 0'); if (page && !page.isClosed()) await Promise.race([js(() => { for (let i = 0; i < 9 && window.assayBack?.(); i++); }), sleep(3000)]); } catch { /* the step will tell */ } }
async function step(name, f) {
  if (only && !only.test(name)) return; await tidy(); const t = Date.now();
  // Up to a WebView of 2023 a restart of Play services takes Assay with it. Not a fault of Assay, so the step gets a second go.
  const again = async (e) => { const cut = losses().filter((l) => l.play && !ended.has(l.id)); if (!cut.length) throw e; for (const l of cut) ended.add(l.id); console.log('      Play services restarted in between, once more'); await f(); };
  try { await f().catch(again); console.log(`ok    ${name}  (${((Date.now() - t) / 1000).toFixed(0)} s)`); } catch (e) { bad++; console.log(`FAIL  ${name}\n      ${String(e.stack || e).split('\n').slice(0, 5).join('\n      ')}`); console.log(`      page: ${await Promise.race([js(() => JSON.stringify({ size: [innerWidth, innerHeight], chart: document.querySelector('.cell')?.clientHeight, feed: assay.mkt.feed.id, error: assay.mkt.error?.message, alerts: assay.alerts.list.map((a) => [a.id, a.active]), open: [...document.querySelectorAll('.dialog, #panel:not([hidden]), .menu, .toast')].map((d) => d.textContent.slice(0, 160)) })).catch((e) => e.message), sleep(4000)])}`); await shot(`fail-${name.replace(/\W+/g, '-').slice(0, 40)}`); for (const l of losses().filter((l) => !told.has(l.id))) { told.add(l.id); console.log(`      process ${l.id} ended:\n      ${l.lines.join('\n      ')}`); } console.log(`      ${life().join('\n      ')}\n      process ${pid() || 'gone'}, in front: ${top().slice(0, 140)}`); } }
// Real touches, through Android itself. x and y are the page's own measures.
let frame = null;
// Android's list of what is on the screen. It gives up on a screen that never holds still, so ask again.
function ui() { for (let i = 0; i < 4; i++) { try { const x = sh('rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml > /dev/null 2>&1; cat /sdcard/ui.xml'); if (x.includes('<node')) return x; } catch { /* once more */ } } return ''; }
function where() { const m = /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(ui()); assert.ok(m, 'the page is on the screen'); return m.slice(1).map(Number); }
async function px(p) { const k = await js(() => devicePixelRatio); return [Math.round(frame[0] + p.x * k), Math.round(frame[1] + p.y * k)]; }
const tap = async (p) => sh(`input tap ${(await px(p)).join(' ')}`), drag = async (a, b, ms = 300) => sh(`input swipe ${(await px(a)).join(' ')} ${(await px(b)).join(' ')} ${ms}`);
const middle = (sel, i = 0) => js(([sel, i]) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.offsetParent)[i], r = e?.getBoundingClientRect(); return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, [sel, i]);
const press = async (sel, i) => { const p = await until(sel, () => middle(sel, i)); await tap(p); await sleep(350); };
// Opens the market search with the keyboard up. Android may bring it up by itself.
const small = () => js(() => innerHeight < screen.height * 0.75);
async function find() { await press('.who'); await sleep(1300); if (!await small()) await press('#market-find'); await until('room for the keyboard', small); await sleep(300); }
const spot = (back, f) => js(([back, f]) => { const c = assay.active.chart, r = c.over.getBoundingClientRect(); return { x: r.left + c.xOf(c.count - 1 - back), y: r.top + c.main.y + c.main.h * f }; }, [back, f]);
// Things outside the page: Android's own dialogs, lists and notes. what: a pattern for the text or the id.
const screen = () => { return [...ui().matchAll(/<node [^>]*?text="([^"]*)" resource-id="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].map((m) => ({ text: m[1], id: m[2], x: (Number(m[3]) + Number(m[5])) / 2, y: (Number(m[4]) + Number(m[6])) / 2, high: m[6] - m[4] })).filter((n) => n.high > 0); };
const tapOn = async (what, ms = 12000) => { let seen = []; const n = await until(`"${what.source}" on the screen`, () => { seen = screen(); return seen.find((n) => what.test(n.text) || what.test(n.id)); }, ms).catch((e) => { throw new Error(`${e.message}; there is: ${seen.map((n) => n.text || n.id).filter(Boolean).slice(0, 24).join(' | ')}`); }); sh(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`); };
const notes = () => sh('dumpsys notification --noredact'), pid = () => { try { return sh(`pidof ${PKG}`).trim(); } catch { return ''; } }, watching = () => /isForeground=true/.test(sh(`dumpsys activity services ${PKG}`));
const top = () => /(?:topResumedActivity|mResumedActivity|ResumedActivity).*/.exec(sh('dumpsys activity activities'))?.[0] || '';
const alertAt = (id, price, side) => js(([id, price, side]) => { assay.alerts.save({ id, market: 'GOLD', kind: 'price', op: 'cross', price, side, src: 'yahoo', repeat: 'once', note: `test ${id}`, active: true, created: Date.now() / 1000, seen: Date.now() / 1000 }); }, [id, price, side]);

const swipeUp = () => { const s = /(\d+)x(\d+)/.exec(sh('wm size')).slice(1).map(Number); sh(`input swipe ${s[0] / 2} ${Math.round(s[1] * 0.45)} ${s[0] / 2} 60 180`); };
const life = () => adb('logcat', '-d', '-b', 'events,system').split('\n').filter((l) => l.includes(PKG) && /am_(proc|kill|crash|anr|create_service|destroy_service|foreground|schedule_service|low_memory)|ActivityManager: (Start proc|Killing|Process|Scheduling|Background)/.test(l)).slice(-24).map((l) => l.slice(6, 250));

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { server, state } = await import('./fake/yahoo.mjs'); await new Promise((r) => server.listen(0, '0.0.0.0', r)); const yahoo = `http://${HOST}:${server.address().port}`;
  const site = spawn(process.execPath, [path.join(__dirname, '../server.mjs')], { env: { ...process.env, PORT: '4173' }, stdio: 'ignore' });
  [device] = await _android.devices(); assert.ok(device, 'adb sees a phone'); const api = Number(sh('getprop ro.build.version.sdk')); console.log(`${device.model()}, Android API ${api}, WebView ${/versionName=(\S+)/.exec(sh('dumpsys package com.google.android.webview'))?.[1] || '?'}`);
  sh('input keyevent KEYCODE_WAKEUP'); sh('wm dismiss-keyguard'); try { adb('uninstall', PKG); } catch { /* first time */ } adb('install', path.join(__dirname, '../android/build/assay-debug.apk')); roomy(); adb('logcat', '-c');
  // Out of the box an old Android has an old WebView. The app must say so instead of showing nothing.
  if (Number(/versionName=(\d+)/.exec(sh('dumpsys package com.google.android.webview'))?.[1] || 999) < 111) {
    await step('asks for a newer WebView', async () => { sh(`am start -W -n ${PKG}/.MainActivity`); await sleep(3000); const seen = ui(); await shot('too-old'); assert.match(seen, /One update first/); assert.match(seen, /Open the Play Store/i); assert.equal(adb('logcat', '-d').split('\n').filter((l) => /FATAL EXCEPTION/.test(l)).length, 0); });
    site.kill(); server.close(); await device.close().catch(() => {}); process.exit(bad ? 1 : 0);
  }
  const start = () => sh(`am start -W -n ${PKG}/.MainActivity --es standIn ${yahoo}`);

  await step('opens on live prices, with its own fonts', async () => {
    start(); await attach(); await page.waitForFunction(() => assay.mkt.feed.id === 'yahoo' && assay.active.chart.count > 100); await sleep(1500);
    assert.deepEqual(await js(() => [document.fonts.check('600 16px "Inter Tight"'), [...document.fonts].filter((f) => f.status === 'loaded').length > 0, isSecureContext, location.origin]), [true, true, true, 'https://appassets.androidplatform.net']); frame = where(); const s = /(\d+)x(\d+)/.exec(sh('wm size')); assert.ok(frame[1] > 20 && frame[3] <= Number(s[2]), `clear of the phone's bars: ${frame}`); await shot('open');
    assert.ok(state.hits.some((h) => h.startsWith('/v8/')), 'asked through the app');
  });
  await step('an alert by touch, then Android asks', async () => {
    await tap(await spot(12, 0.4)); await sleep(400); const plus = await js(() => { const c = assay.active.chart, r = c.over.getBoundingClientRect(); return c.plus && { x: r.left + c.plus.x, y: r.top + c.plus.y }; }); assert.ok(plus); await shot('plus'); await tap(plus); await sleep(500); await press('.menu button'); await until('the question', () => js(() => /Running in the background/.test(document.querySelector('.dialog')?.textContent || ''))); await shot('ask');
    if (await js(() => assay.alerts.app && JSON.parse(AssayPhone.state()).notes) !== 'granted') { await press('.perm button'); await sleep(1500); await shot('ask-notes'); await tapOn(/permission_allow_button$/); await until('leave to notify', () => js(() => JSON.parse(AssayPhone.state()).notes === 'granted')); }
    await sleep(600); await press('.perm button'); await sleep(1500); await shot('ask-battery'); await tapOn(/^android:id\/button1$/); await until('leave to run', () => js(() => JSON.parse(AssayPhone.state()).battery)); await until('both ticks', () => js(() => document.querySelectorAll('.perm .ok').length === 2)); await shot('allowed'); await press('.dialog footer .main'); await until('the watching note', () => watching() && /Watching 1 alert/.test(notes()));
  });
  // Whatever happened there, the next steps need both permissions.
  if (api >= 33) sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); sh(`dumpsys deviceidle whitelist +${PKG}`); await js(() => { while (window.assayBack()); }).catch(() => {});
  await step('rings with the app closed and the phone asleep', async () => {
    const level = await js(() => { const p = assay.mkt.quotes.get('GOLD').price; for (const a of assay.alerts.list) assay.alerts.remove(a.id); return Math.round(p + 20); }); await alertAt('asleep', level, -1); await sleep(1500); sh('input keyevent KEYCODE_HOME'); await sleep(1500); assert.ok(watching(), 'still watching'); assert.match(sh('dumpsys alarm'), new RegExp(PKG));
    sh('input keyevent KEYCODE_SLEEP'); sh('dumpsys battery unplug'); await sleep(1500); console.log('      doze:', sh('dumpsys deviceidle force-idle').trim()); state.now['GC=F'] = level + 3; const t = Date.now(); await until('the alert', () => /GOLD rose to/.test(notes()), 100000); console.log(`      rang ${((Date.now() - t) / 1000).toFixed(0)} s after the price moved`); assert.match(notes(), /test asleep/); assert.ok(!watching(), 'stops when nothing is left to watch');
    sh('dumpsys deviceidle unforce'); sh('dumpsys battery reset'); sh('input keyevent KEYCODE_WAKEUP'); sh('wm dismiss-keyguard'); await sleep(1000);
  });
  await step('a tap on the alert opens that chart', async () => {
    await js(() => { assay.active.setMarket('EURUSD'); }); sh('cmd statusbar expand-notifications'); await sleep(1500); await shot('note'); await tapOn(/GOLD rose to/); await until('the chart', () => js(() => assay.active.state.market === 'GOLD' && assay.active.chart.count > 100)); assert.match(top(), /MainActivity/); await sleep(800); await shot('opened'); assert.ok(await js(() => assay.mkt.quiet === false));
  });
  await step('goes on after the app is swiped away', async () => {
    const level = 4500; await alertAt('swiped', level, -1); await sleep(1500); const was = pid(); sh('input keyevent KEYCODE_APP_SWITCH'); await sleep(2500); await shot('recents'); swipeUp(); await sleep(2500); sh('input keyevent KEYCODE_HOME'); await sleep(1500); console.log(`      screens left: ${(sh('dumpsys activity activities').match(/ActivityRecord\{[^}]*MainActivity/g) || []).length}, same process: ${pid() === was}`); assert.ok(watching(), 'still watching'); state.now['GC=F'] = level + 2; await until('the alert', () => /test swiped/.test(notes()), 100000);
  });
  await step('comes back when Android kills it', async () => {
    start(); await attach(); const level = 4600; await alertAt('killed', level, -1); await sleep(9000); sh('input keyevent KEYCODE_HOME'); await sleep(1500); const was = pid(); ended.add(was); sh(`run-as ${PKG} kill -9 ${was}`); const again = await until('a new process', () => { const p = pid(); return p && p !== was && watching() ? p : null; }, 200000); console.log(`      process ${was} became ${again}`); state.now['GC=F'] = level + 2; await until('the alert', () => /test killed/.test(notes()), 150000);
  });
  // A WebView from 2023 keeps a font of Play services open, and Android ends the app along with it when Play
  // services restarts, for an update say. Newer ones do not. Needs a virtual phone where adb may be root.
  await step('goes on when Play services restarts', async () => {
    const play = () => { try { return sh('pidof com.google.android.gms.persistent').trim(); } catch { return ''; } }; let root = false; try { root = /uid=0/.test(sh('su 0 id')); } catch { /* a real phone */ } if (!root || !play()) { console.log('      not possible on this phone'); return; }
    start(); await attach(); const level = 4650; await alertAt('play', level, -1); await sleep(8000); sh('input keyevent KEYCODE_HOME'); await sleep(1500); const was = pid(); ended.add(was); console.log(`      held by Assay: ${sh('dumpsys activity providers').split('\n').filter((l) => l.includes(PKG) && /->|s\d+\/\d+ u\d+/.test(l)).map((l) => l.trim().slice(0, 120)).join('; ') || 'nothing'}`);
    sh(`su 0 kill -9 ${play()}`); const t = Date.now(); await sleep(4000); const stayed = pid() === was; await until('watching again', () => watching() && (stayed || pid() !== was), 100000); console.log(`      Assay ${stayed ? 'stayed' : `ended with it, watching again ${((Date.now() - t) / 1000).toFixed(0)} s later`}`); state.now['GC=F'] = level + 2; await until('the alert', () => /test play/.test(notes()), 130000);
  });
  // Android ends apps without a warning.
  await step('keeps what was just made when Android ends the app', async () => {
    start(); await attach(); await js(() => { for (const a of assay.alerts.list) assay.alerts.remove(a.id); assay.active.setMarket('GOLD'); }); await page.waitForFunction(() => assay.active.chart.count > 100); await sleep(1000);
    const line = (id) => js((id) => { const c = assay.active.chart, t = c.bars.t, n = c.count, p = c.bars.c[n - 1]; c.draw.items.push({ id, type: 'trend', color: '#1f4fd8', width: 2, dash: 0, pts: [{ t: t[n - 30], p }, { t: t[n - 5], p: p + 5 }] }); c.draw.book.commit(); }, id), there = async () => { start(); await attach(); await page.waitForFunction(() => assay.active.chart.count > 100); return (await js(() => assay.active.chart.draw.items.map((d) => d.id).filter((x) => x.startsWith('made')))).join(' '); };
    for (let i = 1; i <= 4; i++) { await line(`made${i}`); await sleep(i < 4 ? 6500 : 1500); } let was = pid(); ended.add(was); sh(`run-as ${PKG} kill -9 ${was}`); await sleep(1500); const sudden = await there(); await line('made5'); await sleep(1500); was = pid(); ended.add(was); sh('input keyevent KEYCODE_APP_SWITCH'); await sleep(2500); swipeUp(); await sleep(5000); const gone = pid() !== was, swiped = await there(); console.log(`      four lines, then a sudden end: ${sudden || 'none'}; a fifth, then swiped away${gone ? '' : ' (still running)'}: ${swiped || 'none'}`);
    assert.equal(swiped, 'made1 made2 made3 made4 made5');
  });
  await step('starts again with the phone', async () => {
    start(); await attach(); const level = 4700; await alertAt('restart', level, -1); await sleep(9000); sh('input keyevent KEYCODE_HOME'); await sleep(1000); await device.close().catch(() => {}); adb('reboot'); await sleep(8000); execFileSync('adb', ['wait-for-device', 'shell', 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'], { timeout: 240000 }); roomy(); [device] = await _android.devices(); await until('the watching note', () => watching() && /Watching 1 alert/.test(notes()), 120000); state.now['GC=F'] = level + 2; await until('the alert', () => /test restart/.test(notes()), 180000); sh('input keyevent KEYCODE_WAKEUP'); sh('wm dismiss-keyguard'); sh('settings put system screen_off_timeout 1800000');
  });
  await step('back closes one thing at a time, then steps aside', async () => {
    start(); await attach(); await page.waitForFunction(() => assay.active.chart.count > 100); frame = where(); await js(() => assay.search()); await sleep(600); sh('input keyevent KEYCODE_BACK'); await sleep(700); if (await js(() => Boolean(document.querySelector('.dialog')))) { sh('input keyevent KEYCODE_BACK'); await sleep(700); } assert.equal(await js(() => document.querySelector('.dialog')), null); assert.match(top(), /MainActivity/); await js(() => assay.togglePanel('alerts')); await sleep(300); sh('input keyevent KEYCODE_BACK'); await sleep(700); assert.equal(await js(() => assay.panelId), null); sh('input keyevent KEYCODE_BACK'); await sleep(1500); assert.doesNotMatch(top(), /MainActivity/); start(); await sleep(1500);
  });
  await step('typing, lists, drawing and saving', async () => {
    for (let i = 0; i < 5; i++) { const was = pid(); await find(); sh('input text eurusd'); await sleep(900); sh('input keyevent KEYCODE_BACK'); await sleep(500); assert.equal(pid(), was, `still running after typing ${i + 1} times`); await js(() => { while (window.assayBack()); }); await sleep(300); }
    await find(); sh('input text eurusd'); await sleep(1500); await shot('keyboard'); assert.equal(await js(() => document.querySelector('#market-find').value), 'eurusd'); await press('.pickrow'); await until('the market', () => js(() => assay.active.state.market === 'EURUSD' && !document.querySelector('.dialog')));
    await press('#head-gear'); await press('#pref-candles'); await sleep(600); await shot('list'); await js(() => [...document.querySelectorAll('.menu button')].find((x) => x.textContent === 'Green and red').click()); await sleep(300); assert.equal(await js(() => assay.prefs.candles), 'classic', 'lists work'); await press('.dialog footer .main');
    await js(() => assay.active.setMarket('GOLD')); await page.waitForFunction(() => assay.active.chart.count > 100); 
    // Scrolling and drawing under a real finger. Android may take a touch away that starts at the edge.
    await js(() => { window.__gone = 0; assay.active.chart.over.addEventListener('pointercancel', () => { window.__gone++; }); assay.setMagnet(false); }); const at = () => js(() => ({ right: assay.active.chart.right, spacing: assay.active.chart.spacing, gone: window.__gone })), v0 = await at(), mid = await spot(14, 0.5); await drag({ x: mid.x - 60, y: mid.y }, { x: mid.x + 60, y: mid.y }, 500); await sleep(1500); const v1 = await at(); console.log(`      a 120 pixel drag moved the chart ${((v0.right - v1.right) * v0.spacing).toFixed(0)} pixels, touches taken away: ${v1.gone}`); assert.ok(v0.right - v1.right > 100 / v0.spacing, 'the chart follows the finger'); await js(() => assay.active.chart.latest());
    await js(() => assay.pickTool('trend')); const ends = [await spot(17, 0.35), await spot(5, 0.65)]; await drag(ends[0], ends[1], 700); await sleep(500); const line = await js(() => { const c = assay.active.chart, d = c.draw.items.at(-1); return d && { type: d.type, bars: d.pts.map((q) => Math.round(c.count - 1 - c.indexOf(q.t))), gone: window.__gone }; }); console.log(`      line from bar ${line?.bars.join(' to bar ')} before the newest, touches taken away: ${line?.gone}`); assert.equal(line?.type, 'trend'); assert.ok(Math.abs(line.bars[0] - 17) <= 1 && Math.abs(line.bars[1] - 5) <= 1, 'the line goes where the finger went'); await shot('drawn');
    await js(() => { assay.active.chart.draw.deselect(); assay.pickTool('trend'); }); const y0 = await js(() => assay.active.chart.over.getBoundingClientRect().top + 130), n0 = await js(() => assay.active.chart.draw.items.length); await drag({ x: 12, y: y0 }, { x: 190, y: y0 + 90 }, 500); await sleep(700); console.log(`      from the very edge: ${await js((n) => JSON.stringify({ drawn: assay.active.chart.draw.items.length - n, tool: assay.active.chart.draw.tool, gone: window.__gone }), n0)}, ${/MainActivity/.test(top()) ? 'still in Assay' : 'left Assay'}`); if (!/MainActivity/.test(top())) { start(); await sleep(1200); } await js(() => assay.pickTool(null));
    await js(() => assay.snapshot('save')); await until('the picture', () => /assay-GOLD.*\.png/.test(sh('ls /sdcard/Download')), 15000);
    // A script of the user's own still runs in its sealed worker.
    assert.equal(await js(async () => { const { saveScript } = await import('/js/study-host.js'), s = saveScript({ name: 'Mine', code: 'title("Mine", { pane: "price" });\nplot("Mid", ema(close, 5));' }); assay.active.addStudy(`script:${s.id}`); await new Promise((r) => setTimeout(r, 1500)); const r = [...assay.active.results.values()].at(-1); return r.error?.message || r.out.plots[0].name; }), 'Mid');
  });
  // New wallpaper or theme colours: Android up to 14 gives a running app a new list of packages and forgets the
  // WebView's. Its colour picker and text menu ended the app after that, until Page.mend() put the package back.
  const colours = (i) => { const c = ['FF6A00', '1B6EF3', '2E7D32', 'AD1457', '6A1B9A', '00838F'][i % 6]; sh(`settings put secure theme_customization_overlay_packages '{"android.theme.customization.system_palette":"${c}","android.theme.customization.accent_color":"${c}","android.theme.customization.color_source":"preset","_applied_timestamp":"${Date.now()}"}'`); };
  await step('survives new colours on the phone', async () => {
    start(); await attach(); await page.waitForFunction(() => assay.active.chart.count > 100); const was = pid(), saw = [];
    await js(() => { window.__backs = 0; const f = window.assayShell; window.assayShell = (n, x) => { if (n === 'back') window.__backs++; f(n, x); }; document.body.insertAdjacentHTML('beforeend', '<div id="probe" style="position:fixed;left:60px;top:240px;z-index:99;background:#fff"><input type="color" style="display:block;width:120px;height:70px"><input value="probe" style="display:block;width:200px;font-size:30px"></div>'); });
    for (const [i, wait] of [300, 1500, 5000, 800].entries()) {
      colours(i); await sleep(wait); frame = await until('the page', where);
      await tap(await middle('#probe input')); await sleep(1500); const picker = screen().some((n) => /^Select colou?r$/i.test(n.text)); if (!i) await shot('native-dialog'); assert.equal(pid(), was, `still running after the colour picker, ${wait} ms after the change`); if (picker) { sh('input keyevent KEYCODE_BACK'); await sleep(700); }
      const q = (await px(await middle('#probe input', 1))).join(' '); sh(`input swipe ${q} ${q} 900`); await sleep(1500); const words = /PopupWindow/.test(sh('dumpsys window windows')); if (!i) await shot('text-menu'); assert.equal(pid(), was, `still running after the text menu, ${wait} ms after the change`); saw.push(`${picker ? 'picker' : '-'} ${words ? 'menu' : '-'}`); await js(() => document.activeElement?.blur()); await sleep(600);
    }
    console.log(`      seen: ${saw.join(', ')}; screen rebuilt ${await js(() => window.__backs)} times`); await js(() => document.querySelector('#probe').remove()); assert.ok(saw.filter((x) => x === 'picker menu').length >= 3, 'both came up');
  });
  // A fresh start, also right when the colours change.
  await step('opens again and again', async () => {
    const waits = [];
    for (let i = 0; i < Number(process.env.ASSAY_AGAIN || 2); i++) {
      quit(); await sleep(1200); const wait = [0, 700, 1500, 2500, 4000][i % 5]; waits.push(wait); sh(`am start -W -n ${PKG}/.MainActivity --es standIn ${i % 2 ? yahoo : "''"}`); const was = pid(); await sleep(wait); colours(i); await attach(); await page.waitForFunction(() => window.assay?.active?.chart.count > 100, null, { timeout: 30000 }).catch((e) => { if (i % 2) throw e; }); await sleep(3000); assert.equal(pid(), was, `still running, round ${i + 1}, colours changed ${wait} ms after opening`);
    }
    start(); await attach(); frame = await until('the page', where);
  });
  await step('sideways and in the dark', async () => {
    sh('settings put system accelerometer_rotation 0'); sh('settings put system user_rotation 1'); await sleep(2500); await shot('sideways'); assert.ok(await js(() => innerWidth > innerHeight && document.querySelector('.cell').clientHeight / innerHeight > 0.55)); sh('settings put system user_rotation 0'); sh('cmd uimode night yes'); await sleep(2000); assert.equal(await js(() => document.documentElement.dataset.mode), 'dark'); await shot('dark'); sh('cmd uimode night no'); await sleep(1500);
  });
  await step('takes the prices of a PC with MetaTrader', async () => {
    const b = await chromium.launch(process.env.CI ? { channel: 'chrome' } : {}), pc = await require('./ui.cjs').desktop(b, { grant: 'granted' });
    try {
      await pc.waitForSelector('.source.live', { timeout: 20000 }); await pc.evaluate(() => assay.useSource('mt5')); await pc.waitForFunction(() => assay.mkt.feed.id === 'mt5' && assay.active.chart.count > 1000); await pc.evaluate(() => assay.host.start()); const at = await pc.evaluate(() => ({ ...assay.host.where, code: assay.host.own.code }));
      frame = where(); await press('.source'); await press('.src .btn'); const found = await until('the PC or a place for its address', async () => (await middle('input[name=pc]') ? 'found by itself' : await middle('#pc-host') ? 'address typed' : null), 12000); console.log(`      PC ${found}`); await js(([h, c]) => { const i = document.querySelector('#pc-host'); if (i) i.value = h; document.querySelector('#pc-code').value = c; }, [`${HOST}:${at.port}`, at.code]); await shot('connect'); await js(() => document.querySelectorAll('.dialog')[1].querySelector('footer .main').click()); await page.waitForFunction(() => assay.mkt.feed.id === 'pc' && assay.active.chart.count > 1000, null, { timeout: 25000 });
      const last = (p) => p.evaluate(async () => { const b = (await assay.mkt.load('GOLD', '15m')).bars, k = b.t.length - 2; return [b.t[k], b.o[k], b.c[k]].map((x) => Number(x.toFixed(4))); }); assert.deepEqual(await last(page), await last(pc)); await js(() => assay.setTf('1s')); await page.waitForFunction(() => assay.active.chart.tf === '1s' && assay.active.chart.count > 100); await sleep(2500); await shot('mt5-seconds'); await js(() => assay.alerts.quick('GOLD', 9999)); await pc.waitForFunction(() => assay.alerts.list.some((a) => a.price === 9999), null, { timeout: 10000 });
    } finally { await pc.stop(); await b.close(); }
    await page.waitForFunction(() => assay.mkt.feed.id === 'yahoo', null, { timeout: 40000 }); await shot('pc-gone');
  });
  await step('a link from outside opens that chart, and nonsense does nothing', async () => {
    start(); await attach(); sh('input keyevent KEYCODE_HOME'); await sleep(1500); const go = (u) => sh(`am start -W -a android.intent.action.VIEW -d '${u}'`); go('assay://show?m=GBPUSD&tf=1h'); await until('the chart', () => js(() => assay.active.state.market === 'GBPUSD' && assay.active.state.tf === '1h' && assay.active.chart.count > 50)); go('assay://show?m=__proto__&tf=9x'); go('assay:nonsense'); await sleep(1200); assert.deepEqual(await js(() => [assay.active.state.market, assay.active.state.tf]), ['GBPUSD', '1h']); assert.match(top(), /MainActivity/);
  });
  // With the ntfy app at hand (its APK in ASSAY_NTFY) and the internet: the setup link, the message as
  // Assay sends it, and the tap that leads back. This build of ntfy has no Google push, so the topic it
  // listens to is added by hand.
  if (process.env.ASSAY_NTFY) await step('works with the real ntfy', async () => {
    const word = () => `assay-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 8)}`, topic = word(), other = word(); start(); await attach(); assert.equal(await js((t) => AssayPhone.open(`ntfy://ntfy.sh/${t}`), topic), false, 'says so when ntfy is missing');
    adb('install', '-r', process.env.ASSAY_NTFY); if (api >= 33) sh('pm grant io.heckel.ntfy android.permission.POST_NOTIFICATIONS'); sh('dumpsys deviceidle whitelist +io.heckel.ntfy'); assert.equal(await js((t) => AssayPhone.open(`ntfy://ntfy.sh/${t}?display=Assay`), topic), true); await sleep(6000); await shot('ntfy'); assert.match(top(), /io\.heckel\.ntfy/); let words = ''; await until('the topic in ntfy', () => { words = screen().map((n) => n.text).filter(Boolean).join(' | '); return /^Assay \| /.test(words); }, 9000).catch((e) => { throw new Error(`${e.message}; there is: ${words.slice(0, 500)}`); });
    sh('input keyevent KEYCODE_BACK'); await sleep(1500); if (!/heckel/.test(top())) sh('monkey -p io.heckel.ntfy -c android.intent.category.LAUNCHER 1'); await sleep(1500); await tapOn(/id\/fab/); await sleep(1500); await shot('ntfy-add'); sh(`input text ${other}`); await sleep(800); await tapOn(/^Subscribe$/i); await sleep(7000); await shot('ntfy-joined'); sh('input keyevent KEYCODE_HOME'); await sleep(1500);
    const say = () => fetch('https://ntfy.sh/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic: other, title: 'AUDUSD rose to 0.65000', message: 'Price alert', priority: 4, click: 'assay://show?m=AUDUSD&tf=5m' }) });
    let sent = 0, r, t; const here = () => /AUDUSD rose to 0\.65000/.test(notes()); while (sent < 5 && !here()) { t = Date.now(); r = await say(); sent++; assert.equal(r.status, 200, 'ntfy.sh takes the message as Assay sends it'); await until('the message', here, 12000).catch(() => {}); } assert.ok(here(), 'the message is on the phone'); console.log(`      arrived ${((Date.now() - t) / 1000).toFixed(0)} s after sending, message ${sent}`);
    sh('cmd statusbar expand-notifications'); await sleep(1500); await shot('ntfy-note'); await tapOn(/AUDUSD rose to/); await until('the chart', () => js(() => assay.active.state.market === 'AUDUSD' && assay.active.state.tf === '5m')); assert.match(top(), /MainActivity/); await sleep(1000); await shot('from-ntfy');
  });
  // The real Yahoo, straight from the phone. It may refuse a data centre, so this only reports.
  try {
    quit(); await sleep(5000); sh(`am start -W -n ${PKG}/.MainActivity --es standIn ''`); await attach(); await js(() => { assay.useSource('yahoo'); assay.active.setMarket('GOLD'); }); await page.waitForFunction(() => assay.active.chart.count > 100 && assay.mkt.quotes.get('GOLD')?.price, null, { timeout: 30000 }); await sleep(2500); await shot('real-yahoo');
    console.log(`      the real Yahoo: ${JSON.stringify(await js(() => { const q = assay.mkt.quotes.get('GOLD'), c = assay.active.chart; return { price: q.price, minutesOld: Math.round((Date.now() / 1000 - q.time) / 60), bars: c.count, lastBar: new Date(c.bars.t.at(-1) * 1000).toISOString(), eurusd: assay.mkt.quotes.get('EURUSD')?.price }; }))}`);
  } catch (e) { console.log(`      the real Yahoo did not answer here: ${await js(() => assay.mkt.error?.message).catch(() => '')} ${e.message.split('\n')[0]}`); await shot('real-yahoo-failed'); }
  // The build people install: no way in for a debugger, no stand-in for Yahoo, real prices.
  const real = path.join(__dirname, '../android/build/assay.apk');
  if (fs.existsSync(real)) await step('the release build opens on real prices', async () => {
    quit(); adb('uninstall', PKG); adb('install', real); const before = state.hits.length; start(); let words = '';
    await until('prices', () => { words = ui().replace(/<node [^>]*?text="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*>/g, '$1 $2 | ').replace(/<[^>]+>/g, ''); return /GOLD/.test(words) && /Yahoo/.test(words) && /\d,\d{3}\.\d/.test(words) && !/Not live/.test(words); }, 60000).catch((e) => { throw new Error(`${e.message}; there is: ${words.slice(0, 400)}`); });
    await sleep(4000); await shot('release'); console.log(`      gold there: ${/GOLD[^|]*\|?[^\d]*(\d,\d{3}\.\d)/.exec(words)?.[1]}`); assert.equal(state.hits.length, before, 'asks the real Yahoo only'); assert.throws(() => sh(`run-as ${PKG} id`));
    // Android's own test images let a debugger into every WebView, whatever the app says. So here the closed app can be watched on Yahoo's own price.
    if (sh('getprop ro.build.type').trim() === 'user') { assert.doesNotMatch(sh('cat /proc/net/unix'), new RegExp(`webview_devtools_remote_${pid()}\\b`)); return; }
    if (api >= 33) sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); sh(`dumpsys deviceidle whitelist +${PKG}`); await attach(); const price = await js(() => assay.mkt.quotes.get('GOLD').price); await alertAt('far', price * 2, -1); await until('the watching note', () => watching() && /Watching 1 alert/.test(notes())); sh('input keyevent KEYCODE_HOME'); await sleep(2500); await alertAt('near', Math.round(price - 20), -1); const t = Date.now(); await until('the alert', () => /test near/.test(notes()), 330000); console.log(`      closed, it rang ${((Date.now() - t) / 1000).toFixed(0)} s later on Yahoo's own price`);
  });
  await step('nothing crashed and the page logged no errors', async () => {
    const said = adb('logcat', '-d').split('\n').filter((l) => / E AssayPage/.test(l) && !/403|404/.test(l)), all = losses(), lost = all.filter((l) => !l.play); if (all.length > lost.length) console.log(`      ended along with Play services: ${all.length - lost.length}`); for (const l of lost.filter((l) => !told.has(l.id))) console.log(`      process ${l.id} ended:\n      ${l.lines.join('\n      ')}`);
    assert.deepEqual(said, []); assert.deepEqual(lost.map((l) => l.id), [], 'no process of Assay ended by itself');
  });
  site.kill(); server.close(); await device?.close().catch(() => {}); console.log(bad ? `${bad} failed` : 'the app works on this phone'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
