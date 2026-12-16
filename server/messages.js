// Every text Due Back sends, and the texts the app drafts for a person to
// send from their own phone. Rules:
// - Under 160 characters, using only plain characters (no curly quotes or
//   emoji), so each one fits in a single text message.
// - Plain English, no abbreviations.
// - Names are cut to 20 characters, code words to 10 and starting points to
//   30, so the longest possible text still fits. test/messages.test.js
//   checks every text with the longest inputs.
// - In discreet mode, texts to the person never name Due Back.
import { formatTime } from './time.js';
import { hasCoords, textCoords } from '../public/shared/coords.js';

export const MAX_TEXT = 160;
export const MAX_NAME = 20;
export const MAX_START = 40;
export const MAX_WORD = 10;
export const MAX_DETAIL = 60;
// Starting points are cut to 30 characters inside texts, at a word break.
export const MAX_START_IN_TEXT = 30;
// Placeholder until there is a real number. 555-01xx numbers are reserved
// for fiction, so nobody can text it by mistake.
export const DUE_BACK_NUMBER = '720-555-0199';

const plain = (s) => String(s || '').trim().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');
export const cut = (s, n) => {
  const t = plain(s);
  return t.length > n ? t.slice(0, n).trimEnd() : t;
};
const atWord = (s, n) => {
  const t = plain(s);
  if (t.length <= n) return t;
  const short = t.slice(0, n);
  const i = short.lastIndexOf(' ');
  return short.slice(0, i > n / 3 ? i : n).replace(/[ ,.;:-]+$/, '');
};
export const nameOf = (trip) => cut(trip.hikerName, MAX_NAME) || (trip.kind === 'walk' ? 'Your walker' : 'Your hiker');
const nickOf = (c, trip) => cut(c?.nickname, MAX_NAME) || nameOf(trip);
const startOf = (trip) => atWord(cut(trip.startName, MAX_START), MAX_START_IN_TEXT);
// "39.7392,-105.0844": 4 decimal places is about 36 feet, close enough to
// find a car, and short enough to fit.
const coordsOf = (trip) => (hasCoords(trip) ? textCoords(trip.startLat, trip.startLon) : '');
// Adds `extra` before `before` only if the text still fits.
const ifFits = (text, before, extra) => {
  const longer = text.replace(before, `${extra}${before}`);
  return extra && longer.length <= MAX_TEXT ? longer : text;
};
const wordOf = (c) => cut(c?.word, MAX_WORD).toUpperCase();
const when = (ms, now, trip) => formatTime(ms, now, trip.timeZone);
const back = (trip) => (trip.kind === 'walk' ? 'home' : 'back');

export function formatPhone(digits) {
  const d = String(digits || '');
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d;
}

// Texts to the person on the trip. `trip.discreet` swaps in texts that
// read like an ordinary timer.
export const hikerTexts = {
  tripSaved: (trip, now) => {
    if (trip.discreet) return `Timer set for ${when(trip.backBy, now, trip)}. Reply SAFE when you are done.`;
    if (trip.startsAt && trip.startsAt > now) {
      return `Due Back: Your trip is saved. The clock starts at ${when(trip.startsAt, now, trip)}. Back by ${when(trip.backBy, now, trip)}. Reply SAFE when you are back.`;
    }
    return `Due Back: Your trip is saved. ${trip.kind === 'walk' ? 'Home' : 'Back'} by ${when(trip.backBy, now, trip)}. Reply SAFE when you are ${back(trip)}, or TIME to add time.`;
  },

  // Step 2.
  nudge: (trip, now) => {
    if (trip.discreet) return 'Timer done. Reply SAFE, or open the app for more time.';
    if (trip.kind === 'walk') return 'Due Back: Your timer ended. Are you home? Reply SAFE if you are, or TIME for more time.';
    return `Due Back: You planned to be back by ${when(trip.backBy, now, trip)}. Are you OK? Reply SAFE if you are back, or TIME to add time.`;
  },

  // Step 2 for a trip saved ahead when the phone hasn't been seen since
  // the start time.
  didYouGo: (trip, now) =>
    `Due Back: Your trip was set for ${when(trip.startsAt, now, trip)}, back by ${when(trip.backBy, now, trip)}. Did you go? Reply SAFE if you are back.`,

  safe: (trip) => (trip.discreet
    ? 'Timer stopped. Tapped by mistake? Reply REOPEN in the next 5 minutes.'
    : 'Due Back: Glad you are back. We stopped all alerts. Tapped by mistake? Reply REOPEN in the next 5 minutes. After that your plan is deleted.'),

  helpSent: (trip, now) => (trip.discreet
    ? `Timer saved at ${when(now, now, trip)}.`
    : `Due Back: Your plan went to responders at ${when(now, now, trip)}. Practice version: nobody was really contacted. In danger? Call 911.`),

  helpPrompt: () => 'Due Back: Call 911 if you are hurt or in danger. Reply SEND to give responders your plan now.',
  ok2: () => 'Due Back: Got it. Reply SAFE when you are back.',
  timePrompt: () => 'Due Back: How much longer? Reply 30 minutes, 1 hour, 2 hours, or a time like 6 PM.',
  timeSet: (trip, now) => `Due Back: New back-by time: ${when(trip.backBy, now, trip)}. We will text you if you are not ${back(trip)}.`,
  timeUnclear: () => 'Due Back: What time is that for you? Reply like 6 PM, or 1 hour.',
  stopped: () => 'Due Back: Plan deleted and texts stopped. Reply TRIP to start a new one.',
  caseClosed: () => "Due Back: You're marked safe. Checking has stopped. No penalty for this alert.",
  noTrip: () => 'Due Back: You have no trip running. Reply TRIP to leave a plan. In danger, call 911.',
};

