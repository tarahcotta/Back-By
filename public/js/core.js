// Shared helpers for every screen: escaping, icons, alerts, times, the API
// and what the phone keeps in local storage.
import { MINUTE } from '../shared/stages.js';
import { hasCoords, textCoords } from '../shared/coords.js';

export const main = document.getElementById('main');
const announcer = document.getElementById('announcer');

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  info: '<circle cx="8" cy="8" r="6.25"/><path d="M8 7.25v3.5"/><path d="M8 5.25v.01"/>',
  'check-circle': '<circle cx="8" cy="8" r="6.25"/><path d="M5.5 8.25l1.75 1.75 3.25-3.5"/>',
  'alert-triangle': '<path d="M7.13 2.5L1.6 12.25A1 1 0 0 0 2.47 13.75h11.06a1 1 0 0 0 .87-1.5L8.87 2.5a1 1 0 0 0-1.74 0z"/><path d="M8 6.25v3"/><path d="M8 11.5v.01"/>',
  'alert-circle': '<circle cx="8" cy="8" r="6.25"/><path d="M8 5v3.5"/><path d="M8 10.75v.01"/>',
  chevron: '<path d="M6 3.5l4.5 4.5L6 12.5"/>',
};
export const icon = (name, size = 16) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

const ALERT_ICONS = { info: 'info', success: 'check-circle', warning: 'alert-triangle', danger: 'alert-circle' };
export function alertBox(tone, title, body = '', role = '') {
  const r = role ? ` role="${role}"` : '';
  return `<div class="alert alert-${tone}"${r}>${icon(ALERT_ICONS[tone])}<div><p class="alert-title">${title}</p>${body ? `<p>${body}</p>` : ''}</div></div>`;
}

// ---------- Times ----------

