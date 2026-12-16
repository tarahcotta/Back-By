// Planning: a trip (now or ahead), the walk-home timer, and the "Who will
// check on you" review. Starting with no signal keeps the plan on the
// phone until it can be saved.
import { STAGES, MINUTE, stageDueAt, DEFAULT_GRACE } from '../shared/stages.js';
import {
  main, esc, alertBox, render, api, local, getProfile, announce, trailheads, fieldError, describedBy,
  invalid, formatTime, formatPhone, sameDay, hhmm, localDateTime, timeZone, digits, busy, toggle,
  NetworkError, statusBadge, parseHash,
} from './core.js';
import { startSetup } from './setup.js';
import { spotFields, wireSpot } from './spot.js';
import { readStart, hasStart, startLabel, describeSpot } from '../shared/coords.js';

// A trip still running (or waiting for signal) blocks planning another.
// A trip that's checked in, in its 5-minute reopen window, doesn't: the
// new plan replaces it on this phone.
async function tripRunning() {
  if (local.pending()) return true;
  const ref = local.trip();
  if (!ref) return false;
  try {
    const { status, data } = await api(`/api/trips/${ref.id}`, { token: ref.token });
    if (status === 404 || data.trip?.status !== 'active') { local.forgetTrip(); return false; }
    return true;
  } catch { return true; }
}

const CHIPS = [{ minutes: 120, label: 'In 2 hours' }, { minutes: 240, label: 'In 4 hours' }, { minutes: 360, label: 'In 6 hours' }];
const PRACTICE_CHIPS = [{ minutes: 1, label: 'In 1 minute' }, { minutes: 3, label: 'In 3 minutes' }, { minutes: 10, label: 'In 10 minutes' }];
const WALK_CHIPS = [15, 30, 45];

