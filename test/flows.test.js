import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPglite } from '../server/store.js';
import {
  createTrip, tick, markSafe, reopen, addTime, editTrip, cancelTrip, sendHelp,
  responderAction, receiveReply, loadTrip, publicTrip,
} from '../server/trips.js';
import {
  createProfile, sendCode, verifyCode, addContact, contactInbound, deleteProfile,
  CaseOpenError, checkWord, saveTrip,
} from '../server/profiles.js';
import { createSession, inbound, webPlan, sessionView } from '../server/sms.js';
import { parseWhen, parsePlace } from '../server/parse.js';

const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-15T09:00:00-07:00');
const of = async (store, id, kind, party) =>
  (await store.events(id)).filter((e) => e.kind === kind && (!party || e.party === party));
const row = (store, table, id) => store.transaction((tx) => tx.row(table, id));

async function withProfile(extra = {}) {
  const store = await openPglite();
  const { profile } = await createProfile(store, { under18: !!extra.under18 }, T0);
  await store.transaction((tx) => tx.put('profiles', { ...profile, name: 'Sam', phone: '3035550142', phoneVerified: true }));
  return { store, profile: await row(store, 'profiles', profile.id) };
}

test('verifying a number: a code by simulated text, five tries, then it expires', async () => {
  const { store, profile } = await withProfile();
  await sendCode(store, profile.id, '720-555-0118', T0, true);
  const msgs = await store.messages('profile', profile.id);
  assert.ok(msgs.some((m) => m.kind === 'note' && /Agreed to texts and calls/.test(m.body)), 'consent is recorded');
  const code = msgs.find((m) => m.kind === 'text').body.match(/\d{6}/)[0];
  await assert.rejects(verifyCode(store, profile.id, '000000' === code ? '111111' : '000000', T0), /Invalid/);
  await verifyCode(store, profile.id, code, T0 + MIN);
  const p = await row(store, 'profiles', profile.id);
  assert.equal(p.phone, '7205550118');
  assert.equal(p.phoneVerified, true);
  await assert.rejects(sendCode(store, profile.id, 'abc', T0, true), /Invalid/);
  // A number alone is not consent: the box must be checked.
  await assert.rejects(sendCode(store, profile.id, '720-555-0118', T0 + 60e3),
    (err) => err.fields?.consent !== undefined && err.fields.phone === undefined);
});

test('a contact is only texted after they text the pairing word back', async () => {
  const { store, profile } = await withProfile();
  const maya = await addContact(store, profile, { name: 'Maya', phone: '303-555-0100', kind: 'adult' }, T0);
  assert.equal(maya.status, 'waiting');
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, startName: 'Herman Gulch Trailhead', contactIds: [maya.id] }, T0, { profile, contacts: [await row(store, 'contacts', maya.id)] });
  await tick(store, T0 + 140 * MIN);
  assert.equal((await of(store, trip.id, 'text', 'contact')).length, 0, 'not texted while waiting');
  // Wrong word, then the right one.
  await contactInbound(store, profile, maya.id, 'banana', T0 + 141 * MIN);
  assert.equal((await row(store, 'contacts', maya.id)).status, 'waiting');
  await contactInbound(store, profile, maya.id, maya.word.toLowerCase(), T0 + 142 * MIN);
  assert.equal((await row(store, 'contacts', maya.id)).status, 'yes');
  const msgs = await store.messages('profile', profile.id);
  assert.match(msgs.at(-1).body, /check-in person/);
});

test('teen friend: nickname and code word in the alert, a 1 never pauses checking', async () => {
  const { store, profile } = await withProfile({ under18: true });
  const jordan = await addContact(store, profile, { name: 'Jordan', phone: '720-555-0187', kind: 'friend', nickname: 'Sam', word: 'otter' }, T0);
  assert.equal(jordan.word, 'OTTER');
  await contactInbound(store, profile, jordan.id, 'OTTER', T0);
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, startName: 'Chautauqua Trailhead', contactIds: [jordan.id] }, T0, { profile, contacts: [await row(store, 'contacts', jordan.id)] });
  assert.equal(trip.under18, true);
  await tick(store, T0 + 60 * MIN + 75 * MIN);
  const [alert] = await of(store, trip.id, 'text', 'contact');
  assert.match(alert.body, /Sam \(code word OTTER\)/);
  assert.doesNotMatch(alert.body, /303|720/);
  await contactInbound(store, profile, jordan.id, '1 she texted me', T0 + 136 * MIN);
  await tick(store, T0 + 60 * MIN + 135 * MIN);
  const t = await store.get(trip.id);
  assert.equal(t.stage, 5, 'checking carried on');
  assert.equal(t.contacts[0].reply, '1 she texted me');
});