const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
export const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
export function formatTime(ms, now = Date.now()) {
  const t = timeFmt.format(new Date(ms)).replace(/ /g, ' ');
  if (sameDay(ms, now)) return t;
  if (sameDay(ms, now + 24 * 3600 * 1000)) return `${t} tomorrow`;
  if (sameDay(ms, now - 24 * 3600 * 1000)) return `${t} yesterday`;
  return `${t} on ${dayFmt.format(new Date(ms))}`;
}
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / MINUTE));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const parts = [];
  if (h) parts.push(`${h} ${h === 1 ? 'hour' : 'hours'}`);
  if (m || !h) parts.push(`${m} ${m === 1 ? 'minute' : 'minutes'}`);
  return parts.join(' ');
}
export function formatPhone(d) {
  const s = String(d || '').replace(/\D/g, '');
  return s.length === 10 ? `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6)}` : s;
}
export const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^1(\d{10})$/, '$1');
// "HH:MM" for a time input.
export const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// "YYYY-MM-DDTHH:MM" for a datetime-local input.
export const localDateTime = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${hhmm(ms)}`; };
export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// ---------- Screen readers ----------

export function announce(text) {
  announcer.textContent = '';
  setTimeout(() => { announcer.textContent = text; }, 50);
}
export function render(html, title) {
  main.innerHTML = html;
  document.title = title === null ? 'Timer' : title ? `${title} | Due Back` : 'Due Back';
}
export function focusHeading() {
  const h = main.querySelector('h1');
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: false }); }
}

// ---------- What the phone keeps ----------

const KEYS = {
  trip: 'dueBack.trip', trips: 'dueBack.trips', profile: 'dueBack.profile', pending: 'dueBack.pending',
  sms: 'dueBack.sms', profileCopy: 'dueBack.profileCopy', noSignal: 'dueBack.noSignal', after: 'dueBack.afterSetup', draft: 'dueBack.draft',
};
const read = (k, store = localStorage) => { try { return JSON.parse(store.getItem(k)); } catch { return null; } };
const write = (k, v, store = localStorage) => (v === null || v === undefined ? store.removeItem(k) : store.setItem(k, JSON.stringify(v)));

export const local = {
  trip: () => read(KEYS.trip),
  setTrip: (ref) => {
    write(KEYS.trip, ref);
    if (ref) {
      const list = (read(KEYS.trips) || []).filter((t) => t.id !== ref.id);
      list.push({ id: ref.id, token: ref.token, at: Date.now() });
      write(KEYS.trips, list.slice(-10));
    }
  },
  forgetTrip: () => write(KEYS.trip, null),
  // Every trip this phone made recently, for the responder console.
  trips: () => read(KEYS.trips) || [],
  dropTrip: (id) => write(KEYS.trips, (read(KEYS.trips) || []).filter((t) => t.id !== id)),
  addTrip: (ref) => {
    const list = (read(KEYS.trips) || []).filter((t) => t.id !== ref.id);
    list.push({ ...ref, at: Date.now() });
    write(KEYS.trips, list.slice(-10));
  },
  profileKey: () => read(KEYS.profile),
  setProfileKey: (k) => write(KEYS.profile, k),
  pending: () => read(KEYS.pending),
  setPending: (p) => write(KEYS.pending, p),
  smsKey: () => read(KEYS.sms),
  setSmsKey: (k) => write(KEYS.sms, k),
  noSignal: () => read(KEYS.noSignal) === true,
  setNoSignal: (v) => write(KEYS.noSignal, v ? true : null),
  after: () => read(KEYS.after, sessionStorage),
  setAfter: (v) => write(KEYS.after, v, sessionStorage),
  draft: () => read(KEYS.draft, sessionStorage) || {},
  setDraft: (d) => write(KEYS.draft, d, sessionStorage),
  clearAll: () => { for (const k of Object.values(KEYS)) { localStorage.removeItem(k); sessionStorage.removeItem(k); } },
};

// ---------- API ----------

export class NetworkError extends Error {}
export async function api(path, { method = 'GET', body, token, session } = {}) {
  if (local.noSignal()) throw new NetworkError('offline');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const pk = local.profileKey();
  if (pk) headers['X-Profile'] = pk;
  if (session) headers['X-Session'] = session;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new NetworkError('offline');
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

let profileCache = null;
// The person's profile, or null if they haven't set one up. `fresh`
// skips the copy kept for this screen.
// With no signal it returns the last copy, marked offline, so a plan can
// still be made.
export async function getProfile({ fresh = false } = {}) {
  if (!local.profileKey()) return null;
  if (profileCache && !fresh && !profileCache.offline) return profileCache;
  let r;
  try { r = await api('/api/profile'); } catch (err) {
    const copy = read(KEYS.profileCopy);
    if (err instanceof NetworkError && copy) return { ...copy, offline: true };
    throw err;
  }
  if (r.status === 401 || r.status === 404) { local.setProfileKey(null); write(KEYS.profileCopy, null); profileCache = null; return null; }
  setProfile(r.data.profile || null);
  return profileCache;
}
export const setProfile = (p) => {
  profileCache = p;
  if (p) {
    const { messages, ...copy } = p;
    write(KEYS.profileCopy, copy);
  }
};
export const clearProfileCache = () => { profileCache = null; };

export let trailheads = [];
export let config = { counties: [], outcomes: {}, number: '720-555-0199' };
export function loadStatic() {
  api('/api/trailheads').then((r) => { trailheads = r.data.trailheads || []; }).catch(() => {});
  api('/api/config').then((r) => { if (r.data.counties) config = r.data; }).catch(() => {});
}

// ---------- Forms ----------

export function fieldError(id, errors) {
  return errors[id] ? `<p class="error-text" id="${id}-error">${icon('alert-circle')}<span>${esc(errors[id])}</span></p>` : '';
}
export function describedBy(id, errors, hint = true) {
  const ids = [];
  if (hint) ids.push(`${id}-hint`);
  if (errors[id]) ids.push(`${id}-error`);
  return ids.length ? ` aria-describedby="${ids.join(' ')}"` : '';
}
export const invalid = (id, errors) => (errors[id] ? ' aria-invalid="true"' : '');
export const errorSummary = (errors) => (Object.keys(errors).length
  ? alertBox('danger', 'Check the highlighted fields', 'Fix them, then try again.', 'alert') : '');
export function focusFirstError(errors, order) {
  const first = order.find((f) => errors[f]) || Object.keys(errors)[0];
  const el = first && main.querySelector(`#${CSS.escape(first)}`);
  if (el) el.focus();
}