function defaultTime() {
  const d = new Date(Date.now() + 4 * 3600 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  return hhmm(d.getTime());
}
const tomorrow7 = () => { const d = new Date(Date.now() + 24 * 3600e3); d.setHours(7, 0, 0, 0); return d.getTime(); };

export function backByFrom(d) {
  if (d.kind === 'walk') {
    const m = d.walkMinutes === 'other' ? Number(d.otherMinutes) : Number(d.walkMinutes);
    return m > 0 ? Date.now() + m * MINUTE : NaN;
  }
  if (d.leaving === 'later') return d.backAt ? new Date(d.backAt).getTime() : NaN;
  if (d.chip) return Date.now() + d.chip * MINUTE;
  if (!d.backTime) return NaN;
  const [h, m] = d.backTime.split(':').map(Number);
  const at = new Date();
  at.setHours(h, m, 0, 0);
  if (d.backDay === '1') at.setDate(at.getDate() + 1);
  return at.getTime();
}
const startsAtFrom = (d) => (d.leaving === 'later' && d.startAt ? new Date(d.startAt).getTime() : null);

export function validateLocally(d) {
  const errs = {};
  const backBy = backByFrom(d);
  const startsAt = startsAtFrom(d);
  if (d.leaving === 'later') {
    if (!Number.isFinite(startsAt)) errs.startAt = 'Choose when you are leaving.';
    else if (startsAt <= Date.now()) errs.startAt = 'That time has already passed. Choose a later time.';
  }
  if (d.kind === 'walk' && !Number.isFinite(backBy)) errs.walkMinutes = 'Choose how long until you\'re home.';
  else if (d.kind === 'walk' && (backBy - Date.now()) > 3 * 3600e3) errs.otherMinutes = 'For more than 3 hours, plan a trip instead.';
  else if (!Number.isFinite(backBy)) errs.backBy = 'Choose when you will be back.';
  else if (backBy <= (startsAt || Date.now())) errs.backBy = startsAt ? 'Your back-by time needs to be after you leave.' : 'That time has already passed today. Choose a later time, or pick Tomorrow.';
  if (d.groupSize && (Number(d.groupSize) < 1 || Number(d.groupSize) > 30)) errs.groupSize = 'Enter a number from 1 to 30.';
  if (d.kind !== 'walk') Object.assign(errs, readStart(d.startLat, d.startLon).errors || {});
  return errs;
}

function contactPicker(p, d) {
  if (!p.contacts.length) {
    return `<p class="hint">No one yet. <a href="#/contacts/add?back=${d.kind === 'walk' ? 'walk' : 'plan'}">Add someone to tell first</a>. They have to say yes before we text them.</p>`;
  }
  const chosen = d.contactIds || p.contacts.filter((c) => c.status === 'yes' || c.status === 'waiting').map((c) => c.id);
  return `<div class="checks">${p.contacts.map((c) => {
    const usable = c.status === 'yes' || c.status === 'waiting';
    return `<div class="check">
      <input type="checkbox" id="c-${esc(c.id)}" name="contactIds" value="${esc(c.id)}"${chosen.includes(c.id) && usable ? ' checked' : ''}${usable ? '' : ' disabled'} aria-describedby="c-${esc(c.id)}-s">
      <div><label for="c-${esc(c.id)}">${esc(c.name)} <span class="secondary">(${c.kind})</span></label>
      <p class="hint" id="c-${esc(c.id)}-s">${statusBadge(c)} ${c.status === 'waiting' ? 'We\'ll include them if they say yes before we\'d text them.' : usable ? '' : 'We can\'t text them.'}</p></div>
    </div>`;
  }).join('')}</div>
  <p class="hint"><a href="#/contacts/add?back=${d.kind === 'walk' ? 'walk' : 'plan'}">Add someone</a></p>`;
}

function aboutYou(p) {
  return p.phone
    ? `<p class="secondary small">We text and call <span class="num">${esc(formatPhone(p.phone))}</span> if you're late. <a href="#/setup/number?back=settings">Change</a></p>`
    : alertBox('info', 'No number for you', 'We can only remind you in the app, not by text or call. <a href="#/setup/number?back=settings">Add your number</a>');
}

// The profile, or setup if there isn't one. With no signal it uses the
// copy on this phone.
async function requireProfile(after) {
  if (!local.profileKey()) { startSetup(after); return null; }
  try {
    const p = await getProfile();
    if (!p) { startSetup(after); return null; }
    return p;
  } catch {
    render(`<h1>Can't load your settings</h1>${alertBox('warning', 'No connection', 'Find signal and try again.')}
      <button type="button" class="btn btn-secondary btn-block" id="retry">Try again</button>`, 'No connection');
    main.querySelector('#retry').addEventListener('click', () => window.dispatchEvent(new HashChangeEvent('hashchange')));
    return null;
  }
}
const offlineBanner = (p) => (p.offline ? alertBox('warning', 'You\'re offline', 'You can still make a plan. We\'ll save it the moment you have signal. Until then, we can\'t check on you.') : '');

// ---------- Plan a trip ----------

export async function planScreen(errors = {}) {
  if (await tripRunning()) { location.hash = '#/trip'; return; }
  const p = await requireProfile('#/plan');
  if (!p) return;
  const d = { kind: 'trip', ...local.draft() };
  if (d.kind !== 'trip') Object.assign(d, { kind: 'trip' });
  const later = d.leaving === 'later';
  const chips = (d.practice ? PRACTICE_CHIPS : CHIPS).map((c) =>
    `<button type="button" class="chip" data-minutes="${c.minutes}" aria-pressed="${d.chip === c.minutes}">${c.label}</button>`).join('');
  const options = trailheads.map((t) => `<option value="${esc(t.name)}">${esc(t.county)} County</option>`).join('');
  const hasDetails = d.route || d.car || d.clothing || Number(d.groupSize) > 1;
  render(`
    <h1>Plan a trip</h1>
    <p class="lede">Only your back-by time is required. Everything else helps the right people find you.</p>
    ${offlineBanner(p)}
    <form id="plan" novalidate>
      ${Object.keys(errors).length ? alertBox('danger', 'Check the highlighted fields', 'Fix them, then review your plan again.', 'alert') : ''}
      <fieldset>
        <legend>When are you leaving?</legend>
        <div class="radio-row">
          <label class="radio"><input type="radio" name="leaving" value="now"${later ? '' : ' checked'}> Now</label>
          <label class="radio"><input type="radio" name="leaving" value="later"${later ? ' checked' : ''}> Later</label>
        </div>
        ${later ? `<p class="hint" id="startAt-hint">Save it at home, on wifi. We start the clock at your start time, so there's nothing to tap at the trailhead.</p>
        <label for="startAt">Leaving at</label>
        <input type="datetime-local" id="startAt" name="startAt" value="${esc(d.startAt || localDateTime(tomorrow7()))}"${describedBy('startAt', errors)}${invalid('startAt', errors)}>
        ${fieldError('startAt', errors)}` : ''}
      </fieldset>
      <fieldset>
        <legend>When will you be back?</legend>
        ${later ? `
        <label for="backAt">Back by</label>
        <input type="datetime-local" id="backAt" name="backAt" value="${esc(d.backAt || localDateTime(tomorrow7() + 8 * 3600e3))}"${describedBy('backBy', errors, false)}${invalid('backBy', errors)}>`
    : `<p class="hint" id="time-hint">Pick a quick option or set a time.</p>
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
        </div>`}
        ${fieldError('backBy', errors)}
      </fieldset>

      <div class="field">
        <label for="startName">Where are you starting? <span class="optional">(optional)</span></label>
        <p class="hint" id="startName-hint">Pick a trailhead from the list or type a place. Without a starting point we can't send search and rescue, only text your contacts.</p>
        <input type="text" id="startName" name="startName" list="trailheads" maxlength="40" autocomplete="off" value="${esc(d.startName)}"${describedBy('startName', errors)}>
        <datalist id="trailheads">${options}</datalist>
      </div>
      ${spotFields(d, errors, { later })}

      <fieldset>
        <legend>Who should we text if you're late? <span class="optional">(optional)</span></legend>
        <p class="hint">We only text them if you're well past your back-by time and haven't checked in.${p.under18 ? ' Your parents aren\'t on this list unless you added them.' : ''}</p>
        ${contactPicker(p, d)}
      </fieldset>

      <details class="card"${hasDetails || errors.groupSize ? ' open' : ''}>
        <summary>Details for rescuers <span class="optional">(optional)</span></summary>
        <p class="hint">Only sent to responders if you're overdue.</p>
        <div class="field"><label for="route">Route or destination</label><p class="hint" id="route-hint">Helps responders narrow the search.</p>
          <input type="text" id="route" name="route" maxlength="60" autocomplete="off" value="${esc(d.route)}" aria-describedby="route-hint"></div>
        <div class="field"><label for="car">Your car and where it's parked</label>
          <input type="text" id="car" name="car" maxlength="60" autocomplete="off" value="${esc(d.car)}"></div>
        <div class="field"><label for="clothing">What you're wearing</label><p class="hint" id="clothing-hint">Colors help most, like "red jacket, black pants".</p>
          <input type="text" id="clothing" name="clothing" maxlength="60" autocomplete="off" value="${esc(d.clothing)}" aria-describedby="clothing-hint"></div>
        <div class="field"><label for="groupSize">How many people, including you?</label><p class="hint" id="groupSize-hint">Responders search for a group differently. Names only. We don't text anyone in the group.</p>
          <input type="number" id="groupSize" name="groupSize" min="1" max="30" inputmode="numeric" value="${esc(d.groupSize || 1)}"${describedBy('groupSize', errors)}${invalid('groupSize', errors)}>
          ${fieldError('groupSize', errors)}</div>
        ${Number(d.groupSize) > 1 ? `
        <div class="field"><label for="groupNames">First names</label><p class="hint" id="groupNames-hint">Searchers call out names. One check-in from you covers everyone.</p>
          <input type="text" id="groupNames" name="groupNames" maxlength="120" autocomplete="off" value="${esc(d.groupNames)}" aria-describedby="groupNames-hint"></div>
        <div class="field"><label for="meetPlan">If you split up, where will you meet?</label><p class="hint" id="meetPlan-hint">Searchers ask this first.</p>
          <input type="text" id="meetPlan" name="meetPlan" maxlength="60" autocomplete="off" value="${esc(d.meetPlan)}" aria-describedby="meetPlan-hint"></div>` : ''}
      </details>

      <h2 class="h3">About you</h2>
      ${aboutYou(p)}

      <div class="field card">
        <div class="check">
          <input type="checkbox" id="practice" name="practice"${d.practice ? ' checked' : ''} aria-describedby="practice-hint">
          <div>
            <label for="practice">Practice trip</label>
            <p class="hint" id="practice-hint">The steps after your back-by time run 1 minute apart, so you can watch them all. Nothing real is sent either way.</p>
          </div>
        </div>
      </div>

      <button type="submit" class="btn btn-primary btn-block btn-large">Review plan</button>
    </form>
  `, 'Plan a trip');

  const form = main.querySelector('#plan');
  const read = () => {
    const f = new FormData(form);
    return {
      ...local.draft(), kind: 'trip', leaving: f.get('leaving'), startAt: f.get('startAt') || d.startAt, backAt: f.get('backAt') || d.backAt,
      backTime: f.get('backTime') || d.backTime, backDay: f.get('backDay') || d.backDay, startName: f.get('startName'),
      startLat: f.get('startLat'), startLon: f.get('startLon'),
      contactIds: f.getAll('contactIds'), route: f.get('route'), car: f.get('car'), clothing: f.get('clothing'),
      groupSize: f.get('groupSize'), groupNames: f.get('groupNames') ?? d.groupNames, meetPlan: f.get('meetPlan') ?? d.meetPlan,
      practice: f.get('practice') === 'on',
    };
  };
  form.addEventListener('input', (e) => {
    const d2 = read();
    if (e.target.id === 'backTime' || e.target.id === 'backDay') {
      d2.chip = null;
      main.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', 'false'));
    }
    local.setDraft(d2);
  });
  // Redraw when a choice adds or removes fields.
  const redraw = (focusSel) => async () => { const d2 = read(); d2.chip = null; local.setDraft(d2); await planScreen(); main.querySelector(focusSel)?.focus(); };
  wireSpot(form, () => local.setDraft(read()));
  form.querySelector('#practice').addEventListener('change', redraw('#practice'));
  form.querySelectorAll('[name=leaving]').forEach((r) => r.addEventListener('change', redraw(`[name=leaving][value=${r.value}]`)));
  form.querySelector('#groupSize').addEventListener('input', async () => {
    const was = Number(d.groupSize) > 1;
    const now = Number(form.groupSize.value) > 1;
    if (was !== now) await redraw('#groupSize')();
  });
  main.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('click', () => {
    const minutes = Number(chip.dataset.minutes);
    const at = new Date(Date.now() + minutes * MINUTE);
    const d2 = read();
    d2.chip = minutes;
    d2.backTime = hhmm(at.getTime());
    d2.backDay = sameDay(at, Date.now()) ? '0' : '1';
    local.setDraft(d2);
    form.backTime.value = d2.backTime;
    form.backDay.value = d2.backDay;
    main.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
  }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d2 = read();
    local.setDraft(d2);
    const errs = validateLocally(d2);
    if (Object.keys(errs).length) return showPlanErrors(errs);
    location.hash = '#/review';
  });
}

