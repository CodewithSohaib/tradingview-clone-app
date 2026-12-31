// Starts a small program under the user's own Python. It writes one JSON line per message
// and reads one per line; the first message is { id: 0, ok } or { id: 0, error, detail }.
import { FeedError } from './yahoo.js';

const NOPYTHON = 'Python was not found. Install it from python.org (tick "Add python.exe to PATH"), then try again.';
const WAYS = [['python', []], ['py', ['-3']], ['python3', []]];

// spawn(command, args) must return something shaped like Node's ChildProcess.
// say: words for the program's own error names. first: sent to it as the first line.
export async function runPython(spawn, source, { line = () => {}, closed = () => {}, say = {}, first = null, stopped = 'The program stopped.' } = {}) {
  const code = `import base64;exec(base64.b64decode('${btoa(unescape(encodeURIComponent(source)))}').decode())`;
  const attempt = ([cmd, args]) => new Promise((res, rej) => {
    let buf = '', ready = false, over = false, err = '';
    const p = spawn(cmd, [...args, '-u', '-c', code]);
    const quit = (e) => { if (over) return; over = true; if (ready) closed(e); else rej(e); };
    const program = {
      write: (x) => Promise.resolve(p.stdin.write(`${typeof x === 'string' ? x : JSON.stringify(x)}\n`)),
      stop: () => { over = true; try { Promise.resolve(p.stdin.end()).catch(() => {}); p.kill?.()?.catch?.(() => {}); } catch { /* already gone */ } },
    };
    p.stdout.on('data', (s) => {
      buf += s;
      for (let k = buf.indexOf('\n'); k >= 0 && !over; k = buf.indexOf('\n')) {
        const text = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
        if (!text) continue;
        let m; try { m = JSON.parse(text); } catch { continue; }
        if (m.id !== 0 || ready) { line(m); continue; }
        if (m.ok) { ready = true; res({ ...program, hello: m.ok }); } else quit(Object.assign(new FeedError(m.error, say[m.error] || m.detail), { detail: m.detail }));
      }
    });
    p.stderr.on('data', (s) => { err += s; });
    p.on('error', (e) => quit(/EPERM/.test(e.message) ? new FeedError('denied', 'Assay is not allowed to start programs yet.') : new FeedError('nopython', NOPYTHON)));
    p.on('close', (c) => { const none = c === 9009 || /not found/i.test(err); quit(new FeedError(none ? 'nopython' : 'offline', none ? NOPYTHON : err.trim().split('\n').pop() || stopped)); });
    if (first) program.write(first).catch(() => {});
  });
  let last;
  for (const way of WAYS) { try { return await attempt(way); } catch (e) { if (!last || e.code !== 'nopython') last = e; if (last.code !== 'nopython') throw last; } }
  throw last;
}
