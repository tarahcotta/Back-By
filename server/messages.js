// Every text Due Back sends. Rules:
// - Under 160 characters, using only plain characters (no curly quotes or
//   emoji), so each one fits in a single text message.
// - Plain English, no abbreviations.
// - Names are cut to 20 characters and starting points to 30, so the
//   longest possible text still fits. test/messages.test.js checks this.
import { formatTime } from './time.js';

export const MAX_TEXT = 160;
export const MAX_NAME = 20;
export const MAX_START = 40;
// Starting points are cut to 30 characters inside texts, at a word break.
export const MAX_START_IN_TEXT = 30;

const cut = (s, n) => {
  const t = String(s || '').trim().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  return t.length > n ? t.slice(0, n).trimEnd() : t;
};
export const nameOf = (trip) => cut(trip.hikerName, MAX_NAME) || 'Your hiker';
const startOf = (trip) => {
  const full = cut(trip.startName, MAX_START);
  if (full.length <= MAX_START_IN_TEXT) return full;
  const short = full.slice(0, MAX_START_IN_TEXT);
  return short.slice(0, short.lastIndexOf(' ') > 10 ? short.lastIndexOf(' ') : MAX_START_IN_TEXT).replace(/[ ,.;:-]+$/, '');
};

export function formatPhone(digits) {
  const d = String(digits || '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d;
}

export const texts = {
  // To the hiker when the trip starts (only if they gave their number).
  tripSaved: (trip, now) =>
    `Due Back: Your trip is saved. Back by ${formatTime(trip.backBy, now, trip.timeZone)}. Reply SAFE when you are back, or open the app to add time.`,

  // Step 2: remind the hiker.
  nudge: (trip, now) =>
    `Due Back: You planned to be back by ${formatTime(trip.backBy, now, trip.timeZone)}. Are you OK? Reply SAFE if you are back, or open the app to add time.`,

  // Step 3: first text the contact gets, so it names the service in full.
  contactAlert: (trip, now) => {
    const from = startOf(trip) ? ` from ${startOf(trip)}` : '';
    return `Due Back: ${nameOf(trip)} is late back${from}. Planned back by ${formatTime(trip.backBy, now, trip.timeZone)}. Reply 1 if you hear from them.`;
  },

  // Step 5. Due Back never contacts search and rescue or 911 (the responder
  // handoff is simulated), so this text must never say it did. It tells the
  // contact what they can do, with the starting point when there is one.
  contactResponders: (trip) =>
    `Due Back: No check-in yet from ${nameOf(trip)}. We don't alert search and rescue. If worried, call 911. They started at ${startOf(trip)}.`,

  // Step 5, without a starting point.
  contactNoResponders: (trip) =>
    `Due Back: No check-in yet from ${nameOf(trip)}. We don't alert search and rescue. If worried, call 911.`,

  // "I'm safe", to anyone already contacted.
  contactSafe: (trip, now) =>
    `Due Back: ${nameOf(trip)} checked in safe at ${formatTime(now, now, trip.timeZone)}. You don't need to do anything else. Thank you for being their contact.`,

  // "Add time", to a contact who was already told.
  contactMoreTime: (trip, now) =>
    `Due Back: ${nameOf(trip)} is OK and added more time. Their new back-by time is ${formatTime(trip.backBy, now, trip.timeZone)}. We will text you if they are late again.`,

  // "I'm safe", to the hiker.
  hikerSafe: () =>
    `Due Back: Glad you are back. We stopped all alerts. Tapped by mistake? Reply REOPEN in the next 5 minutes. After that your plan is deleted.`,

  // Reply to a contact's "1" or "2".
  contactThanks: () =>
    `Due Back: Thank you. We added your answer to their trip plan. We will text you when they check in.`,
};
