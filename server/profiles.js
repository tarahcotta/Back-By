// The person's profile: settings, a verified number and trusted contacts.
// There is no account. The phone keeps a random token, like it does for a
// trip. Contacts say yes by texting a pairing word; Due Back never texts a
// contact first.
import { randomInt, createHash } from 'node:crypto';
import { InputError, hash, newId, checkToken, change, record, firstNames } from './trips.js';
import { inviteTexts, contactTexts, cut, MAX_NAME, MAX_WORD, MAX_DETAIL, MAX_START } from './messages.js';
import { phoneDigits } from './parse.js';
import { GRACE_CHOICES, MINUTE } from '../public/shared/stages.js';

// Imported rather than read from disk so a bundler (the Neon Function's)
// carries the list along.
import WORDS from './data/code-words.json' with { type: 'json' };
export const CODE_WORDS = WORDS.words.map((w) => w.word);
// Words the text check-in script and this app use as commands.
const RESERVED = new Set([...WORDS.reserved_keywords, 'TRIP', 'REOPEN', 'SEND', 'OK2', 'EDIT', 'SKIP', 'NONE', 'CALL', 'RULES']);
// A short screen for words a teen types in. Not a full profanity list.
const BLOCKED = /fuck|shit|cunt|bitch|dick|cock|pussy|slut|whore|fag|nigg|retard|rape|kill|drug|weed|coke|meth/i;

export const INVITE_DAYS = 7;
const CODE_MINUTES = 10;
const RESEND_SECONDS = 30;
const MAX_CODE_TRIES = 5;
const MAX_CONTACTS = 6;
const MAX_SAVED = 10;

const codeHash = (code, id) => createHash('sha256').update(`${id}:${code}`).digest('hex');

export function suggestWord(taken = []) {
  const left = CODE_WORDS.filter((w) => !taken.includes(w));
  return left[randomInt(left.length || 1)] || CODE_WORDS[0];
}

export function checkWord(word, { name, nickname } = {}) {
  const w = String(word || '').trim().toUpperCase();
  if (!/^[A-Z]{3,10}$/.test(w)) return { error: 'Use one word of 3 to 10 letters, with no spaces or numbers.' };
  if (RESERVED.has(w)) return { error: `${w} is a word Due Back uses for commands. Pick another.` };
  if (BLOCKED.test(w)) return { error: 'Pick a different word. This one could upset someone.' };
  const warn = [name, nickname].some((n) => n && n.trim().toUpperCase() === w)
    ? 'That matches a name. Anyone who reads the text would see it.' : null;
  return { word: w, warn };
}

export async function createProfile(store, input, now) {
  const token = newId(24);
  const profile = {
    id: newId(),
    tokenHash: hash(token),
    createdAt: now,
    under18: typeof input.under18 === 'boolean' ? input.under18 : null,
    graceMinutes: 60,
  };
  await store.transaction((tx) => tx.put('profiles', profile));
  return { profile: await store.transaction((tx) => tx.row('profiles', profile.id)), token };
}

export async function loadProfile(store, token, id) {
  if (!id) return null;
  const p = await store.transaction((tx) => tx.row('profiles', id));
  return checkToken(p, token) ? p : null;
}

// Contacts as the app sees them, with an invite that ran out shown as
// expired.
export function contactView(c, now) {
  const expired = c.status === 'waiting' && now > c.invitedAt + INVITE_DAYS * 24 * 3600e3;
  return {
    id: c.id, name: c.name, phone: c.phone, kind: c.kind, nickname: c.nickname, word: c.word,
    status: expired ? 'expired' : c.status, invitedAt: c.invitedAt, answeredAt: c.answeredAt, shared: c.shared,
    daysLeft: c.status === 'waiting' ? Math.max(0, Math.ceil((c.invitedAt + INVITE_DAYS * 24 * 3600e3 - now) / (24 * 3600e3))) : null,
  };
}

export async function publicProfile(store, p, now) {
  const { contacts, saved, messages, trips } = await store.transaction(async (tx) => ({
    contacts: await tx.rows('contacts', 'profile_id = $1', [p.id]),
    saved: await tx.rows('saved_trips', 'profile_id = $1', [p.id]),
    messages: await tx.messages('profile', p.id),
    trips: await tx.profileTrips(p.id),
  }));
  return {
    id: p.id,
    under18: p.under18,
    name: p.name,
    phone: p.phoneVerified ? p.phone : null,
    pendingPhone: p.pendingPhone,
    codeSentAt: p.codeSentAt,
    graceMinutes: p.graceMinutes,
    textCheckin: p.textCheckin,
    discreet: p.discreet,
    deletePending: p.deletePending,
    contacts: contacts.map((c) => contactView(c, now)),
    saved: saved.map((s) => ({ id: s.id, createdAt: s.createdAt, ...s.data })),
    messages,
    openCase: trips.some((t) => t.caseStatus === 'open' && t.status === 'active'),
    now,
  };
}

