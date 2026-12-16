// The trip lifecycle and the server-side clock.
//
// Everything that sends a message goes through record(), which only writes
// to the trip's simulated message log. Nothing here sends a real text, makes
// a real call or contacts search and rescue or 911.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import {
  STAGES, UNDO_MINUTES, MINUTE, GRACE_CHOICES, stageDueAt, isLateSync,
} from '../public/shared/stages.js';
import {
  hikerTexts, contactTexts, nameOf, formatPhone, cut, MAX_NAME, MAX_START, MAX_DETAIL,
} from './messages.js';
import { findTrailhead } from './trailheads.js';
import {
  readStart, hasStart, hasCoords, formatCoords, mapLink,
} from '../public/shared/coords.js';
import { formatTime, validTimeZone } from './time.js';
import { phoneDigits, parseWhen } from './parse.js';

const MAX_TRIP_HOURS = 72;
const MAX_AHEAD_DAYS = 7;
const MAX_OFFLINE_HOURS = 72;
const MAX_GROUP = 30;
// After a hand-off, a trip ended with "I'm safe" waits for the county to
// close the case. If nobody does, it is deleted after a day.
const CASE_KEEP_HOURS = 24;

export class InputError extends Error {
  constructor(fields) { super('Invalid input'); this.fields = fields; }
}

export const hash = (token) => createHash('sha256').update(token).digest('hex');
export const newId = (bytes = 12) => randomBytes(bytes).toString('base64url');