let pendingErrors = null;
export function takePendingErrors() { const e = pendingErrors; pendingErrors = null; return e; }
const FIELD_ORDER = ['startAt', 'backBy', 'walkMinutes', 'otherMinutes', 'startName', 'startLat', 'startLon', 'groupSize'];
const FIELD_INPUT = { backBy: '#backTime, #backAt', walkMinutes: '[name=walkMinutes]', otherMinutes: '#otherMinutes' };
export async function showPlanErrors(errs) {
  const target = local.draft().kind === 'walk' ? '#/walk' : '#/plan';
  if (location.hash !== target) { pendingErrors = errs; location.hash = target; return; }
  await (target === '#/walk' ? walkScreen(errs) : planScreen(errs));
  const first = FIELD_ORDER.find((f) => errs[f]) || Object.keys(errs)[0];
  main.querySelector(FIELD_INPUT[first] || `#${first}`)?.focus();
}

// ---------- Walk-home timer ----------

export async function walkScreen(errors = {}) {
  if (await tripRunning()) { location.hash = '#/trip'; return; }
  const p = await requireProfile('#/walk');
  if (!p) return;
  const d0 = local.draft();
  const d = d0.kind === 'walk' ? d0 : { kind: 'walk', walkMinutes: '30', discreet: p.discreet, ...(parseHash().query.from ? {} : {}) };
  const m = d.walkMinutes === 'other' ? Number(d.otherMinutes) : Number(d.walkMinutes);
  render(`
    <h1>Heading home?</h1>
    <p class="lede">Set a timer. If you don't check in, someone checks on you.</p>
    ${offlineBanner(p)}
    <form id="walk" novalidate>
      ${Object.keys(errors).length ? alertBox('danger', 'Check the highlighted fields', '', 'alert') : ''}
      <fieldset>
        <legend>How long until you're home?</legend>
        <div class="chips" role="radiogroup" aria-label="Timer length">
          ${WALK_CHIPS.map((n) => `<label class="chip chip-radio"><input type="radio" name="walkMinutes" value="${n}"${String(d.walkMinutes) === String(n) ? ' checked' : ''}> ${n} minutes</label>`).join('')}
          <label class="chip chip-radio"><input type="radio" name="walkMinutes" value="other"${d.walkMinutes === 'other' ? ' checked' : ''}> Other</label>
        </div>
        ${d.walkMinutes === 'other' ? `<label for="otherMinutes">Minutes</label>
          <input type="number" id="otherMinutes" name="otherMinutes" min="1" max="180" inputmode="numeric" value="${esc(d.otherMinutes || 60)}"${invalid('otherMinutes', errors)}${describedBy('otherMinutes', errors, false)}>${fieldError('otherMinutes', errors)}` : ''}
        ${fieldError('walkMinutes', errors)}
        <p class="hint" id="walk-when" aria-live="polite">${m > 0 ? `Home by ${esc(formatTime(Date.now() + m * MINUTE))}. ${d.practice ? 'Practice: the steps run a minute apart.' : 'We\'ll remind you 10 minutes after that.'}` : ''}</p>
      </fieldset>
      <div class="field">
        <label for="startName">Where are you starting? <span class="optional">(optional)</span></label>
        <p class="hint" id="startName-hint">Like a bus stop, a street corner or where you work. Without it, we can't send anyone to check on you, only text your contacts.</p>
        <input type="text" id="startName" name="startName" maxlength="40" autocomplete="off" value="${esc(d.startName)}" aria-describedby="startName-hint">
      </div>
      <fieldset>
        <legend>Who should we text if you're late? <span class="optional">(optional)</span></legend>
        ${contactPicker(p, d)}
      </fieldset>
      <div class="card">
        ${toggle('discreet', 'Discreet mode', 'Hides the Due Back name on the timer screen and in texts to you, which just say "Timer".', d.discreet)}
      </div>
      <div class="field card">
        <div class="check">
          <input type="checkbox" id="practice" name="practice"${d.practice ? ' checked' : ''} aria-describedby="practice-hint">
          <div><label for="practice">Practice timer</label>
          <p class="hint" id="practice-hint">The steps after your timer ends run 1 minute apart. Nothing real is sent either way.</p></div>
        </div>
      </div>
      <h2 class="h3">Likely responder: community responders</h2>
      <p class="secondary small">Where your city has them. Otherwise, police. Based on where you started.</p>
      ${aboutYou(p)}
      <div class="stack">
        <button type="submit" class="btn btn-primary btn-block btn-large">Review timer</button>
        <a class="btn btn-secondary btn-block" href="#/">Cancel</a>
      </div>
    </form>
  `, 'Walk-home timer');
  const form = main.querySelector('#walk');
  const read = () => {
    const f = new FormData(form);
    return { kind: 'walk', walkMinutes: f.get('walkMinutes'), otherMinutes: f.get('otherMinutes') ?? d.otherMinutes, startName: f.get('startName'),
      contactIds: f.getAll('contactIds'), discreet: form.discreet.checked, practice: form.practice.checked };
  };
  form.addEventListener('input', () => local.setDraft(read()));
  form.querySelectorAll('[name=walkMinutes]').forEach((r) => r.addEventListener('change', async () => {
    local.setDraft(read()); await walkScreen(); main.querySelector(`[name=walkMinutes][value="${r.value}"]`).focus();
  }));
  form.practice.addEventListener('change', async () => { local.setDraft(read()); await walkScreen(); main.querySelector('#practice').focus(); });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const d2 = read();
    local.setDraft(d2);
    const errs = validateLocally(d2);
    if (Object.keys(errs).length) return showPlanErrors(errs);
    location.hash = '#/review';
  });
}