// Texts to contacts.
export const contactTexts = {
  // Step 3, to an adult contact. The first text a contact gets in a trip
  // names the service in full.
  // Coordinates go in only when they fit; the starting point and back-by
  // time are never dropped for them.
  alert: (trip, now) => {
    const name = startOf(trip);
    const where = coordsOf(trip);
    const from = name ? ` from ${name}` : where ? ` from ${where}` : '';
    const text = `Due Back: ${nameOf(trip)} is late ${back(trip)}${from}. Planned ${back(trip)} by ${when(trip.backBy, now, trip)}. Reply 1 if you hear from them.`;
    return name && where ? ifFits(text, '. Planned', ` (${where})`) : text;
  },

  // Step 3, to a teen's trusted friend: nickname and code word, never the
  // teen's number or where they went.
  friendAlert: (trip, now, c) =>
    `Due Back: ${nickOf(c, trip)} (code word ${wordOf(c)}) listed you as a trusted friend and hasn't checked in. Heard from them? Reply 1 yes, 2 no.`,

  // Step 5, with a starting point. Responders are simulated, so this must
  // not say anyone was contacted.
  responders: (trip) =>
    `Due Back: Still no check-in from ${nameOf(trip)}. Responders would get their plan now. Practice version, so nobody was contacted. Worried? Call 911.`,

  // Step 5, without a starting point.
  noResponders: (trip) =>
    `Due Back: Still no check-in from ${nameOf(trip)}. Without a starting point we can't send search and rescue. If you are worried, call 911.`,

  safe: (trip, now, c) =>
    `Due Back: ${c?.kind === 'friend' ? nickOf(c, trip) : nameOf(trip)} checked in safe at ${when(now, now, trip)}. You don't need to do anything else. Thank you.`,

  moreTime: (trip, now, c) =>
    `Due Back: ${c?.kind === 'friend' ? nickOf(c, trip) : nameOf(trip)} is OK and added more time. New time: ${when(trip.backBy, now, trip)}. We will text you if they are late again.`,

  ended: (trip) => `Due Back: ${nameOf(trip)} ended their trip, so you don't need to do anything. We won't text you about it again.`,
  thanks: () => 'Due Back: Thank you. We added your answer to their trip plan. We will text you when they check in.',
  friendYes: (trip, c) => `Due Back: Thanks. We passed that on. If you can, ask ${nickOf(c, trip)} to text SAFE to this number. Please don't go looking.`,
  friendNo: (trip, c) => `Due Back: Thanks for telling us. Please don't go looking yourself. We will text you when ${nickOf(c, trip)} checks in.`,
};

// Texts about being someone's contact, outside a trip.
export const inviteTexts = {
  // Drafted for the person to send from their own phone. Due Back never
  // texts a contact first.
  inviteAdult: (owner, c) =>
    `${cut(owner, MAX_NAME) || 'Hi'}: I'm adding you as my check-in person on Due Back. If I'm late back, Due Back will text you. To say yes, text ${wordOf(c)} to ${DUE_BACK_NUMBER}.`,
  inviteFriend: (owner, c) =>
    `Hi, it's ${nickOfInvite(owner, c)}. I added you as my trusted friend on Due Back, in case I'm ever late. Text ${wordOf(c)} to ${DUE_BACK_NUMBER} to say you're in.`,

  optInAdult: (owner) =>
    `Due Back: You're now ${possessive(owner)} check-in person. We only text you if they are late back. Reply STOP to leave anytime.`,
  optInFriend: (owner, c) =>
    `Due Back: You're in. If ${nickOfInvite(owner, c)} is ever late, we'll ask if you've heard from them. Reply 1 yes, 2 no. That's all. Reply STOP anytime.`,
  wordUnknown: () => "Due Back: We don't recognize that word. Ask your friend to check it.",
  expired: (owner) => `Due Back: That invite has expired. Ask ${cut(owner, MAX_NAME) || 'your friend'} to send a new one.`,
  no: (owner) => `Due Back: OK. We won't text you about ${possessive(owner)} trips.`,
  stop: () => "Due Back: You've left this check-in list. We won't text you again. Text START to rejoin.",
  start: () => "Due Back: You're back on the check-in list. We only text you if they are late. Reply STOP to leave anytime.",
  idle: () => 'Due Back: We only text you if they are late back. Reply STOP to leave.',
  code: (code) => `Due Back: Your code is ${code}. It expires in 10 minutes. Don't share it with anyone.`,
};
function possessive(owner) {
  const n = cut(owner, MAX_NAME);
  return n ? `${n}'s` : 'their';
}
function nickOfInvite(owner, c) {
  return cut(c?.nickname, MAX_NAME) || cut(owner, MAX_NAME) || 'me';
}

