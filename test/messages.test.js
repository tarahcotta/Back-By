import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hikerTexts, contactTexts, inviteTexts, smsTexts, planText, MAX_TEXT,
} from '../server/messages.js';

// GSM-7 basic characters: a text that uses only these fits 160 per message.
const GSM7 = /^[A-Za-z0-9 @$_!"#%&'()*+,\-./:;<=>?\n]*$/;

// The longest inputs the app allows: 20-character names, a 40-character
// starting point, 10-letter code words, 60-character details and the
// longest time format ("10:45 PM on Wednesday").
const now = Date.parse('2026-12-15T10:00:00-07:00');
const later = Date.parse('2026-12-16T22:45:00-07:00') + 24 * 3600 * 1000;
const worst = {
  hikerName: 'Maximiliana Wolfgang',
  hikerPhone: '3035550142',
  startName: 'Lair o the Bear Trailhead, Idledale lot',
  backBy: later,
  startsAt: later - 3600e3,
  clothing: 'Bright orange rain jacket over a grey fleece, black leggin',
  route: 'Bear Creek Trail to the west boundary and back the same way',
  car: 'Dark green Subaru Outback, license plate ending 4B7, lot A',
  groupSize: 12,
  contacts: [{ name: 'x' }],
};
const contact = { name: 'Bartholomew Jonathan', nickname: 'Anastasia Pemberton', word: 'WATERMELON', kind: 'friend' };
const owner = 'Maximiliana Wolfgang';

const cases = [];
// The longest coordinates in Colorado, at 4 decimal places in texts.
const where = { startLat: 40.99999, startLon: -109.05999 };
for (const trip of [worst, { ...worst, startName: null, hikerPhone: null }, { ...worst, kind: 'walk' }, { ...worst, discreet: true },
  { ...worst, ...where }, { ...worst, ...where, startName: null }]) {
  for (const [name, fn] of Object.entries(hikerTexts)) cases.push([`hiker.${name}`, fn(trip, now), !trip.discreet]);
  for (const [name, fn] of Object.entries(contactTexts)) cases.push([`contact.${name}`, fn(trip, now, contact), true]);
  for (const [name, fn] of Object.entries(smsTexts)) cases.push([`sms.${name}`, fn(name === 'contactWaiting' ? contact : name === 'place' ? worst.startName : trip, now), true]);
}
cases.push(['invite.inviteAdult', inviteTexts.inviteAdult(owner, contact), false]);
cases.push(['invite.inviteFriend', inviteTexts.inviteFriend(owner, contact), false]);
for (const [name, fn] of Object.entries(inviteTexts)) {
  if (!name.startsWith('invite')) cases.push([`invite.${name}`, fn(name === 'code' ? '123456' : owner, contact), true]);
}
cases.push(['planText', planText(worst, now), false]);

test('every text fits in one 160-character message, using plain characters', () => {
  for (const [name, body, branded] of cases) {
    assert.ok(body.length <= MAX_TEXT, `${name} is ${body.length} characters: ${body}`);
    assert.match(body, GSM7, `${name} has a character outside GSM-7: ${body}`);
    if (branded) assert.ok(body.startsWith('Due Back: '), `${name} should say who it is from: ${body}`);
  }
});

test('discreet texts never name Due Back', () => {
  const t = { ...worst, discreet: true };
  for (const name of ['tripSaved', 'nudge', 'safe', 'helpSent']) {
    assert.doesNotMatch(hikerTexts[name](t, now), /Due Back/, name);
  }
});

test('the responder text no longer claims search and rescue was contacted', () => {
  const body = contactTexts.responders(worst);
  assert.doesNotMatch(body, /passed their trip plan to search and rescue/);
  assert.match(body, /nobody was contacted/);
});

test('a friend alert shows the nickname and code word, never the phone number', () => {
  const body = contactTexts.friendAlert(worst, now, contact);
  assert.match(body, /Anastasia Pemberton \(code word WATERMELON\)/);
  assert.doesNotMatch(body, /303/);
});

test('the plan text drops the group, then the clothing, but keeps start and time', () => {
  const body = planText(worst, now);
  assert.match(body, /Starting at Lair o the Bear/);
  assert.match(body, /Back by/);
  assert.ok(body.length <= MAX_TEXT);
});

test('the test inputs really are the longest allowed', () => {
  assert.equal(worst.hikerName.length, 20);
  assert.equal(worst.startName.length, 39);
  assert.equal(contact.word.length, 10);
});

test('contact alert names the start point, cut at a word break', () => {
  const body = contactTexts.alert(worst, now);
  assert.match(body, /late back from Lair o the Bear Trailhead\. /);
});

test("texts use the phone's time zone when it sent one", () => {
  const at = Date.parse('2026-12-15T16:30:00-07:00');
  const denver = hikerTexts.nudge({ backBy: at }, at - 3600e3);
  const ny = hikerTexts.nudge({ backBy: at, timeZone: 'America/New_York' }, at - 3600e3);
  assert.match(denver, /4:30 PM/);
  assert.match(ny, /6:30 PM/);
});

test('contact alert adds coordinates only when they fit, and never drops the start or time', () => {
  const longest = contactTexts.alert({ ...worst, ...where }, now);
  assert.match(longest, /late back from Lair o the Bear Trailhead\. Planned back by/);
  assert.ok(longest.length <= MAX_TEXT);
  const short = { hikerName: 'Sam', startName: 'Herman Gulch Trailhead', backBy: later, startLat: 39.7037, startLon: -105.85406 };
  assert.match(contactTexts.alert(short, now), /from Herman Gulch Trailhead \(39\.7037,-105\.8541\)\. Planned back by/);
  const only = contactTexts.alert({ ...worst, ...where, startName: null }, now);
  assert.match(only, /late back from 41\.0000,-109\.0600\. Planned back by/);
});

test('the plan text uses coordinates as the start when there is no name', () => {
  assert.match(planText({ ...worst, ...where, startName: null }, now), /Starting at 41\.0000,-109\.0600\. Back by/);
  const short = { startName: 'Herman Gulch Trailhead', backBy: later, startLat: 39.7037, startLon: -105.85406 };
  assert.match(planText(short, now), /Alone\. Start: 39\.7037,-105\.8541\.$/);
});
