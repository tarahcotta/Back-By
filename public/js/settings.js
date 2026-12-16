// Home, Settings, saved trips, grace time, text check-in, privacy and
// delete my data.
import {
  main, esc, alertBox, render, api, local, getProfile, setProfile, clearProfileCache, announce, busy,
  showError, formatPhone, formatTime, toggle, badge, NetworkError,
} from './core.js';
import { GRACE_CHOICES } from '../shared/stages.js';
import { startSetup } from './setup.js';
import { formatDuration } from './core.js';

// ---------- Home ----------

export async function homeScreen() {
  document.body.classList.remove('discreet');
  const hasProfile = !!local.profileKey();
  let card = '';
  const pending = local.pending();
  if (pending && !local.trip()) {
    card = `<a class="card card-link" href="#/trip">
      <div class="msg-meta"><h2 class="small">Your trip</h2>${badge('danger', 'Not started: no signal')}</div>
      <p class="big-time num">Back by ${esc(formatTime(pending.body.backBy))}</p>
      <p class="small">Open trip</p></a>`;
  }
  const ref = local.trip();
  let ended = false;
  if (ref) {
    try {
      const { status, data } = await api(`/api/trips/${ref.id}`, { token: ref.token });
      if (status === 404) local.forgetTrip();
      else if (data.trip?.status === 'safe') {
        const t = data.trip;
        card = alertBox('success', 'You checked in', `Your last ${t.kind === 'walk' ? 'timer' : 'trip'} ended. <a href="#/trip">Reopen it</a> until ${esc(formatTime(t.deleteAt, t.now))} if you tapped by mistake.`);
        ended = true;
      } else if (data.trip) {
        const t = data.trip;
        const overdue = t.status === 'active' && t.now >= t.backBy;
        const b = t.status === 'safe' ? badge('success', 'Checked in')
          : t.startsAt && t.now < t.startsAt ? badge('accent', 'Saved ahead')
            : t.helpAt ? badge('danger', 'Help sent') : overdue ? badge('danger', 'Overdue') : badge('accent', 'In progress');
        card = `<a class="card card-link" href="#/trip">
          <div class="msg-meta"><h2 class="small" id="cur">${t.discreet ? 'Your timer' : t.kind === 'walk' ? 'Walk-home timer' : 'Your trip'}</h2>${b}</div>
          <p class="big-time num">${t.kind === 'walk' ? 'Home' : 'Back'} by ${esc(formatTime(t.backBy, t.now))}</p>
          ${t.startName && !t.discreet ? `<p class="secondary">From ${esc(t.startName)}</p>` : ''}
          <p class="small">Open ${t.discreet ? 'timer' : 'trip'}</p>
        </a>`;
      }
    } catch {
      card = alertBox('warning', 'Can\'t check your trip right now', 'You have no connection. Your trip is still running on the server.');
    }
  }
  let p = null;
  if (hasProfile) { try { p = await getProfile(); } catch { p = null; } }

  if (!p) {
    render(`
      <h1>Leave a plan before you go</h1>
      <p class="lede">If you don't check in, we make sure someone does.</p>
      ${card}
      <ol class="numbered">
        <li><h2 class="h3">Tell us when you'll be back.</h2><p class="secondary">Your time and where you're starting.</p></li>
        <li><h2 class="h3">Go. Nothing is tracked.</h2><p class="secondary">We don't watch where you go.</p></li>
        <li><h2 class="h3">Miss your time?</h2><p class="secondary">We remind you, then your contact, then responders.</p></li>
      </ol>
      <div class="stack">
        <button type="button" class="btn btn-primary btn-block btn-large" data-start="#/plan">Plan a trip</button>
        <button type="button" class="btn btn-secondary btn-block" data-start="#/walk">Start a walk-home timer</button>
      </div>
      <h2>What we promise</h2>
      <ul>
        <li>Nothing is watched until you're late.</li>
        <li>Your plan is used only for this trip.</li>
        <li>It's deleted 5 minutes after you check in.</li>
        <li>No fine or record if you forget to check in.</li>
      </ul>
      ${simLinks()}
    `, '');
    main.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', () => startSetup(b.dataset.start)));
    return;
  }
  const saved = (p.saved || []).slice(-3).reverse();
  render(`
    <h1>${card && !ended ? 'Your trip' : 'Where to today?'}</h1>
    ${card}
    ${card && !ended ? '' : `
    <div class="stack">
      <a class="btn btn-primary btn-block btn-large" href="#/plan">Plan a trip</a>
      <a class="btn btn-secondary btn-block" href="#/walk">Start a walk-home timer</a>
    </div>`}
    ${saved.length && (!card || ended) ? `<h2>Start from a saved trip</h2>
      <ul class="list">${saved.map((s) => `<li class="list-item">
        <div><p class="list-title">${esc(s.label)}</p><p class="secondary small">${s.kind === 'walk' ? `${s.minutes || 30}-minute timer` : esc([s.startName, s.groupSize > 1 ? `group of ${s.groupSize}` : ''].filter(Boolean).join(', '))}</p></div>
        <button type="button" class="btn btn-secondary" data-use="${esc(s.id)}">Use again</button></li>`).join('')}</ul>
      <p class="small secondary">We keep the starting point and details you typed, never the times.</p>` : ''}
    <div class="footer-links">
      <a href="#/settings">Settings</a>
      <a href="#/messages">See the simulated texts</a>
    </div>
    ${simLinks()}
  `, '');
  main.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => useSaved(p.saved.find((s) => s.id === b.dataset.use))));
}

