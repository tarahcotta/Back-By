import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../server/store.js';
import { createTrip, tick, markSafe, reopen, addTime, receiveReply, checkToken } from '../server/trips.js';

const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-15T09:00:00-07:00');

function setup(extra = {}) {
  const store = openStore(':memory:');
  const { trip, token } = createTrip(store, {
    backBy: T0 + 4 * 60 * MIN,
    hikerName: 'Sam', hikerPhone: '303-555-0142',
    contactName: 'Alex', contactPhone: '(720) 555-0199',
    startName: 'Herman Gulch Trailhead',
    ...extra,
  }, T0);
  return { store, id: trip.id, token, backBy: trip.backBy };
}
const texts = (store, id, party) => store.events(id).filter((e) => e.kind === 'text' && e.party === party);

test('only the back-by time is required', () => {
  const store = openStore(':memory:');
  const { trip } = createTrip(store, { backBy: T0 + MIN }, T0);
  assert.equal(trip.status, 'active');
  assert.throws(() => createTrip(store, {}, T0), /Invalid/);
  assert.throws(() => createTrip(store, { backBy: T0 - MIN }, T0), /Invalid/);
});

test('token check', () => {
  const { store, id, token } = setup();
  assert.ok(checkToken(store.get(id), token));
  assert.ok(!checkToken(store.get(id), 'wrong'));
});

test('nothing happens before the back-by time', () => {
  const { store, id, backBy } = setup();
  tick(store, backBy - 1);
  assert.equal(store.get(id).stage, 0);
});

test('escalation runs in order, on the server clock', () => {
  const { store, id, backBy } = setup();
  tick(store, backBy);
  assert.equal(store.get(id).stage, 1);
  assert.equal(texts(store, id, 'contact').length, 0);
  tick(store, backBy + 60 * MIN);
  assert.equal(store.get(id).stage, 2);
  assert.equal(texts(store, id, 'hiker').length, 2); // trip saved + nudge
  tick(store, backBy + 75 * MIN);
  assert.equal(texts(store, id, 'contact').length, 1);
  tick(store, backBy + 105 * MIN);
  assert.equal(store.events(id).filter((e) => e.kind === 'call').length, 1);
  tick(store, backBy + 135 * MIN);
  const handoff = store.events(id).find((e) => e.kind === 'responder');
  assert.ok(handoff);
  assert.equal(handoff.data.county, 'Clear Creek');
  tick(store, backBy + 500 * MIN);
  assert.equal(store.events(id).filter((e) => e.kind === 'responder').length, 1, 'each step runs once');
});

test('no starting point: responders are never alerted, contact is told why', () => {
  const { store, id, backBy } = setup({ startName: '' });
  tick(store, backBy + 135 * MIN);
  assert.equal(store.events(id).filter((e) => e.kind === 'responder').length, 0);
  assert.match(texts(store, id, 'contact').at(-1).body, /can't send search and rescue/);
});

test("I'm safe stops escalation and tells the contact who was already texted", () => {
  const { store, id, backBy } = setup();
  tick(store, backBy + 80 * MIN);
  markSafe(store, store.get(id), backBy + 81 * MIN);
  tick(store, backBy + 85 * MIN);
  assert.equal(store.get(id).stage, 3);
  assert.equal(store.get(id).status, 'safe');
  assert.match(texts(store, id, 'contact').at(-1).body, /checked in safe/);
});

test("I'm safe before the contact step doesn't text the contact", () => {
  const { store, id, backBy } = setup();
  markSafe(store, store.get(id), backBy - MIN);
  assert.equal(texts(store, id, 'contact').length, 0);
});

test('reopen works for 5 minutes, sends nothing, then the plan is deleted', () => {
  const { store, id, backBy } = setup();
  const safeAt = backBy - 10 * MIN;
  markSafe(store, store.get(id), safeAt);
  const before = store.events(id).filter((e) => e.kind === 'text').length;
  assert.ok(reopen(store, store.get(id), safeAt + 4 * MIN));
  assert.equal(store.events(id).filter((e) => e.kind === 'text').length, before);
  markSafe(store, store.get(id), safeAt + 5 * MIN);
  assert.equal(reopen(store, store.get(id), safeAt + 10 * MIN), null);
  tick(store, safeAt + 10 * MIN);
  assert.equal(store.get(id), null);
  assert.equal(store.events(id).length, 0);
});

test('add time restarts the steps from the new back-by time', () => {
  const { store, id, backBy } = setup();
  tick(store, backBy + 80 * MIN);
  addTime(store, store.get(id), 60, backBy + 80 * MIN);
  const trip = store.get(id);
  assert.equal(trip.stage, 0);
  assert.equal(trip.backBy, backBy + 140 * MIN);
  assert.match(texts(store, id, 'contact').at(-1).body, /added more time/);
});

test('text replies: SAFE and REOPEN from the hiker; a contact reply never pauses escalation', () => {
  const { store, id, backBy } = setup();
  tick(store, backBy + 76 * MIN);
  receiveReply(store, store.get(id), 'contact', '1', backBy + 77 * MIN);
  tick(store, backBy + 135 * MIN);
  const handoff = store.events(id).find((e) => e.kind === 'responder');
  assert.equal(handoff.data.contactReply, '1');
  receiveReply(store, store.get(id), 'hiker', 'safe', backBy + 140 * MIN);
  assert.equal(store.get(id).status, 'safe');
  receiveReply(store, store.get(id), 'hiker', 'REOPEN', backBy + 141 * MIN);
  assert.equal(store.get(id).status, 'active');
});

test('practice trips run the steps a minute apart', () => {
  const { store, id, backBy } = setup({ practice: true });
  tick(store, backBy + 4 * MIN);
  assert.equal(store.get(id).stage, 5);
});
