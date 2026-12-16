// Due Back proof of concept: the phone app.
// Plain JavaScript, no build step. Screens are rendered from templates on
// hash routes, and focus moves to each screen's heading for screen readers.
import { STAGES, MINUTE, stageDueAt } from './shared/stages.js';

const main = document.getElementById('main');
const announcer = document.getElementById('announcer');
const STORAGE_KEY = 'dueBack.trip';
const DRAFT_KEY = 'dueBack.draft';

// ---------- Helpers ----------

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  info: '<circle cx="8" cy="8" r="6.25"/><path d="M8 7.25v3.5"/><path d="M8 5.25v.01"/>',
  'check-circle': '<circle cx="8" cy="8" r="6.25"/><path d="M5.5 8.25l1.75 1.75 3.25-3.5"/>',
  'alert-triangle': '<path d="M7.13 2.5L1.6 12.25A1 1 0 0 0 2.47 13.75h11.06a1 1 0 0 0 .87-1.5L8.87 2.5a1 1 0 0 0-1.74 0z"/><path d="M8 6.25v3"/><path d="M8 11.5v.01"/>',
  'alert-circle': '<circle cx="8" cy="8" r="6.25"/><path d="M8 5v3.5"/><path d="M8 10.75v.01"/>',
};
const icon = (name, size = 16) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

const ALERT_ICONS = { info: 'info', success: 'check-circle', warning: 'alert-triangle', danger: 'alert-circle' };
function alertBox(tone, title, body = '', role = '') {
  const r = role ? ` role="${role}"` : '';
  return `<div class="alert alert-${tone}"${r}>${icon(ALERT_ICONS[tone])}<div><p class="alert-title">${title}</p>${body ? `<p>${body}</p>` : ''}</div></div>`;
}

const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'long' });
function sameDay(a, b) { return new Date(a).toDateString() === new Date(b).toDateString(); }
function formatTime(ms, now = Date.now()) {
  const t = timeFmt.format(new Date(ms)).replace(/ /g, ' ');
  if (sameDay(ms, now)) return t;
  if (sameDay(ms, now + 24 * 3600 * 1000)) return `${t} tomorrow`;
  if (sameDay(ms, now - 24 * 3600 * 1000)) return `${t} yesterday`;
  return `${t} on ${dayFmt.format(new Date(ms))}`;
}
function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / MINUTE));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const parts = [];
  if (h) parts.push(`${h} ${h === 1 ? 'hour' : 'hours'}`);
  if (m || !h) parts.push(`${m} ${m === 1 ? 'minute' : 'minutes'}`);
  return parts.join(' ');
}
function formatPhone(d) {
  const s = String(d || '').replace(/\D/g, '');
  return s.length === 10 ? `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6)}` : s;
}

function announce(text) {
  announcer.textContent = '';
  setTimeout(() => { announcer.textContent = text; }, 50);
}

function saved() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { return null; }
}
function save(ref) { localStorage.setItem(STORAGE_KEY, JSON.stringify(ref)); }
function forget() { localStorage.removeItem(STORAGE_KEY); }
function draft() {
  try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY)) || {}; } catch { return {}; }
}
function saveDraft(d) { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)); }

class NetworkError extends Error {}
async function api(path, { method = 'GET', body, token } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new NetworkError('offline');
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

let trailheads = [];
api('/api/trailheads').then((r) => { trailheads = r.data.trailheads || []; }).catch(() => {});

// ---------- Rendering ----------

let pollTimer = null;
let tickTimer = null;
function stopTimers() { clearInterval(pollTimer); clearInterval(tickTimer); pollTimer = tickTimer = null; }

function render(html, title) {
  main.innerHTML = html;
  document.title = title ? `${title} | Due Back` : 'Due Back';
}
function focusHeading() {
  const h = main.querySelector('h1');
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: false }); }
}

// ---------- Home ----------

