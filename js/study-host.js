// Runs studies: built-in ones here, your scripts in a worker with no access to the
// page, so a broken or endless script cannot take the app down.
import { TA, taLib } from './ta.js';
import { studyRuntime, API_NAMES } from './study-api.js';
import { STUDIES } from './studies.js';
import { store } from './store.js';
import { uid } from './util.js';

const run = studyRuntime(TA);
const TIMEOUT = 5000;

export class ScriptError extends Error {
  constructor(message, line = null) { super(message); this.line = line; }
}

class Runner {
  constructor(code) {
    this.code = code; this.jobs = new Map(); this.next = 1; this.failed = null;
    // Scripts get bars in and drawings out, nothing else: no network, no storage.
    const shut = `for(const k of ['fetch','XMLHttpRequest','WebSocket','WebSocketStream','WebTransport','EventSource','importScripts','Worker','SharedWorker','indexedDB','caches','BroadcastChannel'])for(let o=self;o;o=Object.getPrototypeOf(o))if(Object.prototype.hasOwnProperty.call(o,k))try{Object.defineProperty(o,k,{value:undefined,writable:false,configurable:false})}catch(e){}\n`;
    const head = `"use strict";${shut}const TA=(${taLib.toString()})();const run=(${studyRuntime.toString()})(TA);\nonmessage=(e)=>{const{id,data,values,env}=e.data;try{postMessage({id,out:run(user,data,values,env)})}catch(x){postMessage({id,error:{message:String(x&&x.message||x),stack:String(x&&x.stack||'')}})}};\nfunction user(__api){const{${API_NAMES.join(',')}}=__api;{\n`;
    this.offset = head.split('\n').length - 1;
    this.lines = code.split('\n').length;
    this.url = URL.createObjectURL(new Blob([head, code, '\n}}\npostMessage({ready:true});'], { type: 'text/javascript' }));
    this.worker = new Worker(this.url);
    this.worker.onmessage = (e) => this.done(e.data);
    this.worker.onerror = (e) => { e.preventDefault?.(); this.fail(new ScriptError((e.message || 'The script could not start').replace(/^Uncaught (\w*Error: )?/, ''), this.lineOf(e.lineno))); };
  }
  lineOf(n) { if (!n) return null; const k = n - this.offset; return k < 1 ? null : Math.min(k, this.lines); }
  fail(error) { this.failed = error; for (const j of this.jobs.values()) { clearTimeout(j.timer); j.rej(error); } this.jobs.clear(); this.stop(); }
  done({ id, out, error }) {
    const j = this.jobs.get(id);
    if (!j) return;
    this.jobs.delete(id); clearTimeout(j.timer);
    if (!error) { j.res(out); return; }
    let line = null;
    for (const m of error.stack.matchAll(/:(\d+):\d+\)?$/gm)) { const k = Number(m[1]) - this.offset; if (k >= 1 && k <= this.lines) { line = k; break; } }
    j.rej(new ScriptError(error.message, line));
  }
  run(data, values, env) {
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((res, rej) => {
      const id = this.next++, timer = setTimeout(() => this.fail(new ScriptError('The script ran for more than 5 seconds. Look for a loop that never ends.')), TIMEOUT);
      this.jobs.set(id, { res, rej, timer });
      this.worker.postMessage({ id, data, values, env });
    });
  }
  stop() { this.worker.terminate(); URL.revokeObjectURL(this.url); }
}

const runners = new Map();
export function runCode(key, code, data, values, env) {
  let r = runners.get(key);
  if (!r || r.code !== code || r.failed) { r?.stop(); r = new Runner(code); runners.set(key, r); }
  return r.run(data, values, env);
}
export function dropRunner(key) { runners.get(key)?.stop(); runners.delete(key); }

// ---------- scripts ----------
export const isScript = (ref) => ref.startsWith('script:');
export const scriptOf = (ref) => store.get(`script-${ref.slice(7)}`);
export const scripts = () => store.all('script-').sort((a, b) => a.name.localeCompare(b.name));
export function saveScript(s) { const x = { ...s, id: s.id || uid(), updated: Date.now() }; store.set(`script-${x.id}`, x); return x; }

export function studyInfo(ref) {
  if (!isScript(ref)) { const s = STUDIES[ref]; return s ? { ref, name: s.name, about: s.about, group: s.group, tags: s.tags || '' } : { ref, name: 'Unknown study', about: '', group: '', missing: true }; }
  const s = scriptOf(ref);
  return s ? { ref, name: s.name, about: s.about || 'Your script', group: 'My scripts', tags: 'script custom', script: true } : { ref, name: 'Deleted script', about: 'This script no longer exists.', group: 'My scripts', script: true, missing: true };
}

// A built-in study answers at once, a script through a promise.
export function compute(ref, data, values, env) {
  if (!isScript(ref)) { const s = STUDIES[ref]; if (!s) throw new ScriptError('This study no longer exists.'); return run(s.run, data, values, env); }
  const s = scriptOf(ref);
  if (!s) return Promise.reject(new ScriptError('This script was deleted.'));
  return runCode(ref, s.code, data, values, env);
}

// Made-up bars, only to learn which settings, plots and events a study has.
let demo = null;
function demoData() {
  if (demo) return demo;
  const n = 420, d = {};
  for (const k of ['t', 'o', 'h', 'l', 'c', 'v', 'day', 'week']) d[k] = new Float64Array(n);
  for (let i = 0; i < n; i++) { const p = 100 + 8 * Math.sin(i / 19) + 3 * Math.sin(i / 5), q = 100 + 8 * Math.sin((i + 1) / 19) + 3 * Math.sin((i + 1) / 5); d.t[i] = 1767571200 + i * 900; d.o[i] = p; d.c[i] = q; d.h[i] = Math.max(p, q) + 0.4; d.l[i] = Math.min(p, q) - 0.4; d.v[i] = 500 + 300 * Math.sin(i); d.day[i] = Math.floor(d.t[i] / 86400); d.week[i] = Math.floor((d.day[i] + 3) / 7); }
  return (demo = d);
}
export async function describe(ref, values = {}) { return compute(ref, demoData(), values, { tf: 900, market: { id: 'GOLD', kind: 'metal', open: ['08:20', 'America/New_York'], digits: 1 } }); }
export const tryCode = (code) => runCode('draft', code, demoData(), {}, { tf: 900, market: { id: 'GOLD', kind: 'metal', open: ['08:20', 'America/New_York'], digits: 1 } });