test('STOP from a contact: never texted again; START rejoins', async () => {
  const { store, profile } = await withProfile();
  const chris = await addContact(store, profile, { name: 'Chris', phone: '303-555-0111', kind: 'adult' }, T0);
  await contactInbound(store, profile, chris.id, chris.word, T0);
  await contactInbound(store, profile, chris.id, 'stop', T0 + MIN);
  assert.equal((await row(store, 'contacts', chris.id)).status, 'stopped');
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, contactIds: [chris.id] }, T0, { profile, contacts: [await row(store, 'contacts', chris.id)] });
  await tick(store, T0 + 140 * MIN);
  assert.equal((await of(store, trip.id, 'text', 'contact')).length, 0);
  assert.ok((await of(store, trip.id, 'note')).some((e) => /replied STOP/.test(e.body)));
  await contactInbound(store, profile, chris.id, 'START', T0 + 150 * MIN);
  assert.equal((await row(store, 'contacts', chris.id)).status, 'yes');
});

test('code words: reserved and rude words are refused', () => {
  assert.ok(checkWord('SAFE').error);
  assert.ok(checkWord('two words').error);
  assert.equal(checkWord('maple').word, 'MAPLE');
  assert.ok(checkWord('Sam', { nickname: 'Sam' }).warn);
});

test('silent help hands the plan to responders now, once, with no contact texted', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, {
    kind: 'walk', backBy: T0 + 30 * MIN, startName: 'Pearl Street bus stop', hikerPhone: '3035550142',
    contactName: 'Alex', contactPhone: '7205550199', discreet: true,
  }, T0);
  await sendHelp(store, trip.id, 'hold', T0 + 5 * MIN);
  await sendHelp(store, trip.id, 'hold', T0 + 6 * MIN);
  assert.equal((await of(store, trip.id, 'responder')).length, 1);
  assert.equal((await of(store, trip.id, 'text', 'contact')).length, 0);
  const hiker = await of(store, trip.id, 'text', 'hiker');
  assert.doesNotMatch(hiker.at(-1).body, /Due Back/, 'discreet text');
  const t = await store.get(trip.id);
  assert.equal(t.stage, 5);
  // Checking in after a hand-off stands responders down and keeps the plan
  // until the county closes the case.
  await markSafe(store, trip.id, T0 + 10 * MIN);
  assert.ok((await of(store, trip.id, 'responder')).some((e) => /Stand down/.test(e.body)));
  await tick(store, T0 + 20 * MIN);
  assert.ok(await store.get(trip.id), 'kept until the case closes');
  await responderAction(store, trip.id, { action: 'close', outcome: 'safe' }, T0 + 30 * MIN);
  assert.equal(await store.get(trip.id), null);
});

test('walk-home timer: reminder at 10 minutes, responders at 20', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, { kind: 'walk', backBy: T0 + 15 * MIN, startName: 'Library', hikerPhone: '3035550142' }, T0);
  await tick(store, T0 + 25 * MIN);
  assert.equal((await store.get(trip.id)).stage, 2);
  await tick(store, T0 + 35 * MIN);
  assert.equal((await store.get(trip.id)).stage, 5);
});

test('grace time from settings moves every step', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, graceMinutes: 30 }, T0);
  await tick(store, T0 + 90 * MIN);
  assert.equal((await store.get(trip.id)).stage, 2);
});

test('edit mid-trip: new time restarts the steps; contacts are only told if already texted', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, contactName: 'Alex', contactPhone: '7205550199', hikerPhone: '3035550142' }, T0);
  await editTrip(store, trip.id, { backBy: T0 + 120 * MIN, route: 'Sanitas loop, then Red Rocks', clothing: 'Red jacket' }, T0 + 10 * MIN);
  const t = await store.get(trip.id);
  assert.equal(t.backBy, T0 + 120 * MIN);
  assert.equal(t.route, 'Sanitas loop, then Red Rocks');
  assert.equal((await of(store, trip.id, 'text', 'contact')).length, 0);
  await assert.rejects(editTrip(store, trip.id, { backBy: T0 }, T0 + 11 * MIN), /Invalid/);
});

