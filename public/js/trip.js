// A trip in progress: the normal view, the walk-home timer, discreet mode,
// a group, a trip saved ahead, a plan waiting for signal, silent help, and
// the screens for changing or ending a trip.
import { STAGES, stageDueAt, MINUTE } from '../shared/stages.js';
import {
  main, esc, alertBox, render, api, local, announce, formatTime, formatDuration, formatPhone, focusHeading,
  NetworkError, busy, showError, every, later, planText, hhmm, sameDay, getProfile, clearProfileCache,
  fieldError, invalid, describedBy, errorSummary, focusFirstError, timeZone,
} from './core.js';
import { holdToSend } from './hold.js';
import { stepsList, likely, startTrip } from './plan.js';
import { hasCoords, hasStart, formatCoords } from '../shared/coords.js';

let lastStage = null;
let lastStatus = null;

export async function loadTrip() {
  const ref = local.trip();
  if (!ref) return { missing: true };
  try {
    const { status, data } = await api(`/api/trips/${ref.id}`, { token: ref.token });
    if (status === 404) { local.forgetTrip(); return { deleted: true }; }
    return { trip: data.trip, ref };
  } catch {
    return { offline: true, ref };
  }
}

// ---------- The trip screen ----------

export async function tripScreen() {
  if (local.pending() && !local.trip()) return notStartedView();
  const r = await loadTrip();
  if (r.missing || r.deleted) {
    render(`
      <h1>${r.deleted ? 'Your trip plan is deleted' : 'No trip in progress'}</h1>
      <p class="lede">${r.deleted ? 'We delete every plan 5 minutes after you check in, or when responders close the case. Nothing about the trip is kept.' : 'Plan a trip to get started.'}</p>
      <div class="stack"><a class="btn btn-primary btn-block btn-large" href="#/plan">Plan a trip</a>
      <a class="btn btn-secondary btn-block" href="#/walk">Start a walk-home timer</a></div>
    `, 'Trip');
    return;
  }
  if (r.offline) {
    if (!main.querySelector('[data-trip]')) {
      render(`<h1>Your trip</h1>${alertBox('warning', 'No connection', 'We can\'t show your trip right now, but it\'s still running on our server. Your back-by time and alerts are unchanged.')}
        <button type="button" class="btn btn-secondary btn-block" id="retry">Try again</button>`, 'Trip');
      main.querySelector('#retry').addEventListener('click', () => tripScreen());
    } else {
      const s = main.querySelector('#sync');
      if (s) s.textContent = 'No connection. Showing the last update.';
    }
    return;
  }
  const t = r.trip;
  if (t.status === 'safe') return safeView(t, r.ref);
  if (t.startsAt && t.now < t.startsAt) return scheduledView(t, r.ref);
  if (t.discreet) return discreetView(t, r.ref);
  return activeView(t, r.ref);
}

const groupNames = (t) => {
  const names = String(t.groupNames || '').split(/,| and /).map((s) => s.trim()).filter(Boolean)
    .filter((n) => n.toLowerCase() !== String(t.hikerName || '').toLowerCase());
  if (!names.length) return `everyone in your group of ${t.groupSize}`;
  return `you, ${names.slice(0, -1).join(', ')}${names.length > 1 ? ' and ' : ''}${names.at(-1)}`;
};

function silentHelpBlock(t) {
  if (t.helpAt) return '';
  return `<div class="card help-card">
    <h2 class="h3" id="help-title">Silent help</h2>
    <p class="secondary small" id="hold-hint">Hold 2 seconds. No sound, no call. Responders get your plan${t.hikerPhone ? ' and we text you' : ''}. Let go early to cancel.</p>
    <button type="button" class="hold-btn hold-danger" id="hold" aria-describedby="hold-hint"><span class="hold-fill" aria-hidden="true"></span><span class="hold-label">Hold for silent help</span></button>
    <a class="small tap-instead" href="#/trip/help">Can't hold? Tap instead</a>
  </div>`;
}

function bindHold(t, ref, { discreet = false, target = null, onSent } = {}) {
  const el = target || main.querySelector('#hold');
  if (!el) return;
  holdToSend(el, {
    setProgress: (p) => el.style.setProperty('--p', p),
    onDone: () => sendHelp(ref, 'hold', { discreet, onSent }),
  });
}