function simLinks() {
  return `<h2 class="h3">Try the other ways in</h2>
    <ul class="plain-list footer-links">
      <li><a href="#/sticker">The sticker text path, with no app</a></li>
      <li><a href="#/responder">The responder console</a></li>
    </ul>
    <p class="small secondary">Both are simulated. Nothing is sent to anyone.</p>`;
}

export function useSaved(s) {
  if (!s) return;
  if (s.kind === 'walk') {
    local.setDraft({ kind: 'walk', walkMinutes: String(s.minutes || 30), startName: s.startName });
    location.hash = '#/walk';
  } else {
    local.setDraft({ kind: 'trip', startName: s.startName, route: s.route, car: s.car, clothing: s.clothing, groupSize: s.groupSize, groupNames: s.groupNames });
    location.hash = '#/plan';
  }
}

// ---------- Settings ----------

async function loadOrHome() {
  try {
    const p = await getProfile({ fresh: true });
    if (!p) { startSetup('#/settings'); return null; }
    return p;
  } catch {
    render(`<h1>Settings</h1>${alertBox('warning', 'No connection', 'Settings need a connection. Find signal and try again.')}
      ${practiceTools()}`, 'Settings');
    bindPracticeTools();
    return null;
  }
}

function practiceTools() {
  return `<h2>Practice tools</h2>
    <div class="card">${toggle('nosignal', 'Pretend this phone has no signal', 'Try the offline flows: starting a trip with no signal, the plan as a text, and the late save when signal comes back.', local.noSignal())}</div>`;
}
function bindPracticeTools() {
  main.querySelector('#nosignal')?.addEventListener('change', (e) => {
    local.setNoSignal(e.target.checked);
    announce(e.target.checked ? 'No signal is on. Nothing will reach Due Back.' : 'Signal is back on.');
    document.body.classList.toggle('no-signal', e.target.checked);
  });
}

export async function settingsScreen() {
  const p = await loadOrHome();
  if (!p) return;
  const row = (href, label, value) => `<li><a class="list-link" href="${href}"><span class="list-title">${label}</span><span class="secondary">${value}</span></a></li>`;
  const contacts = p.contacts.map((c) => c.name).join(', ') || 'None';
  render(`
    <h1>Settings</h1>
    <ul class="list">
      ${row('#/contacts', 'Trusted contacts', esc(contacts))}
      ${row('#/settings/saved', 'Saved trips', String(p.saved.length))}
      ${row('#/settings/grace', 'Grace time', esc(formatDuration(p.graceMinutes * 60000)))}
      ${row('#/settings/texts', 'Text check-in', p.textCheckin ? 'On' : 'Off')}
      ${row('#/setup/number?back=settings', 'Your name and number', [p.name ? esc(p.name) : '', `<span class="nowrap">${p.phone ? esc(formatPhone(p.phone)) : 'No number'}</span>`].filter(Boolean).join(', '))}
      ${row('#/setup/age', 'Under 18', p.under18 === true ? 'Yes' : p.under18 === false ? 'No' : 'Not answered')}
      ${p.under18 ? row('#/setup/rules?back=settings', 'When we\'d involve an adult', '') : ''}
      ${row('#/setup/practice', 'Feel what "sent" feels like', '')}
      ${row('#/settings/privacy', 'Privacy and your data', '')}
      ${row('#/settings/delete', 'Delete my data', '')}
    </ul>
    ${practiceTools()}
    <p class="small secondary">Due Back is a speculative design concept, not affiliated with the State of Colorado.</p>
    <div class="footer-links"><a href="#/">Back to the start screen</a></div>
  `, 'Settings');
  bindPracticeTools();
}