// ---------- Review: who will check on you ----------

function stepDetail(trip, s, p) {
  const names = (trip.contactIds || []).map((id) => p?.contacts.find((c) => c.id === id)).filter(Boolean);
  switch (s.key) {
    case 'nudge': return trip.hikerPhone ? `In the app, and by text to ${formatPhone(trip.hikerPhone)}.` : 'In the app only, because you didn\'t give your number.';
    case 'contact': {
      if (!names.length) return 'Skipped: you didn\'t pick anyone.';
      return names.map((c) => {
        if (c.status === 'waiting') return `${c.name}: not yet. They haven't said yes, so we'll only text them if they do before this.`;
        return c.kind === 'friend' ? `${c.name}, your trusted friend. We ask them to reply 1 or 2, nothing more.` : `We text ${c.name} your plan.`;
      }).join(' ');
    }
    case 'call': return trip.hikerPhone ? `An automated call to ${formatPhone(trip.hikerPhone)}.` : 'Skipped: you didn\'t give your number.';
    case 'responders': return hasStart(trip)
      ? `${likely(trip)} gets your plan.${trip.under18 ? ' Parents are contacted only if responders need help finding you.' : ''} In this practice version, nobody is really contacted.`
      : 'Skipped: without a starting point we can\'t send anyone.';
    default: return s.detail;
  }
}
export function likely(trip) {
  if (trip.kind === 'walk') return 'Community responders where your city has them, or police,';
  const th = trailheads.find((t) => t.name.toLowerCase() === String(trip.startName || '').trim().toLowerCase());
  const county = trip.caseCounty || trip.startCounty || th?.county;
  return county ? `${county} County search and rescue, through the sheriff,` : 'Search and rescue for the county you start in';
}