// The sticker text path: a plan made entirely by text, with no app.
export const smsTexts = {
  welcome: () => "Due Back: We only look at your plan if you're late, and we delete it when you check in. Where are you starting?",
  welcomeTeen: () => "Due Back: This stays between you and us unless you're seriously overdue. Can't talk freely? Reply OK2 anytime. Where are you starting?",
  place: (place) => `Due Back: Got it: ${atWord(place, MAX_START_IN_TEXT)}. When will you be back? Like 4:30 PM, or 3 hours.`,
  placeUnclear: () => 'Due Back: Which trailhead or address? A name like Chautauqua works.',
  timeUnclear: () => 'Due Back: What time is that for you? Like 6 PM, or 2 hours.',
  timePast: () => 'Due Back: That time has already passed. When will you be back? Like 6 PM.',
  time: (trip, now) => `Due Back: Back by ${when(trip.backBy, now, trip)}. Not right? Send the time with AM or PM. What are you wearing? Reply SKIP to leave it out.`,
  contactAsk: () => "Due Back: Anyone we should text first if you're late? Send their number, or NONE. County responders are your backup either way.",
  contactUnclear: () => 'Due Back: Send a 10-digit number, like 303-555-0142, or NONE.',
  readBack: (trip, now) => {
    const wear = trip.clothing ? atWord(trip.clothing, 24) : 'no clothing given';
    const who = trip.contacts?.length ? 'a contact' : 'no contact';
    return `Due Back: Plan: ${atWord(trip.startName, MAX_START_IN_TEXT)}, back ${when(trip.backBy, now, trip)}, ${wear}, ${who}. Reply YES to start, or EDIT.`;
  },
  editAsk: () => 'Due Back: What should we change? Reply 1 place, 2 time, 3 clothing, 4 contact.',
  started: () => "Due Back: You're set. When you're back, reply SAFE. Need longer? Reply TIME. In danger, call 911.",
  notActive: () => "Due Back: Your plan isn't active yet. Reply YES to start with what you've sent.",
  webConfirm: (trip, now) => `Due Back: Plan: from ${atWord(trip.startName, MAX_START_IN_TEXT)}, home by ${when(trip.backBy, now, trip)}. Reply YES to start. We delete it when you check in.`,
  contactWaiting: (c) => `Due Back: We can only text them after they say yes. Ask them to text ${wordOf(c)} to this number.`,
};

// A plan written out to text, for when the app has no signal. Plain
// English, no link. Drops the party, then the clothing, to fit 160
// characters; never drops the start or the back-by time.
export function planText(trip, now, { prefix = 'My plan: ' } = {}) {
  const where = coordsOf(trip);
  const parts = [
    trip.startName ? `Starting at ${atWord(trip.startName, MAX_START)}.` : where ? `Starting at ${where}.` : 'No starting point given.',
    `Back by ${when(trip.backBy, now, trip)}.`,
    trip.route ? `${atWord(trip.route, MAX_DETAIL)}.` : '',
    trip.car ? `${atWord(trip.car, MAX_DETAIL)}.` : '',
    trip.clothing ? `Wearing ${atWord(trip.clothing, MAX_DETAIL)}.` : '',
    trip.groupSize > 1 ? `Group of ${trip.groupSize}.` : 'Alone.',
    trip.startName && where ? `Start: ${where}.` : '',
  ];
  const join = (ps) => (prefix + ps.filter(Boolean).join(' ')).trim();
  let text = join(parts);
  // Coordinates with a name go last in the text but are dropped last too.
  for (const drop of [5, 4, 3, 2, 6]) {
    if (text.length <= MAX_TEXT) break;
    parts[drop] = '';
    text = join(parts);
  }
  return text.length <= MAX_TEXT ? text : text.slice(0, MAX_TEXT);
}