export function checkToken(row, token) {
  if (!row || typeof token !== 'string' || !token) return false;
  const a = Buffer.from(hash(token), 'hex');
  const b = Buffer.from(row.tokenHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

const text = (v, n) => cut(v, n) || null;

// Validates a trip plan. Only the back-by time is required.
// `profile` (optional) supplies the person's name, number, contacts and
// settings. `contacts` are the profile's contact rows.
export function validatePlan(input, now, { profile = null, contacts = [] } = {}) {
  const fields = {};
  const kind = input.kind === 'walk' ? 'walk' : 'trip';
  const backBy = Number(input.backBy);
  const startsAt = input.startsAt ? Number(input.startsAt) : null;
  // A plan made with no signal carries the time Start trip was tapped.
  const offlineAt = input.offlineAt ? Number(input.offlineAt) : null;
  const from = startsAt || offlineAt || now;

  if (startsAt !== null && (!Number.isFinite(startsAt) || startsAt <= now || startsAt > now + MAX_AHEAD_DAYS * 24 * 3600e3)) {
    fields.startsAt = `Choose a start time in the next ${MAX_AHEAD_DAYS} days.`;
  }
  if (offlineAt !== null && (!Number.isFinite(offlineAt) || offlineAt > now + MINUTE || offlineAt < now - MAX_OFFLINE_HOURS * 3600e3)) {
    fields.offlineAt = 'This plan waited too long for signal. Make a new one.';
  }
  if (!input.backBy || !Number.isFinite(backBy)) {
    fields.backBy = 'Choose when you will be back.';
  } else if (backBy <= from) {
    fields.backBy = startsAt ? 'Your back-by time needs to be after you leave.' : 'That time has already passed. Choose a later time.';
  } else if (backBy > from + MAX_TRIP_HOURS * 3600e3) {
    fields.backBy = `Choose a time within ${MAX_TRIP_HOURS} hours of leaving.`;
  }

  const hikerPhone = phoneDigits(input.hikerPhone ?? profile?.phone);
  if (hikerPhone === false) fields.hikerPhone = 'Enter a 10-digit phone number, like 303-555-0142.';

  // Contacts: from the profile by id, or (older API clients and tests) one
  // typed-in contact.
  const list = [];
  const ids = Array.isArray(input.contactIds) ? input.contactIds.slice(0, 5) : [];
  for (const id of ids) {
    const c = contacts.find((x) => x.id === id);
    if (!c) { fields.contactIds = 'One of your contacts was removed. Pick again.'; break; }
    list.push({ id: c.id, name: c.name, kind: c.kind, nickname: c.nickname, word: c.word, told: false, reply: null });
  }
  const contactPhone = phoneDigits(input.contactPhone);
  if (contactPhone === false) fields.contactPhone = 'Enter a 10-digit phone number, like 303-555-0142.';
  const contactName = cut(input.contactName, MAX_NAME);
  if (contactName && !contactPhone && !fields.contactPhone) {
    fields.contactPhone = `Add a phone number for ${contactName}, or remove their name.`;
  }
  if (contactPhone && !contactName) fields.contactName = 'Add your contact\'s first name so the text makes sense to them.';
  if (contactPhone && hikerPhone && contactPhone === hikerPhone) {
    fields.contactPhone = 'Your contact needs a different number from yours.';
  }
  if (contactPhone && contactName) {
    list.push({ id: null, name: contactName, phone: contactPhone, kind: 'adult', status: 'yes', told: false, reply: null });
  }

  let groupSize = input.groupSize ? Math.round(Number(input.groupSize)) : 1;
  if (!Number.isFinite(groupSize) || groupSize < 1 || groupSize > MAX_GROUP) {
    fields.groupSize = `Enter a number from 1 to ${MAX_GROUP}.`;
    groupSize = 1;
  }
  const grace = Number(input.graceMinutes ?? profile?.graceMinutes);
  // Optional coordinates, from the phone's location or typed in.
  const coords = readStart(input.startLat, input.startLon);
  if (coords.errors) Object.assign(fields, coords.errors);
  if (Object.keys(fields).length) throw new InputError(fields);

  const startName = text(input.startName, MAX_START);
  const trailhead = startName ? findTrailhead(startName) : null;
  return {
    kind,
    backBy,
    originalBackBy: backBy,
    startsAt,
    practice: !!input.practice,
    discreet: !!input.discreet,
    under18: !!profile?.under18,
    timeZone: validTimeZone(input.timeZone),
    graceMinutes: GRACE_CHOICES.includes(grace) ? grace : null,
    startName,
    startCounty: trailhead ? trailhead.county : null,
    startLat: coords.none ? null : coords.lat,
    startLon: coords.none ? null : coords.lon,
    hikerName: text(input.hikerName ?? profile?.name, MAX_NAME),
    hikerPhone: hikerPhone || null,
    contacts: list,
    route: text(input.route, MAX_DETAIL),
    car: text(input.car, MAX_DETAIL),
    clothing: text(input.clothing, MAX_DETAIL),
    groupSize,
    groupNames: groupSize > 1 ? text(input.groupNames, 120) : null,
    meetPlan: groupSize > 1 ? text(input.meetPlan, MAX_DETAIL) : null,
  };
}

// Every store call below is async. Functions that change a trip take the
// trip's id, lock it inside a transaction and work on the locked copy, so
// the cron and the phone can't both act on one trip at once.

export const record = (tx, trip, now, kind, party, body, data) =>
  tx.addEvent(trip.id, { at: now, kind, party, body, data });

const toHiker = (tx, trip, now, body) =>
  (trip.hikerPhone ? record(tx, trip, now, 'text', 'hiker', body) : null);

export async function createTrip(store, input, now, { profile = null, contacts = [], smsSessionId = null } = {}) {
  const plan = validatePlan(input, now, { profile, contacts });
  const token = newId(24);
  const trip = {
    id: newId(),
    tokenHash: hash(token),
    createdAt: now,
    status: 'active',
    stage: 0,
    safeAt: null,
    deleteAt: null,
    contactReply: null,
    contactTold: false,
    profileId: profile?.id || null,
    smsSessionId,
    lastSeenAt: now,
    lateSyncAt: null,
    helpAt: null,
    caseStatus: null,
    ...plan,
  };
  delete trip.offlineAt;
  if (input.offlineAt && isLateSync(trip, now)) trip.lateSyncAt = now;
  await store.transaction(async (tx) => {
    await tx.insert(trip);
    if (input.offlineAt) {
      await record(tx, trip, now, 'note', 'system',
        `Plan made with no signal at ${formatTime(Number(input.offlineAt), now, trip.timeZone)}. It reached Due Back now.${trip.lateSyncAt ? ' The original back-by time still counts.' : ''}`);
    }
    await record(tx, trip, now, 'note', 'system', trip.startsAt && trip.startsAt > now
      ? `Trip saved ahead. The clock starts at ${formatTime(trip.startsAt, now, trip.timeZone)}.`
      : trip.kind === 'walk' ? 'Walk-home timer started.' : 'Trip started.');
    if (!smsSessionId) await toHiker(tx, trip, now, hikerTexts.tripSaved(trip, now));
  });
  // A late plan runs its overdue steps right away.
  const saved = trip.backBy <= now ? await advanceTrip(store, trip.id, now) : trip;
  return { trip: saved, token };
}

// The live state of each contact on a trip: profile contacts can say yes,
// say no or stop at any time, so look them up when it matters.
async function contactStates(tx, trip) {
  const out = [];
  for (const c of trip.contacts) {
    if (!c.id) { out.push({ ...c, status: c.status || 'yes' }); continue; }
    const row = await tx.row('contacts', c.id);
    out.push(row
      ? { ...c, name: row.name, phone: row.phone, kind: row.kind, nickname: row.nickname, word: row.word, status: row.status }
      : { ...c, status: 'removed' });
  }
  return out;
}

const firstNames = (s) => String(s || '').split(/[,&]| and /).map((x) => x.trim()).filter(Boolean);

export function likelyResponder(trip) {
  if (trip.kind === 'walk') return 'Community responders where the city has them, or police';
  const county = trip.caseCounty || trip.startCounty;
  return county ? `${county} County search and rescue, through the sheriff` : 'Search and rescue for the county you start in';
}

// What a responder sees. Built fresh each time, so replies that arrive
// after the hand-off still reach them.
export function packetOf(trip, events, now) {
  const tried = events
    .filter((e) => e.kind === 'text' || e.kind === 'call')
    .map((e) => ({
      at: e.at,
      what: `${e.kind === 'call' ? 'Called' : 'Texted'} ${e.party === 'hiker' ? 'the person' : (e.data?.to || 'the contact')}`,
    }));
  const replies = (trip.contacts || []).filter((c) => c.reply).map((c) => ({
    name: c.name, kind: c.kind, reply: c.reply, at: c.replyAt || null,
  }));
  const county = trip.caseCounty || trip.startCounty;
  const coords = hasCoords(trip) ? formatCoords(trip.startLat, trip.startLon) : null;
  const where = trip.startName ? `${trip.startName}${county ? `, ${county} County` : ''}` : coords ? 'No place name given. See the coordinates.' : 'Not given';
  // The place to check first: the name they gave, or the coordinates.
  const spot = trip.startName || (coords ? `the coordinates ${coords}` : '');
  const countyNote = county ? `${county} County search and rescue leads, through the sheriff.` : `Confirm which county the ${trip.startName ? 'starting point' : 'coordinates'} ${trip.startName ? 'is' : 'are'} in.`;
  let nextStep;
  if (trip.helpAt) nextStep = `They asked for help quietly. Call or text ${trip.hikerPhone ? formatPhone(trip.hikerPhone) : 'them'} only if it is safe to; a text is less likely to be noticed.${spot ? ` Check ${spot} first.` : ''}`;
  else if (trip.kind === 'walk') nextStep = `Send a community responder or police to check the route home from ${spot || 'where they started'}.`;
  else if (spot) nextStep = `Call them, then check ${spot} for their car${trip.car ? ` (${trip.car})` : ''}. ${countyNote}`;
  else nextStep = 'No starting point was given. Call them and their contacts before anything else.';
  return {
    kind: trip.kind,
    name: trip.hikerName || 'Not given',
    phone: trip.hikerPhone ? formatPhone(trip.hikerPhone) : 'Not given',
    under18: trip.under18,
    startName: trip.startName,
    where,
    coordinates: coords,
    mapLink: coords ? mapLink(trip.startLat, trip.startLon) : null,
    county,
    backBy: trip.backBy,
    originalBackBy: trip.originalBackBy,
    route: trip.route || 'Not shared',
    car: trip.car || 'Not shared',
    clothing: trip.clothing || 'Not shared',
    group: trip.groupSize > 1
      ? `${trip.groupSize} people${trip.groupNames ? `: ${trip.groupNames}` : ''}. ${trip.hikerName || 'One person'} checks in for everyone.${trip.meetPlan ? ` If they split up: ${trip.meetPlan}.` : ''}`
      : 'Alone',
    contacts: (trip.contacts || []).map((c) => `${c.name}${c.kind === 'friend' ? ' (friend, replies 1 or 2 only)' : ''}`),
    replies,
    silentHelp: trip.helpAt ? { at: trip.helpAt, via: trip.helpVia } : null,
    tried,
    nextStep,
    likely: likelyResponder(trip),
    lateSync: !!trip.lateSyncAt,
  };
}

async function runStage(tx, trip, stage, now) {
  switch (stage.key) {
    case 'overdue':
      await record(tx, trip, now, 'note', 'system', trip.kind === 'walk'
        ? 'Timer ended. Grace period started. Nothing sent.'
        : 'Back-by time passed. Grace period started. Nothing sent.');
      break;
    case 'nudge': {
      await record(tx, trip, now, 'note', 'system', 'Reminder shown in the app.');
      const neverSeen = trip.startsAt && (!trip.lastSeenAt || trip.lastSeenAt < trip.startsAt);
      await toHiker(tx, trip, now, neverSeen && !trip.discreet ? hikerTexts.didYouGo(trip, now) : hikerTexts.nudge(trip, now));
      break;
    }
    case 'contact': {
      const states = await contactStates(tx, trip);
      if (!states.length) await record(tx, trip, now, 'note', 'system', 'No contact to text. Step skipped.');
      for (const [i, c] of states.entries()) {
        if (c.status !== 'yes') {
          const why = { waiting: "hasn't said yes yet", no: 'said no', stopped: 'replied STOP', removed: 'was removed from your list' }[c.status] || "hasn't said yes";
          await record(tx, trip, now, 'note', 'system', `${c.name} ${why}, so we didn't text them.`);
          continue;
        }
        const body = c.kind === 'friend' ? contactTexts.friendAlert(trip, now, c) : contactTexts.alert(trip, now);
        await record(tx, trip, now, 'text', 'contact', body, { to: c.name, index: i });
        trip.contacts[i].told = true;
        trip.contactTold = true;
      }
      break;
    }
    case 'call':
      if (trip.hikerPhone) {
        await record(tx, trip, now, 'call', 'hiker', `Automated call to ${formatPhone(trip.hikerPhone)}. Simulated, so no answer.`);
      } else {
        await record(tx, trip, now, 'note', 'system', 'No phone number to call. Step skipped.');
      }
      break;
    case 'responders': {
      const told = trip.contacts.map((c, i) => [c, i]).filter(([c]) => c.told);
      if (hasStart(trip)) {
        await handOff(tx, trip, now, 'Trip plan handed to responders. Simulated: nobody at search and rescue or 911 was contacted.');
        for (const [c, i] of told) await record(tx, trip, now, 'text', 'contact', contactTexts.responders(trip), { to: c.name, index: i });
      } else {
        await record(tx, trip, now, 'note', 'system', 'No starting point, so search and rescue was not alerted.');
        for (const [c, i] of told) await record(tx, trip, now, 'text', 'contact', contactTexts.noResponders(trip), { to: c.name, index: i });
      }
      break;
    }
  }
  trip.stage = Math.max(trip.stage, stage.n);
}

async function handOff(tx, trip, now, note) {
  trip.caseStatus = 'open';
  await record(tx, trip, now, 'responder', 'responder', note, packetOf(trip, await tx.events(trip.id), now));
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
export async function tick(store, now, extra = async () => {}) {
  for (const id of await store.dueTripIds(now)) await advanceTrip(store, id, now);
  await extra(store, now);
  await store.deleteExpired(now);
}

// Loads a trip for a request: deletes it if its undo window closed, notes
// that the phone was seen, and runs any steps that are due.
export async function loadTrip(store, id, now, { seen = false } = {}) {
  const trip = await store.get(id);
  if (!trip) return null;
  if (trip.status === 'safe' && trip.deleteAt <= now) {
    await store.deleteExpired(now);
    return null;
  }
  if (seen && trip.status === 'active' && trip.startsAt && now >= trip.startsAt && (trip.lastSeenAt || 0) < trip.startsAt) {
    await change(store, id, (tx, t) => { t.lastSeenAt = now; });
  }
  if (trip.status === 'active' && trip.backBy <= now) return advanceTrip(store, id, now);
  return store.get(id);
}

// Runs fn on the locked trip and saves it. fn returns false when the
// action doesn't apply (for example, reopening after the window closed).
export function change(store, id, fn) {
  return store.transaction(async (tx) => {
    const trip = await tx.lock(id);
    if (!trip) return null;
    const ok = await fn(tx, trip);
    if (ok === false) return null;
    if (ok === 'deleted') return { deleted: true };
    await tx.save(trip);
    return trip;
  });
}

const handedOff = (trip) => trip.caseStatus === 'open' || trip.caseStatus === 'stand_down';

async function tellContacts(tx, trip, now, make) {
  for (const [i, c] of trip.contacts.entries()) {
    if (c.told) await record(tx, trip, now, 'text', 'contact', make(c), { to: c.name, index: i });
  }
}

async function applySafe(tx, trip, now, { quiet = false } = {}) {
  if (trip.status !== 'active') return false;
  trip.status = 'safe';
  trip.safeAt = now;
  trip.deleteAt = now + UNDO_MINUTES * MINUTE;
  trip.awaiting = null;
  await record(tx, trip, now, 'note', 'system', trip.groupSize > 1
    ? 'Checked in: the whole group is safe. All alerts stopped.'
    : 'Checked in safe. All alerts stopped.');
  await tellContacts(tx, trip, now, (c) => contactTexts.safe(trip, now, c));
  if (handedOff(trip)) {
    trip.caseStatus = 'stand_down';
    trip.deleteAt = now + CASE_KEEP_HOURS * 3600e3;
    await record(tx, trip, now, 'responder', 'responder', `Stand down: ${nameOf(trip)} checked in safe. Simulated.`, null);
  }
  if (!quiet) await toHiker(tx, trip, now, hikerTexts.safe(trip));
  return true;
}

// Undo for a mistaken "I'm safe". Sends nothing to anyone.
async function applyReopen(tx, trip, now) {
  if (trip.status !== 'safe' || now >= trip.safeAt + UNDO_MINUTES * MINUTE) return false;
  trip.status = 'active';
  trip.safeAt = null;
  trip.deleteAt = null;
  if (trip.caseStatus === 'stand_down') {
    trip.caseStatus = 'open';
    await record(tx, trip, now, 'responder', 'responder', 'Stand-down withdrawn: the check-in was a mistake. The case is open again. Simulated.', null);
  }
  await record(tx, trip, now, 'note', 'system', 'Trip reopened. Nobody was alerted.');
  return true;
}

export const markSafe = (store, id, now) => change(store, id, (tx, t) => applySafe(tx, t, now));
export const reopen = (store, id, now) => change(store, id, (tx, t) => applyReopen(tx, t, now));

export const ADD_TIME_CHOICES = [10, 15, 30, 60, 120];

async function applyNewBackBy(tx, trip, backBy, now, note) {
  trip.backBy = backBy;
  trip.stage = 0;
  trip.lateSyncAt = null;
  await record(tx, trip, now, 'note', 'system', note);
  await tellContacts(tx, trip, now, (c) => contactTexts.moreTime(trip, now, c));
  for (const c of trip.contacts) c.told = false;
  trip.contactTold = false;
}

export async function addTime(store, id, minutes, now) {
  if (!ADD_TIME_CHOICES.includes(minutes)) throw new InputError({ minutes: 'Choose 10, 15 or 30 minutes, 1 hour or 2 hours.' });
  return change(store, id, async (tx, trip) => {
    if (trip.status !== 'active' || handedOff(trip)) return false;
    const backBy = Math.max(trip.backBy, now) + minutes * MINUTE;
    await applyNewBackBy(tx, trip, backBy, now, `Added time. New back-by time ${formatTime(backBy, now, trip.timeZone)}.`);
    return true;
  });
}

// Edit a running trip: a new back-by time, route, car or clothing.
// Contacts are only told about a new time if they were already texted.
export async function editTrip(store, id, input, now) {
  const fields = {};
  const backBy = input.backBy !== undefined ? Number(input.backBy) : null;
  if (backBy !== null && (!Number.isFinite(backBy) || backBy <= now)) fields.backBy = 'That time has already passed. Choose a later time.';
  if (backBy !== null && backBy > now + MAX_TRIP_HOURS * 3600e3) fields.backBy = `Choose a time within the next ${MAX_TRIP_HOURS} hours.`;
  if (Object.keys(fields).length) throw new InputError(fields);
  return change(store, id, async (tx, trip) => {
    if (trip.status !== 'active') return false;
    const changed = [];
    for (const f of ['route', 'car', 'clothing']) {
      if (input[f] === undefined) continue;
      const v = text(input[f], MAX_DETAIL);
      if (v !== trip[f]) { trip[f] = v; changed.push(f === 'clothing' ? 'what you are wearing' : f); }
    }
    if (changed.length) await record(tx, trip, now, 'note', 'system', `Plan updated: ${changed.join(', ')}. Responders get the latest version.`);
    if (backBy !== null && backBy !== trip.backBy) {
      if (handedOff(trip)) return false;
      await applyNewBackBy(tx, trip, backBy, now, `Back-by time changed to ${formatTime(backBy, now, trip.timeZone)}.`);
    }
    return true;
  });
}

// "I didn't go": stop checking and delete the plan now. Anyone already
// texted is told the trip ended.
export async function cancelTrip(store, id, now) {
  return change(store, id, async (tx, trip) => {
    if (trip.status !== 'active' || handedOff(trip)) return false;
    await tellContacts(tx, trip, now, () => contactTexts.ended(trip));
    await tx.deleteTrip(trip.id);
    return 'deleted';
  });
}

// Silent help: hand the plan to responders now, with no sound and no
// call. `via` is how it was sent: hold, tap (the visible confirm), text
// (SEND) or ok2 (a teen's "can't talk" reply).
export async function sendHelp(store, id, via, now) {
  if (!['hold', 'tap', 'text', 'ok2', 'group'].includes(via)) throw new InputError({ via: 'Unknown way to send help.' });
  return change(store, id, async (tx, trip) => {
    if (trip.status !== 'active') return false;
    if (trip.helpAt) return true; // already sent; sending twice changes nothing
    trip.helpAt = now;
    trip.helpVia = via;
    const how = { hold: 'held the button', tap: 'confirmed on screen', text: 'replied SEND', ok2: 'replied OK2', group: 'said someone is missing' }[via];
    await record(tx, trip, now, 'note', 'system', `Silent help sent (${how}). No sound, no call.`);
    await handOff(tx, trip, now, 'Silent help: plan handed to responders now. Simulated: nobody at search and rescue or 911 was contacted.');
    trip.stage = 5;
    if (via === 'ok2') await toHiker(tx, trip, now, hikerTexts.ok2());
    else await toHiker(tx, trip, now, hikerTexts.helpSent(trip, now));
    return true;
  });
}

// The simulated responder console.
export const COUNTIES = ['Boulder', 'Clear Creek', 'Eagle', 'El Paso', 'Gilpin', 'Grand', 'Jefferson', 'Larimer', 'Park', 'Pitkin', 'San Juan', 'Summit'];
export const OUTCOMES = {
  safe: 'Found safe, no help needed',
  helped: 'Found and helped',
  false_alarm: 'Not overdue: a false alarm',
};

export async function responderAction(store, id, input, now) {
  const action = input.action;
  if (action === 'transfer' && !COUNTIES.includes(input.county)) throw new InputError({ county: 'Choose a county.' });
  if (action === 'close' && !OUTCOMES[input.outcome]) throw new InputError({ outcome: 'Choose how the case ended.' });
  if (!['accept', 'transfer', 'close'].includes(action)) throw new InputError({ action: 'Unknown action.' });
  return change(store, id, async (tx, trip) => {
    if (!handedOff(trip)) return false;
    if (action === 'accept') {
      await record(tx, trip, now, 'responder', 'responder', 'Coordinator accepted the recommended next step. Simulated.', null);
      return true;
    }
    if (action === 'transfer') {
      if (input.county === (trip.caseCounty || trip.startCounty)) return false;
      trip.caseCounty = input.county;
      await record(tx, trip, now, 'responder', 'responder', `Transferred to ${input.county} County with the full trip packet. Simulated.`, null);
      return true;
    }
    // Close: the person is marked safe if they hadn't checked in, then
    // Due Back deletes its copy of the plan.
    if (trip.status === 'active') {
      await tellContacts(tx, trip, now, (c) => contactTexts.safe(trip, now, c));
      await toHiker(tx, trip, now, hikerTexts.caseClosed());
    }
    await tx.deleteTrip(trip.id);
    return 'deleted';
  });
}

// A simulated text reply.
// From the person: SAFE ends the trip, REOPEN undoes it, TIME adds time,
// HELP and SEND send the plan to responders, OK2 does it silently.
// From a contact: any reply is added to the trip plan for responders; it
// never pauses escalation.
export async function receiveReply(store, id, from, body, now, { contactIndex = 0 } = {}) {
  const t = String(body || '').trim().slice(0, 160);
  if (!t) throw new InputError({ body: 'Type a reply.' });
  return change(store, id, async (tx, trip) => {
    if (from === 'hiker') return hikerReply(tx, trip, t, now);
    const i = Math.max(0, Math.min(Number(contactIndex) || 0, trip.contacts.length - 1));
    const c = trip.contacts[i];
    await record(tx, trip, now, 'reply', 'contact', t, { to: c?.name, index: i });
    if (!c) return true;
    c.reply = t;
    c.replyAt = now;
    trip.contactReply = t;
    if (trip.caseStatus === 'open') await record(tx, trip, now, 'responder', 'responder', `Packet updated: ${c.name} replied "${t}". Information only. Checking continues.`, null);
    let answer = contactTexts.thanks();
    if (c.kind === 'friend' && /^1\b/.test(t)) answer = contactTexts.friendYes(trip, c);
    else if (c.kind === 'friend' && /^2\b/.test(t)) answer = contactTexts.friendNo(trip, c);
    await record(tx, trip, now, 'text', 'contact', answer, { to: c.name, index: i });
    return true;
  });
}

const isSafeWord = (w) => /^(safe|sfae|saef|sage|safr|save)$/.test(w);

async function hikerReply(tx, trip, raw, now) {
  await record(tx, trip, now, 'reply', 'hiker', raw);
  const w = raw.toLowerCase().replace(/[^a-z0-9: ]/g, '').trim();
  const reply = (body) => toHiker(tx, trip, now, body);
  if (trip.awaiting === 'time' && trip.status === 'active' && !isSafeWord(w) && !['help', 'send', 'stop', 'ok2'].includes(w)) {
    const parsed = parseWhen(raw, now, trip.timeZone || undefined, MAX_TRIP_HOURS);
    if (!parsed.at || parsed.at <= trip.backBy - MINUTE) { await reply(hikerTexts.timeUnclear()); return true; }
    trip.awaiting = null;
    await applyNewBackBy(tx, trip, parsed.at, now, `Back-by time changed by text to ${formatTime(parsed.at, now, trip.timeZone)}.`);
    await reply(hikerTexts.timeSet(trip, now));
    return true;
  }
  if (isSafeWord(w)) { await applySafe(tx, trip, now); return true; }
  if (w === 'reopen') { await applyReopen(tx, trip, now); return true; }
  if (trip.status !== 'active') { await reply(hikerTexts.noTrip()); return true; }
  if (w === 'time') {
    if (handedOff(trip)) { await reply(hikerTexts.helpPrompt()); return true; }
    trip.awaiting = 'time';
    await reply(hikerTexts.timePrompt());
    return true;
  }
  if (w === 'help') { await reply(hikerTexts.helpPrompt()); return true; }
  if (w === 'send' || w === 'ok2') {
    trip.helpAt = now;
    trip.helpVia = w === 'send' ? 'text' : 'ok2';
    await record(tx, trip, now, 'note', 'system', w === 'send' ? 'Help requested by text (SEND).' : 'OK2 received: getting help without letting anyone know.');
    await handOff(tx, trip, now, 'Help by text: plan handed to responders now. Simulated: nobody at search and rescue or 911 was contacted.');
    trip.stage = 5;
    await reply(w === 'send' ? hikerTexts.helpSent(trip, now) : hikerTexts.ok2());
    return true;
  }
  if (w === 'stop') {
    await tellContacts(tx, trip, now, () => contactTexts.ended(trip));
    await reply(hikerTexts.stopped());
    if (handedOff(trip)) { await applySafe(tx, trip, now, { quiet: true }); return true; }
    await tx.deleteTrip(trip.id);
    return 'deleted';
  }
  return true;
}

// What the app sees. Never includes the token hash or the phone numbers of
// contacts beyond what the person entered.
export async function publicTrip(store, trip, now) {
  const { tokenHash, ...rest } = trip;
  const events = await store.events(trip.id);
  const contacts = await store.transaction((tx) => contactStates(tx, trip));
  return {
    ...rest,
    contacts: contacts.map(({ word, ...c }) => ({ ...c, word: c.kind === 'friend' ? word : undefined })),
    now,
    likely: likelyResponder(trip),
    stages: STAGES.map((s) => ({
      n: s.n, key: s.key, title: s.title, detail: s.detail,
      dueAt: stageDueAt(trip, s), done: trip.stage >= s.n,
    })),
    packet: events.some((e) => e.kind === 'responder') ? packetOf(trip, events, now) : null,
    events,
  };
}

export { firstNames };
