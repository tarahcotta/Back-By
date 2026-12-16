// The sticker text path, simulated: someone with no app texts TRIP to the
// number on a sticker (A at a trailhead, C the discreet teen sticker), or
// fills in the short web page from a bus-stop QR code (B). Due Back asks
// one question at a time, reads the plan back and starts nothing until
// they reply YES. After that it is a normal trip.
//
// Nothing is really sent. The conversation is stored so the page can show
// it, and deleted with the trip.
import { InputError, hash, newId, checkToken, createTrip, receiveReply, loadTrip } from './trips.js';
import { smsTexts } from './messages.js';
import { parseWhen, parsePlace, phoneDigits } from './parse.js';
import { suggestWord } from './profiles.js';
import { validTimeZone } from './time.js';

const MAX_HOURS = 72;
export const STICKERS = ['A', 'B', 'C'];
// The phone a sticker conversation runs on. Fictional (555-01xx).
const SIM_PHONE = '3035550123';

export async function createSession(store, input, now) {
  const sticker = STICKERS.includes(input.sticker) ? input.sticker : 'A';
  const token = newId(24);
  const session = {
    id: newId(), tokenHash: hash(token), createdAt: now, updatedAt: now, sticker,
    phone: SIM_PHONE, state: 'new', draft: { timeZone: validTimeZone(input.timeZone) }, tripId: null, reminded: false,
  };
  await store.transaction((tx) => tx.put('sms_sessions', session));
  return { session, token };
}

export async function loadSession(store, id, token) {
  if (!id) return null;
  const s = await store.transaction((tx) => tx.row('sms_sessions', id));
  return checkToken(s, token) ? s : null;
}

// Sticker B: the web page sends the plan, and Due Back texts the phone to
// confirm. Nothing starts until YES.
export async function webPlan(store, session, input, now) {
  const fields = {};
  const minutes = Number(input.minutes);
  const backBy = [15, 30, 45, 60].includes(minutes) ? now + minutes * 60e3 : Number(input.backBy);
  if (!Number.isFinite(backBy) || backBy <= now) fields.backBy = 'Choose when you will be home.';
  else if (backBy > now + 12 * 3600e3) fields.backBy = 'Choose a time in the next 12 hours.';
  const startName = String(input.startName || '').trim().slice(0, 40);
  if (!startName) fields.startName = 'Add where you are starting, like the bus stop name.';
  const phone = phoneDigits(input.phone);
  if (!phone) fields.phone = 'Enter a 10-digit mobile number, like 303-555-0142.';
  if (Object.keys(fields).length) throw new InputError(fields);
  return update(store, session.id, async (tx, s) => {
    s.phone = phone;
    s.draft = { ...s.draft, kind: 'walk', backBy, startName, startCounty: null };
    s.state = 'confirm';
    s.updatedAt = now;
    await say(tx, s, now, 'text', 'me', smsTexts.webConfirm({ ...s.draft, timeZone: s.draft.timeZone }, now));
  });
}

const say = (tx, s, now, kind, party, body) => tx.addMessage({ sessionId: s.id, at: now, kind, party, body });

function update(store, id, fn) {
  return store.transaction(async (tx) => {
    const s = await tx.row('sms_sessions', id, true);
    if (!s) return null;
    await fn(tx, s);
    await tx.put('sms_sessions', s);
    return s;
  });
}

const KEY = (t) => t.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

function tripFromDraft(d) {
  return { ...d, contacts: d.contactPhone ? [{ name: 'Your contact' }] : [] };
}