export async function graceScreen() {
  const p = await loadOrHome();
  if (!p) return;
  const label = (m) => formatDuration(m * 60000);
  render(`
    <h1>How long before we remind you?</h1>
    <p class="lede">After your back-by time passes. Every later step moves with it.</p>
    <form id="grace" novalidate>
      <fieldset>
        <legend class="label-legend">Grace time</legend>
        <div class="chips" role="radiogroup" aria-label="Grace time">
          ${GRACE_CHOICES.map((m) => `<label class="chip chip-radio"><input type="radio" name="grace" value="${m}"${p.graceMinutes === m ? ' checked' : ''}> ${label(m)}</label>`).join('')}
        </div>
      </fieldset>
      <p class="secondary">Longer trips in winter or the backcountry may need more. We picked 1 hour to start; search and rescue interviews will check it.</p>
      <p class="secondary small">Walk-home timers always remind you after 10 minutes.</p>
      <div id="err"></div>
      <div class="stack"><button type="submit" class="btn btn-primary btn-block">Save grace time</button>
      <a class="btn btn-secondary btn-block" href="#/settings">Cancel</a></div>
    </form>
  `, 'Grace time');
  const form = main.querySelector('#grace');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(form.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        const { data } = await api('/api/profile/update', { method: 'POST', body: { graceMinutes: Number(form.grace.value) } });
        setProfile(data.profile);
        announce('Grace time saved.');
        location.hash = '#/settings';
      } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
}

