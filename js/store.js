// Everything the user makes: layout, strips, drawings, alerts, scripts, settings.
// Kept in this browser at once, and in the app's own database when there is one,
// so the desktop app and the web page show the same work.
import { Emitter, debounce } from './util.js';

const KEY = 'assay:v1:';
export const safe = (id) => id.replace(/[^A-Za-z0-9_.-]/g, (c) => `~${c.charCodeAt(0).toString(16)}`);

class Store extends Emitter {
  constructor() {
    super();
    this.docs = new Map(); this.dirty = new Set(); this.writing = new Set(); this.col = null; this.ready = false; this.saved = true; this.born = new Set(); this.share = () => true;
    this.push = debounce(() => this.sync(), 900);
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k.startsWith(KEY)) continue;
        try { this.docs.set(k.slice(KEY.length), JSON.parse(localStorage.getItem(k))); } catch { /* unreadable entry */ }
      }
    } catch { this.saved = false; }
  }
  get(id, fallback = null) { const d = this.docs.get(id); return d && d.data !== null && d.data !== undefined ? d.data : fallback; }
  ids(prefix) { return [...this.docs.keys()].filter((k) => k.startsWith(prefix) && this.docs.get(k).data !== null); }
  all(prefix) { return this.ids(prefix).map((k) => this.docs.get(k).data); }
  keep(id) { try { localStorage.setItem(KEY + id, JSON.stringify(this.docs.get(id))); } catch { this.saved = false; } }
  // An edit is newer than what it replaces, even when that came from a device whose clock runs ahead.
  after(old) { return Math.max(Date.now(), (old?.at || 0) + 1); }
  set(id, data) {
    const old = this.docs.get(id), next = JSON.stringify(data);
    if (old && JSON.stringify(old.data) === next) return;
    // First made on this device before the shared copy answered: that copy, if any, wins.
    if (!old && !this.ready) this.born.add(id);
    this.docs.set(id, { at: this.after(old), data: JSON.parse(next), synced: old?.synced });
    this.keep(id); this.dirty.add(id); this.push();
  }
  del(id) {
    const old = this.docs.get(id);
    if (!old || old.data === null) return;
    this.docs.set(id, { at: this.after(old), data: null, synced: old.synced });
    this.keep(id); this.dirty.add(id); this.push();
  }
  clear() { for (const id of [...this.docs.keys()]) this.del(id); }

  // Newer copies of some items, brought by the phone. Kept like any change made here.
  take(list) {
    const changed = [];
    for (const { id, at, data } of list) {
      const mine = this.docs.get(id);
      if (mine ? mine.at >= at : data === null) continue;
      this.docs.set(id, { at, data, synced: mine?.synced }); this.keep(id); this.dirty.add(id); changed.push(id);
    }
    if (changed.length) { this.push(); this.emit('remote', changed); }
    return changed;
  }

  // ---------- shared copy ----------
  // share: which items the shared copy holds; the others stay on this device.
  // first: two devices meet for the first time, so the shared copy wins, after join(id, mine, theirs) had a say.
  connect(col, { share = () => true, first = false, join = () => null } = {}) {
    this.disconnect(!first);
    this.col = col; this.share = share;
    if (first) for (const id of this.docs.keys()) if (share(id)) this.born.add(id);
    return new Promise((done) => {
      const stop = setTimeout(done, 8000);
      this.leave = col.onSnapshot((snap) => {
        const changed = [];
        if (!this.ready && snap.metadata.fromCache) return;
        const remote = new Map(snap.docs.map((d) => [d.id, d.data()]));
        for (const d of remote.values()) {
          if (!d?.id) continue;
          const mine = this.docs.get(d.id);
          if (!this.ready && this.born.has(d.id)) {
            const theirs = JSON.parse(d.json), both = mine && mine.data !== null ? join(d.id, mine.data, theirs) : null;
            this.docs.set(d.id, { at: both ? this.after(d) : d.at, data: both || theirs, synced: true }); this.keep(d.id); changed.push(d.id);
            if (both) this.dirty.add(d.id); else this.dirty.delete(d.id);
            continue;
          }
          if (this.dirty.has(d.id) || this.writing.has(d.id)) continue;
          if (!mine || d.at > mine.at) { this.docs.set(d.id, { at: d.at, data: JSON.parse(d.json), synced: true }); this.keep(d.id); changed.push(d.id); }
          else if (d.at === mine.at && !mine.synced) { mine.synced = true; this.keep(d.id); }
        }
        if (!this.ready) {
          this.ready = true;
          for (const [id, d] of this.docs) {
            if (!share(id)) continue;
            if (remote.has(safe(id))) { if (d.at > remote.get(safe(id)).at) this.dirty.add(id); } else if (d.synced && !this.dirty.has(id)) { if (d.data !== null) changed.push(id); this.forget(id); } else if (d.data !== null) this.dirty.add(id);
          }
          this.sync();
        } else if (!snap.metadata.fromCache) {
          for (const c of snap.docChanges()) { if (c.type !== 'removed') continue; const id = c.doc.data()?.id; if (id && this.docs.get(id)?.synced && !this.dirty.has(id) && !this.writing.has(id)) { changed.push(id); this.forget(id); } }
        }
        clearTimeout(stop);
        if (changed.length) this.emit('remote', changed);
        done();
      }, (e) => { console.warn('Saved work is only on this device:', e.code); this.col = null; clearTimeout(stop); done(); });
    });
  }
  // keep: it is the same shared copy after a pause, so remember what it already had.
  disconnect(keep = false) {
    this.leave?.(); this.leave = null; this.col = null; this.ready = false;
    if (!keep) for (const [id, d] of this.docs) if (d.synced) { d.synced = false; this.keep(id); }
  }
  forget(id) { this.docs.delete(id); try { localStorage.removeItem(KEY + id); } catch { /* storage is off */ } }
  async sync() {
    if (!this.col || !this.ready) return;
    const jobs = [];
    for (const id of [...this.dirty]) {
      if (this.writing.has(id)) continue;
      this.dirty.delete(id);
      if (!this.share(id)) continue;
      this.writing.add(id);
      const d = this.docs.get(id), ref = this.col.doc(safe(id));
      const job = !d || d.data === null ? ref.delete(id).then(() => this.forget(id)) : ref.set({ id, at: d.at, json: JSON.stringify(d.data) }).then(() => { d.synced = true; this.keep(id); });
      jobs.push(job.catch((e) => { if (e.code === 'unavailable' || e.code === 'resource_exhausted') { this.dirty.add(id); setTimeout(() => this.push(), 5000); } else console.warn(`Could not sync ${id}:`, e.code || e); })
        .finally(() => { this.writing.delete(id); if (this.dirty.has(id)) this.push(); }));
    }
    await Promise.all(jobs);
  }

  // ---------- backup ----------
  dump() { return JSON.stringify({ app: 'Assay', version: 1, docs: Object.fromEntries([...this.docs].filter(([, d]) => d.data !== null).map(([k, d]) => [k, d.data])) }, null, 1); }
  restore(text) {
    const x = JSON.parse(text);
    if (x?.app !== 'Assay' || typeof x.docs !== 'object') throw new Error('This is not an Assay backup file.');
    const ids = Object.keys(x.docs);
    for (const id of ids) this.set(id, x.docs[id]);
    this.emit('remote', ids);
    return ids.length;
  }
}
export const store = new Store();