// Sends silent help. With no signal it keeps trying and says so when the
// person checks again; it never shows "Sent" until it really went.
let helpQueued = false;
async function sendHelp(ref, via, { discreet = false, onSent } = {}) {
  try {
    const { status } = await api(`/api/trips/${ref.id}/help`, { method: 'POST', body: { via }, token: ref.token });
    if (status !== 200) throw new Error('server');
    helpQueued = false;
    if (!discreet) announce('Silent help sent.');
    if (onSent) onSent();
    else { location.hash = '#/trip'; await tripScreen(); focusHeading(); }
  } catch (err) {
    helpQueued = true;
    if (!discreet) {
      const box = main.querySelector('#action-error');
      if (box) box.innerHTML = alertBox('danger', 'Not sent yet', err instanceof NetworkError ? 'No signal. We\'ll keep trying while this screen is open. If you can, call 911.' : 'Something went wrong. Try again, or call 911.', 'alert');
    }
    later(15000, () => helpQueued && sendHelp(ref, via, { discreet, onSent }));
  }
}

function activeView(t, ref) {
  const now = t.now;
  const walk = t.kind === 'walk';
  const group = t.groupSize > 1;
  const overdue = now >= t.backBy;
  const handed = t.caseStatus === 'open';
  const next = STAGES.find((s) => t.stage < s.n);
  const changed = lastStage !== null && lastStage !== t.stage;
  lastStage = t.stage; lastStatus = t.status;
  const safeLabel = group ? 'We\'re all safe' : walk ? 'I\'m home' : 'I\'m safe';
  const badge = t.helpAt ? '<span class="badge badge-danger">Help sent</span>'
    : overdue ? '<span class="badge badge-danger">Overdue</span>' : '<span class="badge badge-success">On time</span>';

  let banner = '';
  if (t.helpAt) {
    banner = alertBox('danger', 'Silent help sent',
      `Your plan went to responders at ${esc(formatTime(t.helpAt, now))}. In this practice version, nobody was really contacted. If you're in danger, call 911.`, changed ? 'alert' : '');
  } else if (handed) {
    banner = alertBox('danger', walk ? 'Responders have your plan' : 'Search and rescue has your plan',
      `Sent at ${esc(formatTime(stageDueAt(t, STAGES[4]), now))}. ${esc(likely(t).replace(/,$/, ''))} would be checking on you. They may call or text from a number you don't know. Practice version: nobody was really contacted.`, changed ? 'alert' : '');
  } else if (t.lateSyncAt && t.stage < 5) {
    banner = alertBox('danger', 'Your plan just saved, and you\'re late',
      `It was waiting for signal. Back by was ${esc(formatTime(t.backBy, now))}. Your original time still counts, so we're catching up, not starting over. Check in if you're fine.`, changed ? 'alert' : '');
  } else if (overdue) {
    banner = alertBox('danger', walk ? 'Your timer ended' : 'You\'re past your back-by time',
      `Tell us you're OK, or add time.${next ? ` Next: ${esc(next.title.toLowerCase())} at ${esc(formatTime(stageDueAt(t, next), now))}.` : ' Every step has run.'}`, changed ? 'alert' : '');
  }
  const stopped = t.contacts.filter((c) => c.status === 'stopped' && !c.told);
  const stoppedNote = stopped.length ? alertBox('warning', `${esc(stopped.map((c) => c.name).join(' and '))} left your list`,
    `They replied STOP, so we can't text them. Your trip carries on. <a href="#/contacts/add?back=plan">Add someone</a>; they have to say yes before we'd text them.`) : '';
  const backupContact = t.contacts.find((c) => c.status === 'yes' && c.kind === 'adult');
  render(`
    <div data-trip>
    <div class="msg-meta"><h1 class="small secondary">${walk ? 'Timer on' : t.practice ? 'Practice trip' : 'Trip in progress'}</h1>${badge}</div>
    <p class="big-time">${walk ? 'Home' : 'Back'} by ${esc(formatTime(t.backBy, now))}</p>
    <p class="time-left" id="left"></p>
    <p class="small secondary" id="sync"></p>
    ${banner}
    ${stoppedNote}
    ${t.helpAt ? '' : group ? `<p class="secondary">One check-in covers ${esc(groupNames(t))}. Nothing is tracked. Anyone who splits off can start their own plan.</p>` : `<p class="secondary small">Nothing is being tracked. If you're not back, we'll remind you first.</p>`}
    <div class="stack">
      ${group ? `<a class="btn btn-primary btn-block btn-large" href="#/trip/group">${safeLabel}</a>`
    : `<button type="button" class="btn btn-primary btn-block btn-large" id="safe">${safeLabel}</button>`}
      ${handed || t.helpAt ? '<a class="btn btn-secondary btn-block" href="tel:911">Call 911</a>' : `<div class="btn-row" role="group" aria-label="Add time">
        ${walk ? '<button type="button" class="btn btn-secondary" data-add="10">Add 10 minutes</button><button type="button" class="btn btn-secondary" data-add="30">Add 30 minutes</button>'
    : '<button type="button" class="btn btn-secondary" data-add="30">Add 30 minutes</button><button type="button" class="btn btn-secondary" data-add="60">Add 1 hour</button>'}
      </div>`}
    </div>
    <div id="action-error"></div>
    ${silentHelpBlock(t)}
    <details class="card trip-options">
      <summary>Trip options</summary>
      <ul class="plain-list">
        ${handed || t.helpAt ? '' : `<li><a href="#/trip/edit">Edit plan</a></li>`}
        ${group ? `<li><a href="#/trip/group">We're back, end trip</a></li>` : `<li><button type="button" class="link-btn" id="end">I'm back, end trip</button></li>`}
        ${handed || t.helpAt ? '' : `<li><a href="#/trip/cancel">I didn't go, cancel trip</a></li>`}
        ${backupContact && !walk ? `<li><a href="#/trip/backup">Send my plan to ${esc(backupContact.name)} from my phone</a></li>` : ''}
      </ul>
    </details>
    <h2>Your plan</h2>
    <dl class="details card">
      <dt>Starting point</dt><dd>${t.startName ? esc(t.startName) : 'Not given'}</dd>
      ${hasCoords(t) ? `<dt>Exact spot</dt><dd class="num">${esc(formatCoords(t.startLat, t.startLon))}</dd>` : ''}
      ${t.route ? `<dt>Route</dt><dd>${esc(t.route)}</dd>` : ''}
      ${t.car ? `<dt>Car</dt><dd>${esc(t.car)}</dd>` : ''}
      ${t.clothing ? `<dt>Wearing</dt><dd>${esc(t.clothing)}</dd>` : ''}
      ${group ? `<dt>Group</dt><dd>${t.groupSize} people${t.groupNames ? `: ${esc(t.groupNames)}` : ''}${t.meetPlan ? `. Meet: ${esc(t.meetPlan)}` : ''}</dd>` : ''}
      <dt>Contacts</dt><dd>${t.contacts.length ? t.contacts.map((c) => esc(c.name)).join(', ') : 'None'}</dd>
      <dt>Your number</dt><dd>${t.hikerPhone ? esc(formatPhone(t.hikerPhone)) : 'Not given'}</dd>
    </dl>
    ${t.helpAt ? `<h2>What happens now</h2>
    <p>Silent help skips the usual steps: your plan went straight to responders. We don't text your contacts and we don't call you.${t.hikerPhone ? ' We sent you one text to confirm.' : ''} Tap ${safeLabel} when you're out of danger and we tell responders to stand down.</p>`
    : `<h2>If you're late</h2>
    ${stepsList(t, now, { live: true })}`}
    <div class="footer-links">
      <a href="#/messages">See the simulated texts</a>
      <a href="#/responder">Open the simulated responder console</a>
    </div>
    </div>
  `, t.helpAt ? 'Silent help sent' : overdue ? 'Overdue' : walk ? 'Timer on' : 'Trip in progress');
  if (changed && overdue) announce(`Step ${t.stage} done.`);

  const updateLeft = () => {
    const el = main.querySelector('#left');
    if (!el) return;
    const n = t.now + (Date.now() - t.clientAt);
    el.textContent = n < t.backBy ? `${formatDuration(t.backBy - n)} left` : `${formatDuration(n - t.backBy)} late`;
  };
  t.clientAt = Date.now();
  updateLeft();
  every(15000, updateLeft);
  bindHold(t, ref);
  main.querySelector('#safe')?.addEventListener('click', (e) => act(e.currentTarget, ref, 'safe', {}, 'Checked in. All alerts stopped.'));
  main.querySelector('#end')?.addEventListener('click', (e) => act(e.currentTarget, ref, 'safe', {}, 'Checked in. All alerts stopped.'));
  main.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', (e) =>
    act(e.currentTarget, ref, 'add-time', { minutes: Number(b.dataset.add) }, 'Time added.')));
}

export async function act(btn, ref, action, body, done, { keepFocus = action === 'add-time' } = {}) {
  if (btn.getAttribute('aria-busy') === 'true') return;
  btn.setAttribute('aria-busy', 'true');
  try {
    const { status, data } = await api(`/api/trips/${ref.id}/${action}`, { method: 'POST', body, token: ref.token });
    if (status === 404 || data.deleted) local.forgetTrip();
    if (status === 409) {
      btn.removeAttribute('aria-busy');
      const box = main.querySelector('#action-error');
      if (box) box.innerHTML = alertBox('warning', 'That can\'t change now', 'The trip changed since this screen loaded. It\'s been refreshed.', 'alert');
      await tripScreen();
      return;
    }
    announce(done);
    if (location.hash !== '#/trip') location.hash = '#/trip';
    else await tripScreen();
    if (!keepFocus) focusHeading();
  } catch {
    btn.removeAttribute('aria-busy');
    const box = main.querySelector('#action-error');
    if (box) box.innerHTML = alertBox('danger', 'That didn\'t go through', 'You have no connection. Find signal and try again, or reply SAFE to our text.', 'alert');
  }
}

// ---------- Discreet mode ----------

// A plain timer. The Due Back name is hidden here and in texts to the
// person. Holding the time sends silent help with no visible change; only
// the buzz confirms it. Holding again shows "Sent" and the time.
function discreetView(t, ref) {
  document.body.classList.add('discreet');
  const n0 = t.now;
  const clientAt = Date.now();
  render(`
    <div data-trip class="discreet-screen">
    <h1 class="small secondary">Timer</h1>
    <button type="button" class="timer-digits num" id="digits" aria-describedby="discreet-hint"><span id="clock">--:--</span><span class="visually-hidden"> remaining. Hold 2 seconds for silent help.</span></button>
    <p class="small secondary" id="check" role="status"></p>
    <p class="secondary" id="discreet-hint">Hold anywhere on the time for silent help.</p>
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block btn-large" id="done">Done</button>
      <button type="button" class="btn btn-secondary btn-block" data-add="10">More time</button>
      <a class="small tap-instead" href="#/trip/help">Can't hold? Tap instead</a>
    </div>
    <div id="action-error"></div>
    </div>
  `, null);
  const clock = main.querySelector('#clock');
  const update = () => {
    const n = n0 + (Date.now() - clientAt);
    const left = Math.max(0, t.backBy - n);
    const m = Math.floor(left / 60000);
    const s = Math.floor((left % 60000) / 1000);
    clock.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };
  update();
  every(1000, update);
  const digitsBtn = main.querySelector('#digits');
  const check = main.querySelector('#check');
  let sentAt = t.helpAt;
  holdToSend(digitsBtn, {
    // The digits dim as the hold progresses.
    setProgress: (p) => digitsBtn.style.setProperty('--p', p),
    buzz: !sentAt,
    onDone: () => {
      if (sentAt) {
        check.textContent = `Sent ${formatTime(sentAt)}`;
        later(4000, () => { check.textContent = ''; });
        return;
      }
      if (helpQueued) { check.textContent = 'Sending… no signal yet'; later(4000, () => { check.textContent = ''; }); return; }
      sendHelp(ref, 'hold', { discreet: true, onSent: () => { sentAt = Date.now(); } });
    },
  });
  main.querySelector('#done').addEventListener('click', (e) => act(e.currentTarget, ref, 'safe', {}, 'Timer stopped.'));
  main.querySelector('[data-add]').addEventListener('click', (e) => act(e.currentTarget, ref, 'add-time', { minutes: 10 }, 'Ten minutes added.'));
}

// ---------- Tap instead: the visible confirm ----------

export async function helpConfirmScreen() {
  const r = await loadTrip();
  if (!r.trip || r.trip.status !== 'active') { location.hash = '#/trip'; return; }
  const t = r.trip;
  if (t.discreet) document.body.classList.add('discreet');
  render(`
    <h1>Send silent help?</h1>
    <p class="lede">${t.kind === 'walk' ? 'Home' : 'Back'} by ${esc(formatTime(t.backBy, t.now))}.</p>
    <p>No sound, no call. Responders get your plan${hasStart(t) ? ' and where you started' : ''}${t.hikerPhone ? ', and we text you so you know it worked' : ''}.</p>
    <p class="secondary small">Nothing is sent until you tap Send silent help. In this practice version, nobody is really contacted.</p>
    <div id="action-error"></div>
    <div class="stack">
      <button type="button" class="btn btn-danger btn-block btn-large" id="send">Send silent help</button>
      <a class="btn btn-secondary btn-block" href="#/trip">Cancel</a>
    </div>
  `, t.discreet ? null : 'Send silent help?');
  const btn = main.querySelector('#send');
  btn.addEventListener('click', () => busy(btn, 'Sending…', () => sendHelp(r.ref, 'tap', { discreet: t.discreet })));
}

// ---------- Group ----------

export async function groupCheckScreen() {
  const r = await loadTrip();
  if (!r.trip || r.trip.status !== 'active') { location.hash = '#/trip'; return; }
  const t = r.trip;
  const names = groupNames(t).replace(/^you, /, '');
  render(`
    <h1>Is everyone back with you?</h1>
    <p class="lede">Only say yes if you can see ${esc(names)}, or they've told you they're out.</p>
    <div id="action-error"></div>
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block btn-large" id="all">Yes, we're all out</button>
      <a class="btn btn-secondary btn-block btn-large" href="#/trip/missing">Someone's missing</a>
      <a class="btn btn-secondary btn-block" href="#/trip">Back</a>
    </div>
  `, 'Is everyone back?');
  main.querySelector('#all').addEventListener('click', (e) => act(e.currentTarget, r.ref, 'safe', {}, 'Checked in for everyone. All alerts stopped.'));
}

export async function missingScreen() {
  const r = await loadTrip();
  if (!r.trip || r.trip.status !== 'active') { location.hash = '#/trip'; return; }
  render(`
    <h1>Someone's missing</h1>
    <p class="lede">If someone is lost or hurt, call 911. It's the fastest way to reach a person.</p>
    <a class="btn btn-danger btn-block btn-large" href="tel:911">Call 911</a>
    <h2>Can't call?</h2>
    <p>Send your group's plan to responders now, without waiting for the usual steps. Your trip keeps running until you check in.</p>
    <div id="action-error"></div>
    <div class="stack">
      <button type="button" class="btn btn-secondary btn-block" id="send">Send our plan to responders now</button>
      <a class="btn btn-secondary btn-block" href="#/trip">Back to the trip</a>
    </div>
    <p class="small secondary">Practice version: nobody is really contacted.</p>
  `, 'Someone\'s missing');
  const btn = main.querySelector('#send');
  btn.addEventListener('click', () => busy(btn, 'Sending…', () => sendHelp(r.ref, 'group')));
}

// ---------- Edit, cancel, backup ----------

export async function editScreen(errors = {}, values = null) {
  const r = await loadTrip();
  if (!r.trip || r.trip.status !== 'active') { location.hash = '#/trip'; return; }
  const t = r.trip;
  const v = values || { backTime: hhmm(t.backBy), backDay: sameDay(t.backBy, Date.now()) ? '0' : '1', route: t.route || '', car: t.car || '', clothing: t.clothing || '' };
  render(`
    <h1>Edit plan</h1>
    <p class="lede">Changes apply right away. Responders get the latest version.</p>
    <form id="edit" novalidate>
      ${errorSummary(errors)}
      <div class="row">
        <div><label for="backTime">Back by</label>
          <input type="time" id="backTime" name="backTime" value="${esc(v.backTime)}"${invalid('backTime', errors)}${describedBy('backTime', errors)}></div>
        <div><label for="backDay">Day</label>
          <select id="backDay" name="backDay"><option value="0"${v.backDay !== '1' ? ' selected' : ''}>Today</option><option value="1"${v.backDay === '1' ? ' selected' : ''}>Tomorrow</option></select></div>
      </div>
      <p class="hint" id="backTime-hint">Was ${esc(formatTime(t.backBy, t.now))}. Your contacts aren't told unless we already texted them.</p>
      ${fieldError('backTime', errors)}
      <div class="field"><label for="route">Route</label><input type="text" id="route" name="route" maxlength="60" value="${esc(v.route)}"></div>
      <div class="field"><label for="car">Car</label><input type="text" id="car" name="car" maxlength="60" value="${esc(v.car)}"></div>
      <div class="field"><label for="clothing">What you're wearing <span class="optional">(optional)</span></label><input type="text" id="clothing" name="clothing" maxlength="60" value="${esc(v.clothing)}"></div>
      <div id="action-error"></div>
      <div class="stack">
        <button type="submit" class="btn btn-primary btn-block btn-large">Save changes</button>
        <a class="btn btn-secondary btn-block" href="#/trip">Discard changes</a>
      </div>
    </form>
  `, 'Edit plan');
  const form = main.querySelector('#edit');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const vals = Object.fromEntries(new FormData(form));
    const [h, m] = vals.backTime.split(':').map(Number);
    const at = new Date(); at.setHours(h, m, 0, 0);
    if (vals.backDay === '1') at.setDate(at.getDate() + 1);
    const body = { route: vals.route, car: vals.car, clothing: vals.clothing };
    if (Math.abs(at.getTime() - t.backBy) >= MINUTE) body.backBy = at.getTime();
    if (body.backBy && body.backBy <= Date.now()) { editScreen({ backTime: 'That time has already passed. Choose a later time, or pick Tomorrow.' }, vals).then(() => main.querySelector('#backTime').focus()); return; }
    busy(form.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        const { status, data } = await api(`/api/trips/${r.ref.id}/edit`, { method: 'POST', body, token: r.ref.token });
        if (status === 400) { await editScreen({ backTime: data.fields.backBy }, vals); focusFirstError({ backTime: 1 }, ['backTime']); return; }
        if (status === 409) { showError(main.querySelector('#action-error'), new Error('conflict')); return; }
        announce('Plan updated.');
        location.hash = '#/trip';
      } catch (err) { showError(main.querySelector('#action-error'), err); }
    });
  });
}

export async function cancelScreen() {
  const r = await loadTrip();
  if (!r.trip || r.trip.status !== 'active') { location.hash = '#/trip'; return; }
  const told = r.trip.contacts.filter((c) => c.told);
  render(`
    <h1>Cancel this trip?</h1>
    <p class="lede">We'll stop checking and delete this plan now. ${told.length ? `We'll tell ${esc(told.map((c) => c.name).join(' and '))} the trip ended, because we already texted them.` : 'No one is contacted.'} You can't undo this.</p>
    <div id="action-error"></div>
    <div class="stack">
      <button type="button" class="btn btn-danger btn-block btn-large" id="cancel">Cancel trip and delete plan</button>
      <a class="btn btn-secondary btn-block" href="#/trip">Keep trip</a>
    </div>
  `, 'Cancel this trip?');
  const btn = main.querySelector('#cancel');
  btn.addEventListener('click', () => busy(btn, 'Cancelling…', async () => {
    try {
      const { status } = await api(`/api/trips/${r.ref.id}/cancel`, { method: 'POST', token: r.ref.token });
      if (status !== 200) throw new Error('server');
      local.forgetTrip();
      local.dropTrip(r.ref.id);
      announce('Trip cancelled and plan deleted.');
      location.hash = '#/';
    } catch (err) { showError(main.querySelector('#action-error'), err); }
  }));
}

