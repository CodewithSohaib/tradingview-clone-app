// A phone and a PC on the same Wi-Fi. Both know one short code. Every question and every
// answer is signed with a key made from it, so nothing else on the network can ask for
// anything or slip in false prices. This is the phone's side; host.js is the PC's.
import { Emitter, ascii } from './util.js';
import { safe } from './store.js';
import { FeedError } from './feed/yahoo.js';

export const PORT = 4180;
// The work both devices share. Layout and settings stay with each device, alerts have their own way.
export const SHARED = (id) => /^(draw|script)-/.test(id) || id === 'markets' || id === 'strips';

// Eight letters and digits, without the ones that are easy to mix up.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const letters = (n) => { let s = ''; while (s.length < n) for (const x of crypto.getRandomValues(new Uint8Array(24))) if (x < 248 && s.length < n) s += LETTERS[x % 31]; return s; };
export const tidyCode = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
export const showCode = (s) => `${s.slice(0, 4)} ${s.slice(4)}`;

const enc = new TextEncoder(), hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export async function keyOf(code) {
  const base = await crypto.subtle.importKey('raw', enc.encode(tidyCode(code)), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('assay phone link 1'), iterations: 200000 }, base, 256));
}
async function signer(key) {
  const k = await crypto.subtle.importKey('raw', Uint8Array.from(key.match(/../g), (x) => parseInt(x, 16)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return async (kind, nonce, text) => hex(await crypto.subtle.sign('HMAC', k, enc.encode(`${kind}\n${nonce}\n${text}`)));
}

export class PcLink extends Emitter {
  // net: sends { url, body, sign, wait }, resolves { status, sign, text }. pc: { host, port, name, key }.
  constructor(net, pc) {
    super();
    this.net = net; this.pc = pc; this.up = null; this.signed = signer(pc.key);
    this.alerts = []; this.log = []; this.push = null; this.feed = null; this.docs = new Map(); this.first = true; this.busy = false;
  }
  async ask(what, wait = 12) {
    const sign = await this.signed, body = ascii(what), nonce = hex(crypto.getRandomValues(new Uint8Array(12)));
    const r = await this.net({ url: `http://${this.pc.host}:${this.pc.port}/ask`, body, sign: `${nonce}.${await sign('q', nonce, body)}`, wait });
    if (r.status === 200 && r.sign === await sign('a', nonce, r.text)) {
      this.refused = false; this.reach(true);
      const x = JSON.parse(r.text);
      if (x.error) throw new FeedError(x.code || 'nodata', x.error, x.use ? { use: x.use } : undefined);
      return x.ok;
    }
    // It answers, but not to this phone: the code was changed there.
    const other = r.status === 403 || r.status === 200;
    this.refused = other; this.reach(false);
    throw new FeedError(other ? 'code' : 'offline', other ? `${this.pc.name} has a new code. Connect this phone again.` : `${this.pc.name} did not answer.`);
  }
  reach(up) { if (up !== this.up) { this.up = up; this.emit('reach', up); } }
  hi(wait = 4) { return this.ask({ do: 'hi', v: 1 }, wait); }

  // Everything that changed on the PC since the last look: shared work, alerts, the price source.
  async news() {
    if (this.busy) return;
    this.busy = true;
    try {
      const r = await this.ask({ do: 'news', have: Object.fromEntries([...this.docs].map(([id, d]) => [id, d.at])) }), ids = new Set(r.ids), gone = [...this.docs.keys()].filter((id) => !ids.has(id));
      for (const d of r.docs) this.docs.set(d.id, d);
      for (const id of gone) this.docs.delete(id);
      const before = JSON.stringify([this.alerts, this.push]), last = this.log[0]?.at || 0, fresh = this.first ? [] : r.log.filter((x) => x.at > last), first = this.first;
      this.alerts = r.alerts.map((a) => ({ ...a, pc: true })); this.log = r.log.map((x) => ({ ...x, pc: true })); this.push = r.push; this.feed = r.feed; this.first = false;
      if (first || r.docs.length || gone.length) this.tell(gone);
      if (first || fresh.length || JSON.stringify([this.alerts, this.push]) !== before) this.emit('alerts', fresh);
      this.emit('news', r);
    } finally { this.busy = false; }
  }

  // The PC's copy of the shared work, shaped like the database the store already talks to.
  get collection() {
    return {
      onSnapshot: (next) => { this.next = next; if (!this.first) this.tell([]); return () => { this.next = null; }; },
      doc: () => ({ set: (d) => this.put(d), delete: (id) => this.put({ id, at: Math.max(Date.now(), (this.docs.get(id)?.at || 0) + 1), json: null }) }),
    };
  }
  tell(gone) { this.next?.({ metadata: { fromCache: false }, docs: [...this.docs.values()].map((d) => ({ id: safe(d.id), data: () => d })), docChanges: () => gone.map((id) => ({ type: 'removed', doc: { data: () => ({ id }) } })) }); }
  async put(d) {
    try { await this.ask({ do: 'put', docs: [d] }); } catch (e) { throw Object.assign(e, { code: 'unavailable' }); }
    if (d.json === null) this.docs.delete(d.id); else this.docs.set(d.id, d);
  }
}
