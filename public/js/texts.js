// Simulated texts: everything Due Back would send for this phone, with a
// way to reply as yourself or as one of your contacts. And the sticker
// text path: a plan made entirely by text, with no app.
import {
  main, esc, alertBox, render, api, local, getProfile, clearProfileCache, announce, icon, busy, showError,
  formatTime, formatPhone, fieldError, invalid, describedBy, errorSummary, focusFirstError, timeZone, every,
} from './core.js';
import { loadTrip } from './trip.js';

// ---------- Simulated texts ----------

function label(e, t, p) {
  const contactName = (id, idx) => (id && p?.contacts.find((c) => c.id === id)?.name) || e.data?.to || t?.contacts?.[idx]?.name || 'your contact';
  if (e.source === 'profile') {
    const n = contactName(e.contactId);
    if (e.kind === 'note') return null;
    if (e.party === 'me-to-contact') return `You to ${n}, from your phone`;
    if (e.kind === 'reply') return e.party === 'me' ? 'Your text' : `Text from ${n}`;
    return e.party === 'me' ? 'Text to you' : `Text to ${n}`;
  }
  if (e.kind === 'reply') return e.party === 'hiker' ? 'Your text' : `Text from ${contactName(null, e.data?.index)}`;
  if (e.kind === 'call') return 'Call to you';
  if (e.kind === 'text') return e.party === 'hiker' ? 'Text to you' : `Text to ${contactName(null, e.data?.index)}`;
  return null;
}