// The plan, written out so the person can send it from their own phone.
// If Due Back never gets it, a person still has it.
export async function backupScreen() {
  const r = await loadTrip();
  const pending = local.pending();
  const plan = r.trip || (pending && { ...pending.body });
  if (!plan) { location.hash = '#/trip'; return; }
  let p = null;
  try { p = await getProfile(); } catch { /* offline: use what's on the plan */ }
  const ids = plan.contactIds || plan.contacts?.map((c) => c.id) || [];
  const contact = (p?.contacts || []).find((c) => ids.includes(c.id) && c.status === 'yes' && c.kind === 'adult');
  const name = p?.name || plan.hikerName || '';
  const late = plan.backBy + 60 * MINUTE;
  const body = `${name ? `${name}: ` : ''}${planText(plan, Date.now(), '').replace(/ Alone\.$/, '')} No word by ${formatTime(late)}? Call 911.`.slice(0, 160);
  render(`
    <h1>Send your plan${contact ? ` to ${esc(contact.name)}` : ''}</h1>
    <p class="lede">Sent from your own phone, so a person has it even if Due Back never does.</p>
    <div class="sim-text"><p class="small secondary">Message preview</p><p id="backup">${esc(body)}</p><p class="small secondary num">${body.length} characters, one text, no links</p></div>
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block" id="copy">Copy the message</button>
      <a class="btn btn-secondary btn-block" href="#/trip">Back</a>
    </div>
    <p class="small secondary">Practice version: we don't open your messages app. Copy the text if you want to send it yourself.</p>
  `, 'Send your plan');
  main.querySelector('#copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(body); announce('Message copied.'); } catch { announce('Copy didn\'t work. Select the message and copy it.'); }
  });
}

