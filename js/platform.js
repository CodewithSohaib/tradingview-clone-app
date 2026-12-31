// What the window around the page can do: desktop features, saved data, downloads,
// asking Claude. Every part may be missing, and the app works without it.
import { Emitter, sleep, ascii } from './util.js';
import { FeedError } from './feed/yahoo.js';

// The Android app around the page (see android/). It makes the requests a page may not make,
// shows notes, saves files, and keeps the page running for the alerts when it is closed.
class Phone extends Emitter {
  constructor(raw) {
    super(); this.raw = raw; this.state = JSON.parse(raw.state());
    window.assayShell = (name, x) => { if (name === 'state') this.state = x; this.emit(name, x); };
  }
  // what: { url, body, sign, wait }. Resolves { status, sign, text }; status 0 means no answer.
  async net(what) {
    try {
      const t = await (await fetch(`/net?id=${this.raw.stash(JSON.stringify(what))}`)).text(), k = t.indexOf('\n'), [status, sign] = t.slice(0, k).split(' ');
      return { status: Number(status) || 0, sign, text: t.slice(k + 1) };
    } catch { return { status: 0, sign: '', text: '' }; }
  }
  once(name, ms) { return Promise.race([new Promise((r) => { const off = this.on(name, (x) => { off(); r(x); }); }), sleep(ms).then(() => null)]); }
  // PCs on this Wi-Fi that answer: [{ host, port, name }].
  async find() { const got = this.once('found', 6000); this.raw.find(); return (await got) || []; }
  async ask(what) { const got = this.once('state', 120000); this.raw.ask(what); await got; return this.state; }
  async save(name, data) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: name.endsWith('.csv') ? 'text/csv' : 'application/json' });
    const url = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); }), got = this.once('saved', 300000);
    this.raw.save(name, blob.type, url.slice(url.indexOf(',') + 1));
    const r = await got;
    if (!r?.ok) throw Object.assign(new Error('The file was not saved.'), { code: r ? 'declined' : 'failed' });
  }
}

class Platform extends Emitter {
  constructor() {
    super();
    this.desktop = null; this.install = null; this.installState = 'unknown'; this.downloads = null; this.ask = null; this.os = '';
    this.phone = window.AssayPhone ? new Phone(window.AssayPhone) : null;
    this.proxy = document.querySelector('meta[name=assay-proxy]')?.content || null;
  }
  get inApp() { return Boolean(this.desktop); }
  // Live prices need a way to fetch them: the desktop app's own processes, the phone app, or the local server.
  get canFetch() { return this.inApp || Boolean(this.phone || this.proxy); }

  async start(store) {
    const use = window.claude?.use;
    if (!use) { this.emit('change'); return; }
    const get = (name) => use(name).catch(() => null);
    const saved = Promise.all([get('db'), get('user')]).then(async ([db, user]) => {
      const id = user ? await user.id() : null;
      if (db && id) await store.connect(db.collection(`data/users/${id}`));
    }).catch((e) => console.warn('No shared storage:', e));
    this.saved = saved;
    get('downloads').then((d) => { this.downloads = d; this.emit('change'); });
    get('sample').then((s) => { this.ask = s; this.emit('change'); });
    const d = await get('desktop');
    if (d?.fs) {
      this.desktop = d;
      this.os = await d.os.platform().catch(() => '');
      this.emit('desktop');
    } else if (d?.install) {
      this.install = d.install;
      this.installState = await d.install.state().catch(() => 'unavailable');
    }
    this.emit('change');
    return saved;
  }

  // ---------- desktop permissions ----------
  async allowed(name = 'full-access') { try { return await this.desktop.permissions.state(name); } catch { return 'unavailable'; } }
  async request(names = ['full-access']) { try { return await this.desktop.permissions.request(names); } catch (e) { return { error: e }; } }

  // x: { title, text, market, tf }
  async notify(x) {
    if (this.phone) { this.phone.raw.note(JSON.stringify(x)); return true; }
    if (!this.desktop) return false;
    try { await this.desktop.notification.show({ body: `${x.title}${x.text ? `\n${x.text}` : ''}`.slice(0, 290) }); return true; } catch { return false; }
  }

  // ---------- saving files ----------
  async save(filename, data) {
    if (this.phone) { await this.phone.save(filename, data); return true; }
    if (this.downloads) { await this.downloads.save({ filename, data }); return true; }
    if (window.claude?.use) throw new Error('Saving files is not available in this view.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
    a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return true;
  }

  // ---------- downloading prices ----------
  // Resolves [{ status, text }] for a list of URLs. In the desktop app this runs the
  // system's own curl, which is on every current Windows and Mac.
  fetcher() {
    if (this.phone) return (urls) => Promise.all(urls.map((url) => this.phone.net({ url })));
    if (this.proxy) {
      return (urls) => Promise.all(urls.map(async (u) => {
        try { const r = await fetch(this.proxy + encodeURIComponent(u)); return { status: r.status, text: await r.text() }; } catch { return { status: 0, text: '' }; }
      }));
    }
    const spawn = this.desktop.childProcess, tool = this.os === 'win32' ? 'curl.exe' : 'curl';
    return (urls) => new Promise((res, rej) => {
      const args = ['-sS', '--max-time', '25', '-A', 'Mozilla/5.0', '-H', 'Accept: application/json, text/plain, */*', '-w', '\\n@@%{http_code}@@\\n', ...urls];
      let out = '', err = '', done = false;
      const p = spawn.spawn(tool, args);
      p.stdout.on('data', (s) => { out += s; });
      p.stderr.on('data', (s) => { err += s; });
      p.on('error', (e) => {
        if (done) return;
        done = true;
        const m = String(e?.message || e);
        rej(/^EPERM/.test(m) ? new FeedError('denied', 'Assay is not allowed to download prices yet.') : /^ENOENT/.test(m) ? new FeedError('tool', 'curl was not found on this computer.') : new FeedError('offline', m));
      });
      p.on('close', () => {
        if (done) return;
        done = true;
        const parts = out.split(/\n@@(\d{3})@@\n/), list = [];
        for (let i = 0; i + 1 < parts.length; i += 2) list.push({ status: Number(parts[i + 1]), text: parts[i] });
        while (list.length < urls.length) list.push({ status: 0, text: '' });
        if (list.every((x) => !x.status)) rej(new FeedError('offline', err.trim().split('\n').pop()?.replace(/^curl: \(\d+\) /, '') || 'No connection.')); else res(list);
      });
    });
  }
  // Sends one JSON message to a web address with the same curl. Resolves the answer's status.
  post(url, x) {
    const p = this.desktop.childProcess.spawn(this.os === 'win32' ? 'curl.exe' : 'curl', ['-sS', '--max-time', '20', '-H', 'Content-Type: application/json', '-w', '\n@@%{http_code}@@', '--data-binary', ascii(x), url]);
    return new Promise((res) => { let out = ''; p.stdout.on('data', (s) => { out += s; }); p.on('error', () => res(0)); p.on('close', () => res(Number(/@@(\d{3})@@$/.exec(out)?.[1]) || 0)); });
  }
}
export const platform = new Platform();
