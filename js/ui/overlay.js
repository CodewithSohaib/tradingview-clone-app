// Menus, dialogs and short messages.
import { h, clamp, touch } from '../util.js';
import { icon } from './icons.js';
import { SERIES, color } from '../theme.js';

// ---------- menu ----------
let open = null;
export function closeMenu() { open?.(); }
// Closes whatever lies on top. Returns whether there was anything.
export function closeTop() { if (open) { open(); return true; } if (stack.length) { stack.at(-1).close(); return true; } return false; }
// items: { label, icon, on, danger, keys, note, action, disabled } | '-' | { caption } | { node }
export function menu(at, items, { width } = {}) {
  closeMenu();
  const back = document.activeElement, el = h('div', { class: 'menu', role: 'menu', style: width ? { minWidth: `${width}px` } : null });
  const close = () => { if (open !== close) return; open = null; el.remove(); removeEventListener('pointerdown', away, true); removeEventListener('keydown', keys, true); removeEventListener('blur', close); if (el.contains(document.activeElement) || document.activeElement === document.body) back?.focus?.({ preventScroll: true }); };
  const away = (e) => { if (!el.contains(e.target)) close(); };
  const buttons = () => [...el.querySelectorAll('button:not(:disabled)')];
  const keys = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); const b = buttons(), i = b.indexOf(document.activeElement); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length]?.focus(); }
  };
  for (const it of items) {
    if (!it) continue;
    if (it === '-') el.append(h('hr'));
    else if (it.caption) el.append(h('div', { class: 'cap' }, it.caption));
    else if (it.node) el.append(h('div', { class: 'wide' }, it.node));
    else el.append(h('button', { type: 'button', role: it.on === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': it.on === undefined ? null : String(Boolean(it.on)), class: `${it.on ? 'on ' : ''}${it.danger ? 'danger' : ''}`, disabled: it.disabled, onclick: () => { if (!it.stay) close(); it.action?.(); } },
      it.icon ? (typeof it.icon === 'string' ? icon(it.icon) : it.icon) : null, h('span', { class: 'grow' }, it.label), it.keys ? h('kbd', null, it.keys) : null, it.on ? icon('check') : null));
  }
  document.body.append(el);
  const r = at.getBoundingClientRect ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y }, w = el.offsetWidth, H = el.offsetHeight;
  const below = r.bottom + 4 + H <= innerHeight - 6, above = r.top - 4 - H >= 6;
  el.style.left = `${clamp(r.left, 6, Math.max(6, innerWidth - w - 6))}px`;
  el.style.top = `${below ? r.bottom + 4 : above ? r.top - 4 - H : clamp(innerHeight - H - 6, 6, 1e9)}px`;
  open = close;
  setTimeout(() => { if (open !== close) return; addEventListener('pointerdown', away, true); addEventListener('keydown', keys, true); addEventListener('blur', close); }, 0);
  if (!at.x) (el.querySelector('button.on') || buttons()[0])?.focus({ preventScroll: true });
  return close;
}

// Lists of a <select> drawn by the page itself instead of the phone: they match the rest.
export function ownLists() {
  document.addEventListener('mousedown', (e) => {
    const s = e.target.closest?.('select');
    if (!s || s.disabled) return;
    e.preventDefault();
    const pick = (o) => ({ label: o.textContent, on: o.selected, disabled: o.disabled, action: () => { if (s.value === o.value) return; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); } });
    menu(s, [...s.children].flatMap((x) => (x.tagName === 'OPTGROUP' ? [{ caption: x.label }, ...[...x.children].map(pick)] : [pick(x)])), { width: s.offsetWidth });
    document.querySelector('.menu button.on')?.scrollIntoView({ block: 'center' });
  }, true);
}

