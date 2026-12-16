// The simulated responder console: what a county search and rescue
// coordinator would see. It only ever shows trips made on this phone,
// because there are no real responders and no real accounts.
import {
  main, esc, alertBox, render, api, local, config, announce, busy, showError, formatTime, formatDuration, focusHeading,
} from './core.js';
import { hasCoords, startLabel, describeSpot } from '../shared/coords.js';

const SIGNED_IN = 'dueBack.responderSignedIn';
const signedIn = () => sessionStorage.getItem(SIGNED_IN) === '1';

const banner = () => alertBox('warning', 'Simulation', 'This is what a county responder would see. Nobody at search and rescue or 911 was contacted. It only shows trips made on this phone.');
const header = (county) => `<p class="console-head"><span class="console-brand">Due Back · Responder view</span><span class="secondary">${esc(county ? `${county} County Sheriff's Office` : 'County sheriff\'s office')} · search and rescue coordinator</span></p>`;

export function responderSignIn() {
  document.body.classList.add('console');
  render(`
    ${header('Boulder')}
    <h1>Sign in to see alerts for your county</h1>
    ${banner()}
    <p>Only staff your agency has approved can open trip plans. Every view is logged.</p>
    <form id="signin" class="card" novalidate>
      <div class="field"><label for="email">Work email</label><p class="hint" id="email-hint">Use your agency address. Practice: anything works, and it isn't saved.</p>
        <input type="email" id="email" autocomplete="off" value="coordinator@county.example" aria-describedby="email-hint"></div>
      <div class="field"><label for="agency">Agency</label>
        <select id="agency"><option>Boulder County Sheriff's Office, search and rescue</option><option>Clear Creek County Sheriff's Office, search and rescue</option><option>Jefferson County Sheriff's Office, search and rescue</option></select></div>
      <button type="submit" class="btn btn-primary btn-block">Send me a sign-in link</button>
      <p class="small secondary">No passwords. In the real service the link expires in 10 minutes and works on one device. Here it signs you in right away.</p>
    </form>
  `, 'Responder sign in');
  main.querySelector('#signin').addEventListener('submit', async (e) => {
    e.preventDefault();
    sessionStorage.setItem(SIGNED_IN, '1');
    announce('Signed in.');
    const id = location.hash.split('/')[2];
    await (id ? packetScreen(id.split('?')[0]) : responderScreen());
    focusHeading();
  });
}

async function loadAll() {
  const out = [];
  for (const ref of local.trips()) {
    try {
      const { status, data } = await api(`/api/trips/${ref.id}`, { token: ref.token });
      if (status === 404) { local.dropTrip(ref.id); continue; }
      if (data.trip) out.push({ trip: data.trip, ref });
    } catch { /* offline: skip */ }
  }
  return out;
}

const titleOf = (t) => {
  const who = t.groupSize > 1 ? `group of ${t.groupSize}` : t.under18 ? 'teen' : 'solo';
  const what = t.kind === 'walk' ? `Late walker, ${who}` : `Overdue ${who} hiker`;
  return `${t.helpAt ? 'Silent help · ' : ''}${what}${startLabel(t) ? ` · ${startLabel(t)}` : ''}`;
};

export async function responderScreen() {
  if (!signedIn()) return responderSignIn();
  document.body.classList.add('console');
  const all = await loadAll();
  const open = all.filter(({ trip }) => trip.packet && trip.caseStatus === 'open');
  const safe = all.filter(({ trip }) => trip.packet && trip.caseStatus === 'stand_down');
  const waiting = all.filter(({ trip }) => !trip.packet && trip.status === 'active');
  const row = ({ trip: t }) => `<li><a class="list-link" href="#/responder/${esc(t.id)}">
    <span><span class="list-title">${esc(titleOf(t))}</span><br><span class="secondary small">Back by ${esc(formatTime(t.backBy, t.now))}${t.now > t.backBy ? ` · ${esc(formatDuration(t.now - t.backBy))} overdue` : ''}</span></span>
    ${t.caseStatus === 'stand_down' ? '<span class="badge badge-success">Safe</span>' : '<span class="badge badge-danger">Open</span>'}</a></li>`;
  render(`
    ${header(open[0]?.trip.caseCounty || open[0]?.trip.startCounty || 'Boulder')}
    <h1>Open alerts · ${open.length}</h1>
    ${banner()}
    ${open.length ? `<ul class="list">${open.map(row).join('')}</ul>` : '<p class="secondary">No open alerts. A trip shows up here at step 5, or as soon as someone sends silent help.</p>'}
    ${safe.length ? `<h2>Checked in after hand-off · ${safe.length}</h2><ul class="list">${safe.map(row).join('')}</ul>` : ''}
    ${waiting.length ? `<h2>Not handed over</h2><p class="secondary small">${waiting.length} ${waiting.length === 1 ? 'trip on this phone is' : 'trips on this phone are'} running. Responders see nothing until step 5 or silent help.</p>` : ''}
    <div class="footer-links"><a href="#/">Back to the app</a><button type="button" class="link-btn" id="out">Sign out</button></div>
  `, 'Responder console');
  main.querySelector('#out').addEventListener('click', () => { sessionStorage.removeItem(SIGNED_IN); location.hash = '#/'; });
}

export async function packetScreen(id, { closed = null } = {}) {
  if (!signedIn()) return responderSignIn();
  document.body.classList.add('console');
  if (closed) {
    render(`
      ${header(closed.county)}
      <h1>Case closed · ${esc(closed.outcome)}</h1>
      ${banner()}
      <ul>
        <li>Closed by the coordinator at ${esc(formatTime(Date.now()))}.</li>
        ${closed.wasActive ? '<li>The person got a text: "You\'re marked safe. Checking has stopped. No penalty for this alert."</li>' : ''}
        <li>Due Back deleted its copy of the trip packet now. Your agency's own records follow your retention rules.</li>
      </ul>
      <a class="btn btn-primary btn-block" href="#/responder">Back to alerts</a>
    `, 'Case closed');
    return;
  }
  const ref = local.trips().find((t) => t.id === id);
  if (!ref) { location.hash = '#/responder'; return; }
  let t;
  try {
    const { status, data } = await api(`/api/trips/${id}`, { token: ref.token });
    if (status === 404) { local.dropTrip(id); location.hash = '#/responder'; return; }
    t = data.trip;
  } catch {
    render(`<h1>Trip packet</h1>${alertBox('warning', 'No connection', 'Try again when you have signal.')}`, 'Trip packet');
    return;
  }
  if (!t.packet) { location.hash = '#/responder'; return; }
  const p = t.packet;
  const county = t.caseCounty || t.startCounty;
  const handoffAt = t.events.find((e) => e.kind === 'responder')?.at;
  const updates = t.events.filter((e) => e.kind === 'responder' && !e.data).slice().reverse();
  const counties = config.counties.filter((c) => c !== county);
  render(`
    ${header(county)}
    <p><a href="#/responder">‹ All alerts</a></p>
    <h1>${esc(titleOf(t))}</h1>
    ${banner()}
    ${t.caseStatus === 'stand_down'
    ? alertBox('success', `Stand down: they checked in at ${esc(formatTime(t.safeAt, t.now))}`, 'They checked in from the phone that made the plan. Tell any team in the field.')
    : alertBox('danger', p.silentHelp ? 'Silent help' : 'Missed check-in', p.silentHelp
      ? `They asked for help quietly at ${esc(formatTime(p.silentHelp.at, t.now))}. Don't call if a text will do: calling could put them at risk.`
      : `No check-in since ${esc(formatTime(t.backBy, t.now))}, and Due Back couldn't reach them by text or call. Received ${esc(formatTime(handoffAt, t.now))}.`)}
    ${updates.length ? `<h2>Updates</h2>${updates.map((e) => `<p class="note"><span class="num">${esc(formatTime(e.at, t.now))}</span>: ${esc(e.body)}</p>`).join('')}` : ''}
    <h2>Trip packet</h2>
    <p class="secondary small">Everything they chose to share. Fields they skipped say "Not shared".${p.under18 ? ' They are under 18: parents are not contacted unless you need their help finding them.' : ''}</p>
    <dl class="details card">
      <dt>Name</dt><dd>${esc(p.name)}</dd>
      <dt>Phone</dt><dd>${esc(p.phone)}</dd>
      <dt>Back by</dt><dd>${esc(formatTime(p.backBy, t.now))}${p.originalBackBy && p.originalBackBy !== p.backBy ? ` (first planned ${esc(formatTime(p.originalBackBy, t.now))})` : ''}</dd>
      <dt>Starting point</dt><dd>${esc(p.where)}</dd>
      ${p.coordinates ? `<dt>Coordinates</dt><dd><span class="num">${esc(p.coordinates)}</span><br><span class="secondary small">${esc(hasCoords(t) ? describeSpot(t.startLat, t.startLon) : '')} From the person's phone or typed by them, not checked by Due Back.</span><br><a href="${esc(p.mapLink)}" target="_blank" rel="noopener noreferrer">Open in OpenStreetMap</a></dd>` : ''}
      <dt>Route</dt><dd>${esc(p.route)}</dd>
      <dt>Car</dt><dd>${esc(p.car)}</dd>
      <dt>Clothing</dt><dd>${esc(p.clothing)}</dd>
      <dt>Group</dt><dd>${esc(p.group)}</dd>
      <dt>Contacts</dt><dd>${p.contacts.length ? esc(p.contacts.join(', ')) : 'None'}</dd>
      <dt>Replies</dt><dd>${p.replies.length ? p.replies.map((r) => `${esc(r.name)}: "${esc(r.reply)}"${r.kind === 'friend' ? ' (information only; checking was not paused)' : ''}`).join('<br>') : 'None'}</dd>
      ${p.lateSync ? '<dt>Note</dt><dd>The plan reached Due Back late (no signal). The original back-by time was kept.</dd>' : ''}
    </dl>
    <h2>Contact attempts</h2>
    <ol class="plain-list attempts">${p.tried.slice().reverse().map((x) => `<li><span class="num secondary">${esc(formatTime(x.at, t.now))}</span> ${esc(x.what)}</li>`).join('') || '<li>None</li>'}</ol>
    ${t.caseStatus === 'open' ? `
    <h2>Recommended next step</h2>
    <p>${esc(p.nextStep)}</p>
    <div id="err"></div>
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block" id="accept">Accept recommendation</button>
    </div>
    <details class="card">
      <summary>Choose a different step</summary>
      <form id="transfer" novalidate>
        <label for="county">Transfer to another county</label>
        <p class="hint" id="county-hint">They get the full packet and lead the search. You keep read-only updates.</p>
        <div class="input-row"><select id="county" aria-describedby="county-hint">${counties.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
        <button type="submit" class="btn btn-secondary">Transfer</button></div>
      </form>
    </details>` : ''}
    <form id="close" class="card" novalidate>
      <h2 class="h3">Close the case</h2>
      <label for="outcome">How did it end?</label>
      <select id="outcome">${Object.entries(config.outcomes).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select>
      <p class="hint">Closing deletes Due Back's copy of the plan right away.</p>
      <button type="submit" class="btn btn-secondary btn-block">Close case</button>
    </form>
  `, 'Trip packet');
  const act = (body, done) => async () => {
    try {
      const { status, data } = await api(`/api/trips/${id}/responder`, { method: 'POST', token: ref.token, body });
      if (status === 409) { showError(main.querySelector('#err'), new Error('conflict')); return; }
      if (status !== 200) throw new Error('server');
      announce(done);
      if (data.deleted) {
        local.dropTrip(id);
        if (local.trip()?.id === id) local.forgetTrip();
        await packetScreen(id, { closed: { county, outcome: config.outcomes[body.outcome], wasActive: t.status === 'active' } });
      } else await packetScreen(id);
      main.querySelector('h1')?.focus();
    } catch (err) { showError(main.querySelector('#err') || main.querySelector('#close'), err); }
  };
  main.querySelector('#accept')?.addEventListener('click', (e) => busy(e.currentTarget, null, act({ action: 'accept' }, 'Recommendation accepted.')));
  main.querySelector('#transfer')?.addEventListener('submit', (e) => { e.preventDefault(); busy(e.currentTarget.querySelector('button'), null, act({ action: 'transfer', county: main.querySelector('#county').value }, 'Transferred.')); });
  main.querySelector('#close').addEventListener('submit', (e) => { e.preventDefault(); busy(e.currentTarget.querySelector('button'), null, act({ action: 'close', outcome: main.querySelector('#outcome').value }, 'Case closed.')); });
}