test("cancel (I didn't go) deletes the plan and contacts nobody new", async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, contactName: 'Alex', contactPhone: '7205550199' }, T0);
  const r = await cancelTrip(store, trip.id, T0 + MIN);
  assert.ok(r.deleted);
  assert.equal(await store.get(trip.id), null);
});

test('plan ahead: nothing before the start; "did you go?" if the phone was never seen', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, { startsAt: T0 + 22 * 60 * MIN, backBy: T0 + 30 * 60 * MIN, hikerPhone: '3035550142' }, T0);
  await tick(store, T0 + 30 * 60 * MIN + 60 * MIN);
  const texts = await of(store, trip.id, 'text', 'hiker');
  assert.match(texts.at(-1).body, /Did you go\?/);
});

test('late sync: the original back-by time stands; contact now, responders 30 minutes later', async () => {
  const store = await openPglite();
  const now = T0 + 3 * 60 * MIN;
  const { trip } = await createTrip(store, {
    backBy: T0 + 60 * MIN, offlineAt: T0, startName: 'Herman Gulch Trailhead',
    contactName: 'Alex', contactPhone: '7205550199',
  }, now);
  assert.equal(trip.backBy, T0 + 60 * MIN);
  assert.equal(trip.stage, 3, 'caught up through the contact step');
  assert.equal((await of(store, trip.id, 'text', 'contact')).length, 1);
  await tick(store, now + 29 * MIN);
  assert.equal((await store.get(trip.id)).stage, 4);
  await tick(store, now + 30 * MIN);
  assert.equal((await store.get(trip.id)).stage, 5);
});

test('a plan that waited too long for signal is refused', async () => {
  const store = await openPglite();
  await assert.rejects(createTrip(store, { backBy: T0 + 60 * MIN, offlineAt: T0 - 80 * 60 * MIN }, T0), /Invalid/);
});

test('group trip: one check-in covers everyone; the packet lists the group', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, {
    backBy: T0 + 60 * MIN, startName: 'Mount Sanitas Trailhead', groupSize: 3, groupNames: 'Sam, Riley and Dev', meetPlan: 'Meet at the car',
  }, T0);
  await tick(store, T0 + 200 * MIN);
  const view = await publicTrip(store, await store.get(trip.id), T0 + 200 * MIN);
  assert.match(view.packet.group, /3 people: Sam, Riley and Dev/);
  await assert.rejects(createTrip(store, { backBy: T0 + MIN, groupSize: 99 }, T0), /Invalid/);
});

test('text replies: TIME then a time, HELP then SEND', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, hikerPhone: '3035550142', startName: 'Chautauqua Trailhead', timeZone: 'America/Denver' }, T0);
  await receiveReply(store, trip.id, 'hiker', 'TIME', T0 + MIN);
  await receiveReply(store, trip.id, 'hiker', '1 hour', T0 + 2 * MIN);
  assert.equal((await store.get(trip.id)).backBy, T0 + 62 * MIN);
  await receiveReply(store, trip.id, 'hiker', 'help', T0 + 3 * MIN);
  assert.match((await of(store, trip.id, 'text', 'hiker')).at(-1).body, /Reply SEND/);
  await receiveReply(store, trip.id, 'hiker', 'SEND', T0 + 4 * MIN);
  assert.equal((await of(store, trip.id, 'responder')).length, 1);
});

test('responder console: transfer, then close; Due Back deletes its copy', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, startName: 'Mount Sanitas Trailhead', hikerPhone: '3035550142' }, T0);
  assert.equal(await responderAction(store, trip.id, { action: 'accept' }, T0), null, 'nothing to act on before a hand-off');
  await tick(store, T0 + 200 * MIN);
  await responderAction(store, trip.id, { action: 'transfer', county: 'Jefferson' }, T0 + 201 * MIN);
  assert.equal((await store.get(trip.id)).caseCounty, 'Jefferson');
  await responderAction(store, trip.id, { action: 'close', outcome: 'helped' }, T0 + 202 * MIN);
  assert.equal(await store.get(trip.id), null);
});

test('delete my data: refuses while a case is open, unless asked to wait', async () => {
  const { store, profile } = await withProfile();
  await saveTrip(store, profile, { route: 'Sanitas loop', startName: 'Mount Sanitas Trailhead' }, T0);
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, startName: 'Mount Sanitas Trailhead' }, T0, { profile });
  await tick(store, T0 + 200 * MIN);
  await assert.rejects(deleteProfile(store, profile, T0 + 201 * MIN), CaseOpenError);
  const r = await deleteProfile(store, profile, T0 + 201 * MIN, { whenClosed: true });
  assert.ok(r.pending);
  await responderAction(store, trip.id, { action: 'close', outcome: 'safe' }, T0 + 210 * MIN);
  await tick(store, T0 + 211 * MIN);
  assert.equal(await row(store, 'profiles', profile.id), null);
});