function withProfile(store, id, fn) {
  return store.transaction(async (tx) => {
    const p = await tx.row('profiles', id, true);
    if (!p) return null;
    const result = await fn(tx, p);
    await tx.put('profiles', p);
    return result === undefined ? p : result;
  });
}

const say = (tx, p, now, kind, party, body, contactId) =>
  tx.addMessage({ profileId: p.id, at: now, kind, party, body, contactId });

export async function updateProfile(store, id, input) {
  const fields = {};
  if (input.graceMinutes !== undefined && !GRACE_CHOICES.includes(Number(input.graceMinutes))) fields.graceMinutes = 'Choose 30 minutes, 1 hour or 2 hours.';
  if (Object.keys(fields).length) throw new InputError(fields);
  return withProfile(store, id, async (tx, p) => {
    if (input.name !== undefined) p.name = cut(input.name, MAX_NAME) || null;
    if (typeof input.under18 === 'boolean') p.under18 = input.under18;
    if (input.graceMinutes !== undefined) p.graceMinutes = Number(input.graceMinutes);
    if (typeof input.textCheckin === 'boolean') p.textCheckin = input.textCheckin;
    if (typeof input.discreet === 'boolean') p.discreet = input.discreet;
  });
}

// Step 1 of checking a number: a 6-digit code, sent by (simulated) text.
// The words next to the checkbox on the number screen. A number alone is not
// consent to be texted, so the box must be checked, and these words are kept
// with the profile as a record of what the person agreed to.
export const TEXTS_CONSENT = 'Text and call me about my trips.';