async function homeScreen() {
  const ref = saved();
  let card = '';
  if (ref) {
    try {
      const { status, data } = await api(`/api/trips/${ref.id}`, { token: ref.token });
      if (status === 404) forget();
      else if (data.trip) {
        const t = data.trip;
        const overdue = t.status === 'active' && t.now >= t.backBy;
        const badge = t.status === 'safe'
          ? '<span class="badge badge-success">Checked in</span>'
          : overdue ? '<span class="badge badge-danger">Overdue</span>' : '<span class="badge badge-accent">In progress</span>';
        card = `<a class="card card-link" href="#/trip">
          <div class="msg-meta"><h2 class="small" id="cur">Your trip</h2>${badge}</div>
          <p class="big-time num">Back by ${esc(formatTime(t.backBy, t.now))}</p>
          ${t.startName ? `<p class="secondary">From ${esc(t.startName)}</p>` : ''}
          <p class="small">Open trip</p>
        </a>`;
      }
    } catch {
      card = alertBox('warning', 'Can\'t check your trip right now', 'You have no connection. Your trip is still running on the server.');
    }
  }
  render(`
    <h1>Say when you'll be back</h1>
    <p class="lede">If you don't check in by then, Due Back checks on you: first you, then the person you choose, then the people most likely to help.</p>
    ${card}
    ${card ? '' : '<a class="btn btn-primary btn-block btn-large" href="#/plan">Plan a trip</a>'}
    <h2>What we promise</h2>
    <ul>
      <li>Nothing is watched until you're late.</li>
      <li>Your plan is used only for this trip.</li>
      <li>It's deleted 5 minutes after you check in.</li>
      <li>No fine or record if you forget to check in.</li>
    </ul>
  `, '');
}

// ---------- Plan ----------

const CHIPS = [
  { minutes: 120, label: 'In 2 hours' }, { minutes: 240, label: 'In 4 hours' }, { minutes: 360, label: 'In 6 hours' },
];
const PRACTICE_CHIPS = [
  { minutes: 1, label: 'In 1 minute' }, { minutes: 3, label: 'In 3 minutes' }, { minutes: 10, label: 'In 10 minutes' },
];

function fieldError(id, errors) {
  return errors[id] ? `<p class="error-text" id="${id}-error">${icon('alert-circle')}<span>${esc(errors[id])}</span></p>` : '';
}
function describedBy(id, errors, hint = true) {
  const ids = [];
  if (hint) ids.push(`${id}-hint`);
  if (errors[id]) ids.push(`${id}-error`);
  return ids.length ? ` aria-describedby="${ids.join(' ')}"` : '';
}
const invalid = (id, errors) => (errors[id] ? ' aria-invalid="true"' : '');