// ---------- Saved ahead ----------

function scheduledView(t, ref) {
  const now = t.now;
  const nudge = STAGES[1];
  render(`
    <div data-trip>
    <div class="msg-meta"><h1 class="small secondary">Trip scheduled</h1><span class="badge badge-accent">Saved ahead</span></div>
    <p class="big-time">Leaving ${esc(formatTime(t.startsAt, now))}</p>
    <p class="lede">Saved with Due Back. Nothing to do at the trailhead.</p>
    ${alertBox('info', `The clock starts ${esc(formatTime(t.startsAt, now))} on its own`, 'No signal at the trailhead is fine. Plans changed? Cancel, or we\'ll ask "Did you go?" after your back-by time.')}
    <dl class="details card">
      <dt>Starting point</dt><dd>${t.startName ? esc(t.startName) : 'Not given'}</dd>
      ${hasCoords(t) ? `<dt>Exact spot</dt><dd class="num">${esc(formatCoords(t.startLat, t.startLon))}</dd>` : ''}
      <dt>Back by</dt><dd>${esc(formatTime(t.backBy, now))}</dd>
      <dt>First reminder</dt><dd>About ${esc(formatTime(stageDueAt(t, nudge), now))}</dd>
      <dt>Contacts</dt><dd>${t.contacts.length ? t.contacts.map((c) => esc(c.name)).join(', ') : 'None, responders are the backup'}</dd>
    </dl>
    <div class="stack">
      <a class="btn btn-secondary btn-block" href="#/trip/edit">Edit plan</a>
      <a class="btn btn-secondary btn-block" href="#/trip/cancel">Plans changed, cancel trip</a>
      ${t.contacts.some((c) => c.status === 'yes' && c.kind === 'adult') ? `<a class="btn btn-secondary btn-block" href="#/trip/backup">Send my plan to ${esc(t.contacts.find((c) => c.status === 'yes' && c.kind === 'adult').name)}</a>` : ''}
    </div>
    <div class="footer-links"><a href="#/">Go to the start screen</a></div>
    </div>
  `, 'Trip scheduled');
  // Show the trip as soon as the clock starts.
  later(Math.max(1000, t.startsAt - now + 1000), () => tripScreen());
  void ref;
}

