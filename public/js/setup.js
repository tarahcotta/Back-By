// First-run setup (age, name and number, verifying it, contacts, feeling
// the "sent" buzz) and trusted contacts (add, invite, opt-in, remove).
import {
  main, esc, alertBox, render, api, local, getProfile, setProfile, clearProfileCache, announce,
  fieldError, describedBy, invalid, errorSummary, focusFirstError, busy, showError, formatPhone,
  parseHash, every, statusBadge, NetworkError, formatTime, vibrate, SENT_BUZZ, focusHeading,
} from './core.js';
import { holdToSend } from './hold.js';

// Where setup goes when it's done: the plan, the walk-home timer or home.
export function startSetup(after) {
  local.setAfter(after);
  location.hash = '#/setup/age';
}
function finishSetup() {
  const after = local.after() || '#/';
  local.setAfter(null);
  location.hash = after;
}

async function saveProfile(body) {
  const { status, data } = await api('/api/profile/update', { method: 'POST', body });
  if (status === 200) setProfile(data.profile);
  return { status, data };
}

// ---------- Age ----------

export async function ageScreen() {
  const p = await getProfile().catch(() => null);
  const changing = p && typeof p.under18 === 'boolean';
  render(`
    <p class="step-label">${changing ? 'Settings' : 'Set up, step 1 of 4'}</p>
    <h1>Are you under 18?</h1>
    <p class="lede">We ask once, so we can tell you exactly who we'd contact and when. We don't check ID.</p>
    <ol class="numbered">
      <li><h2 class="h3">You pick who we text first.</h2><p class="secondary">A trusted adult, a friend who isn't on the trip, or no one.</p></li>
      <li><h2 class="h3">We tell you our limits first.</h2><p class="secondary">When responders may have to involve a parent, before you start.</p></li>
      <li><h2 class="h3">We never ask why.</h2><p class="secondary">Only where you're going and when you'll be back.</p></li>
    </ol>
    <div id="err"></div>
    <div class="stack">
      <button type="button" class="btn btn-secondary btn-block btn-large" data-age="yes">I'm under 18</button>
      <button type="button" class="btn btn-secondary btn-block btn-large" data-age="no">I'm 18 or older</button>
    </div>
  `, 'Are you under 18?');
  main.querySelectorAll('[data-age]').forEach((b) => b.addEventListener('click', () => busy(b, null, async () => {
    const under18 = b.dataset.age === 'yes';
    try {
      if (local.profileKey()) {
        await saveProfile({ under18 });
      } else {
        const { status, data } = await api('/api/profile', { method: 'POST', body: { under18 } });
        if (status !== 201) throw new Error('server');
        local.setProfileKey(data.key);
        setProfile(data.profile);
      }
      if (changing) { location.hash = '#/settings'; return; }
      location.hash = under18 ? '#/setup/promise' : '#/setup/number';
    } catch (err) { showError(main.querySelector('#err'), err); }
  })));
}

// ---------- Teen: what stays private ----------

export function promiseScreen() {
  render(`
    <p class="step-label">Set up</p>
    <h1>This stays between you and us</h1>
    <p class="lede">Here's exactly when that changes.</p>
    <ul class="promise">
      <li>We won't contact your parents just because you checked in.</li>
      <li>We only involve them if you're seriously overdue, we can't reach you, and responders need help finding you.</li>
      <li>Responders may be required by law to report some situations.</li>
      <li>We never ask what you're doing. Only where, and until when.</li>
      <li>If you can't talk freely, reply OK2 to any text from us. We'll get help without letting anyone know.</li>
    </ul>
    <div class="stack">
      <a class="btn btn-primary btn-block btn-large" href="#/setup/number">Continue</a>
      <a class="btn btn-secondary btn-block" href="#/setup/rules">Read the full rules</a>
    </div>
  `, 'This stays between you and us');
}

export function rulesScreen() {
  const { query } = parseHash();
  const back = query.back === 'settings' ? '#/settings' : '#/setup/promise';
  render(`
    <h1>When we'd involve an adult</h1>
    <h2>Checking in is private</h2>
    <p>We don't contact your parents just because you used Due Back or checked in.</p>
    <h2>Your trusted person comes first</h2>
    <p>If you're late, we text the adult or friend you picked. Not a parent, unless you picked one.</p>
    <h2>When a parent could be told</h2>
    <p>Only if you're seriously overdue, we can't reach you, and responders need help finding you.</p>
    <h2>What responders may have to do</h2>
    <p>Police, firefighters and paramedics must tell child protection if they think someone is hurting or neglecting you. Due Back can't stop that.</p>
    <h2>If you can't talk freely</h2>
    <p>Reply OK2 to any text from us. We get help without letting anyone know.</p>
    <div class="footer-links"><a href="${back}">Back</a></div>
  `, 'When we\'d involve an adult');
}

