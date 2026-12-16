// The trip lifecycle and the server-side clock.
//
// Everything that sends a message goes through record(), which only writes
// to the trip's simulated message log. Nothing here sends a real text, makes
// a real call or contacts search and rescue or 911.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { STAGES, UNDO_MINUTES, KEEP_UNCHECKED_DAYS, MINUTE, stageDueAt } from '../public/shared/stages.js';

const KEEP_UNCHECKED = KEEP_UNCHECKED_DAYS * 24 * 60 * MINUTE;

// The words next to the hiker's checkbox, kept with each trip as a record of
// what they agreed to. public/app.js shows the same words.
export const HIKER_CONSENT = 'Text and call me about this trip.';
import { texts, nameOf, formatPhone, MAX_NAME, MAX_START } from './messages.js';
import { findTrailhead } from './trailheads.js';
import { formatTime, validTimeZone } from './time.js';

const MAX_TRIP_HOURS = 72;

export class InputError extends Error {
  constructor(fields) { super('Invalid input'); this.fields = fields; }
}

const hash = (token) => createHash('sha256').update(token).digest('hex');

export function checkToken(trip, token) {
  if (!trip || typeof token !== 'string' || !token) return false;
  const a = Buffer.from(hash(token), 'hex');
  const b = Buffer.from(trip.tokenHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function phoneDigits(value) {
  const d = String(value || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 11 && d.startsWith('1')) return d.slice(1);
  return d.length === 10 ? d : false;
}

// Validates a trip plan. Only the back-by time is required.
export function validatePlan(input, now) {
  const fields = {};
  const backBy = Number(input.backBy);
  if (!input.backBy || !Number.isFinite(backBy)) {
    fields.backBy = 'Choose when you will be back.';
  } else if (backBy <= now) {
    fields.backBy = 'That time has already passed. Choose a later time.';
  } else if (backBy > now + MAX_TRIP_HOURS * 3600 * 1000) {
    fields.backBy = `Choose a time within the next ${MAX_TRIP_HOURS} hours.`;
  }
  const hikerPhone = phoneDigits(input.hikerPhone);
  if (hikerPhone === false) fields.hikerPhone = 'Enter a 10-digit phone number, like 303-555-0142.';
  const contactPhone = phoneDigits(input.contactPhone);
  if (contactPhone === false) fields.contactPhone = 'Enter a 10-digit phone number, like 303-555-0142.';
  const contactName = String(input.contactName || '').trim().slice(0, MAX_NAME);
  if (contactName && !contactPhone && !fields.contactPhone) {
    fields.contactPhone = `Add a phone number for ${contactName}, or remove their name.`;
  }
  if (contactPhone && !contactName) fields.contactName = 'Add your contact\'s first name so the text makes sense to them.';
  // The hiker's own opt-in: a number alone is not consent to be texted.
  if (hikerPhone && input.hikerTexts !== true && !fields.hikerPhone) {
    fields.hikerTexts = 'To get texts and calls about this trip, check the box. Or leave your number blank.';
  }
  if (contactPhone && hikerPhone && contactPhone === hikerPhone) {
    fields.contactPhone = 'Your contact needs a different number from yours.';
  }
  if (Object.keys(fields).length) throw new InputError(fields);

  const startName = String(input.startName || '').trim().slice(0, MAX_START) || null;
  const trailhead = startName ? findTrailhead(startName) : null;
  return {
    backBy,
    practice: !!input.practice,
    timeZone: validTimeZone(input.timeZone),
    startName,
    startCounty: trailhead ? trailhead.county : null,
    hikerName: String(input.hikerName || '').trim().slice(0, MAX_NAME) || null,
    hikerPhone: hikerPhone || null,
    contactName: contactName || null,
    contactPhone: contactPhone || null,
  };
}

// Every store call below is async. Functions that change a trip take the
// trip's id, lock it inside a transaction and work on the locked copy, so
// the cron and the phone can't both act on one trip at once.

const record = (tx, trip, now, kind, party, body, data) =>
  tx.addEvent(trip.id, { at: now, kind, party, body, data });

export async function createTrip(store, input, now) {
  const plan = validatePlan(input, now);
  const token = randomBytes(24).toString('base64url');
  const trip = {
    id: randomBytes(12).toString('base64url'),
    tokenHash: hash(token),
    createdAt: now,
    status: 'active',
    stage: 0,
    safeAt: null,
    deleteAt: null,
    contactReply: null,
    contactTold: false,
    ...plan,
  };
  await store.transaction(async (tx) => {
    await tx.insert(trip);
    await record(tx, trip, now, 'note', 'system', 'Trip started.');
    if (trip.hikerPhone) await record(tx, trip, now, 'note', 'system', `Hiker agreed to texts and calls about this trip: "${HIKER_CONSENT}"`);
    if (trip.hikerPhone) await record(tx, trip, now, 'text', 'hiker', texts.tripSaved(trip, now));
  });
  return { trip, token };
}

async function responderPacket(tx, trip, now) {
  const tried = (await tx.events(trip.id))
    .filter((e) => e.kind === 'text' || e.kind === 'call')
    .map((e) => `${formatTime(e.at, now, trip.timeZone)}: ${e.kind === 'call' ? 'Called' : 'Texted'} ${e.party === 'hiker' ? 'the hiker' : 'the contact'}`);
  return {
    name: trip.hikerName || 'Not given',
    phone: trip.hikerPhone ? formatPhone(trip.hikerPhone) : 'Not given',
    startName: trip.startName,
    county: trip.startCounty,
    backBy: trip.backBy,
    contact: trip.contactName ? `${trip.contactName}, ${formatPhone(trip.contactPhone)}` : 'None',
    contactReply: trip.contactReply,
    tried,
    nextStep: trip.startCounty
      ? `Call the hiker, then check ${trip.startName} for their car. Route to ${trip.startCounty} County search and rescue through the sheriff.`
      : `Call the hiker, then check ${trip.startName} for their car. Confirm which county the starting point is in.`,
  };
}

async function runStage(tx, trip, stage, now) {
  switch (stage.key) {
    case 'overdue':
      await record(tx, trip, now, 'note', 'system', 'Back-by time passed. Grace period started. Nothing sent.');
      break;
    case 'nudge':
      await record(tx, trip, now, 'note', 'system', 'Reminder shown in the app.');
      if (trip.hikerPhone) await record(tx, trip, now, 'text', 'hiker', texts.nudge(trip, now));
      break;
    case 'contact':
      if (trip.contactPhone) {
        await record(tx, trip, now, 'text', 'contact', texts.contactAlert(trip, now));
        trip.contactTold = true;
      } else {
        await record(tx, trip, now, 'note', 'system', 'No contact to text. Step skipped.');
      }
      break;
    case 'call':
      if (trip.hikerPhone) {
        await record(tx, trip, now, 'call', 'hiker', `Automated call to ${formatPhone(trip.hikerPhone)}. Simulated, so no answer.`);
      } else {
        await record(tx, trip, now, 'note', 'system', 'No phone number to call. Step skipped.');
      }
      break;
    case 'responders':
      if (trip.startName) {
        await record(tx, trip, now, 'responder', 'responder',
          'Trip plan handed to responders. Simulated: nobody at search and rescue or 911 was contacted.',
          await responderPacket(tx, trip, now));
        if (trip.contactPhone) await record(tx, trip, now, 'text', 'contact', texts.contactResponders(trip));
      } else {
        await record(tx, trip, now, 'note', 'system', 'No starting point, so search and rescue was not alerted.');
        if (trip.contactPhone) await record(tx, trip, now, 'text', 'contact', texts.contactNoResponders(trip));
      }
      break;
  }
  trip.stage = stage.n;
}

// Runs every step that is due for one trip. Each step runs once, because
// trip.stage records how far it got and the row is locked while it runs.
export async function advanceTrip(store, id, now) {
  return store.transaction(async (tx) => {
    const trip = await tx.lock(id);
    if (!trip || trip.status !== 'active') return trip;
    const due = STAGES.filter((s) => s.n > trip.stage && stageDueAt(trip, s) <= now);
    if (!due.length) return trip;
    for (const stage of due) await runStage(tx, trip, stage, now);
    await tx.save(trip);
    return trip;
  });
}

// The server-side clock. On Vercel a cron calls this once a minute; every
// API request calls it for its own trip too, so an open app stays current
// between cron runs.
export async function tick(store, now) {
  await store.deleteExpired(now, now - KEEP_UNCHECKED);
  for (const id of await store.dueTripIds(now)) await advanceTrip(store, id, now);
}

// Loads a trip for a request: deletes it if its undo window closed, and
// runs any steps that are due.
export async function loadTrip(store, id, now) {
  const trip = await store.get(id);
  if (!trip) return null;
  const expired = trip.status === 'safe'
    ? trip.deleteAt <= now
    : trip.backBy <= now - KEEP_UNCHECKED;
  if (expired) {
    await store.deleteExpired(now, now - KEEP_UNCHECKED);
    return null;
  }
  if (trip.status === 'active' && trip.backBy <= now) return advanceTrip(store, id, now);
  return trip;
}

// Runs fn on the locked trip and saves it. fn returns false when the
// action doesn't apply (for example, reopening after the window closed).
function change(store, id, fn) {
  return store.transaction(async (tx) => {
    const trip = await tx.lock(id);
    if (!trip) return null;
    const ok = await fn(tx, trip);
    if (ok === false) return null;
    await tx.save(trip);
    return trip;
  });
}

async function applySafe(tx, trip, now) {
  if (trip.status !== 'active') return false;
  trip.status = 'safe';
  trip.safeAt = now;
  trip.deleteAt = now + UNDO_MINUTES * MINUTE;
  await record(tx, trip, now, 'note', 'system', 'Checked in safe. All alerts stopped.');
  if (trip.contactTold) await record(tx, trip, now, 'text', 'contact', texts.contactSafe(trip, now));
  if (trip.stage >= 5 && trip.startName) {
    await record(tx, trip, now, 'responder', 'responder', `Stand down: ${nameOf(trip)} checked in safe. Simulated.`, null);
  }
  if (trip.hikerPhone) await record(tx, trip, now, 'text', 'hiker', texts.hikerSafe());
  return true;
}

// Undo for a mistaken "I'm safe". Sends nothing to anyone.
async function applyReopen(tx, trip, now) {
  if (trip.status !== 'safe' || now >= trip.deleteAt) return false;
  trip.status = 'active';
  trip.safeAt = null;
  trip.deleteAt = null;
  await record(tx, trip, now, 'note', 'system', 'Trip reopened. Nobody was alerted.');
  return true;
}

export const markSafe = (store, id, now) => change(store, id, (tx, t) => applySafe(tx, t, now));
export const reopen = (store, id, now) => change(store, id, (tx, t) => applyReopen(tx, t, now));

export const ADD_TIME_CHOICES = [30, 60, 120];

export function addTime(store, id, minutes, now) {
  if (!ADD_TIME_CHOICES.includes(minutes)) throw new InputError({ minutes: 'Choose 30 minutes, 1 hour or 2 hours.' });
  return change(store, id, async (tx, trip) => {
    if (trip.status !== 'active') return false;
    trip.backBy = Math.max(trip.backBy, now) + minutes * MINUTE;
    trip.stage = 0;
    await record(tx, trip, now, 'note', 'system', `Added time. New back-by time ${formatTime(trip.backBy, now, trip.timeZone)}.`);
    if (trip.contactTold) await record(tx, trip, now, 'text', 'contact', texts.contactMoreTime(trip, now));
    return true;
  });
}

// A simulated text reply, typed on the "Simulated texts" screen.
// Hiker: SAFE ends the trip, REOPEN undoes it. Contact: any reply is added
// to the trip plan for responders; it never pauses escalation.
export function receiveReply(store, id, from, body, now) {
  const text = String(body || '').trim().slice(0, 160);
  if (!text) throw new InputError({ body: 'Type a reply.' });
  return change(store, id, async (tx, trip) => {
    await record(tx, trip, now, 'reply', from, text);
    const word = text.toUpperCase();
    if (from === 'hiker') {
      if (word === 'SAFE') await applySafe(tx, trip, now);
      else if (word === 'REOPEN') await applyReopen(tx, trip, now);
      return true;
    }
    trip.contactReply = text;
    await record(tx, trip, now, 'text', 'contact', texts.contactThanks());
    return true;
  });
}

// What the app sees. Never includes the token hash.
export async function publicTrip(store, trip, now) {
  const { tokenHash, ...rest } = trip;
  return {
    ...rest,
    now,
    stages: STAGES.map((s) => ({
      n: s.n, key: s.key, title: s.title, detail: s.detail,
      dueAt: stageDueAt(trip, s), done: trip.stage >= s.n,
    })),
    events: await store.events(trip.id),
  };
}