export async function sendCode(store, id, phone, now, consent = false) {
  const d = phoneDigits(phone);
  const fields = {};
  if (!d) fields.phone = 'Enter a 10-digit mobile number, like 303-555-0142.';
  if (consent !== true) fields.consent = 'To get texts and calls about your trips, check the box.';
  if (Object.keys(fields).length) throw new InputError(fields);
  return withProfile(store, id, async (tx, p) => {
    if (p.codeSentAt && p.pendingPhone === d && now - p.codeSentAt < RESEND_SECONDS * 1000) {
      throw new InputError({ phone: `Wait ${Math.ceil((RESEND_SECONDS * 1000 - (now - p.codeSentAt)) / 1000)} seconds before asking for another code.` });
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    p.pendingPhone = d;
    p.codeHash = codeHash(code, p.id);
    p.codeExpires = now + CODE_MINUTES * MINUTE;
    p.codeSentAt = now;
    p.codeAttempts = 0;
    await say(tx, p, now, 'note', 'system', `Agreed to texts and calls about trips for ${d}: "${TEXTS_CONSENT}"`);
    await say(tx, p, now, 'text', 'me', inviteTexts.code(code));
  });
}

export async function verifyCode(store, id, code, now) {
  const c = String(code || '').replace(/\D/g, '');
  return withProfile(store, id, async (tx, p) => {
    if (!p.codeHash || now > p.codeExpires) throw new InputError({ code: 'That code has expired. Ask for a new one.' });
    if (p.codeAttempts >= MAX_CODE_TRIES) throw new InputError({ code: 'Too many tries. Ask for a new code.' });
    p.codeAttempts += 1;
    if (c.length !== 6 || codeHash(c, p.id) !== p.codeHash) {
      await tx.put('profiles', p);
      throw new InputError({ code: `That code doesn't match. Check the text and try again. ${MAX_CODE_TRIES - p.codeAttempts} tries left.` });
    }
    p.phone = p.pendingPhone;
    p.phoneVerified = true;
    p.pendingPhone = null;
    p.codeHash = null;
    p.codeExpires = null;
  });
}

// Adding a contact makes an invite with a pairing word. The person sends
// it from their own phone (simulated here); the contact texts the word
// back to say yes.
export async function addContact(store, profile, input, now) {
  const fields = {};
  const name = cut(input.name, MAX_NAME);
  if (!name) fields.name = 'Add their first name. It\'s the name they\'ll see in our texts.';
  const phone = phoneDigits(input.phone);
  if (!phone) fields.phone = 'Enter a 10-digit mobile number, like 303-555-0142.';
  else if (phone === profile.phone) fields.phone = 'Use their number, not yours.';
  const kind = input.kind === 'friend' ? 'friend' : 'adult';
  const nickname = kind === 'friend' ? cut(input.nickname, MAX_NAME) || null : null;
  let word = null;
  if (input.word) {
    const checked = checkWord(input.word, { name, nickname });
    if (checked.error) fields.word = checked.error; else word = checked.word;
  }
  return store.transaction(async (tx) => {
    const existing = await tx.rows('contacts', 'profile_id = $1', [profile.id]);
    if (existing.length >= MAX_CONTACTS) fields.name = `You can have up to ${MAX_CONTACTS} contacts. Remove one first.`;
    if (phone && existing.some((c) => c.phone === phone)) fields.phone = 'That number is already on your list.';
    if (word && existing.some((c) => c.word === word)) fields.word = 'You already use that word for someone else. Pick another.';
    if (Object.keys(fields).length) throw new InputError(fields);
    const contact = {
      id: newId(9), profileId: profile.id, createdAt: now, name, phone, kind, nickname,
      word: word || suggestWord(existing.map((c) => c.word)), status: 'waiting', invitedAt: now, answeredAt: null, shared: false,
    };
    await tx.put('contacts', contact);
    return contactView(contact, now);
  });
}

export function inviteText(profile, contact) {
  return contact.kind === 'friend'
    ? inviteTexts.inviteFriend(profile.name, contact)
    : inviteTexts.inviteAdult(profile.name, contact);
}

async function contactFor(tx, profile, contactId, lock = false) {
  const c = await tx.row('contacts', contactId, lock);
  return c && c.profileId === profile.id ? c : null;
}

// The person shares the invite from their own phone. Simulated: it's
// logged as a text from them to the contact.
export function shareInvite(store, profile, contactId, now) {
  return store.transaction(async (tx) => {
    const c = await contactFor(tx, profile, contactId, true);
    if (!c) return null;
    c.shared = true;
    await tx.put('contacts', c);
    await say(tx, profile, now, 'text', 'me-to-contact', inviteText(profile, c), c.id);
    return contactView(c, now);
  });
}

export function resendInvite(store, profile, contactId, now) {
  return store.transaction(async (tx) => {
    const c = await contactFor(tx, profile, contactId, true);
    if (!c || c.status === 'yes') return null;
    c.status = 'waiting';
    c.invitedAt = now;
    c.answeredAt = null;
    c.shared = false;
    await tx.put('contacts', c);
    return contactView(c, now);
  });
}

// Removing a contact is silent: they are not told.
export function removeContact(store, profile, contactId) {
  return store.transaction(async (tx) => {
    const c = await contactFor(tx, profile, contactId);
    if (!c) return null;
    await tx.remove('contacts', c.id);
    return true;
  });
}

// A text from one of the person's contacts to Due Back (simulated). The
// pairing word says yes; NO, STOP and START work at any time; during a
// trip any other reply goes into the trip plan.
export async function contactInbound(store, profile, contactId, body, now) {
  const t = String(body || '').trim().slice(0, 160);
  if (!t) throw new InputError({ body: 'Type a reply.' });
  const word = t.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const result = await store.transaction(async (tx) => {
    const c = await contactFor(tx, profile, contactId, true);
    if (!c) return null;
    const logIn = () => say(tx, profile, now, 'reply', 'contact', t, c.id);
    const answer = (msg) => say(tx, profile, now, 'text', 'contact', msg, c.id);
    const view = contactView(c, now);
    const set = async (status, note) => {
      await logIn();
      c.status = status;
      c.answeredAt = now;
      await tx.put('contacts', c);
      if (note) await say(tx, profile, now, 'note', 'system', note, c.id);
    };
    if (word === 'STOP' || word === 'UNSUBSCRIBE' || word === 'QUIT' || word === 'END' || word === 'CANCEL') {
      await set('stopped', `${c.name} replied STOP. We can't text them any more.`);
      await answer(inviteTexts.stop());
      return { handled: true };
    }
    if (word === 'START') {
      if (c.status === 'stopped') { await set('yes', `${c.name} rejoined your list.`); await answer(inviteTexts.start()); }
      else { await logIn(); await answer(inviteTexts.idle()); }
      return { handled: true };
    }
    if (c.status === 'waiting' || view.status === 'expired' || c.status === 'no') {
      if (word === c.word) {
        if (view.status === 'expired') { await logIn(); await answer(inviteTexts.expired(profile.name)); return { handled: true }; }
        await set('yes', `${c.name} said yes.`);
        await answer(c.kind === 'friend' ? inviteTexts.optInFriend(profile.name, c) : inviteTexts.optInAdult(profile.name));
        return { handled: true };
      }
      if (word === 'NO') { await set('no', `${c.name} said no.`); await answer(inviteTexts.no(profile.name)); return { handled: true }; }
      await logIn();
      await answer(inviteTexts.wordUnknown());
      return { handled: true };
    }
    return { handled: false, contact: c };
  });
  if (!result || result.handled) return result;
  // A reply during a trip where this contact was texted.
  const trips = (await store.profileTrips(profile.id)).filter((tr) => tr.status === 'active'
    && tr.contacts.some((x) => x.id === contactId && x.told));
  if (!trips.length) {
    await store.transaction(async (tx) => {
      await say(tx, profile, now, 'reply', 'contact', t, contactId);
      await say(tx, profile, now, 'text', 'contact', inviteTexts.idle(), contactId);
    });
    return { handled: true };
  }
  const { receiveReply } = await import('./trips.js');
  for (const tr of trips) {
    await receiveReply(store, tr.id, 'contact', t, now, { contactIndex: tr.contacts.findIndex((x) => x.id === contactId) });
  }
  return { handled: true, tripIds: trips.map((x) => x.id) };
}

// Saved trips keep the route and details, never times or places visited.
export async function saveTrip(store, profile, input, now) {
  const kind = input.kind === 'walk' ? 'walk' : 'trip';
  const data = {
    kind,
    label: cut(input.label || input.route || input.startName, MAX_DETAIL) || (kind === 'walk' ? 'Walk home' : 'Trip'),
    startName: cut(input.startName, MAX_START) || null,
    route: cut(input.route, MAX_DETAIL) || null,
    car: cut(input.car, MAX_DETAIL) || null,
    clothing: cut(input.clothing, MAX_DETAIL) || null,
    groupSize: Number(input.groupSize) > 1 ? Math.min(30, Math.round(Number(input.groupSize))) : 1,
    groupNames: cut(input.groupNames, 120) || null,
    minutes: kind === 'walk' && [10, 15, 30, 45, 60].includes(Number(input.minutes)) ? Number(input.minutes) : null,
  };
  return store.transaction(async (tx) => {
    const list = await tx.rows('saved_trips', 'profile_id = $1', [profile.id]);
    if (list.length >= MAX_SAVED) throw new InputError({ saved: `You can save up to ${MAX_SAVED} trips. Delete one first.` });
    const row = { id: newId(9), profileId: profile.id, createdAt: now, data };
    await tx.put('saved_trips', row);
    return { id: row.id, ...data };
  });
}

export function deleteSaved(store, profile, id) {
  return store.transaction(async (tx) => {
    const s = await tx.row('saved_trips', id);
    if (!s || s.profileId !== profile.id) return null;
    await tx.remove('saved_trips', id);
    return true;
  });
}

export class CaseOpenError extends Error {}

// Delete my data. A running trip stops; anyone already texted is told it
// ended. If responders already have the plan, it can't be pulled back:
// the person can check in safe, or ask us to delete it when the case
// closes.
export async function deleteProfile(store, profile, now, { whenClosed = false } = {}) {
  const trips = await store.profileTrips(profile.id);
  const open = trips.filter((t) => t.caseStatus === 'open' && t.status === 'active');
  if (open.length && !whenClosed) throw new CaseOpenError('case_open');
  for (const t of trips) {
    if (open.includes(t)) continue;
    await change(store, t.id, async (tx, trip) => {
      for (const [i, c] of trip.contacts.entries()) {
        if (c.told && trip.status === 'active') await record(tx, trip, now, 'text', 'contact', contactTexts.ended(trip), { to: c.name, index: i });
      }
      await tx.deleteTrip(trip.id);
      return 'deleted';
    });
  }
  if (open.length) {
    await store.transaction(async (tx) => {
      const p = await tx.row('profiles', profile.id, true);
      p.deletePending = true;
      await tx.put('profiles', p);
      for (const c of await tx.rows('contacts', 'profile_id = $1', [profile.id])) await tx.remove('contacts', c.id);
      for (const s of await tx.rows('saved_trips', 'profile_id = $1', [profile.id])) await tx.remove('saved_trips', s.id);
    });
    return { pending: true };
  }
  await store.transaction((tx) => tx.remove('profiles', profile.id));
  return { deleted: true };
}

export { firstNames };