export function stepsList(trip, now, { live = false, profile = null } = {}) {
  const next = live ? STAGES.find((s) => trip.stage < s.n) : null;
  return `<ol class="steps">${STAGES.map((s) => {
    const dueAt = stageDueAt(trip, s);
    const done = live && trip.stage >= s.n;
    const cls = done ? 'done' : next && next.n === s.n ? 'next' : '';
    const status = done ? 'Done. ' : cls === 'next' ? 'Next. ' : '';
    const title = s.key === 'overdue' && trip.kind === 'walk' ? 'Your timer ends' : s.title;
    const detail = live && trip.contacts && s.key === 'contact' ? liveContactDetail(trip) : stepDetail(trip, s, profile);
    return `<li class="${cls}" data-n="${s.n}">
      <h3><span class="visually-hidden">Step ${s.n}. ${status}</span>${esc(title)}</h3>
      <p class="step-time">${done ? 'Done at' : 'At'} ${esc(formatTime(dueAt, now))}</p>
      <p class="step-detail">${esc(detail)}</p>
    </li>`;
  }).join('')}</ol>`;
}
function liveContactDetail(t) {
  if (!t.contacts.length) return 'Skipped: you didn\'t pick anyone.';
  return t.contacts.map((c) => {
    if (c.told) return `${c.name} was texted${c.reply ? ` and replied "${c.reply}"` : ''}.`;
    if (c.status === 'waiting') return `${c.name}: not yet. Only if they say yes first.`;
    if (c.status !== 'yes') return `${c.name} can't be texted.`;
    return c.kind === 'friend' ? `${c.name} is asked to reply 1 or 2.` : `We text ${c.name}.`;
  }).join(' ');
}