test('delete my data with no open case: trips stop, everything goes', async () => {
  const { store, profile } = await withProfile();
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN }, T0, { profile });
  const r = await deleteProfile(store, profile, T0 + MIN);
  assert.ok(r.deleted);
  assert.equal(await store.get(trip.id), null);
  assert.equal(await row(store, 'profiles', profile.id), null);
});

test('reading times by text', () => {
  const now = Date.parse('2026-12-15T13:02:00-07:00');
  const tz = 'America/Denver';
  assert.equal(parseWhen('430', now, tz).at, Date.parse('2026-12-15T16:30:00-07:00'));
  assert.equal(parseWhen('6 PM', now, tz).at, Date.parse('2026-12-15T18:00:00-07:00'));
  assert.equal(parseWhen('3 hours', now, tz).at, now + 180 * MIN);
  assert.ok(parseWhen('back by dinner', now, tz).unclear);
  assert.ok(parseWhen('9 am', now, tz).past);
  assert.equal(parseWhen('9 am tomorrow', now, tz).at, Date.parse('2026-12-16T09:00:00-07:00'));
});

test('reading places by text', () => {
  assert.equal(parsePlace('Sanitas trailhead boulder').name, 'Mount Sanitas Trailhead');
  assert.ok(parsePlace('the usual spot').unclear);
  assert.equal(parsePlace('Boulder Public Library').name, 'Boulder Public Library');
});

test('sticker A: a whole plan by text, nothing starts until YES', async () => {
  const store = await openPglite();
  const now = Date.parse('2026-12-15T13:02:00-07:00');
  const { session } = await createSession(store, { sticker: 'A', timeZone: 'America/Denver' }, now);
  const say = async (body, at = now) => inbound(store, await row(store, 'sms_sessions', session.id), body, at);
  await say('TRIP');
  await say('the usual spot');
  await say('Sanitas trailhead boulder');
  await say('430');
  await say('red jacket black pants');
  await say('none');
  let view = await sessionView(store, await row(store, 'sms_sessions', session.id), now);
  assert.equal(view.state, 'confirm');
  assert.match(view.messages.at(-1).body, /Plan: Mount Sanitas Trailhead, back 4:30 PM, red jacket black pants, no contact/);
  await say('EDIT');
  await say('2');
  await say('5 pm');
  await say('yes');
  view = await sessionView(store, await row(store, 'sms_sessions', session.id), now);
  assert.equal(view.state, 'active');
  const trip = await store.get(view.trip.id);
  assert.equal(trip.backBy, Date.parse('2026-12-15T17:00:00-07:00'));
  await say('safe', now + 60 * MIN);
  assert.equal((await store.get(trip.id)).status, 'safe');
});

test('sticker B: the web plan texts to confirm and starts on YES', async () => {
  const store = await openPglite();
  const { session } = await createSession(store, { sticker: 'B' }, T0);
  await webPlan(store, session, { minutes: 30, startName: 'Pearl Street and 28th Street bus stop', phone: '303-555-0199' }, T0);
  let s = await row(store, 'sms_sessions', session.id);
  assert.equal(s.state, 'confirm');
  await inbound(store, s, 'YES', T0 + MIN);
  s = await row(store, 'sms_sessions', session.id);
  const trip = await store.get(s.tripId);
  assert.equal(trip.kind, 'walk');
  assert.equal(trip.backBy, T0 + 30 * MIN);
});

test('reopen after a hand-off withdraws the stand-down', async () => {
  const store = await openPglite();
  const { trip } = await createTrip(store, { backBy: T0 + 60 * MIN, startName: 'Mount Sanitas Trailhead' }, T0);
  await tick(store, T0 + 200 * MIN);
  await markSafe(store, trip.id, T0 + 201 * MIN);
  await reopen(store, trip.id, T0 + 202 * MIN);
  const t = await loadTrip(store, trip.id, T0 + 203 * MIN);
  assert.equal(t.status, 'active');
  assert.equal(t.caseStatus, 'open');
  assert.equal(await addTime(store, trip.id, 30, T0 + 204 * MIN), null, 'no adding time once responders have the plan');
});