// ---------- dialog ----------
const stack = [];
export const dialogOpen = () => stack.length > 0;
export function dialog({ title, body, actions = [], width = 460, onClose, focus }) {
  closeMenu();
  const back = document.activeElement, id = `d${Math.random().toString(36).slice(2, 7)}`;
  const box = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id, style: { '--w': `${width}px` } },
    h('header', null, h('h2', { id }, title), h('button', { type: 'button', class: 'icon', title: 'Close', 'aria-label': 'Close', onclick: () => close() }, icon('close'))),
    h('div', { class: 'body' }, body),
    actions.length ? h('footer', null, actions.map((a) => h('button', { type: 'button', class: `btn ${a.main ? 'main' : ''} ${a.warn ? 'warn' : ''}`, onclick: () => { if (a.action?.() !== false) close(); } }, a.label))) : null);
  const veil = h('div', { class: 'veil', onpointerdown: (e) => { if (e.target === veil) close(); } }, box);
  const keys = (e) => {
    if (stack.at(-1) !== self) return;
    if (e.key === 'Escape' && !open) { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === 'Tab') { const f = [...box.querySelectorAll('button, input, select, textarea, a[href], [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent); if (!f.length) return; const i = f.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); } }
    if (e.key === 'Enter' && e.target.matches('input:not([type=checkbox]):not([type=search])') && !e.defaultPrevented) { const m = actions.find((a) => a.main); if (m) { e.preventDefault(); e.target.blur(); if (m.action?.() !== false) close(); } }
  };
  let shut = false;
  const close = () => { if (shut) return; shut = true; stack.splice(stack.indexOf(self), 1); veil.remove(); document.removeEventListener('keydown', keys, true); back?.focus?.({ preventScroll: true }); onClose?.(); };
  const self = { close, box, veil };
  stack.push(self);
  document.addEventListener('keydown', keys, true);
  document.body.append(veil);
  // On a phone the keyboard would cover half of what just opened, so it waits for a tap.
  const first = touch ? null : focus ? box.querySelector(focus) : box.querySelector('.body input:not([type=checkbox]), .body select, .body button') || box.querySelector('footer .main');
  (first || box.querySelector('header .icon')).focus({ preventScroll: true });
  if (first?.select && first.matches('input')) first.select();
  return self;
}
export function confirm(title, text, yes = 'Delete') {
  return new Promise((res) => { let ok = false; dialog({ title, width: 400, body: h('p', null, text), actions: [{ label: 'Cancel' }, { label: yes, warn: true, action: () => { ok = true; } }], onClose: () => res(ok), focus: 'footer .btn' }); });
}
export function prompt(title, label, value = '', yes = 'Save') {
  return new Promise((res) => { let out = null; const i = h('input', { type: 'text', id: 'ask-text', value, maxLength: 80 }); dialog({ title, width: 400, body: h('label', { class: 'field tall' }, h('span', null, label), i), actions: [{ label: 'Cancel' }, { label: yes, main: true, action: () => { out = i.value.trim(); return out ? undefined : false; } }], onClose: () => res(out) }); });
}

// ---------- toast ----------
export function toast(text, { title, kind = '', action, label, ms = 5000 } = {}) {
  const host = document.getElementById('toasts');
  const el = h('div', { class: `toast ${kind}` }, h('p', null, title ? h('b', null, title) : null, text), action ? h('button', { type: 'button', onclick: () => { el.remove(); action(); } }, label) : null, h('button', { type: 'button', class: 'icon', 'aria-label': 'Dismiss', onclick: () => el.remove() }, icon('close')));
  host.append(el);
  while (host.children.length > (innerWidth < 720 ? 2 : 4)) host.firstChild.remove();
  if (ms) setTimeout(() => el.remove(), innerWidth < 720 ? Math.min(ms, 9000) : ms);
  return el;
}

// ---------- form pieces ----------
export function colorPicker(value, onpick, { ink = true } = {}) {
  const names = [...(ink ? ['ink'] : []), ...SERIES, 'red', 'muted'], wrap = h('span', { class: 'swatches' });
  const draw = (v) => {
    wrap.replaceChildren(...names.map((n) => h('button', { type: 'button', class: `swatch ${v === n ? 'on' : ''}`, title: n, 'aria-label': n, style: { '--c': color(n) }, onclick: () => { draw(n); onpick(n); } })),
      h('input', { type: 'color', title: 'Any colour', 'aria-label': 'Any colour', value: /^#[0-9a-f]{6}$/i.test(v) ? v : toHex(color(v || 'blue')), oninput: (e) => onpick(e.target.value), onchange: (e) => draw(e.target.value) }));
  };
  draw(value);
  return wrap;
}
const toHex = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#1f4fd0');
export const field = (label, control, note) => h('label', { class: 'field' }, h('span', null, label), h('span', { class: 'ctl' }, control), note ? h('span', { class: 'note' }, note) : null);
export const choose = (id, value, options, onchange) => h('select', { id, onchange: (e) => onchange?.(e.target.value) }, options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === value }, t); }));