// A text from the person's phone to Due Back.
export async function inbound(store, session, body, now) {
  const raw = String(body || '').trim().slice(0, 160);
  if (!raw) throw new InputError({ body: 'Type a text.' });
  // Once a trip is running, its own rules apply (SAFE, TIME, HELP...).
  if (session.tripId) {
    const trip = await loadTrip(store, session.tripId, now);
    if (trip) {
      await update(store, session.id, (tx, row) => { row.updatedAt = now; });
      await receiveReply(store, session.tripId, 'hiker', raw, now);
      return session;
    }
  }
  return update(store, session.id, async (tx, s) => {
    s.updatedAt = now;
    await say(tx, s, now, 'reply', 'me', raw);
    const reply = (msg) => say(tx, s, now, 'text', 'me', msg);
    const k = KEY(raw);
    const d = s.draft;
    const tz = d.timeZone || undefined;
    if (s.tripId) { s.tripId = null; s.state = 'new'; }
    if (k === 'STOP' || k === 'CANCEL' || k === 'QUIT') {
      s.state = 'new'; s.draft = { timeZone: d.timeZone };
      await reply('Due Back: Plan deleted and texts stopped. Reply TRIP to start a new one.');
      return;
    }
    if (k === 'HELP' || k === 'OK2') {
      await reply('Due Back: Call 911 if you are hurt or in danger. Your plan has not started yet, so we have nothing to send.');
      return;
    }
    if (s.state === 'new' || s.state === 'ended') {
      if (k === 'TRIP' || k === 'START' || s.sticker === 'C' || s.state === 'new') {
        s.state = 'place';
        s.draft = { timeZone: d.timeZone, kind: 'trip' };
        await reply(s.sticker === 'C' ? smsTexts.welcomeTeen() : smsTexts.welcome());
        return;
      }
    }
    const next = async (state) => {
      if (d.editing) { d.editing = false; s.state = 'confirm'; await reply(smsTexts.readBack(tripFromDraft(d), now)); return; }
      s.state = state;
      if (state === 'clothing') await reply(smsTexts.time(d, now));
      if (state === 'contact') await reply(smsTexts.contactAsk());
      if (state === 'confirm') await reply(smsTexts.readBack(tripFromDraft(d), now));
    };
    switch (s.state) {
      case 'place': {
        const p = parsePlace(raw);
        if (p.unclear) { await reply(smsTexts.placeUnclear()); return; }
        d.startName = p.name; d.startCounty = p.county;
        if (d.editing) { await next(); return; }
        s.state = 'time';
        await reply(smsTexts.place(p.name));
        return;
      }
      case 'time': {
        const w = parseWhen(raw, now, tz, MAX_HOURS);
        if (w.past) { await reply(smsTexts.timePast()); return; }
        if (!w.at) { await reply(smsTexts.timeUnclear()); return; }
        d.backBy = w.at;
        if (d.editing) { await next(); return; }
        await next('clothing');
        return;
      }
      case 'clothing':
        d.clothing = k === 'SKIP' ? null : raw.slice(0, 60);
        await next('contact');
        return;
      case 'contact': {
        if (k === 'NONE' || k === 'NO' || k === 'SKIP') { d.contactPhone = null; await next('confirm'); return; }
        const phone = phoneDigits(raw);
        if (!phone) { await reply(smsTexts.contactUnclear()); return; }
        d.contactPhone = phone;
        d.contactWord = suggestWord();
        d.contactStatus = 'waiting';
        await reply(smsTexts.contactWaiting({ word: d.contactWord }));
        await next('confirm');
        return;
      }
      case 'confirm':
        if (k === 'EDIT') { s.state = 'edit'; await reply(smsTexts.editAsk()); return; }
        if (k === 'YES' || k === 'Y' || k === 'YEP' || k === 'YEAH') { s.state = 'starting'; return; }
        await reply(smsTexts.notActive());
        return;
      case 'edit': {
        const map = { 1: ['place', 'Due Back: Where are you starting?'], 2: ['time', 'Due Back: When will you be back? Like 4:30 PM, or 3 hours.'], 3: ['clothing', 'Due Back: What are you wearing? Reply SKIP to leave it out.'], 4: ['contact', 'Due Back: Who should we text first? Send their number, or NONE.'] };
        const pick = map[k];
        if (!pick) { await reply(smsTexts.editAsk()); return; }
        d.editing = true;
        s.state = pick[0];
        await reply(pick[1]);
        return;
      }
      default:
        await reply('Due Back: Reply TRIP to leave a plan. In danger, call 911.');
    }
  }).then(async (s) => {
    if (s?.state !== 'starting') return s;
    return startTrip(store, s, now);
  });
}