export async function textsScreen() {
  const p = await loadOrHome();
  if (!p) return;
  render(`
    <h1>Text check-in</h1>
    <p class="lede">Leave a plan and check in by text, with no app. Works with one bar of signal.</p>
    <form id="texts" novalidate>
      <div class="card">${toggle('textCheckin', 'Plan and check in by texting from this phone', `When it's on, you can text TRIP to Due Back from ${p.phone ? esc(formatPhone(p.phone)) : 'your phone'}. We only text you about trips you start.`, p.textCheckin)}</div>
      ${p.phone ? '' : alertBox('info', 'Add your number first', 'Text check-in needs a confirmed number. <a href="#/setup/number?back=settings">Add your number</a>')}
      <p class="secondary small">To see how a plan by text works, try <a href="#/sticker">the sticker text path</a>.</p>
      <div id="err"></div>
      <div class="stack"><button type="submit" class="btn btn-primary btn-block">Save</button>
      <a class="btn btn-secondary btn-block" href="#/settings">Cancel</a></div>
    </form>
  `, 'Text check-in');
  const form = main.querySelector('#texts');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(form.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        const { data } = await api('/api/profile/update', { method: 'POST', body: { textCheckin: form.textCheckin.checked } });
        setProfile(data.profile);
        announce('Saved.');
        location.hash = '#/settings';
      } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
}

export function privacyScreen() {
  render(`
    <h1>What we keep, and for how long</h1>
    <dl class="details card stacked">
      <dt>Your trip plan</dt><dd>Deleted 5 minutes after you check in. If responders already had it, deleted when the county closes the case.</dd>
      <dt>Where you start</dt><dd>Only what you type. We never track your location. Sent to responders only if you're overdue.</dd>
      <dt>Saved trips</dt><dd>Kept until you delete them. No times or places you went.</dd>
      <dt>Contacts</dt><dd>Kept until you delete them. Only texted when you're overdue, and only if they said yes.</dd>
      <dt>Trips nobody checked in on</dt><dd>Deleted a week after the back-by time.</dd>
      <dt>False alarms</dt><dd>Never counted against you.</dd>
    </dl>
    <p><a href="/privacy">Read the full Privacy Policy</a></p>
    <div class="footer-links"><a href="#/settings">Back to Settings</a></div>
  `, 'Privacy and your data');
}

// ---------- Saved trips ----------

let lastDeleted = null;
export async function savedScreen() {
  const p = await loadOrHome();
  if (!p) return;
  render(`
    <h1>Saved trips</h1>
    <p class="lede">Routes and details only. No times, no locations.</p>
    <div id="undo" aria-live="polite">${lastDeleted ? `<div class="alert alert-info">${esc(lastDeleted.label)} deleted. Removed from this phone and from Due Back. <button type="button" class="link-btn" id="undo-btn">Undo</button></div>` : ''}</div>
    ${p.saved.length ? `<ul class="list">${p.saved.map((s) => `<li class="list-item">
      <div><p class="list-title">${esc(s.label)}</p><p class="secondary small">${s.kind === 'walk' ? `${s.minutes || 30}-minute timer` : esc(['Route', s.car ? 'car' : '', s.clothing ? 'clothing' : ''].filter(Boolean).join(', '))}</p></div>
      <div class="btn-row"><button type="button" class="btn btn-secondary" data-use="${esc(s.id)}">Use again</button>
      <button type="button" class="btn btn-secondary" data-del="${esc(s.id)}" aria-label="Delete ${esc(s.label)}">Delete</button></div></li>`).join('')}</ul>`
    : '<p class="secondary">Nothing saved yet. After a trip, you can save its route and details for next time.</p>'}
    <div id="err"></div>
    <div class="footer-links"><a href="#/settings">Back to Settings</a></div>
  `, 'Saved trips');
  main.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => useSaved(p.saved.find((s) => s.id === b.dataset.use))));
  main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => busy(b, null, async () => {
    try {
      const s = p.saved.find((x) => x.id === b.dataset.del);
      await api(`/api/saved/${s.id}/delete`, { method: 'POST' });
      lastDeleted = s;
      clearProfileCache();
      announce(`${s.label} deleted.`);
      await savedScreen();
      main.querySelector('#undo-btn')?.focus();
    } catch (err) { showError(main.querySelector('#err'), err); }
  })));
  main.querySelector('#undo-btn')?.addEventListener('click', (e) => busy(e.currentTarget, null, async () => {
    try {
      await api('/api/saved', { method: 'POST', body: lastDeleted });
      announce(`${lastDeleted.label} restored.`);
      lastDeleted = null;
      clearProfileCache();
      await savedScreen();
    } catch (err) { showError(main.querySelector('#err'), err); }
  }));
}

// ---------- Delete my data ----------

export async function deleteScreen(state = 'confirm') {
  if (state === 'done') {
    render(`
      <h1>Your data is deleted</h1>
      <p class="lede">Saved trips, contacts and settings are gone from Due Back and from this phone.</p>
      <p>Texts already sent stay on the phones that got them. We can't delete those.</p>
      <a class="btn btn-primary btn-block" href="#/">Back to the start screen</a>
    `, 'Data deleted');
    return;
  }
  if (state === 'pending') {
    render(`
      <h1>We'll delete everything when the case closes</h1>
      <p class="lede">Your contacts and saved trips are already gone. The trip responders have is deleted as soon as the county closes the case, and your settings go with it.</p>
      <a class="btn btn-primary btn-block" href="#/">Back to the start screen</a>
    `, 'Delete pending');
    return;
  }
  const p = await loadOrHome();
  if (!p) return;
  if (state === 'case_open' || p.openCase) {
    render(`
      <h1>A responder case is open</h1>
      ${alertBox('warning', 'Responders already have your plan', 'We can\'t pull it back now. We\'ll delete everything as soon as the case closes. If you\'re safe, tell us and it closes now.')}
      <div id="err"></div>
      <div class="stack">
        <a class="btn btn-primary btn-block btn-large" href="#/trip">I'm safe, go to my trip</a>
        <button type="button" class="btn btn-secondary btn-block" id="when">Delete when it closes</button>
        <a class="btn btn-secondary btn-block" href="#/settings">Keep my data</a>
      </div>
    `, 'A responder case is open');
    main.querySelector('#when').addEventListener('click', (e) => busy(e.currentTarget, 'Deleting…', () => doDelete(true)));
    return;
  }
  render(`
    <h1>Delete all your data?</h1>
    <p class="lede">This deletes your saved trips, contacts and settings. If a trip is running, it stops. Anyone we already texted is told it ended; no one else is contacted. You can't undo this.</p>
    <div id="err"></div>
    <div class="stack">
      <button type="button" class="btn btn-danger btn-block btn-large" id="del">Delete all my data</button>
      <a class="btn btn-secondary btn-block" href="#/settings">Keep my data</a>
    </div>
  `, 'Delete all your data?');
  main.querySelector('#del').addEventListener('click', (e) => busy(e.currentTarget, 'Deleting…', () => doDelete(false)));
}

async function doDelete(whenClosed) {
  try {
    const { status, data } = await api('/api/profile/delete', { method: 'POST', body: { whenClosed } });
    if (status === 409 && data.error === 'case_open') { await deleteScreen('case_open'); return; }
    if (status !== 200) throw new Error('server');
    const trip = local.trip();
    local.clearAll();
    // Keep the open trip on this phone so they can still check in.
    if (data.pending && trip) local.setTrip(trip);
    clearProfileCache();
    announce('Your data is deleted.');
    await deleteScreen(data.pending ? 'pending' : 'done');
    document.querySelector('h1')?.focus();
  } catch (err) {
    showError(main.querySelector('#err'), err instanceof NetworkError ? err : new Error('server'));
  }
}
