// Temporary: does a blank page hold Play services too?
const { execFileSync } = require('node:child_process'); const PKG = 'io.github.codewithsohaib.assay';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', timeout: 90000, maxBuffer: 1 << 26 }), sh = (c) => { try { return adb('shell', c); } catch (e) { return `(${e.message.split('\n')[0]})`; } }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  console.log(`sdk ${sh('getprop ro.build.version.sdk').trim()} WebView ${/versionName=(\S+)/.exec(sh('dumpsys package com.google.android.webview'))?.[1]}`); adb('install', 'android/build/assay-debug.apk'); adb('logcat', '-G', '16M');
  for (let i = 0; i < 3; i++) { sh(`am start -W -n ${PKG}/.MainActivity`); await sleep(i ? 6000 : 15000); const was = sh(`pidof ${PKG}`).trim(); console.log(`round ${i + 1}: process ${was}, held: ${sh('dumpsys activity providers').split('\n').filter((l) => l.includes(PKG) && /->|s\d+\/\d+ u\d+/.test(l)).map((l) => l.trim().slice(0, 140)).join('; ') || 'nothing'}`); console.log(`  ${sh(`su 0 kill -9 $(pidof com.google.android.gms.persistent)`).trim() || 'Play services ended'}`); await sleep(5000); console.log(`  Assay's process now: ${sh(`pidof ${PKG}`).trim() || 'none'}`); await sleep(15000); }
  console.log(adb('logcat', '-d', '-b', 'events,system').split('\n').filter((l) => l.includes(PKG) && /am_kill|Killing/.test(l)).slice(-8).map((l) => l.slice(0, 260)).join('\n')); console.log('##[end');
})();