export async function messagesScreen() {
  const r = await loadTrip();
  let p = null;
  try { p = await getProfile({ fresh: true }); } catch { /* offline */ }
  const t = r.trip || null;
  if (!t && !p) {
    render(`<h1>Simulated texts</h1><p class="lede">${r.offline ? 'No connection right now. Try again when you have signal.' : 'Start a trip to see the texts Due Back would send.'}</p>
      <a class="btn btn-primary btn-block" href="#/plan">Plan a trip</a>`, 'Simulated texts');
    return;
  }
  const items = [
    ...(t?.events || []).map((e) => ({ ...e, source: 'trip' })),
    ...(p?.messages || []).map((e) => ({ ...e, source: 'profile' })),
  ].sort((a, b) => b.at - a.at || (b.id > a.id ? 1 : -1));
  const now = t?.now || p?.now || Date.now();
  const html = items.map((e) => {
    if (e.kind === 'note' || e.kind === 'responder') {
      return `<p class="note"><span class="num">${esc(formatTime(e.at, now))}</span>: ${esc(e.body)}</p>`;
    }
    const l = label(e, t, p);
    if (!l) return '';
    const count = e.kind === 'text' ? `<span class="num">${e.body.length} of 160 characters</span>` : '';
    return `<article class="msg${e.kind === 'reply' || e.party === 'me-to-contact' ? ' msg-in' : ''}">
      <div class="msg-meta"><h3 class="small">${esc(l)}, <span class="num">${esc(formatTime(e.at, now))}</span></h3>${count}</div>
      <p class="msg-body">${esc(e.body)}</p></article>`;
  }).join('');
  const contacts = p?.contacts || [];
  const tripOnlyContacts = !p && t ? t.contacts.map((c, i) => ({ ...c, index: i })) : [];
  render(`
    <h1>Simulated texts</h1>
    <p class="lede">What Due Back would send from this phone, newest first. No real texts or calls are sent.</p>
    <form id="reply" class="card" novalidate>
      <h2 class="small">Send a text as if from a phone</h2>
      <p class="hint" id="reply-hint">As you: try SAFE, TIME, HELP, SEND or REOPEN. As a contact: try their pairing word, 1, 2 or STOP.</p>
      <div class="field">
        <label for="from">From</label>
        <select id="from" name="from">
          <option value="me">You</option>
          ${contacts.map((c) => `<option value="c:${esc(c.id)}">${esc(c.name)} (${c.kind === 'friend' ? 'friend' : 'contact'})</option>`).join('')}
          ${tripOnlyContacts.map((c) => `<option value="i:${c.index}">${esc(c.name)} (contact)</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="replyBody">Text</label>
        <input type="text" id="replyBody" name="body" maxlength="160" autocomplete="off" aria-describedby="reply-hint">
        <div id="reply-error"></div>
      </div>
      <button type="submit" class="btn btn-secondary btn-block">Send text</button>
    </form>
    <h2>Messages</h2>
    ${html || '<p class="secondary">Nothing sent yet.</p>'}
    <div class="footer-links"><a href="#/trip">Back to your trip</a><a href="#/">Go to the start screen</a></div>
  `, 'Simulated texts');
  const form = main.querySelector('#reply');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const from = form.from.value;
    const body = form.body.value.trim();
    const input = main.querySelector('#replyBody');
    if (!body) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'reply-hint reply-error-text');
      main.querySelector('#reply-error').innerHTML = `<p class="error-text" id="reply-error-text">${icon('alert-circle')}<span>Type a text, like SAFE.</span></p>`;
      input.focus();
      return;
    }
    try {
      let res;
      if (from === 'me' && t && t.status) res = await api(`/api/trips/${r.ref.id}/reply`, { method: 'POST', token: r.ref.token, body: { from: 'hiker', body } });
      else if (from === 'me') res = await api('/api/profile/text', { method: 'POST', body: { body } });
      else if (from.startsWith('c:')) res = await api(`/api/contacts/${from.slice(2)}/text`, { method: 'POST', body: { body } });
      else res = await api(`/api/trips/${r.ref.id}/reply`, { method: 'POST', token: r.ref.token, body: { from: 'contact', body, contactIndex: Number(from.slice(2)) } });
      if (res.status === 404 && from === 'me') local.forgetTrip();
      clearProfileCache();
      announce(res.status === 200 ? 'Text sent.' : 'That text didn\'t change anything.');
    } catch {
      announce('No connection. Text not sent.');
    }
    await messagesScreen();
    main.querySelector('#from').value = from;
    main.querySelector('#replyBody')?.focus();
  });
}

// ---------- Sticker text path (simulated) ----------

const STICKERS = {
  A: { title: 'Trailhead sticker', who: 'For hikers', how: 'Text TRIP to leave a plan. No app, one bar of signal.' },
  B: { title: 'Bus stop sticker', who: 'For walking home', how: 'Scan the code for a one-page plan. We confirm by text.' },
  C: { title: 'Discreet sticker', who: 'For teens', how: 'Text TRIP. Our first reply says what stays private, and how to ask for help without anyone knowing.' },
};

export function stickerScreen() {
  render(`
    <h1>The sticker text path</h1>
    <p class="lede">For people who don't have the app: a sticker at a trailhead, a bus stop or a school points them to a plan by text.</p>
    ${alertBox('warning', 'Simulation', 'You play the person with the phone. Nothing is really texted. Due Back\'s number on the stickers is a placeholder.')}
    <ul class="sticker-list">
      ${Object.entries(STICKERS).map(([k, s]) => `<li class="sticker sticker-${k.toLowerCase()}">
        <p class="sticker-letter" aria-hidden="true">${k}</p>
        <div><h2 class="h3">${s.title}</h2><p class="secondary small">${s.who}. ${s.how}</p>
        <button type="button" class="btn btn-secondary" data-sticker="${k}">Try sticker ${k}</button></div></li>`).join('')}
    </ul>
    <div class="footer-links"><a href="#/">Back to the start screen</a></div>
  `, 'The sticker text path');
  main.querySelectorAll('[data-sticker]').forEach((b) => b.addEventListener('click', () => busy(b, 'Starting…', async () => {
    try {
      const { status, data } = await api('/api/sms', { method: 'POST', body: { sticker: b.dataset.sticker, timeZone: timeZone() } });
      if (status !== 201) throw new Error('server');
      local.setSmsKey(data.key);
      location.hash = b.dataset.sticker === 'B' ? '#/sticker/web' : '#/sticker/chat';
    } catch (err) { showError(main.querySelector('.footer-links'), err); }
  })));
}

async function loadSession() {
  const key = local.smsKey();
  if (!key) return null;
  try {
    const { status, data } = await api('/api/sms', { session: key });
    if (status === 404) { local.setSmsKey(null); return null; }
    return data.session;
  } catch { return { offline: true }; }
}

export async function stickerWebScreen(errors = {}, values = {}) {
  const s = await loadSession();
  if (!s || s.offline) { location.hash = '#/sticker'; return; }
  if (s.state !== 'new') { location.hash = '#/sticker/chat'; return; }
  const m = values.minutes || '30';
  render(`
    <div class="web-plan">
    <p class="small secondary">From the sticker at this stop. No app needed.</p>
    <h1>Leave a trip plan</h1>
    <p class="lede">We text you; nothing to download.</p>
    <form id="web" novalidate>
      ${errorSummary(errors)}
      <fieldset>
        <legend>Home by</legend>
        <div class="chips" role="radiogroup" aria-label="Home by">
          ${['15', '30', '45', '60'].map((n) => `<label class="chip chip-radio"><input type="radio" name="minutes" value="${n}"${m === n ? ' checked' : ''}> In ${n} minutes</label>`).join('')}
        </div>
        ${fieldError('backBy', errors)}
      </fieldset>
      <div class="field">
        <label for="startName">Where are you starting?</label>
        <p class="hint" id="startName-hint">Filled in from the sticker you scanned, so it works with location off. Change it if you're starting somewhere else.</p>
        <input type="text" id="startName" name="startName" maxlength="40" value="${esc(values.startName ?? 'Pearl Street and 28th Street bus stop')}"${describedBy('startName', errors)}${invalid('startName', errors)}>
        ${fieldError('startName', errors)}
      </div>
      <div class="field">
        <label for="phone">Your mobile number</label>
        <p class="hint" id="phone-hint">We text check-ins here, and delete it with your plan. Practice: use any number; nothing is sent.</p>
        <input type="tel" id="phone" name="phone" inputmode="tel" autocomplete="tel-national" value="${esc(values.phone ?? '')}"${describedBy('phone', errors)}${invalid('phone', errors)}>
        ${fieldError('phone', errors)}
      </div>
      <div id="err"></div>
      <button type="submit" class="btn btn-primary btn-block btn-large">Text me to confirm</button>
    </form>
    </div>
  `, 'Leave a trip plan');
  const form = main.querySelector('#web');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const vals = { minutes: form.minutes.value, startName: form.startName.value, phone: form.phone.value };
    busy(form.querySelector('[type=submit]'), 'Sending…', async () => {
      try {
        const { status, data } = await api('/api/sms/web-plan', { method: 'POST', session: local.smsKey(), body: vals });
        if (status === 400) { await stickerWebScreen(data.fields, vals); focusFirstError(data.fields, ['startName', 'phone']); return; }
        if (status !== 200) throw new Error('server');
        location.hash = '#/sticker/chat';
      } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
}

export async function stickerChatScreen() {
  const s = await loadSession();
  if (!s) { location.hash = '#/sticker'; return; }
  if (s.offline) { render(`<h1>Text Due Back</h1>${alertBox('warning', 'No connection', 'Try again when you have signal.')}`, 'Text Due Back'); return; }
  const st = STICKERS[s.sticker];
  const bubbles = s.messages.map((m) => {
    const fromPhone = m.kind === 'reply' && m.party === 'me';
    const contact = m.party === 'contact';
    if (m.kind === 'call') return `<p class="note">${esc(formatTime(m.at, s.now))}: ${esc(m.body)}</p>`;
    return `<div class="bubble ${fromPhone ? 'bubble-out' : 'bubble-in'}${contact ? ' bubble-contact' : ''}">
      <p class="bubble-meta small">${contact ? (m.kind === 'reply' ? 'Your contact to Due Back' : 'Due Back to your contact') : fromPhone ? 'You' : 'Due Back'}, <span class="num">${esc(formatTime(m.at, s.now))}</span></p>
      <p>${esc(m.body)}</p></div>`;
  }).join('');
  const hint = {
    new: 'Text TRIP to start.', place: 'Try a trailhead name, or something vague like "the usual spot".', time: 'Try "430", "6 PM" or "3 hours".',
    clothing: 'What you\'re wearing, or SKIP.', contact: 'A 10-digit number, or NONE.', confirm: 'YES to start, or EDIT.', edit: 'Reply 1, 2, 3 or 4.',
    active: 'Try SAFE, TIME, HELP, then SEND, or STOP.', ended: 'Your plan ended. Text TRIP to start a new one.',
  }[s.state] || '';
  render(`
    <p class="small secondary">Sticker ${esc(s.sticker)}: ${esc(st.title)} · simulation</p>
    <h1>Text Due Back</h1>
    <p class="lede">You're texting from <span class="num">${esc(formatPhone(s.phone))}</span>${s.sticker === 'B' ? '' : ' (a made-up number)'}. Due Back's replies appear here. Nothing is really sent.</p>
    <div class="chat" id="chat" role="log" aria-label="Text conversation" aria-live="polite">${bubbles || '<p class="secondary small">No texts yet.</p>'}</div>
    <form id="send" class="chat-form" novalidate>
      ${s.hasContact ? `<div class="field"><label for="as">Send as</label><select id="as"><option value="me">You</option><option value="contact">Your contact</option></select></div>` : ''}
      <label for="body">Text to Due Back</label>
      <p class="hint" id="body-hint">${esc(hint)}</p>
      <div class="input-row">
        <input type="text" id="body" maxlength="160" autocomplete="off" aria-describedby="body-hint"${s.state === 'new' && s.sticker !== 'B' ? ' value="TRIP"' : ''}>
        <button type="submit" class="btn btn-primary">Send</button>
      </div>
    </form>
    <div id="err"></div>
    ${s.trip ? `<p class="small"><a href="#/responder">See it in the responder console</a></p>` : ''}
    <div class="footer-links"><button type="button" class="link-btn" id="over">Start over with another sticker</button><a href="#/">Back to the start screen</a></div>
  `, 'Text Due Back');
  if (s.trip?.token) local.addTrip({ id: s.trip.id, token: s.trip.token, sms: true });
  const chat = main.querySelector('#chat');
  chat.scrollTop = chat.scrollHeight;
  const form = main.querySelector('#send');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = form.querySelector('#body');
    if (!input.value.trim()) { input.focus(); return; }
    const as = form.querySelector('#as')?.value || 'me';
    busy(form.querySelector('[type=submit]'), null, async () => {
      try {
        const { status } = await api(`/api/sms/${as === 'contact' ? 'contact' : 'text'}`, { method: 'POST', session: local.smsKey(), body: { body: input.value } });
        if (status !== 200) throw new Error('server');
        await stickerChatScreen();
        main.querySelector('#body').focus();
        if (as === 'contact' && main.querySelector('#as')) main.querySelector('#as').value = 'contact';
      } catch (err) { showError(main.querySelector('#err'), err); }
    });
  });
  main.querySelector('#over').addEventListener('click', () => { local.setSmsKey(null); location.hash = '#/sticker'; });
  // Pick up texts the server clock sends (reminders, escalation).
  let count = s.messages.length;
  every(5000, async () => {
    if (document.activeElement?.id === 'body' && document.activeElement.value) return;
    const fresh = await loadSession();
    if (fresh && !fresh.offline && fresh.messages.length !== count) { count = fresh.messages.length; await stickerChatScreen(); }
  });
}

export { getProfile };