function defaultTime() {
  const d = new Date(Date.now() + 4 * 3600 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function planScreen(errors = {}) {
  if (saved()) { location.hash = '#/trip'; return; }
  const d = draft();
  const chips = (d.practice ? PRACTICE_CHIPS : CHIPS).map((c) =>
    `<button type="button" class="chip" data-minutes="${c.minutes}" aria-pressed="${d.chip === c.minutes}">${c.label}</button>`).join('');
  const options = trailheads.map((t) => `<option value="${esc(t.name)}">${esc(t.county)} County</option>`).join('');
  render(`
    <h1>Plan a trip</h1>
    <p class="lede">Only your back-by time is required. Everything else helps the right people find you.</p>
    <form id="plan" novalidate>
      ${Object.keys(errors).length ? alertBox('danger', 'Check the highlighted fields', 'Fix them, then review your plan again.', 'alert') : ''}
      <fieldset>
        <legend>When will you be back?</legend>
        <p class="hint" id="time-hint">Pick a quick option or set a time.</p>
        <div class="chips" role="group" aria-label="Quick back-by times">${chips}</div>
        <div class="row">
          <div>
            <label for="backTime">Back-by time</label>
            <input type="time" id="backTime" name="backTime" value="${esc(d.backTime || defaultTime())}" required${describedBy('backBy', errors, false)}${invalid('backBy', errors)}>
          </div>
          <div>
            <label for="backDay">Day</label>
            <select id="backDay" name="backDay">
              <option value="0"${d.backDay !== '1' ? ' selected' : ''}>Today</option>
              <option value="1"${d.backDay === '1' ? ' selected' : ''}>Tomorrow</option>
            </select>
          </div>
        </div>
        ${fieldError('backBy', errors)}
      </fieldset>

      <div class="field">
        <label for="startName">Where are you starting? <span class="optional">(optional)</span></label>
        <p class="hint" id="startName-hint">Pick a trailhead from the list or type a place. Without a starting point we can't send search and rescue, only text your contact.</p>
        <input type="text" id="startName" name="startName" list="trailheads" maxlength="40" autocomplete="off" value="${esc(d.startName)}"${describedBy('startName', errors)}${invalid('startName', errors)}>
        <datalist id="trailheads">${options}</datalist>
        ${fieldError('startName', errors)}
      </div>

      <fieldset>
        <legend>Who should we text if you're late? <span class="optional">(optional)</span></legend>
        <p class="hint" id="contact-hint">We only text them if you're well past your back-by time and haven't checked in.</p>
        <div class="field">
          <label for="contactName">Their first name</label>
          <input type="text" id="contactName" name="contactName" maxlength="20" autocomplete="off" value="${esc(d.contactName)}"${describedBy('contactName', errors, false)}${invalid('contactName', errors)}>
          ${fieldError('contactName', errors)}
        </div>
        <div>
          <label for="contactPhone">Their mobile number</label>
          <input type="tel" id="contactPhone" name="contactPhone" inputmode="tel" autocomplete="off" value="${esc(d.contactPhone)}"${describedBy('contactPhone', errors, false)}${invalid('contactPhone', errors)}>
          ${fieldError('contactPhone', errors)}
        </div>
      </fieldset>

      <fieldset>
        <legend>About you <span class="optional">(optional)</span></legend>
        <p class="hint" id="about-hint">Your contact sees your first name.</p>
        <div class="field">
          <label for="hikerName">Your first name</label>
          <input type="text" id="hikerName" name="hikerName" maxlength="20" autocomplete="given-name" value="${esc(d.hikerName)}">
        </div>
        <div>
          <label for="hikerPhone">Your mobile number</label>
          <input type="tel" id="hikerPhone" name="hikerPhone" inputmode="tel" autocomplete="tel-national" value="${esc(d.hikerPhone)}"${describedBy('hikerPhone', errors, false)}${invalid('hikerPhone', errors)}>
          ${fieldError('hikerPhone', errors)}
        </div>
        <div class="check consent">
          <input type="checkbox" id="hikerTexts" name="hikerTexts"${d.hikerTexts ? ' checked' : ''} aria-describedby="hikerTexts-hint${errors.hikerTexts ? ' hikerTexts-error' : ''}"${invalid('hikerTexts', errors)}>
          <div>
            <label for="hikerTexts">Text and call me about this trip.</label>
            <p class="hint" id="hikerTexts-hint">A text when you start, a reminder and a call if you're late, and a text when you check in. Message and data rates may apply. Reply STOP to stop. <a href="/terms">Terms of Service</a></p>
            ${fieldError('hikerTexts', errors)}
          </div>
        </div>
      </fieldset>

      <div class="field card">
        <div class="check">
          <input type="checkbox" id="practice" name="practice"${d.practice ? ' checked' : ''} aria-describedby="practice-hint">
          <div>
            <label for="practice">Practice trip</label>
            <p class="hint" id="practice-hint">The steps after your back-by time run 1 minute apart, so you can watch them all. Keep the app open to see each one right on time. Nothing real is sent either way.</p>
          </div>
        </div>
      </div>

      <button type="submit" class="btn btn-primary btn-block btn-large">Review plan</button>
    </form>
  `, 'Plan a trip');

  const form = main.querySelector('#plan');
  const read = () => {
    const f = new FormData(form);
    return { ...draft(), backTime: f.get('backTime'), backDay: f.get('backDay'), startName: f.get('startName'),
      contactName: f.get('contactName'), contactPhone: f.get('contactPhone'), hikerName: f.get('hikerName'),
      hikerPhone: f.get('hikerPhone'), hikerTexts: f.get('hikerTexts') === 'on', practice: f.get('practice') === 'on' };
  };
  form.addEventListener('input', (e) => {
    const d2 = read();
    if (e.target.id === 'backTime' || e.target.id === 'backDay') d2.chip = null;
    saveDraft(d2);
    if (e.target.id === 'backTime' || e.target.id === 'backDay') {
      main.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', 'false'));
    }
  });
  form.querySelector('#practice').addEventListener('change', () => {
    const d2 = read();
    d2.chip = null;
    saveDraft(d2);
    planScreen();
    main.querySelector('#practice').focus();
  });
  main.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('click', () => {
    const minutes = Number(chip.dataset.minutes);
    const at = new Date(Date.now() + minutes * MINUTE);
    const d2 = read();
    d2.chip = minutes;
    d2.backTime = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    d2.backDay = sameDay(at, Date.now()) ? '0' : '1';
    saveDraft(d2);
    form.backTime.value = d2.backTime;
    form.backDay.value = d2.backDay;
    main.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
  }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d2 = read();
    saveDraft(d2);
    const errs = validateLocally(d2);
    if (Object.keys(errs).length) return showPlanErrors(errs);
    location.hash = '#/review';
  });
}

function backByFrom(d) {
  if (d.chip) return Date.now() + d.chip * MINUTE;
  if (!d.backTime) return NaN;
  const [h, m] = d.backTime.split(':').map(Number);
  const at = new Date();
  at.setHours(h, m, 0, 0);
  if (d.backDay === '1') at.setDate(at.getDate() + 1);
  return at.getTime();
}

function validateLocally(d) {
  const errs = {};
  const backBy = backByFrom(d);
  if (!Number.isFinite(backBy)) errs.backBy = 'Choose when you will be back.';
  else if (backBy <= Date.now()) errs.backBy = 'That time has already passed today. Choose a later time, or pick Tomorrow.';
  const digits = (v) => String(v || '').replace(/\D/g, '').replace(/^1(\d{10})$/, '$1');
  if (d.contactPhone && digits(d.contactPhone).length !== 10) errs.contactPhone = 'Enter a 10-digit phone number, like 303-555-0142.';
  if (d.hikerPhone && digits(d.hikerPhone).length !== 10) errs.hikerPhone = 'Enter a 10-digit phone number, like 303-555-0142.';
  else if (d.hikerPhone?.trim() && !d.hikerTexts) errs.hikerTexts = 'To get texts and calls about this trip, check the box. Or leave your number blank.';
  if (d.contactName?.trim() && !d.contactPhone?.trim() && !errs.contactPhone) errs.contactPhone = `Add a phone number for ${d.contactName.trim()}, or remove their name.`;
  if (d.contactPhone?.trim() && !d.contactName?.trim()) errs.contactName = 'Add your contact\'s first name so the text makes sense to them.';
  return errs;
}

const FIELD_ORDER = ['backBy', 'startName', 'contactName', 'contactPhone', 'hikerName', 'hikerPhone', 'hikerTexts'];
function showPlanErrors(errs) {
  if (location.hash !== '#/plan') {
    pendingErrors = errs;
    location.hash = '#/plan';
    return;
  }
  planScreen(errs);
  const first = FIELD_ORDER.find((f) => errs[f]);
  const el = main.querySelector(`#${first === 'backBy' ? 'backTime' : first}`);
  if (el) el.focus();
}
let pendingErrors = null;

// ---------- Review ----------

function stepsList(trip, now, { live = false } = {}) {
  const next = live ? STAGES.find((s) => trip.stage < s.n) : null;
  return `<ol class="steps">${STAGES.map((s) => {
    const dueAt = stageDueAt(trip, s);
    const done = live && trip.stage >= s.n;
    const cls = done ? 'done' : next && next.n === s.n ? 'next' : '';
    const status = done ? 'Done. ' : cls === 'next' ? 'Next. ' : '';
    return `<li class="${cls}" data-n="${s.n}">
      <h3><span class="visually-hidden">Step ${s.n}. ${status}</span>${esc(s.title)}</h3>
      <p class="step-time">${done ? 'Done at' : 'At'} ${esc(formatTime(dueAt, now))}</p>
      <p class="step-detail">${esc(stepDetail(trip, s))}</p>
    </li>`;
  }).join('')}</ol>`;
}

function stepDetail(trip, s) {
  switch (s.key) {
    case 'nudge': return trip.hikerPhone ? `In the app, and by text to ${formatPhone(trip.hikerPhone)}.` : 'In the app only, because you didn\'t give your number.';
    case 'contact': return trip.contactName ? `We text ${trip.contactName}. They can't see where you are.` : 'Skipped: you didn\'t add a contact.';
    case 'call': return trip.hikerPhone ? `An automated call to ${formatPhone(trip.hikerPhone)}.` : 'Skipped: you didn\'t give your number.';
    case 'responders': return trip.startName
      ? `${likelyResponder(trip)} gets your plan. In this practice version, nobody is really contacted.`
      : 'Skipped: without a starting point we can\'t send search and rescue.';
    default: return s.detail;
  }
}

function likelyResponder(trip) {
  const th = trailheads.find((t) => t.name.toLowerCase() === String(trip.startName || '').trim().toLowerCase());
  const county = trip.startCounty || th?.county;
  return county ? `${county} County search and rescue, through the sheriff,` : 'Search and rescue for the county you start in';
}

function reviewScreen() {
  if (saved()) { location.hash = '#/trip'; return; }
  const d = draft();
  const errs = validateLocally(d);
  if (Object.keys(errs).length) return showPlanErrors(errs);
  const now = Date.now();
  const trip = {
    backBy: backByFrom(d), practice: !!d.practice, stage: 0,
    startName: d.startName?.trim(), contactName: d.contactName?.trim(),
    hikerPhone: String(d.hikerPhone || '').replace(/\D/g, '').replace(/^1(\d{10})$/, '$1'),
  };
  const warnings = [];
  if (!trip.startName) {
    warnings.push(alertBox('warning', 'No starting point',
      'Without a starting point, we can\'t send search and rescue. We\'ll keep trying to reach you and your contact.'));
  }
  if (!trip.contactName) {
    warnings.push(alertBox('info', 'No contact',
      trip.startName ? 'Nobody you know will hear from us. Responders still get your plan at step 5.' : 'If you don\'t check in, only you will hear from us.'));
  }
  render(`
    <h1>Check your plan</h1>
    <p class="lede">${d.practice ? 'Practice trip. ' : ''}Back by <strong class="num">${esc(formatTime(trip.backBy, now))}</strong>${trip.startName ? ` from ${esc(trip.startName)}` : ''}.</p>
    ${warnings.join('')}
    <h2>Who will check on you</h2>
    <p class="secondary">${trip.startName ? `Likely responder: ${esc(likelyResponder(trip).replace(/,$/, ''))}. This is a forecast, not a guarantee.` : 'If you\'re late, here\'s what happens.'} Tap I'm safe at any step and it all stops.</p>
    ${stepsList(trip, now)}
    <div id="submit-error"></div>
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block btn-large" id="start">Start trip</button>
      <a class="btn btn-secondary btn-block" href="#/plan">Edit plan</a>
    </div>
  `, 'Check your plan');
  const btn = main.querySelector('#start');
  btn.addEventListener('click', async () => {
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'Starting trip…';
    const body = { ...d, backBy: backByFrom(d), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    try {
      const { status, data } = await api('/api/trips', { method: 'POST', body });
      if (status === 201) {
        save({ id: data.trip.id, token: data.token });
        sessionStorage.removeItem(DRAFT_KEY);
        announce('Trip started.');
        location.hash = '#/trip';
        return;
      }
      if (status === 400 && data.fields) return showPlanErrors(data.fields);
      throw new Error('server');
    } catch (err) {
      btn.removeAttribute('aria-busy');
      btn.textContent = 'Start trip';
      const msg = err instanceof NetworkError
        ? 'You have no connection, so your trip isn\'t saved yet. Find signal and tap Start trip again.'
        : 'Something went wrong on our side, so your trip isn\'t saved yet. Tap Start trip again.';
      main.querySelector('#submit-error').innerHTML = alertBox('danger', 'Trip not started', msg, 'alert');
    }
  });
}

// ---------- Trip ----------

let lastStage = null;
let lastStatus = null;

async function loadTrip() {
  const ref = saved();
  if (!ref) return { missing: true };
  try {
    const { status, data } = await api(`/api/trips/${ref.id}`, { token: ref.token });
    if (status === 404) { forget(); return { deleted: true }; }
    return { trip: data.trip, ref };
  } catch (err) {
    return { offline: true, ref };
  }
}

async function tripScreen() {
  const r = await loadTrip();
  if (r.missing || r.deleted) {
    render(`
      <h1>${r.deleted ? 'Your trip plan is deleted' : 'No trip in progress'}</h1>
      <p class="lede">${r.deleted ? 'We delete every plan 5 minutes after you check in. Nothing about the trip is kept.' : 'Plan a trip to get started.'}</p>
      <a class="btn btn-primary btn-block btn-large" href="#/plan">Plan a trip</a>
    `, 'Trip');
    return;
  }
  if (r.offline) {
    if (!main.querySelector('[data-trip]')) {
      render(`<h1>Your trip</h1>${alertBox('warning', 'No connection', 'We can\'t show your trip right now, but it\'s still running on our server. Your back-by time and alerts are unchanged.')}
        <button type="button" class="btn btn-secondary btn-block" id="retry">Try again</button>`, 'Trip');
      main.querySelector('#retry').addEventListener('click', () => route());
    } else {
      const s = main.querySelector('#sync');
      if (s) s.textContent = 'No connection. Showing the last update.';
    }
    return;
  }
  const t = r.trip;
  if (t.status === 'safe') return safeView(t, r.ref);
  activeView(t, r.ref);
}

function activeView(t, ref) {
  const now = t.now;
  const overdue = now >= t.backBy;
  const next = STAGES.find((s) => t.stage < s.n);
  const changed = lastStage !== null && lastStage !== t.stage;
  lastStage = t.stage; lastStatus = t.status;

  const badge = overdue ? '<span class="badge badge-danger">Overdue</span>' : '<span class="badge badge-success">On time</span>';
  const overdueAlert = overdue
    ? alertBox('danger', 'You\'re past your back-by time',
      `If you're OK, tap I'm safe or add time.${next ? ` Next: ${esc(next.title.toLowerCase())} at ${esc(formatTime(stageDueAt(t, next), now))}.` : ' Every step has run.'}`, changed ? 'alert' : '')
    : '';
  const handed = t.stage >= 5 && t.startName;
  render(`
    <div data-trip>
    <div class="msg-meta"><h1 class="small secondary">${t.practice ? 'Practice trip' : 'Trip in progress'}</h1>${badge}</div>
    <p class="big-time">Back by ${esc(formatTime(t.backBy, now))}</p>
    <p class="time-left" id="left"></p>
    <p class="small secondary" id="sync"></p>
    ${overdueAlert}
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block btn-large" id="safe">I'm safe</button>
      <div class="btn-row" role="group" aria-label="Add time">
        <button type="button" class="btn btn-secondary" data-add="30">Add 30 minutes</button>
        <button type="button" class="btn btn-secondary" data-add="60">Add 1 hour</button>
      </div>
    </div>
    <div id="action-error"></div>
    <h2>Your plan</h2>
    <dl class="details card">
      <dt>Starting point</dt><dd>${t.startName ? esc(t.startName) : 'Not given'}</dd>
      <dt>Contact</dt><dd>${t.contactName ? `${esc(t.contactName)}, ${esc(formatPhone(t.contactPhone))}` : 'None'}</dd>
      <dt>Your number</dt><dd>${t.hikerPhone ? esc(formatPhone(t.hikerPhone)) : 'Not given'}</dd>
    </dl>
    <h2>If you're late</h2>
    ${stepsList(t, now, { live: true })}
    <div class="footer-links">
      <a href="#/messages">See the simulated texts</a>
      ${handed ? '<a href="#/responder">See the simulated responder screen</a>' : '<a href="#/responder">See what responders would get</a>'}
    </div>
    </div>
  `, overdue ? 'Overdue' : 'Trip in progress');
  if (changed && overdue) announce(`Step ${t.stage} done.`);

  const updateLeft = () => {
    const el = main.querySelector('#left');
    if (!el) return;
    const skew = Date.now() - t.clientAt;
    const n = t.now + skew;
    el.textContent = n < t.backBy ? `${formatDuration(t.backBy - n)} left` : `${formatDuration(n - t.backBy)} late`;
  };
  t.clientAt = Date.now();
  updateLeft();
  tickTimer = setInterval(updateLeft, 15000);

  main.querySelector('#safe').addEventListener('click', (e) => act(e.currentTarget, ref, 'safe', {}, 'Checked in. All alerts stopped.'));
  main.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', (e) =>
    act(e.currentTarget, ref, 'add-time', { minutes: Number(b.dataset.add) }, 'Time added.')));
}

