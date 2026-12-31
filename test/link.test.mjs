// Drives the real listening program: who may ask, what is refused, and how a phone finds it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import dgram from 'node:dgram';
import { runPython } from '../js/feed/python.js';
import { DOOR } from '../js/door.js';
import { PcLink, keyOf, letters, tidyCode, showCode } from '../js/link.js';

const send = ({ url, body, sign, method = 'POST' }) => new Promise((res) => { const q = http.request(url, { method, headers: { ...(sign ? { 'X-Sign': sign } : {}), 'Content-Length': Buffer.byteLength(body || '') } }, (r) => { let t = ''; r.setEncoding('utf8'); r.on('data', (d) => { t += d; }); r.on('end', () => res({ status: r.statusCode, sign: r.headers['x-sign'], text: t })); }); q.on('error', () => res({ status: 0 })); q.end(body); });
const run = (cmd, args) => { const p = spawn(cmd === 'python' ? process.env.ASSAY_PY || 'python3' : cmd, args); p.stdout.setEncoding('utf8'); return p; };
const code = letters(8), key = await keyOf(code), heard = [];
assert.match(code, /^[A-HJ-NP-Z2-9]{8}$/); assert.equal(await keyOf(showCode(code).toLowerCase()), key, 'spaces and small letters do not matter'); assert.equal(tidyCode(' ab-c 2 '), 'ABC2'); assert.notEqual(await keyOf('AAAAAAAA'), key);
const door = await runPython(run, DOOR, { first: { key, port: 4290 }, line: (m) => { heard.push(m); const q = JSON.parse(m.q); door.write(JSON.stringify({ id: m.id, a: JSON.stringify(q.do === 'fail' ? { error: 'Not here.', code: 'nodata', use: '5m' } : { ok: q }) })); } });
const { host, port, name } = door.hello; assert.ok(port >= 4290 && port < 4298 && name && /^\d+\.\d+\.\d+\.\d+$/.test(host));
let last; const pc = { host: '127.0.0.1', port, name, key }, link = new PcLink(async (x) => { last = x; return send(x); }, pc);
assert.deepEqual(await link.ask({ do: 'x', text: 'Größe \u2019 日本' }), { do: 'x', text: 'Größe \u2019 日本' }); assert.equal(link.up, true);
await assert.rejects(() => link.ask({ do: 'fail' }), (e) => e.code === 'nodata' && e.use === '5m' && e.message === 'Not here.');
// Said twice, unsigned, changed on the way, or signed with another code: refused, and the page never hears of it.
const n = heard.length; assert.equal((await send(last)).status, 403, 'the same question again'); assert.equal((await send({ url: last.url, body: '{"do":"x"}' })).status, 403); assert.equal((await send({ ...last, sign: `${'0'.repeat(24)}.${last.sign.split('.')[1]}` })).status, 403);
await assert.rejects(() => new PcLink(send, { ...pc, key: 'ab'.repeat(32) }).ask({ do: 'x' }), (e) => e.code === 'code'); assert.equal(heard.length, n); assert.ok((await send({ url: last.url, method: 'GET' })).status >= 400);
// An answer that was changed on the way is not believed. A PC that is off counts as out of reach.
await assert.rejects(() => new PcLink(async (x) => { const r = await send(x); return { ...r, text: r.text.replace('ok', 'OK') }; }, pc).ask({ do: 'x' }), (e) => e.code === 'code'); await assert.rejects(() => new PcLink(send, { ...pc, port: 9 }).ask({ do: 'x' }), (e) => e.code === 'offline');
// Forty at once, each gets its own answer.
const all = await Promise.all(Array.from({ length: 40 }, (_, i) => link.ask({ do: 'x', i }))); assert.ok(all.every((x, i) => x.i === i));
const found = await new Promise((r) => { const u = dgram.createSocket('udp4'); u.on('message', (m) => { r(m.toString()); u.close(); }); u.send('assay?', 4290, '127.0.0.1'); setTimeout(() => r('nothing'), 3000); }); assert.equal(found, `assay ${port} ${name}`);
// A second one takes the next free port; both stop with the page.
const two = await runPython(run, DOOR, { first: { key, port: 4290 } }); assert.equal(two.hello.port, port + 1); two.stop(); door.stop(); await new Promise((r) => setTimeout(r, 400)); assert.equal((await send(last)).status, 0, 'nothing is left listening');
console.log('phone link ok');
process.exit(0);
