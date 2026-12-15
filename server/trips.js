// The trip lifecycle and the server-side clock.
//
// Everything that sends a message goes through record(), which only writes
// to the trip's simulated message log. Nothing here sends a real text, makes
// a real call or contacts search and rescue or 911.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { STAGES, UNDO_MINUTES, MINUTE, stageDueAt } from '../public/shared/stages.js';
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

function record(store, trip, now, kind, party, body, data) {
  store.addEvent(trip.id, { at: now, kind, party, body, data });
}

export function createTrip(store, input, now) {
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
  store.transaction(() => {
    store.insert(trip);
    record(store, trip, now, 'note', 'system', 'Trip started.');
    if (trip.hikerPhone) record(store, trip, now, 'text', 'hiker', texts.tripSaved(trip, now));
  });
  return { trip, token };
}

function responderPacket(trip, store, now) {
  const tried = store.events(trip.id)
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

function runStage(store, trip, stage, now) {
  switch (stage.key) {
    case 'overdue':
      record(store, trip, now, 'note', 'system', 'Back-by time passed. Grace period started. Nothing sent.');
      break;
    case 'nudge':
      record(store, trip, now, 'note', 'system', 'Reminder shown in the app.');
      if (trip.hikerPhone) record(store, trip, now, 'text', 'hiker', texts.nudge(trip, now));
      break;
    case 'contact':
      if (trip.contactPhone) {
        record(store, trip, now, 'text', 'contact', texts.contactAlert(trip, now));
        trip.contactTold = true;
      } else {
        record(store, trip, now, 'note', 'system', 'No contact to text. Step skipped.');
      }
      break;
    case 'call':
      if (trip.hikerPhone) {
        record(store, trip, now, 'call', 'hiker', `Automated call to ${formatPhone(trip.hikerPhone)}. Simulated, so no answer.`);
      } else {
        record(store, trip, now, 'note', 'system', 'No phone number to call. Step skipped.');
      }
      break;
    case 'responders':
      if (trip.startName) {
        record(store, trip, now, 'responder', 'responder',
          'Trip plan handed to responders. Simulated: nobody at search and rescue or 911 was contacted.',
          responderPacket(trip, store, now));
        if (trip.contactPhone) record(store, trip, now, 'text', 'contact', texts.contactResponders(trip));
      } else {
        record(store, trip, now, 'note', 'system', 'No starting point, so search and rescue was not alerted.');
        if (trip.contactPhone) record(store, trip, now, 'text', 'contact', texts.contactNoResponders(trip));
      }
      break;
  }
  trip.stage = stage.n;
}

// The server-side clock. Runs every due step for every active trip, then
// deletes trips whose undo window has closed. Safe to call as often as you
// like: each step runs once, because trip.stage records how far it got.
export function tick(store, now) {
  for (const trip of store.active()) {
    const due = STAGES.filter((s) => s.n > trip.stage && stageDueAt(trip, s) <= now);
    if (!due.length) continue;
    store.transaction(() => {
      for (const stage of due) runStage(store, trip, stage, now);
      store.save(trip);
    });
  }
  for (const id of store.expired(now)) store.remove(id);
}

export function markSafe(store, trip, now) {
  if (trip.status !== 'active') return trip;
  store.transaction(() => {
    trip.status = 'safe';
    trip.safeAt = now;
    trip.deleteAt = now + UNDO_MINUTES * MINUTE;
    record(store, trip, now, 'note', 'system', 'Checked in safe. All alerts stopped.');
    if (trip.contactTold) record(store, trip, now, 'text', 'contact', texts.contactSafe(trip, now));
    if (trip.stage >= 5 && trip.startName) {
      record(store, trip, now, 'responder', 'responder',
        `Stand down: ${nameOf(trip)} checked in safe. Simulated.`, null);
    }
    if (trip.hikerPhone) record(store, trip, now, 'text', 'hiker', texts.hikerSafe());
    store.save(trip);
  });
  return trip;
}

// Undo for a mistaken "I'm safe". Sends nothing to anyone.
export function reopen(store, trip, now) {
  if (trip.status !== 'safe' || now >= trip.deleteAt) return null;
  store.transaction(() => {
    trip.status = 'active';
    trip.safeAt = null;
    trip.deleteAt = null;
    record(store, trip, now, 'note', 'system', 'Trip reopened. Nobody was alerted.');
    store.save(trip);
  });
  return trip;
}

export const ADD_TIME_CHOICES = [30, 60, 120];

export function addTime(store, trip, minutes, now) {
  if (trip.status !== 'active') return null;
  if (!ADD_TIME_CHOICES.includes(minutes)) throw new InputError({ minutes: 'Choose 30 minutes, 1 hour or 2 hours.' });
  store.transaction(() => {
    trip.backBy = Math.max(trip.backBy, now) + minutes * MINUTE;
    trip.stage = 0;
    record(store, trip, now, 'note', 'system', `Added time. New back-by time ${formatTime(trip.backBy, now, trip.timeZone)}.`);
    if (trip.contactTold) record(store, trip, now, 'text', 'contact', texts.contactMoreTime(trip, now));
    store.save(trip);
  });
  return trip;
}

// A simulated text reply, typed on the "Simulated texts" screen.
// Hiker: SAFE ends the trip, REOPEN undoes it. Contact: any reply is added
// to the trip plan for responders; it never pauses escalation.
export function receiveReply(store, trip, from, body, now) {
  const text = String(body || '').trim().slice(0, 160);
  if (!text) throw new InputError({ body: 'Type a reply.' });
  record(store, trip, now, 'reply', from, text);
  const word = text.toUpperCase();
  if (from === 'hiker') {
    if (word === 'SAFE') return markSafe(store, trip, now);
    if (word === 'REOPEN') return reopen(store, trip, now) || trip;
    return trip;
  }
  trip.contactReply = text;
  store.save(trip);
  record(store, trip, now, 'text', 'contact', texts.contactThanks());
  return trip;
}

// What the app sees. Never includes the token hash.
export function publicTrip(store, trip, now) {
  const { tokenHash, ...rest } = trip;
  return {
    ...rest,
    now,
    stages: STAGES.map((s) => ({
      n: s.n, key: s.key, title: s.title, detail: s.detail,
      dueAt: stageDueAt(trip, s), done: trip.stage >= s.n,
    })),
    events: store.events(trip.id),
  };
}