async function act(btn, ref, action, body, done) {
  if (btn.getAttribute('aria-busy') === 'true') return;
  btn.setAttribute('aria-busy', 'true');
  try {
    const { status } = await api(`/api/trips/${ref.id}/${action}`, { method: 'POST', body, token: ref.token });
    if (status === 404) forget();
    announce(done);
    await route({ keepFocus: action === 'add-time' });
    if (action !== 'add-time') focusHeading();
  } catch {
    btn.removeAttribute('aria-busy');
    const box = main.querySelector('#action-error');
    if (box) box.innerHTML = alertBox('danger', 'That didn\'t go through', 'You have no connection. Find signal and try again, or reply SAFE to our text.', 'alert');
  }
}

function safeView(t, ref) {
  const n0 = t.now;
  const toldContact = t.contactTold;
  const fresh = lastStatus !== 'safe';
  lastStatus = 'safe'; lastStage = null;
  render(`
    <h1>Welcome back</h1>
    ${alertBox('success', 'All alerts stopped', toldContact ? `We texted ${esc(t.contactName)} that you're safe.` : 'Nobody was contacted, so there\'s no one to tell.')}
    <p>Your trip plan will be deleted at <strong class="num">${esc(formatTime(t.deleteAt, n0))}</strong>. Nothing about this trip is kept after that.</p>
    <div class="card">
      <h2 class="small" id="reopen-title">Tapped I'm safe by mistake?</h2>
      <p class="secondary small" id="reopen-hint"></p>
      <button type="button" class="btn btn-secondary btn-block" id="reopen" aria-describedby="reopen-hint">Reopen trip</button>
      <p class="small secondary">Reopening doesn't alert anyone.</p>
    </div>
    <div id="action-error"></div>
    <div class="footer-links"><a href="#/">Go to the start screen</a><a href="#/messages">See the simulated texts</a></div>
  `, 'Welcome back');
  const clientAt = Date.now();
  const update = () => {
    const n = n0 + (Date.now() - clientAt);
    const hint = main.querySelector('#reopen-hint');
    if (!hint) return;
    if (n >= t.deleteAt) { stopTimers(); route(); return; }
    hint.textContent = `You can reopen it until ${formatTime(t.deleteAt, n)}, ${formatDuration(t.deleteAt - n)} from now. Your back-by time stays the same.`;
  };
  update();
  tickTimer = setInterval(update, 15000);
  main.querySelector('#reopen').addEventListener('click', (e) => act(e.currentTarget, ref, 'reopen', {}, 'Trip reopened. Nobody was alerted.'));
  if (fresh) focusHeading();
}

// ---------- Simulated texts ----------

const PARTY = (t, e) => {
  if (e.kind === 'reply') return e.party === 'hiker' ? 'Your reply' : `Reply from ${t.contactName || 'your contact'}`;
  if (e.kind === 'call') return 'Call to you';
  if (e.kind === 'text') return e.party === 'hiker' ? 'Text to you' : `Text to ${t.contactName || 'your contact'}`;
  return 'Due Back';
};

async function messagesScreen() {
  const r = await loadTrip();
  if (!r.trip) {
    render(`<h1>Simulated texts</h1><p class="lede">${r.offline ? 'No connection right now. Try again when you have signal.' : 'Start a trip to see the texts Due Back would send. Texts are deleted with the trip.'}</p>
      <a class="btn btn-primary btn-block" href="#/plan">Plan a trip</a>`, 'Simulated texts');
    return;
  }
  const t = r.trip;
  const items = t.events.slice().reverse().map((e) => {
    if (e.kind === 'note' || e.kind === 'responder') return `<p class="note"><span class="num">${esc(formatTime(e.at, t.now))}</span>: ${esc(e.body)}</p>`;
    const count = e.kind === 'text' ? `<span class="num">${e.body.length} of 160 characters</span>` : '';
    return `<article class="msg${e.kind === 'reply' ? ' msg-in' : ''}">
      <div class="msg-meta"><h3 class="small">${esc(PARTY(t, e))}, <span class="num">${esc(formatTime(e.at, t.now))}</span></h3>${count}</div>
      <p class="msg-body">${esc(e.body)}</p></article>`;
  }).join('');
  render(`
    <h1>Simulated texts</h1>
    <p class="lede">What Due Back would send for this trip, newest first. No real texts or calls are sent.</p>
    <form id="reply" class="card" novalidate>
      <h2 class="small">Reply as if by text</h2>
      <p class="hint" id="reply-hint">Try SAFE or REOPEN as you, or 1 as your contact.</p>
      <div class="field">
        <label for="from">Reply from</label>
        <select id="from" name="from">
          <option value="hiker">You</option>
          ${t.contactName ? `<option value="contact">${esc(t.contactName)} (your contact)</option>` : ''}
        </select>
      </div>
      <div class="field">
        <label for="replyBody">Reply</label>
        <input type="text" id="replyBody" name="body" maxlength="160" autocomplete="off" aria-describedby="reply-hint">
        <div id="reply-error"></div>
      </div>
      <button type="submit" class="btn btn-secondary btn-block">Send reply</button>
    </form>
    <h2>Messages</h2>
    ${items || '<p class="secondary">Nothing sent yet.</p>'}
    <div class="footer-links"><a href="#/trip">Back to your trip</a></div>
  `, 'Simulated texts');
  main.querySelector('#reply').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = String(f.get('body') || '').trim();
    const input = main.querySelector('#replyBody');
    if (!body) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'reply-hint reply-error-text');
      main.querySelector('#reply-error').innerHTML = `<p class="error-text" id="reply-error-text">${icon('alert-circle')}<span>Type a reply, like SAFE.</span></p>`;
      input.focus();
      return;
    }
    try {
      const { status } = await api(`/api/trips/${r.ref.id}/reply`, { method: 'POST', token: r.ref.token, body: { from: f.get('from'), body } });
      announce(status === 200 ? 'Reply sent.' : 'That reply didn\'t change anything.');
    } catch {
      announce('No connection. Reply not sent.');
    }
    await route();
    main.querySelector('#replyBody')?.focus();
  });
}

// ---------- Simulated responder ----------

async function responderScreen() {
  const r = await loadTrip();
  const banner = alertBox('warning', 'Simulation', 'This is what a county responder would see. Nobody at search and rescue or 911 was contacted.');
  if (!r.trip) {
    render(`<h1>Simulated responder screen</h1>${banner}<p>No trip is in progress on this phone.</p>`, 'Simulated responder screen');
    return;
  }
  const t = r.trip;
  const handoff = t.events.find((e) => e.kind === 'responder' && e.data);
  const standDown = t.events.find((e) => e.kind === 'responder' && !e.data);
  if (!handoff) {
    const step5 = t.stages.find((s) => s.n === 5);
    render(`<h1>Simulated responder screen</h1>${banner}
      <h2>Nothing handed over</h2>
      <p>${t.startName
        ? `Responders only get your plan at step 5, at ${esc(formatTime(step5.dueAt, t.now))} if you haven't checked in.`
        : 'You didn\'t give a starting point, so responders won\'t get your plan.'}</p>
      <div class="footer-links"><a href="#/trip">Back to your trip</a></div>`, 'Simulated responder screen');
    return;
  }
  const p = handoff.data;
  render(`
    <h1>Simulated responder screen</h1>
    ${banner}
    ${standDown ? alertBox('success', 'Stand down', 'The hiker checked in safe.') : alertBox('danger', 'Overdue hiker', `No check-in since the back-by time, ${esc(formatTime(p.backBy, t.now))}.`)}
    <h2>Trip packet</h2>
    <dl class="details card">
      <dt>Name</dt><dd>${esc(p.name)}</dd>
      <dt>Phone</dt><dd>${esc(p.phone)}</dd>
      <dt>Starting point</dt><dd>${esc(p.startName)}${p.county ? `, ${esc(p.county)} County` : ''}</dd>
      <dt>Back by</dt><dd>${esc(formatTime(p.backBy, t.now))}</dd>
      <dt>Contact</dt><dd>${esc(p.contact)}</dd>
      <dt>Contact's reply</dt><dd>${p.contactReply ? esc(p.contactReply) : 'No reply'}</dd>
    </dl>
    <h2>Recommended next step</h2>
    <p>${esc(p.nextStep)}</p>
    <h2>Tried so far</h2>
    <ul>${p.tried.map((x) => `<li class="num">${esc(x)}</li>`).join('') || '<li>Nothing</li>'}</ul>
    <div class="footer-links"><a href="#/trip">Back to your trip</a></div>
  `, 'Simulated responder screen');
}

// ---------- Get help ----------

function helpScreen() {
  render(`
    <h1>Get help</h1>
    <p class="lede">If you or someone with you is in danger now, call 911. This is a real call, not part of the practice version.</p>
    <a class="btn btn-primary btn-block btn-large" href="tel:911">Call 911</a>
    <h2>If you can't call</h2>
    <p>Many Colorado counties accept texts to 911, but not all of them. If a text doesn't go through, you'll get a message back telling you to call.</p>
    <h2>If you need to talk to someone</h2>
    <p>Call or text 988 for the Colorado crisis line, any time.</p>
    <a class="btn btn-secondary btn-block" href="tel:988">Call 988</a>
    <div class="footer-links"><a href="#/trip">Back to your trip</a></div>
  `, 'Get help');
}

// ---------- Router ----------

const ROUTES = {
  '#/': homeScreen, '': homeScreen, '#/plan': planScreen, '#/review': reviewScreen, '#/trip': tripScreen,
  '#/messages': messagesScreen, '#/responder': responderScreen, '#/help': helpScreen,
};
const POLLED = ['#/trip', '#/messages', '#/responder'];

let currentHash = null;
async function route({ keepFocus = false } = {}) {
  const hash = location.hash || '#/';
  const isNewScreen = hash !== currentHash;
  currentHash = hash;
  stopTimers();
  const screen = ROUTES[hash] || homeScreen;
  if (hash === '#/plan' && pendingErrors) {
    const errs = pendingErrors; pendingErrors = null;
    showPlanErrors(errs);
    return;
  }
  const active = document.activeElement?.id;
  await screen();
  if (isNewScreen && !keepFocus) {
    focusHeading();
    window.scrollTo(0, 0);
  } else if (active && main.querySelector(`#${CSS.escape(active)}`)) {
    main.querySelector(`#${CSS.escape(active)}`).focus();
  }
  if (POLLED.includes(hash) && saved()) {
    let last = null;
    pollTimer = setInterval(async () => {
      // Redraw only when something changed, and never while someone types,
      // so screen readers aren't interrupted.
      if (main.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      const r = await loadTrip();
      const sig = r.trip ? [r.trip.status, r.trip.stage, r.trip.backBy, r.trip.events.length].join() : JSON.stringify(r);
      if (last === null) { last = sig; return; }
      if (sig !== last) { last = sig; route({ keepFocus: true }); }
    }, 5000);
  }
}

window.addEventListener('hashchange', () => route());
route();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
