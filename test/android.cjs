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
async function step(name, f) { if (only && !only.test(name)) return; const t = Date.now(); try { await f(); console.log(`ok    ${name}  (${((Date.now() - t) / 1000).toFixed(0)} s)`); } catch (e) { bad++; console.log(`FAIL  ${name}\n      ${String(e.stack || e).split('\n').slice(0, 5).join('\n      ')}`); console.log(`      page: ${await Promise.race([js(() => JSON.stringify({ size: [innerWidth, innerHeight], chart: document.querySelector('.cell')?.clientHeight, feed: assay.mkt.feed.id, error: assay.mkt.error?.message, alerts: assay.alerts.list.map((a) => [a.id, a.active]), open: [...document.querySelectorAll('.dialog, #panel:not([hidden]), .menu, .toast')].map((d) => d.textContent.slice(0, 160)) })).catch((e) => e.message), sleep(4000)])}`); await shot(`fail-${name.replace(/\W+/g, '-').slice(0, 40)}`); try { sh('cmd statusbar collapse'); } catch { /* not vital */ } } }
// Real touches, through Android itself. x and y are the page's own measures.
let frame = null;
function where() { sh('uiautomator dump /sdcard/ui.xml'); const m = /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(sh('cat /sdcard/ui.xml')); assert.ok(m, 'the page is on the screen'); return m.slice(1).map(Number); }
async function px(p) { const k = await js(() => devicePixelRatio); return [Math.round(frame[0] + p.x * k), Math.round(frame[1] + p.y * k)]; }
const tap = async (p) => sh(`input tap ${(await px(p)).join(' ')}`), drag = async (a, b, ms = 300) => sh(`input swipe ${(await px(a)).join(' ')} ${(await px(b)).join(' ')} ${ms}`);
const middle = (sel, i = 0) => js(([sel, i]) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.offsetParent)[i], r = e?.getBoundingClientRect(); return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, [sel, i]);
const press = async (sel, i) => { const p = await until(sel, () => middle(sel, i)); await tap(p); await sleep(350); };
const spot = (back, f) => js(([back, f]) => { const c = assay.active.chart, r = c.over.getBoundingClientRect(); return { x: r.left + c.xOf(c.count - 1 - back), y: r.top + c.main.y + c.main.h * f }; }, [back, f]);
// Things outside the page: Android's own dialogs, lists and notes. what: a pattern for the text or the id.
const screen = () => { sh('uiautomator dump /sdcard/ui.xml'); return [...sh('cat /sdcard/ui.xml').matchAll(/<node [^>]*?text="([^"]*)" resource-id="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].map((m) => ({ text: m[1], id: m[2], x: (Number(m[3]) + Number(m[5])) / 2, y: (Number(m[4]) + Number(m[6])) / 2, high: m[6] - m[4] })).filter((n) => n.high > 0); };
const tapOn = async (what, ms = 12000) => { let seen = []; const n = await until(`"${what.source}" on the screen`, () => { seen = screen(); return seen.find((n) => what.test(n.text) || what.test(n.id)); }, ms).catch((e) => { throw new Error(`${e.message}; there is: ${seen.map((n) => n.text || n.id).filter(Boolean).slice(0, 24).join(' | ')}`); }); sh(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`); };
const notes = () => sh('dumpsys notification --noredact'), pid = () => { try { return sh(`pidof ${PKG}`).trim(); } catch { return ''; } }, watching = () => /isForeground=true/.test(sh(`dumpsys activity services ${PKG}`));
const top = () => /(?:topResumedActivity|mResumedActivity|ResumedActivity).*/.exec(sh('dumpsys activity activities'))?.[0] || '';
const alertAt = (id, price, side) => js(([id, price, side]) => { assay.alerts.save({ id, market: 'GOLD', kind: 'price', op: 'cross', price, side, src: 'yahoo', repeat: 'once', note: `test ${id}`, active: true, created: Date.now() / 1000, seen: Date.now() / 1000 }); }, [id, price, side]);

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { server, state } = await import('./fake/yahoo.mjs'); await new Promise((r) => server.listen(0, '0.0.0.0', r)); const yahoo = `http://${HOST}:${server.address().port}`;
  const site = spawn(process.execPath, [path.join(__dirname, '../server.mjs')], { env: { ...process.env, PORT: '4173' }, stdio: 'ignore' });
  [device] = await _android.devices(); assert.ok(device, 'adb sees a phone'); const api = Number(sh('getprop ro.build.version.sdk')); console.log(`${device.model()}, Android API ${api}, WebView ${/versionName=(\S+)/.exec(sh('dumpsys package com.google.android.webview'))?.[1] || '?'}`);
  sh('input keyevent KEYCODE_WAKEUP'); sh('wm dismiss-keyguard'); try { adb('uninstall', PKG); } catch { /* first time */ } adb('install', path.join(__dirname, '../android/build/assay-debug.apk')); adb('logcat', '-c');
  // Out of the box an old Android has an old WebView. The app must say so instead of showing nothing.
  if (Number(/versionName=(\d+)/.exec(sh('dumpsys package com.google.android.webview'))?.[1] || 999) < 111) {
    await step('asks for a newer WebView', async () => { sh(`am start -W -n ${PKG}/.MainActivity`); await sleep(3000); sh('uiautomator dump /sdcard/ui.xml'); const ui = sh('cat /sdcard/ui.xml'); await shot('too-old'); assert.match(ui, /One update first/); assert.match(ui, /Open the Play Store/i); assert.equal(adb('logcat', '-d').split('\n').filter((l) => /FATAL EXCEPTION/.test(l)).length, 0); });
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
    const level = 4500; await alertAt('swiped', level, -1); await sleep(1500); const was = pid(); sh('input keyevent KEYCODE_APP_SWITCH'); await sleep(2500); await shot('recents'); const s = /(\d+)x(\d+)/.exec(sh('wm size')).slice(1).map(Number); sh(`input swipe ${s[0] / 2} ${Math.round(s[1] * 0.45)} ${s[0] / 2} 60 180`); await sleep(2500); sh('input keyevent KEYCODE_HOME'); await sleep(1500); console.log(`      screens left: ${(sh('dumpsys activity activities').match(/ActivityRecord\{[^}]*MainActivity/g) || []).length}, same process: ${pid() === was}`); assert.ok(watching(), 'still watching'); state.now['GC=F'] = level + 2; await until('the alert', () => /test swiped/.test(notes()), 100000);
  });
  await step('comes back when Android kills it', async () => {
    start(); await attach(); const level = 4600; await alertAt('killed', level, -1); await sleep(9000); sh('input keyevent KEYCODE_HOME'); await sleep(1500); const was = pid(); sh(`run-as ${PKG} kill -9 ${was}`); const again = await until('a new process', () => { const p = pid(); return p && p !== was && watching() ? p : null; }, 200000); console.log(`      process ${was} became ${again}`); state.now['GC=F'] = level + 2; await until('the alert', () => /test killed/.test(notes()), 150000);
  });
  await step('starts again with the phone', async () => {
    start(); await attach(); const level = 4700; await alertAt('restart', level, -1); await sleep(9000); sh('input keyevent KEYCODE_HOME'); await sleep(1000); await device.close().catch(() => {}); adb('reboot'); await sleep(8000); execFileSync('adb', ['wait-for-device', 'shell', 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'], { timeout: 240000 }); [device] = await _android.devices(); await until('the watching note', () => watching() && /Watching 1 alert/.test(notes()), 120000); state.now['GC=F'] = level + 2; await until('the alert', () => /test restart/.test(notes()), 180000); sh('input keyevent KEYCODE_WAKEUP'); sh('wm dismiss-keyguard'); sh('settings put system screen_off_timeout 1800000');
  });
  await step('back closes one thing at a time, then steps aside', async () => {
    start(); await attach(); await page.waitForFunction(() => assay.active.chart.count > 100); frame = where(); await js(() => assay.search()); await sleep(600); sh('input keyevent KEYCODE_BACK'); await sleep(700); if (await js(() => Boolean(document.querySelector('.dialog')))) { sh('input keyevent KEYCODE_BACK'); await sleep(700); } assert.equal(await js(() => document.querySelector('.dialog')), null); assert.match(top(), /MainActivity/); await js(() => assay.togglePanel('alerts')); await sleep(300); sh('input keyevent KEYCODE_BACK'); await sleep(700); assert.equal(await js(() => assay.panelId), null); sh('input keyevent KEYCODE_BACK'); await sleep(1500); assert.doesNotMatch(top(), /MainActivity/); start(); await sleep(1500);
  });
  await step('typing, lists, drawing and saving', async () => {
    await press('.who'); await press('#market-find'); await sleep(1500); const tall = await js(() => innerHeight); sh('input text euro'); await sleep(1200); await shot('keyboard'); assert.ok(tall < await js(() => screen.height) * 0.75, `the keyboard makes room: ${tall}`); assert.equal(await js(() => document.querySelector('#market-find').value), 'euro'); await press('.pickrow'); await until('the market', () => js(() => assay.active.state.market === 'EURUSD' && !document.querySelector('.dialog')));
    await press('#head-gear'); await press('#pref-candles'); await sleep(1200); await shot('list'); await tapOn(/^Green and red$/); await sleep(800); assert.equal(await js(() => assay.prefs.candles), 'classic', 'the phone\'s own list works'); await press('.dialog footer .main');
    await js(() => assay.active.setMarket('GOLD')); await page.waitForFunction(() => assay.active.chart.count > 100); await js(() => assay.pickTool('trend')); await drag(await spot(25, 0.3), await spot(8, 0.6), 700); await sleep(500); assert.equal(await js(() => assay.active.chart.draw.items.at(-1)?.type), 'trend'); await shot('drawn');
    await js(() => assay.snapshot('save')); await until('the picture', () => /assay-GOLD.*\.png/.test(sh('ls /sdcard/Download')), 15000);
    // A script of the user's own still runs in its sealed worker.
    assert.equal(await js(async () => { const { saveScript } = await import('/js/study-host.js'), s = saveScript({ name: 'Mine', code: 'title("Mine", { pane: "price" });\nplot("Mid", ema(close, 5));' }); assay.active.addStudy(`script:${s.id}`); await new Promise((r) => setTimeout(r, 1500)); const r = [...assay.active.results.values()].at(-1); return r.error?.message || r.out.plots[0].name; }), 'Mid');
  });
  await step('sideways and in the dark', async () => {
    sh('settings put system accelerometer_rotation 0'); sh('settings put system user_rotation 1'); await sleep(2500); await shot('sideways'); assert.ok(await js(() => innerWidth > innerHeight && document.querySelector('.cell').clientHeight / innerHeight > 0.55)); sh('settings put system user_rotation 0'); sh('cmd uimode night yes'); await sleep(2000); assert.equal(await js(() => document.documentElement.dataset.mode), 'dark'); await shot('dark'); sh('cmd uimode night no'); await sleep(1500);
  });
  await step('takes the prices of a PC with MetaTrader', async () => {
    const b = await chromium.launch(process.env.CI ? { channel: 'chrome' } : {}), pc = await require('./ui.cjs').desktop(b, { grant: 'granted' });
    try {
      await pc.waitForSelector('.source.live', { timeout: 20000 }); await pc.evaluate(() => assay.useSource('mt5')); await pc.waitForFunction(() => assay.mkt.feed.id === 'mt5' && assay.active.chart.count > 1000); await pc.evaluate(() => assay.host.start()); const at = await pc.evaluate(() => ({ ...assay.host.where, code: assay.host.own.code }));
      frame = where(); await press('.source'); await press('.src .btn'); await until('the address', () => middle('#pc-host'), 12000); await js(([h, c]) => { document.querySelector('#pc-host').value = h; document.querySelector('#pc-code').value = c; }, [`${HOST}:${at.port}`, at.code]); await shot('connect'); await js(() => document.querySelectorAll('.dialog')[1].querySelector('footer .main').click()); await page.waitForFunction(() => assay.mkt.feed.id === 'pc' && assay.active.chart.count > 1000, null, { timeout: 25000 });
      const last = (p) => p.evaluate(async () => { const b = (await assay.mkt.load('GOLD', '15m')).bars, k = b.t.length - 2; return [b.t[k], b.o[k], b.c[k]].map((x) => Number(x.toFixed(4))); }); assert.deepEqual(await last(page), await last(pc)); await js(() => assay.setTf('1s')); await page.waitForFunction(() => assay.active.chart.tf === '1s' && assay.active.chart.count > 100); await sleep(2500); await shot('mt5-seconds'); await js(() => assay.alerts.quick('GOLD', 9999)); await pc.waitForFunction(() => assay.alerts.list.some((a) => a.price === 9999), null, { timeout: 10000 });
    } finally { await pc.stop(); await b.close(); }
    await page.waitForFunction(() => assay.mkt.feed.id === 'yahoo', null, { timeout: 40000 }); await shot('pc-gone');
  });
  // With the ntfy app at hand (its APK in ASSAY_NTFY) and the internet: the way a PC's alert really comes.
  if (process.env.ASSAY_NTFY) await step('gets a PC alert through the real ntfy', async () => {
    const topic = `assay-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 8)}`; start(); await attach(); assert.equal(await js((t) => AssayPhone.open(`ntfy://ntfy.sh/${t}`), topic), false, 'says so when ntfy is missing');
    adb('install', '-r', process.env.ASSAY_NTFY); if (api >= 33) sh('pm grant io.heckel.ntfy android.permission.POST_NOTIFICATIONS'); assert.equal(await js((t) => AssayPhone.open(`ntfy://ntfy.sh/${t}?display=Assay`), topic), true); await sleep(6000); await shot('ntfy'); assert.match(top(), /io\.heckel\.ntfy/); sh('input keyevent KEYCODE_HOME'); await sleep(2000);
    // A phone that has just joined only gets what is sent after it is connected, so send until one arrives.
    const say = () => fetch('https://ntfy.sh/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic, title: 'GBPUSD rose to 1.41000', message: 'Price alert', priority: 4, click: 'assay://show?m=GBPUSD&tf=1h' }) });
    let sent = 0, r, t; const here = () => /GBPUSD rose to 1\.41000/.test(notes()); while (sent < 6 && !here()) { t = Date.now(); r = await say(); sent++; assert.equal(r.status, 200, 'ntfy.sh takes the message as Assay sends it'); await until('the message', here, 12000).catch(() => {}); } if (!here()) { console.log(sh('dumpsys activity services io.heckel.ntfy').split('\n').slice(0, 14).join('\n')); console.log(adb('logcat', '-d').split('\n').filter((l) => /ntfy/i.test(l)).slice(-14).join('\n')); } assert.ok(here(), 'the message is on the phone'); console.log(`      arrived ${((Date.now() - t) / 1000).toFixed(0)} s after sending, message ${sent}`);
    sh('cmd statusbar expand-notifications'); await sleep(1500); await shot('ntfy-note'); await tapOn(/GBPUSD rose to/); await until('the chart', () => js(() => assay.active.state.market === 'GBPUSD' && assay.active.state.tf === '1h')); assert.match(top(), /MainActivity/); await sleep(1000); await shot('from-ntfy');
  });
  // The real Yahoo, straight from the phone. It may refuse a data centre, so this only reports.
  try {
    sh(`am force-stop ${PKG}`); await sleep(5000); sh(`am start -W -n ${PKG}/.MainActivity --es standIn ''`); await attach(); await js(() => { assay.useSource('yahoo'); assay.active.setMarket('GOLD'); }); await page.waitForFunction(() => assay.active.chart.count > 100 && assay.mkt.quotes.get('GOLD')?.price, null, { timeout: 30000 }); await sleep(2500); await shot('real-yahoo');
    console.log(`      the real Yahoo: ${JSON.stringify(await js(() => { const q = assay.mkt.quotes.get('GOLD'), c = assay.active.chart; return { price: q.price, minutesOld: Math.round((Date.now() / 1000 - q.time) / 60), bars: c.count, lastBar: new Date(c.bars.t.at(-1) * 1000).toISOString(), eurusd: assay.mkt.quotes.get('EURUSD')?.price }; }))}`);
  } catch (e) { console.log(`      the real Yahoo did not answer here: ${await js(() => assay.mkt.error?.message).catch(() => '')} ${e.message.split('\n')[0]}`); await shot('real-yahoo-failed'); }
  await step('nothing crashed and the page logged no errors', async () => { const log = adb('logcat', '-d'), crash = log.split('\n').filter((l) => /FATAL EXCEPTION|ANR in|did not then call/.test(l) && !/com\.google|com\.android/.test(l)), said = log.split('\n').filter((l) => / E AssayPage/.test(l)); assert.deepEqual(crash, []); assert.deepEqual(said.filter((l) => !/403|404/.test(l)), []); });
  site.kill(); server.close(); await device?.close().catch(() => {}); console.log(bad ? `${bad} failed` : 'the app works on this phone'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