// ---------- Your number ----------

export async function numberScreen(errors = {}, values = {}) {
  const p = await getProfile();
  if (!p) { location.hash = '#/setup/age'; return; }
  const fromSettings = parseHash().query.back === 'settings';
  render(`
    <p class="step-label">${fromSettings ? 'Settings' : 'Set up, step 2 of 4'}</p>
    <h1>Your name and number</h1>
    <p class="lede">So responders can call you if you're late. Your contacts never see your number.</p>
    <form id="number" novalidate>
      ${errorSummary(errors)}
      <div class="field">
        <label for="name">Your first name</label>
        <p class="hint" id="name-hint">${p.under18 ? 'A name your contacts know. It can be a nickname.' : 'Your contacts see this name in our texts.'}</p>
        <input type="text" id="name" name="name" maxlength="20" autocomplete="given-name" value="${esc(values.name ?? p.name ?? '')}"${describedBy('name', errors)}>
      </div>
      <div class="field">
        <label for="phone">Mobile number</label>
        <p class="hint" id="phone-hint">We text a 6-digit code to check it. In this practice version the code appears on screen.</p>
        <input type="tel" id="phone" name="phone" inputmode="tel" autocomplete="tel-national" value="${esc(values.phone ?? formatPhone(p.pendingPhone || p.phone || ''))}"${describedBy('phone', errors)}${invalid('phone', errors)}>
        ${fieldError('phone', errors)}
      </div>
      <div class="field check">
        <input type="checkbox" id="consent" name="consent"${values.consent ? ' checked' : ''}${describedBy('consent', errors)}${invalid('consent', errors)}>
        <div>
          <label for="consent">Text and call me about my trips.</label>
          <p class="hint" id="consent-hint">A text when a trip starts and when you check in, and a reminder and a call if you're late. Message and data rates may apply. Reply STOP to stop. <a href="/terms">Terms of Service</a></p>
          ${fieldError('consent', errors)}
        </div>
      </div>
      <div id="err"></div>
      <div class="stack">
        <button type="submit" class="btn btn-primary btn-block btn-large">Text me a code</button>
        ${fromSettings ? '<a class="btn btn-secondary btn-block" href="#/settings">Cancel</a>' : '<button type="button" class="btn btn-secondary btn-block" id="skip">Skip for now</button>'}
      </div>
      ${fromSettings ? '' : '<p class="small secondary">Without a number we can\'t text or call you if you\'re late. You can add it later in Settings.</p>'}
    </form>
  `, 'Your name and number');
  const form = main.querySelector('#number');
  main.querySelector('#skip')?.addEventListener('click', async (e) => {
    const name = form.name.value.trim();
    await busy(e.currentTarget, null, async () => {
      try { if (name) await saveProfile({ name }); location.hash = '#/setup/contacts'; } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    busy(btn, 'Sending code…', async () => {
      const name = form.name.value.trim();
      const phone = form.phone.value;
      const consent = form.consent.checked;
      try {
        await saveProfile({ name });
        const { status, data } = await api('/api/profile/phone', { method: 'POST', body: { phone, consent } });
        if (status === 400) { await numberScreen(data.fields, { name, phone, consent }); focusFirstError(data.fields, ['phone', 'consent']); return; }
        if (status !== 200) throw new Error('server');
        setProfile(data.profile);
        location.hash = `#/setup/verify${fromSettings ? '?back=settings' : ''}`;
      } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
}

export async function verifyScreen(errors = {}) {
  const p = await getProfile({ fresh: true });
  if (!p?.pendingPhone) { location.hash = '#/setup/number'; return; }
  const fromSettings = parseHash().query.back === 'settings';
  const codeText = [...p.messages].reverse().find((m) => /Your code is/.test(m.body));
  render(`
    <p class="step-label">${fromSettings ? 'Settings' : 'Set up, step 2 of 4'}</p>
    <h1>Enter the code we texted you</h1>
    <p class="lede">We sent it to <span class="num">${esc(formatPhone(p.pendingPhone))}</span>.</p>
    ${codeText ? `<div class="sim-text"><p class="small secondary">Simulated text to ${esc(formatPhone(p.pendingPhone))}</p><p>${esc(codeText.body)}</p></div>` : ''}
    <form id="verify" novalidate>
      ${errorSummary(errors)}
      <div class="field">
        <label for="code">Code</label>
        <p class="hint" id="code-hint">6 digits.</p>
        <input type="text" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" class="code-input"${describedBy('code', errors)}${invalid('code', errors)}>
        ${fieldError('code', errors)}
      </div>
      <div id="err"></div>
      <div class="stack">
        <button type="submit" class="btn btn-primary btn-block btn-large">Confirm</button>
        <button type="button" class="btn btn-secondary btn-block" id="resend" aria-describedby="resend-hint">Send a new code</button>
        <p class="small secondary" id="resend-hint"></p>
        <a class="btn btn-secondary btn-block" href="#/setup/number${fromSettings ? '?back=settings' : ''}">Use a different number</a>
      </div>
    </form>
  `, 'Enter the code');
  const resend = main.querySelector('#resend');
  const hint = main.querySelector('#resend-hint');
  const clientAt = Date.now();
  const tickResend = () => {
    const left = Math.ceil((30000 - (p.now + (Date.now() - clientAt) - p.codeSentAt)) / 1000);
    resend.disabled = left > 0;
    hint.textContent = left > 0 ? `Didn't get it? You can ask again in ${left} seconds.` : '';
  };
  tickResend();
  every(1000, tickResend);
  resend.addEventListener('click', () => busy(resend, 'Sending…', async () => {
    try {
      const { status, data } = await api('/api/profile/phone', { method: 'POST', body: { phone: p.pendingPhone } });
      if (status === 400) { await verifyScreen({ code: data.fields.phone }); return; }
      announce('New code sent.');
      await verifyScreen();
    } catch (err) { showError(main.querySelector('#err'), err); }
  }));
  const form = main.querySelector('#verify');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(form.querySelector('[type=submit]'), 'Checking…', async () => {
      try {
        const { status, data } = await api('/api/profile/verify', { method: 'POST', body: { code: form.code.value } });
        if (status === 400) { await verifyScreen(data.fields); main.querySelector('#code').focus(); return; }
        if (status !== 200) throw new Error('server');
        setProfile(data.profile);
        announce('Number confirmed.');
        location.hash = fromSettings ? '#/settings' : '#/setup/contacts';
      } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
}

// ---------- Who to text first ----------

export async function setupContactsScreen() {
  const p = await getProfile({ fresh: true });
  if (!p) { location.hash = '#/setup/age'; return; }
  const list = p.contacts.length ? `<ul class="list">${p.contacts.map(contactRow).join('')}</ul>` : '';
  if (p.under18) {
    render(`
      <p class="step-label">Set up, step 3 of 4</p>
      <h1>Who should we text first?</h1>
      <p class="lede">If you're late, we text this person before anyone else. You choose, and they have to say yes first.</p>
      ${list}
      <ol class="numbered">
        <li><h2 class="h3">A trusted adult</h2><p class="secondary">An aunt, a coach or an older cousin. Anyone over 18 you trust.</p></li>
        <li><h2 class="h3">A friend who isn't on the trip</h2><p class="secondary">They can only reply 1 or 2. They never see your number.</p></li>
        <li><h2 class="h3">No one</h2><p class="secondary">If you're late, we remind you, call you, then go to responders.</p></li>
      </ol>
      <div class="stack">
        <a class="btn btn-secondary btn-block btn-large" href="#/contacts/add?kind=adult&back=setup">Add a trusted adult</a>
        <a class="btn btn-secondary btn-block btn-large" href="#/contacts/add?kind=friend&back=setup">Add a friend</a>
        <a class="btn btn-primary btn-block btn-large" href="#/setup/practice">${p.contacts.length ? 'Continue' : 'No one, skip this'}</a>
      </div>
    `, 'Who should we text first?');
    return;
  }
  render(`
    <p class="step-label">Set up, step 3 of 4</p>
    <h1>Add someone to tell first</h1>
    <p class="lede">If you're late, we text them before responders. Pick someone who isn't on the trip. We only text them after they say yes.</p>
    ${list}
    <div class="stack">
      <a class="btn ${p.contacts.length ? 'btn-secondary' : 'btn-primary'} btn-block btn-large" href="#/contacts/add?back=setup">${p.contacts.length ? 'Add someone else' : 'Add someone'}</a>
      <a class="btn ${p.contacts.length ? 'btn-primary' : 'btn-secondary'} btn-block btn-large" href="#/setup/practice">${p.contacts.length ? 'Continue' : 'Skip for now'}</a>
    </div>
    <p class="small secondary">Not naming anyone? That's fine. Responders are contacted on the normal schedule, never later.</p>
  `, 'Add someone to tell first');
}

function contactRow(c) {
  return `<li><a class="list-link" href="#/contacts/${esc(c.id)}">
    <span><span class="list-title">${esc(c.name)}</span> <span class="secondary">· ${c.kind === 'friend' ? 'friend' : 'adult'}</span></span>
    ${statusBadge(c)}</a></li>`;
}

// ---------- Feel what "sent" feels like ----------

export function practiceScreen() {
  render(`
    <p class="step-label">Set up, step 4 of 4</p>
    <h1>Feel what "sent" feels like</h1>
    <p class="lede">If you're ever in trouble on a trip, you can hold a button for 2 seconds to send your plan to responders without a sound. Try it here. Practice sends nothing.</p>
    <div class="card">
      <h2 class="h3">Short, short, long</h2>
      <p class="secondary">That buzz means your silent help went out. In discreet mode nothing on screen changes, so only you know. Phones that can't vibrate show "Sent" instead.</p>
    </div>
    <div class="hold-wrap">
      <button type="button" class="hold-btn" id="hold" aria-describedby="hold-hint"><span class="hold-fill" aria-hidden="true"></span><span class="hold-label">Hold to practice</span></button>
      <p class="hint" id="hold-hint">Hold for 2 seconds. Let go early to cancel.</p>
      <p class="hold-status" id="hold-status" role="status"></p>
    </div>
    <div class="stack">
      <button type="button" class="btn btn-primary btn-block btn-large" id="done">Done</button>
      <button type="button" class="btn btn-secondary btn-block" id="skip">Skip for now</button>
    </div>
  `, 'Feel what sent feels like');
  const btn = main.querySelector('#hold');
  const status = main.querySelector('#hold-status');
  holdToSend(btn, {
    setProgress: (p) => btn.style.setProperty('--p', p),
    onDone: () => { status.textContent = `Practice sent at ${formatTime(Date.now())}. Nothing real was sent.`; },
  });
  main.querySelector('#done').addEventListener('click', finishSetup);
  main.querySelector('#skip').addEventListener('click', finishSetup);
}

// ---------- Contacts ----------

export async function contactsScreen() {
  const p = await getProfile({ fresh: true });
  if (!p) { location.hash = '#/'; return; }
  render(`
    <h1>Trusted contacts</h1>
    <p class="lede">We only text people who said yes. We never tell you why someone said no or stopped.</p>
    ${p.contacts.length ? `<ul class="list">${p.contacts.map(contactRow).join('')}</ul>` : '<p class="secondary">No one yet.</p>'}
    <div class="stack"><a class="btn btn-primary btn-block" href="#/contacts/add?back=contacts">Add someone</a></div>
    <div class="footer-links"><a href="#/settings">Back to Settings</a></div>
  `, 'Trusted contacts');
}

export async function addContactScreen(errors = {}, values = null) {
  const p = await getProfile();
  if (!p) { location.hash = '#/'; return; }
  const { query } = parseHash();
  const v = values || { kind: query.kind || (p.under18 ? 'adult' : 'adult'), nickname: p.name || '' };
  if (!values) {
    try { const r = await api('/api/words/suggest', { method: 'POST', body: { not: p.contacts.map((c) => c.word) } }); v.word = r.data.word; } catch { v.word = ''; }
  }
  const friend = v.kind === 'friend';
  render(`
    <h1>${friend ? 'Add a trusted friend' : 'Add someone to tell first'}</h1>
    <p class="lede">Pick someone who isn't on the trip. We only text them after they say yes.</p>
    <form id="add" novalidate>
      ${errorSummary(errors)}
      <fieldset>
        <legend class="label-legend">Who they are</legend>
        <div class="radio-row">
          <label class="radio"><input type="radio" name="kind" value="adult"${!friend ? ' checked' : ''}> Adult</label>
          <label class="radio"><input type="radio" name="kind" value="friend"${friend ? ' checked' : ''}> Friend</label>
        </div>
        <p class="hint">${friend ? 'Any age. Friends get yes-or-no texts only: reply 1 if they\'ve heard from you, 2 if not.' : 'If you\'re late, adults get a text with your plan and can reply if they hear from you.'}</p>
      </fieldset>
      <div class="field">
        <label for="cname">Their name</label>
        <p class="hint" id="cname-hint">This is the name we use for them in the app.</p>
        <input type="text" id="cname" name="name" maxlength="20" autocomplete="off" value="${esc(v.name || '')}"${describedBy('cname', { cname: errors.name })}${invalid('cname', { cname: errors.name })}>
        ${fieldError('cname', { cname: errors.name })}
      </div>
      <div class="field">
        <label for="cphone">Their mobile number</label>
        <p class="hint" id="cphone-hint">Type it in. In the real app you could pick it from your contacts.</p>
        <input type="tel" id="cphone" name="phone" inputmode="tel" autocomplete="off" value="${esc(v.phone || '')}"${describedBy('cphone', { cphone: errors.phone })}${invalid('cphone', { cphone: errors.phone })}>
        ${fieldError('cphone', { cphone: errors.phone })}
      </div>
      ${friend ? `
      <div class="field">
        <label for="nickname">Your name in the text</label>
        <p class="hint" id="nickname-hint">A name they know. Never your phone number.</p>
        <input type="text" id="nickname" name="nickname" maxlength="20" autocomplete="off" value="${esc(v.nickname || '')}" aria-describedby="nickname-hint">
      </div>` : ''}
      <div class="field">
        <label for="word">${friend ? 'Code word (we suggested one)' : 'Pairing word (we suggested one)'}</label>
        <p class="hint" id="word-hint">${friend ? 'It\'s in every text we send them, so they know it\'s really about you. Keep it, or type your own.' : 'They text this word back to say yes. Keep it, or type your own.'}</p>
        <div class="input-row">
          <input type="text" id="word" name="word" maxlength="10" autocomplete="off" autocapitalize="characters" value="${esc(v.word || '')}"${describedBy('word', errors)}${invalid('word', errors)}>
          <button type="button" class="btn btn-secondary" id="another">Suggest another</button>
        </div>
        ${fieldError('word', errors)}
        <p class="hint" id="word-warn" aria-live="polite"></p>
      </div>
      <div id="err"></div>
      <div class="stack">
        <button type="submit" class="btn btn-primary btn-block btn-large">Save and invite</button>
        <a class="btn btn-secondary btn-block" href="${backHref(query.back)}">Cancel</a>
      </div>
    </form>
  `, 'Add a contact');
  const form = main.querySelector('#add');
  const read = () => ({ kind: form.kind.value, name: form.name.value, phone: form.phone.value, nickname: form.nickname?.value, word: form.word.value });
  form.querySelectorAll('[name=kind]').forEach((r) => r.addEventListener('change', async () => {
    await addContactScreen({}, read());
    main.querySelector(`[name=kind][value=${r.value}]`).focus();
  }));
  main.querySelector('#another').addEventListener('click', async () => {
    try {
      const r = await api('/api/words/suggest', { method: 'POST', body: { not: [form.word.value.toUpperCase(), ...p.contacts.map((c) => c.word)] } });
      form.word.value = r.data.word;
      announce(`Suggested word: ${r.data.word}`);
    } catch (err) { showError(main.querySelector('#err'), err); }
  });
  form.word.addEventListener('change', async () => {
    try {
      const r = await api('/api/words/check', { method: 'POST', body: { word: form.word.value, name: form.name.value, nickname: form.nickname?.value } });
      main.querySelector('#word-warn').textContent = r.data.error || r.data.warn || '';
    } catch { /* checked again on save */ }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(form.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        const { status, data } = await api('/api/contacts', { method: 'POST', body: read() });
        if (status === 400) {
          await addContactScreen(data.fields, read());
          focusFirstError({ cname: data.fields.name, cphone: data.fields.phone, word: data.fields.word }, ['cname', 'cphone', 'word']);
          return;
        }
        if (status !== 201) throw new Error('server');
        setProfile(data.profile);
        location.hash = `#/contacts/${data.contact.id}/share${query.back ? `?back=${query.back}` : ''}`;
      } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
}

function backHref(back) {
  return { setup: '#/setup/contacts', contacts: '#/contacts', plan: '#/plan', walk: '#/walk' }[back] || '#/contacts';
}

// The invite goes from the person's own phone, so the contact hears it
// from them first. Simulated: it's logged, not sent.
export async function shareScreen(id) {
  const p = await getProfile({ fresh: true });
  const c = p?.contacts.find((x) => x.id === id);
  if (!c) { location.hash = '#/contacts'; return; }
  const { query } = parseHash();
  const next = backHref(query.back);
  render(`
    <h1>Let ${esc(c.name)} know</h1>
    <p class="lede">Send it from your phone so ${esc(c.name)} hears it from you first. ${esc(c.name)} texts the word back to say yes.</p>
    ${c.status === 'yes' ? '' : `<div class="sim-text">
      <p class="small secondary">Message preview</p>
      <p id="invite">${esc(c.invite || '')}</p>
      <p class="small secondary num">${(c.invite || '').length} characters, one text, no links</p>
    </div>
    ${alertBox('info', `Until ${esc(c.name)} says yes, we won't text them`, 'Your trips still work.')}`}
    <div id="err"></div>
    <div id="after" aria-live="polite">${c.shared || c.status === 'yes' ? sharedBox(c) : ''}</div>
    <div class="stack">
      ${c.shared || c.status === 'yes' ? '' : `<button type="button" class="btn btn-primary btn-block btn-large" id="share">Share with ${esc(c.name)}</button>`}
      ${c.status === 'yes' ? '' : '<button type="button" class="btn btn-secondary btn-block" id="copy">Copy the message</button>'}
      <a class="btn ${c.status === 'yes' ? 'btn-primary btn-large' : 'btn-secondary'} btn-block" href="${next}">${c.shared || c.status === 'yes' ? 'Done' : 'I\'ll tell them myself'}</a>
    </div>
    <p class="small secondary">Practice version: Share doesn't open your messages app. The text is logged on the Simulated texts screen instead.</p>
  `, `Let ${c.name} know`);
  main.querySelector('#copy')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(c.invite); announce('Message copied.'); } catch { announce('Copy didn\'t work. Select the message and copy it.'); }
  });
  main.querySelector('#share')?.addEventListener('click', (e) => busy(e.currentTarget, 'Sharing…', async () => {
    try {
      const { status } = await api(`/api/contacts/${id}/share`, { method: 'POST' });
      if (status !== 200) throw new Error('server');
      announce(`Invite shared with ${c.name}.`);
      await shareScreen(id);
      main.querySelector('#after button')?.focus();
    } catch (err) { showError(main.querySelector('#err'), err); }
  }));
  bindSimYes(c, () => shareScreen(id));
}

function sharedBox(c) {
  if (c.status === 'yes') return alertBox('success', `${esc(c.name)} said yes`, 'They\'ll be texted if you\'re late.');
  return `<div class="card">
    <h2 class="h3">Try it: be ${esc(c.name)}</h2>
    <p class="secondary">In real life ${esc(c.name)} would text ${esc(c.word)} back. Here you can do it for them.</p>
    <button type="button" class="btn btn-secondary btn-block" id="sim-yes">Text ${esc(c.word)} as ${esc(c.name)}</button>
  </div>`;
}

function bindSimYes(c, redraw) {
  main.querySelector('#sim-yes')?.addEventListener('click', (e) => busy(e.currentTarget, 'Sending…', async () => {
    try {
      await api(`/api/contacts/${c.id}/text`, { method: 'POST', body: { body: c.word } });
      clearProfileCache();
      announce(`${c.name} said yes.`);
      await redraw();
      focusHeading();
    } catch (err) { showError(main.querySelector('#err'), err); }
  }));
}

const STATUS_TEXT = {
  yes: (c) => `${c.name} said yes${c.answeredAt ? ` at ${formatTime(c.answeredAt)}` : ''}. ${c.kind === 'friend' ? 'If you\'re late, we ask them to reply 1 or 2. That\'s all.' : 'If you\'re late, they get a text with your plan and can reply if they hear from you.'}`,
  waiting: (c) => `Waiting for ${c.name} to text ${c.word}. We won't text them until they do. The invite ends in ${c.daysLeft} ${c.daysLeft === 1 ? 'day' : 'days'}.`,
  expired: (c) => `${c.name} didn't say yes within 7 days, so we won't text them.`,
  no: (c) => `${c.name} said no. We won't text them.`,
  stopped: (c) => `${c.name} replied STOP, so we can't text them. Your trips carry on.`,
};

export async function contactScreen(id, { confirmRemove = false } = {}) {
  const p = await getProfile({ fresh: true });
  const c = p?.contacts.find((x) => x.id === id);
  if (!c) { location.hash = '#/contacts'; return; }
  render(`
    <h1>${esc(c.name)}</h1>
    <p class="lede">${c.kind === 'friend' ? 'Trusted friend' : 'Adult contact'} · <span class="num">${esc(formatPhone(c.phone))}</span></p>
    <p>${statusBadge(c)}</p>
    <p>${esc(STATUS_TEXT[c.status](c))}</p>
    ${c.kind === 'friend' ? `<p class="secondary">Code word: <strong>${esc(c.word)}</strong>. Name in our texts: ${esc(c.nickname || p.name || 'your first name')}.</p>` : ''}
    <div id="err"></div>
    <div class="stack">
      ${c.status === 'waiting' ? `<a class="btn btn-secondary btn-block" href="#/contacts/${esc(id)}/share?back=contacts">Share the invite again</a>` : ''}
      ${['expired', 'no', 'stopped'].includes(c.status) && c.status !== 'stopped' ? '<button type="button" class="btn btn-secondary btn-block" id="resend">Send a new invite</button>' : ''}
    </div>
    ${c.status !== 'yes' && c.status !== 'stopped' ? sharedBox(c) : ''}
    <form id="sim" class="card" novalidate>
      <h2 class="h3">Text as ${esc(c.name)}</h2>
      <p class="hint" id="simbody-hint">Practice: send a text from ${esc(c.name)}'s phone to Due Back. Try ${esc(c.word)}, NO, STOP or START.</p>
      <div class="input-row">
        <label class="visually-hidden" for="simbody">Text from ${esc(c.name)}</label>
        <input type="text" id="simbody" maxlength="160" autocomplete="off" aria-describedby="simbody-hint">
        <button type="submit" class="btn btn-secondary">Send</button>
      </div>
    </form>
    <h2>Remove ${esc(c.name)}</h2>
    ${confirmRemove ? `<div class="card" role="group" aria-labelledby="rm-title">
        <h3 id="rm-title">Remove ${esc(c.name)}?</h3>
        <p class="secondary">${esc(c.name)} won't get texts about your trips. We don't send ${esc(c.name)} a message saying they were removed.</p>
        <div class="btn-row"><button type="button" class="btn btn-danger" id="rm-yes">Remove ${esc(c.name)}</button><button type="button" class="btn btn-secondary" id="rm-no">Keep</button></div>
      </div>`
    : `<button type="button" class="btn btn-secondary btn-block" id="rm">Remove ${esc(c.name)}</button>`}
    <div class="footer-links"><a href="#/contacts">Back to trusted contacts</a></div>
  `, c.name);
  bindSimYes(c, () => contactScreen(id));
  main.querySelector('#resend')?.addEventListener('click', (e) => busy(e.currentTarget, null, async () => {
    try {
      await api(`/api/contacts/${id}/resend`, { method: 'POST' });
      location.hash = `#/contacts/${id}/share?back=contacts`;
    } catch (err) { showError(main.querySelector('#err'), err); }
  }));
  main.querySelector('#sim').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = main.querySelector('#simbody');
    if (!input.value.trim()) { input.focus(); return; }
    busy(e.currentTarget.querySelector('button'), null, async () => {
      try {
        await api(`/api/contacts/${id}/text`, { method: 'POST', body: { body: input.value } });
        clearProfileCache();
        announce('Text sent. See the reply on the Simulated texts screen.');
        await contactScreen(id);
      } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
  main.querySelector('#rm')?.addEventListener('click', async () => { await contactScreen(id, { confirmRemove: true }); main.querySelector('#rm-yes').focus(); });
  main.querySelector('#rm-no')?.addEventListener('click', async () => { await contactScreen(id); main.querySelector('#rm').focus(); });
  main.querySelector('#rm-yes')?.addEventListener('click', (e) => busy(e.currentTarget, 'Removing…', async () => {
    try {
      await api(`/api/contacts/${id}/remove`, { method: 'POST' });
      clearProfileCache();
      announce(`${c.name} removed.`);
      location.hash = '#/contacts';
    } catch (err) { showError(main.querySelector('#err'), err); }
  }));
}

export { NetworkError, vibrate, SENT_BUZZ };
