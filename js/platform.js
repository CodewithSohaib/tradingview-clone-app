// What the window around the page can do: desktop features, saved data, downloads,
// asking Claude. Every part may be missing, and the app works without it.
import { Emitter } from './util.js';
import { FeedError } from './feed/yahoo.js';

class Platform extends Emitter {
  constructor() {
    super();
    this.desktop = null; this.install = null; this.installState = 'unknown'; this.downloads = null; this.ask = null; this.os = '';
    this.proxy = document.querySelector('meta[name=assay-proxy]')?.content || null;
  }
  get inApp() { return Boolean(this.desktop); }
  // Live prices need a way to fetch them: the desktop app's own processes, or the local server.
  get canFetch() { return this.inApp || Boolean(this.proxy); }

  async start(store) {
    const use = window.claude?.use;
    if (!use) { this.emit('change'); return; }
    const get = (name) => use(name).catch(() => null);
    const saved = Promise.all([get('db'), get('user')]).then(async ([db, user]) => {
      const id = user ? await user.id() : null;
      if (db && id) await store.connect(db.collection(`data/users/${id}`));
    }).catch((e) => console.warn('No shared storage:', e));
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

  async notify(body) {
    if (!this.desktop) return false;
    try { await this.desktop.notification.show({ body: body.slice(0, 290) }); return true; } catch { return false; }
  }

  // ---------- saving files ----------
  async save(filename, data) {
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
}
export const platform = new Platform();