// Disables a button while its request runs, so a double tap sends once.
export async function busy(btn, label, fn) {
  if (btn.getAttribute('aria-busy') === 'true') return undefined;
  const before = btn.textContent;
  btn.setAttribute('aria-busy', 'true');
  if (label) btn.textContent = label;
  try { return await fn(); } finally {
    if (btn.isConnected) { btn.removeAttribute('aria-busy'); btn.textContent = before; }
  }
}

export const offlineMsg = 'You have no connection. Find signal and try again.';
export const serverMsg = 'Something went wrong on our side. Try again.';
export function showError(box, err) {
  if (!box) return;
  box.innerHTML = alertBox('danger', 'That didn\'t go through', err instanceof NetworkError ? offlineMsg : serverMsg, 'alert');
}

// A switch built on a checkbox, so it works with every screen reader.
export function toggle(id, label, hint, checked) {
  return `<div class="toggle-row">
    <div><label for="${id}">${label}</label>${hint ? `<p class="hint" id="${id}-hint">${hint}</p>` : ''}</div>
    <input type="checkbox" role="switch" class="switch" id="${id}" name="${id}"${checked ? ' checked' : ''}${hint ? ` aria-describedby="${id}-hint"` : ''}>
  </div>`;
}

// Route parameters: "#/contacts/abc/share?back=settings" → { parts, query }.
export function parseHash() {
  const [path, q] = (location.hash || '#/').slice(1).split('?');
  return { parts: path.split('/').filter(Boolean), query: Object.fromEntries(new URLSearchParams(q || '')) };
}

// Timers that belong to the current screen. The router clears them.
const timers = new Set();
export function every(ms, fn) { const t = setInterval(fn, ms); timers.add(t); return t; }
export function later(ms, fn) { const t = setTimeout(fn, ms); timers.add(t); return t; }
export function clearTimers() { for (const t of timers) { clearInterval(t); clearTimeout(t); } timers.clear(); }

// The plan as one text, for when the app can't reach Due Back. Same rules
// as the server's: drop the group, then the clothing, to fit 160.
export function planText(p, now = Date.now(), prefix = 'My plan: ') {
  const where = hasCoords(p) ? textCoords(p.startLat, p.startLon) : '';
  const parts = [
    p.startName ? `Starting at ${p.startName}.` : where ? `Starting at ${where}.` : 'No starting point given.',
    `Back by ${formatTime(p.backBy, now)}.`,
    p.route ? `${p.route}.` : '', p.car ? `${p.car}.` : '',
    p.clothing ? `Wearing ${p.clothing}.` : '',
    Number(p.groupSize) > 1 ? `Group of ${p.groupSize}.` : 'Alone.',
    p.startName && where ? `Start: ${where}.` : '',
  ];
  const join = () => (prefix + parts.filter(Boolean).join(' ')).replace(/ /g, ' ').trim();
  let t = join();
  for (const i of [5, 4, 3, 2, 6]) { if (t.length <= 160) break; parts[i] = ''; t = join(); }
  return t.slice(0, 160);
}

export const STATUS_LABEL = {
  yes: 'Said yes', waiting: 'Waiting for a yes', no: 'Said no', stopped: 'Stopped texts', expired: 'Invite expired', removed: 'Removed',
};
export const STATUS_BADGE = { yes: 'success', waiting: 'warning', no: 'neutral', stopped: 'neutral', expired: 'neutral', removed: 'neutral' };
export const badge = (tone, text) => `<span class="badge badge-${tone}">${esc(text)}</span>`;
export const statusBadge = (c) => badge(STATUS_BADGE[c.status] || 'neutral',
  c.status === 'waiting' && c.daysLeft !== null && c.daysLeft !== undefined ? `Waiting, ${c.daysLeft} ${c.daysLeft === 1 ? 'day' : 'days'} left` : STATUS_LABEL[c.status] || c.status);

export function vibrate(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* not supported */ }
}
// Short, short, long: the "sent" buzz practiced in setup.
export const SENT_BUZZ = [80, 80, 80, 80, 400];