export async function reviewScreen() {
  if (await tripRunning()) { location.hash = '#/trip'; return; }
  const d = local.draft();
  const errs = validateLocally(d);
  if (Object.keys(errs).length) return showPlanErrors(errs);
  const p = await requireProfile(d.kind === 'walk' ? '#/walk' : '#/plan');
  if (!p) return;
  const now = Date.now();
  const walk = d.kind === 'walk';
  const startsAt = startsAtFrom(d);
  const spot = walk ? { none: true } : readStart(d.startLat, d.startLon);
  const trip = {
    kind: d.kind, backBy: backByFrom(d), practice: !!d.practice, stage: 0, startName: d.startName?.trim(),
    startLat: spot.none ? null : spot.lat, startLon: spot.none ? null : spot.lon,
    hikerPhone: p.phone, under18: p.under18, graceMinutes: p.graceMinutes || DEFAULT_GRACE, contactIds: d.contactIds || [],
  };
  const warnings = [];
  if (spot.outside) {
    warnings.push(alertBox('warning', 'Your exact spot is outside Colorado', 'Due Back only works with Colorado responders. <a href="#/plan">Check the numbers</a>.'));
  }
  if (!hasStart(trip)) {
    warnings.push(alertBox('warning', 'No starting point',
      walk ? 'Without it, we can\'t send anyone to check on you. We\'ll keep trying you and your contacts.' : 'Without a starting point, we can\'t send search and rescue. We\'ll keep trying to reach you and your contacts.'));
  }
  const picked = trip.contactIds.map((id) => p.contacts.find((c) => c.id === id)).filter(Boolean);
  if (!picked.length) {
    warnings.push(alertBox('info', 'No contact',
      hasStart(trip) ? 'Nobody you know will hear from us. Responders are contacted on the normal schedule, never later.' : 'If you don\'t check in, only you will hear from us.'));
  }
  const lead = walk
    ? `${d.practice ? 'Practice timer. ' : ''}Home by <strong class="num">${esc(formatTime(trip.backBy, now))}</strong>${hasStart(trip) ? ` from ${esc(startLabel(trip))}` : ''}.`
    : `${d.practice ? 'Practice trip. ' : ''}${startsAt ? `Leaving <strong class="num">${esc(formatTime(startsAt, now))}</strong>. ` : ''}Back by <strong class="num">${esc(formatTime(trip.backBy, now))}</strong>${hasStart(trip) ? ` from ${esc(startLabel(trip))}` : ''}.`;
  render(`
    <h1>Who will check on you</h1>
    <p class="lede">${lead}${p.under18 ? ' Your parents aren\'t on this list.' : ''}</p>
    ${warnings.join('')}
    ${trip.startLat !== null && !spot.outside ? `<p class="secondary small">${trip.startName ? `Exact spot: <span class="num">${esc(spot.lat)}, ${esc(spot.lon)}</span>. ` : ''}${esc(describeSpot(spot.lat, spot.lon))}</p>` : ''}
    <p class="secondary">${hasStart(trip) ? `Likely responder: ${esc(likely(trip).replace(/,$/, ''))}. This is a forecast, not a guarantee. We never ask what you're doing.` : 'If you\'re late, here\'s what happens.'} Tap ${trip.kind === 'walk' ? 'I\'m home' : trip.groupSize > 1 ? 'We\'re all safe' : 'I\'m safe'} at any step and it all stops.</p>
    ${stepsList(trip, now, { profile: p })}
    ${d.discreet ? alertBox('info', 'Discreet mode is on', 'The timer screen won\'t show the Due Back name, and texts to you will just say "Timer".') : ''}
    <div id="submit-error"></div>
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block btn-large" id="start">${startsAt ? 'Save trip' : walk ? 'Start timer' : 'Start trip'}</button>
      <a class="btn btn-secondary btn-block" href="${walk ? '#/walk' : '#/plan'}">${walk ? 'Edit timer' : 'Edit plan'}</a>
    </div>
  `, 'Who will check on you');
  const btn = main.querySelector('#start');
  btn.addEventListener('click', () => busy(btn, startsAt ? 'Saving…' : 'Starting…', async () => {
    const body = {
      kind: d.kind, backBy: trip.backBy, startsAt, practice: !!d.practice, discreet: !!d.discreet,
      startName: d.startName, startLat: trip.startLat, startLon: trip.startLon, contactIds: trip.contactIds, route: d.route, car: d.car, clothing: d.clothing,
      groupSize: d.groupSize, groupNames: d.groupNames, meetPlan: d.meetPlan, timeZone: timeZone(),
    };
    try {
      await startTrip(body);
    } catch (err) {
      if (err instanceof NetworkError && !startsAt) {
        // No signal: keep the plan on this phone and keep trying.
        local.setPending({ body, offlineAt: Date.now() });
        local.setDraft(null);
        announce('No signal. Your plan is on this phone but not saved yet.');
        location.hash = '#/trip';
        return;
      }
      const msg = err instanceof NetworkError
        ? 'You have no connection, so your trip isn\'t saved yet. Find signal and tap Save trip again.'
        : 'Something went wrong on our side, so your trip isn\'t saved yet. Try again.';
      main.querySelector('#submit-error').innerHTML = alertBox('danger', 'Not saved', msg, 'alert');
    }
  }));
}

export async function startTrip(body) {
  const { status, data } = await api('/api/trips', { method: 'POST', body });
  if (status === 201) {
    local.setTrip({ id: data.trip.id, token: data.token });
    local.setDraft(null);
    local.setPending(null);
    announce(body.startsAt ? 'Trip saved.' : 'Started.');
    location.hash = '#/trip';
    return data.trip;
  }
  if (status === 400 && data.fields) {
    if (data.fields.offlineAt) { local.setPending(null); throw Object.assign(new Error('stale'), { fields: data.fields }); }
    local.setPending(null);
    return showPlanErrors(data.fields);
  }
  throw new Error('server');
}

export { digits };