async function startTrip(store, s, now) {
  const d = s.draft;
  try {
    const { trip, token } = await createTrip(store, {
      kind: d.kind, backBy: d.backBy, startName: d.startName, clothing: d.clothing,
      hikerPhone: s.phone, timeZone: d.timeZone, practice: false,
    }, now, { smsSessionId: s.id });
    if (d.contactPhone) {
      const { change } = await import('./trips.js');
      await change(store, trip.id, (tx, t) => {
        t.contacts = [{ id: null, name: 'Your contact', phone: d.contactPhone, kind: 'adult', status: d.contactStatus, word: d.contactWord, told: false, reply: null }];
      });
    }
    return update(store, s.id, async (tx, row) => {
      row.updatedAt = now;
      row.state = 'active';
      row.tripId = trip.id;
      row.draft = { ...row.draft, tripToken: token };
      await say(tx, row, now, 'text', 'me', smsTexts.started());
    });
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    return update(store, s.id, async (tx, row) => {
      row.state = 'time';
      await say(tx, row, now, 'text', 'me', smsTexts.timePast());
    });
  }
}

// A text from the contact the person named by text. The pairing word says
// yes; during a trip anything else is added to the plan.
export async function contactInbound(store, session, body, now) {
  const raw = String(body || '').trim().slice(0, 160);
  if (!raw) throw new InputError({ body: 'Type a text.' });
  const k = KEY(raw);
  const d = session.draft;
  if (session.tripId) {
    const { change, record } = await import('./trips.js');
    const trip = await loadTrip(store, session.tripId, now);
    if (!trip || !trip.contacts[0]) return session;
    const c = trip.contacts[0];
    if (c.status === 'waiting' && k === c.word) {
      await change(store, trip.id, async (tx, t) => {
        t.contacts[0].status = 'yes';
        await record(tx, t, now, 'reply', 'contact', raw, { to: c.name, index: 0 });
        await record(tx, t, now, 'text', 'contact', "Due Back: Thanks. You're now their check-in person for this trip. We only text you if they are late back.", { to: c.name, index: 0 });
      });
      return session;
    }
    if (c.status === 'waiting') {
      await change(store, trip.id, async (tx, t) => {
        await record(tx, t, now, 'reply', 'contact', raw, { to: c.name, index: 0 });
        await record(tx, t, now, 'text', 'contact', "Due Back: We don't recognize that word. Ask your friend to check it.", { to: c.name, index: 0 });
      });
      return session;
    }
    await receiveReply(store, trip.id, 'contact', raw, now, { contactIndex: 0 });
    return session;
  }
  return update(store, session.id, async (tx, s) => {
    await say(tx, s, now, 'reply', 'contact', raw);
    if (d.contactPhone && d.contactStatus === 'waiting' && k === d.contactWord) {
      s.draft = { ...d, contactStatus: 'yes' };
      await say(tx, s, now, 'text', 'contact', "Due Back: Thanks. You're now their check-in person for this trip. We only text you if they are late back.");
    } else {
      await say(tx, s, now, 'text', 'contact', "Due Back: We don't recognize that word. Ask your friend to check it.");
    }
  });
}

// The whole conversation, oldest first: the session's own texts plus the
// trip's texts once it started.
export async function sessionView(store, s, now) {
  const msgs = await store.transaction((tx) => tx.messages('session', s.id));
  let trip = null;
  let events = [];
  if (s.tripId) {
    trip = await loadTrip(store, s.tripId, now);
    if (trip) events = await store.events(trip.id);
  }
  const fromTrip = events
    .filter((e) => (e.kind === 'text' || e.kind === 'reply' || e.kind === 'call'))
    .map((e) => ({ at: e.at, kind: e.kind, party: e.party === 'hiker' ? 'me' : 'contact', body: e.body, id: `e${e.id}` }));
  const all = [...msgs.map((m) => ({ ...m, id: `m${m.id}` })), ...fromTrip].sort((a, b) => a.at - b.at);
  return {
    sticker: s.sticker,
    state: trip ? 'active' : (s.tripId ? 'ended' : s.state),
    phone: s.phone,
    hasContact: !!(trip ? trip.contacts.length : s.draft.contactPhone),
    trip: trip ? { id: trip.id, token: s.draft.tripToken, status: trip.status, backBy: trip.backBy, stage: trip.stage } : null,
    messages: all,
    now,
  };
}

// The cron's extra job: one reminder for a plan left waiting for YES.
export async function remindSessions(store, now) {
  for (const s of await store.staleSessions(now)) {
    await update(store, s.id, async (tx, row) => {
      // Two clocks can pick the same session; the row is locked here, so
      // the second one sees reminded and stops.
      if (row.reminded) return;
      row.reminded = true;
      await say(tx, row, now, 'text', 'me', smsTexts.notActive());
    });
  }
}