// ---------- Not started: no signal ----------

function notStartedView() {
  const pending = local.pending();
  const plan = pending.body;
  const now = Date.now();
  const text = planText(plan, now);
  render(`
    <div data-trip>
    <div class="msg-meta"><h1 class="small secondary">Not started</h1><span class="badge badge-danger">No signal</span></div>
    <p class="big-time">${plan.kind === 'walk' ? 'Home' : 'Back'} by ${esc(formatTime(plan.backBy, now))}</p>
    ${alertBox('danger', 'No one will check on you yet', 'Due Back doesn\'t have your plan. It\'s only on this phone. We\'ll save it the moment you have signal, and your original back-by time will still count.', 'alert')}
    <p class="small secondary" id="retry-status" role="status">Trying again every 15 seconds.</p>
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block btn-large" id="retry">Try again now</button>
    </div>
    <h2>Send it as a text</h2>
    <p>Texts get through where data won't. In the real app this would go to Due Back's number. If your phone offers satellite texting, step into open sky and send it. If you're hurt, use Emergency SOS instead.</p>
    <div class="sim-text"><p class="small secondary">Plan as a text</p><p>${esc(text)}</p><p class="small secondary num">${text.length} characters, one text, no links</p></div>
    <div class="stack">
      <button type="button" class="btn btn-secondary btn-block" id="copy">Copy the plan</button>
      <a class="btn btn-secondary btn-block" href="#/trip/backup">Send it to a contact</a>
      <button type="button" class="btn btn-secondary btn-block" id="discard">Discard this plan</button>
    </div>
    <div id="action-error"></div>
    ${local.noSignal() ? '<p class="small secondary">Practice: "Pretend this phone has no signal" is on in <a href="#/settings">Settings</a>. Turn it off to let the plan save.</p>' : ''}
    </div>
  `, 'Not started');
  const status = main.querySelector('#retry-status');
  const attempt = async (btn) => {
    try {
      await startTrip({ ...plan, offlineAt: pending.offlineAt, timeZone: plan.timeZone || timeZone() });
      announce('Your plan is saved.');
      await tripScreen();
      focusHeading();
    } catch (err) {
      if (err.fields?.offlineAt) {
        main.querySelector('#action-error').innerHTML = alertBox('danger', 'This plan is too old', esc(err.fields.offlineAt), 'alert');
        return;
      }
      status.textContent = `Still no signal at ${formatTime(Date.now())}. Trying again every 15 seconds.`;
      if (btn) btn.focus();
    }
  };
  every(15000, () => attempt());
  window.addEventListener('online', () => attempt(), { once: true });
  main.querySelector('#retry').addEventListener('click', (e) => busy(e.currentTarget, 'Trying…', () => attempt(e.currentTarget)));
  main.querySelector('#copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); announce('Plan copied.'); } catch { announce('Copy didn\'t work.'); }
  });
  main.querySelector('#discard').addEventListener('click', () => { local.setPending(null); location.hash = '#/'; });
}

// ---------- Checked in ----------

function safeView(t, ref) {
  document.body.classList.remove('discreet');
  const n0 = t.now;
  const fresh = lastStatus !== 'safe';
  lastStatus = 'safe'; lastStage = null;
  const told = t.contacts.filter((c) => c.told);
  const afterHandoff = t.caseStatus === 'stand_down';
  const reopenUntil = t.safeAt + 5 * MINUTE;
  render(`
    <h1>${t.kind === 'walk' ? 'Glad you\'re home' : 'Welcome back'}</h1>
    ${alertBox('success', 'All alerts stopped', told.length ? `We texted ${esc(told.map((c) => c.name).join(' and '))} that you're safe.` : 'Nobody was contacted, so there\'s no one to tell.')}
    ${afterHandoff ? alertBox('info', 'We told responders to stand down', 'They had your plan, so if a team were already out they might call you. Please answer. Your plan is deleted once the county closes the case. Practice version: nobody was really contacted.') : ''}
    <p>${afterHandoff ? 'If nobody closes the case, your plan is deleted at' : 'Your trip plan will be deleted at'} <strong class="num">${esc(formatTime(t.deleteAt, n0))}</strong>. After that we keep nothing about it, except what you choose to save.</p>
    <div class="card" id="reopen-card">
      <h2 class="small" id="reopen-title">Tapped by mistake?</h2>
      <p class="secondary small" id="reopen-hint"></p>
      <button type="button" class="btn btn-secondary btn-block" id="reopen" aria-describedby="reopen-hint">Reopen trip</button>
      <p class="small secondary">Reopening doesn't alert anyone.</p>
    </div>
    <div id="action-error"></div>
    <div id="save-box"></div>
    <div class="footer-links"><a href="#/">Go to the start screen</a><a href="#/messages">See the simulated texts</a></div>
  `, 'Welcome back');
  const clientAt = Date.now();
  const update = () => {
    const n = n0 + (Date.now() - clientAt);
    const hint = main.querySelector('#reopen-hint');
    if (!hint) return;
    if (n >= reopenUntil) { main.querySelector('#reopen-card')?.remove(); if (n >= t.deleteAt) tripScreen(); return; }
    hint.textContent = `You can reopen it until ${formatTime(reopenUntil, n)}, ${formatDuration(reopenUntil - n)} from now. Your back-by time stays the same.`;
  };
  update();
  every(15000, update);
  main.querySelector('#reopen')?.addEventListener('click', (e) => act(e.currentTarget, ref, 'reopen', {}, 'Trip reopened. Nobody was alerted.'));
  saveOffer(t);
  if (fresh) focusHeading();
}

// Offer to keep the route and details (never times or places) for next time.
async function saveOffer(t) {
  if (!local.profileKey() || t.smsSessionId) return;
  const box = main.querySelector('#save-box');
  const label = t.kind === 'walk' ? `${t.startName ? `Walk home from ${t.startName}` : 'Walk home'}` : (t.route || t.startName);
  if (!label) return;
  box.innerHTML = `<div class="card"><h2 class="h3">Do this again?</h2>
    <p class="secondary small">Save "${esc(label)}" to start it faster next time. We keep the starting point and details you typed, never the times.</p>
    <button type="button" class="btn btn-secondary btn-block" id="save-trip">Save this ${t.kind === 'walk' ? 'walk' : 'trip'}</button></div>`;
  const btn = box.querySelector('#save-trip');
  btn.addEventListener('click', () => busy(btn, 'Saving…', async () => {
    try {
      const minutes = Math.round((t.backBy - t.createdAt) / MINUTE);
      const { status, data } = await api('/api/saved', { method: 'POST', body: {
        kind: t.kind, label, startName: t.startName, route: t.route, car: t.car, clothing: t.clothing,
        groupSize: t.groupSize, groupNames: t.groupNames, minutes: [15, 30, 45, 60].find((x) => x >= minutes) || 30,
      } });
      if (status === 400) { box.innerHTML = alertBox('warning', 'Not saved', esc(Object.values(data.fields)[0])); return; }
      clearProfileCache();
      box.innerHTML = alertBox('success', 'Saved', 'Find it on the start screen and in Settings, Saved trips.');
      announce('Trip saved for next time.');
    } catch (err) { showError(box, err); }
  }));
}

export { lastStage };
