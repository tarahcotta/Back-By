import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPglite, openPostgres } from '../server/store.js';

// Runs on PGlite by default. Set TEST_DATABASE_URL to run the same tests
// against a real Postgres, which also exercises row locking for real.
let shared = null;
const openTestStore = () => (process.env.TEST_DATABASE_URL
  ? (shared ||= openPostgres(process.env.TEST_DATABASE_URL))
  : openPglite());
test.after(async () => { if (shared) (await shared).close(); });
import {
  createTrip, tick, markSafe, reopen, addTime, receiveReply, checkToken, loadTrip,
} from '../server/trips.js';

const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-15T09:00:00-07:00');

async function setup(extra = {}) {
  const store = await openTestStore();
  const { trip, token } = await createTrip(store, {
    backBy: T0 + 4 * 60 * MIN,
    hikerName: 'Sam', hikerPhone: '303-555-0142',
    contactName: 'Alex', contactPhone: '(720) 555-0199',
    startName: 'Herman Gulch Trailhead',
    ...extra,
  }, T0);
  return { store, id: trip.id, token, backBy: trip.backBy };
}
const of = async (store, id, kind, party) =>
  (await store.events(id)).filter((e) => e.kind === kind && (!party || e.party === party));

test('only the back-by time is required', async () => {
  const store = await openTestStore();
  const { trip } = await createTrip(store, { backBy: T0 + MIN }, T0);
  assert.equal(trip.status, 'active');
  await assert.rejects(createTrip(store, {}, T0), /Invalid/);
  await assert.rejects(createTrip(store, { backBy: T0 - MIN }, T0), /Invalid/);
});

test('token check', async () => {
  const { store, id, token } = await setup();
  assert.ok(checkToken(await store.get(id), token));
  assert.ok(!checkToken(await store.get(id), 'wrong'));
});

test('nothing happens before the back-by time', async () => {
  const { store, id, backBy } = await setup();
  await tick(store, backBy - 1);
  assert.equal((await store.get(id)).stage, 0);
});

test('escalation runs in order, on the server clock', async () => {
  const { store, id, backBy } = await setup();
  await tick(store, backBy);
  assert.equal((await store.get(id)).stage, 1);
  assert.equal((await of(store, id, 'text', 'contact')).length, 0);
  await tick(store, backBy + 60 * MIN);
  assert.equal((await store.get(id)).stage, 2);
  assert.equal((await of(store, id, 'text', 'hiker')).length, 2); // trip saved + reminder
  await tick(store, backBy + 75 * MIN);
  assert.equal((await of(store, id, 'text', 'contact')).length, 1);
  await tick(store, backBy + 105 * MIN);
  assert.equal((await of(store, id, 'call')).length, 1);
  await tick(store, backBy + 135 * MIN);
  const [handoff] = await of(store, id, 'responder');
  assert.equal(handoff.data.county, 'Clear Creek');
  await tick(store, backBy + 500 * MIN);
  assert.equal((await of(store, id, 'responder')).length, 1, 'each step runs once');
});

test('the cron and a phone request at the same moment run each step once', async () => {
  const { store, id, backBy } = await setup();
  const at = backBy + 135 * MIN;
  await Promise.all([tick(store, at), loadTrip(store, id, at), tick(store, at), loadTrip(store, id, at)]);
  assert.equal((await of(store, id, 'responder')).length, 1);
  assert.equal((await of(store, id, 'call')).length, 1);
});

test('no starting point: responders are never alerted, contact is told why', async () => {
  const { store, id, backBy } = await setup({ startName: '' });
  await tick(store, backBy + 135 * MIN);
  assert.equal((await of(store, id, 'responder')).length, 0);
  assert.match((await of(store, id, 'text', 'contact')).at(-1).body, /can't send search and rescue/);
});

test("I'm safe stops escalation and tells the contact who was already texted", async () => {
  const { store, id, backBy } = await setup();
  await tick(store, backBy + 80 * MIN);
  await markSafe(store, id, backBy + 81 * MIN);
  await tick(store, backBy + 85 * MIN);
  const trip = await store.get(id);
  assert.equal(trip.stage, 3);
  assert.equal(trip.status, 'safe');
  assert.match((await of(store, id, 'text', 'contact')).at(-1).body, /checked in safe/);
});

test("I'm safe before the contact step doesn't text the contact", async () => {
  const { store, id, backBy } = await setup();
  await markSafe(store, id, backBy - MIN);
  assert.equal((await of(store, id, 'text', 'contact')).length, 0);
});

test('reopen works for 5 minutes, sends nothing, then the plan is deleted', async () => {
  const { store, id, backBy } = await setup();
  const safeAt = backBy - 10 * MIN;
  await markSafe(store, id, safeAt);
  const before = (await of(store, id, 'text')).length;
  assert.ok(await reopen(store, id, safeAt + 4 * MIN));
  assert.equal((await of(store, id, 'text')).length, before);
  await markSafe(store, id, safeAt + 5 * MIN);
  assert.equal(await reopen(store, id, safeAt + 10 * MIN), null);
  await tick(store, safeAt + 10 * MIN);
  assert.equal(await store.get(id), null);
  assert.equal((await store.events(id)).length, 0);
});

test('a phone asking after the undo window gets nothing, even before the cron runs', async () => {
  const { store, id, backBy } = await setup();
  await markSafe(store, id, backBy - 10 * MIN);
  assert.equal(await loadTrip(store, id, backBy - 4 * MIN), null);
});

test('add time restarts the steps from the new back-by time', async () => {
  const { store, id, backBy } = await setup();
  await tick(store, backBy + 80 * MIN);
  await addTime(store, id, 60, backBy + 80 * MIN);
  const trip = await store.get(id);
  assert.equal(trip.stage, 0);
  assert.equal(trip.backBy, backBy + 140 * MIN);
  assert.match((await of(store, id, 'text', 'contact')).at(-1).body, /added more time/);
});

test('text replies: SAFE and REOPEN from the hiker; a contact reply never pauses escalation', async () => {
  const { store, id, backBy } = await setup();
  await tick(store, backBy + 76 * MIN);
  await receiveReply(store, id, 'contact', '1', backBy + 77 * MIN);
  await tick(store, backBy + 135 * MIN);
  const [handoff] = await of(store, id, 'responder');
  assert.equal(handoff.data.replies[0].reply, '1');
  await receiveReply(store, id, 'hiker', 'safe', backBy + 140 * MIN);
  assert.equal((await store.get(id)).status, 'safe');
  await receiveReply(store, id, 'hiker', 'REOPEN', backBy + 141 * MIN);
  assert.equal((await store.get(id)).status, 'active');
});

test('practice trips run the steps a minute apart', async () => {
  const { store, id, backBy } = await setup({ practice: true });
  await tick(store, backBy + 4 * MIN);
  assert.equal((await store.get(id)).stage, 5);
});

test('a plan never checked in is deleted 7 days after its back-by time', async () => {
  const { store, id, backBy } = await setup();
  await tick(store, backBy + 7 * 24 * 60 * MIN - MIN);
  assert.ok(await store.get(id), 'kept for the full 7 days');
  await tick(store, backBy + 7 * 24 * 60 * MIN);
  assert.equal(await store.get(id), null);
});

test('coordinates alone are a starting point: responders get them in the packet', async () => {
  const { store, id, backBy } = await setup({ startName: '', startLat: '39.70370', startLon: '-105.85406' });
  const saved = await store.get(id);
  assert.equal(saved.startLat, 39.7037);
  assert.equal(saved.startLon, -105.85406);
  await tick(store, backBy + 135 * MIN);
  const [handoff] = await of(store, id, 'responder');
  assert.ok(handoff);
  assert.equal(handoff.data.coordinates, '39.70370, -105.85406');
  assert.match(handoff.data.mapLink, /^https:\/\/www\.openstreetmap\.org\/\?mlat=39\.70370&mlon=-105\.85406/);
  assert.match(handoff.data.nextStep, /check the coordinates 39\.70370, -105\.85406 for their car/);
  assert.match((await of(store, id, 'text', 'contact'))[0].body, /late back from 39\.7037,-105\.8541\./);
});

test('a missing minus sign in the longitude is refused, not guessed', async () => {
  await assert.rejects(setup({ startLat: '39.7037', startLon: '105.85406' }),
    (err) => /minus sign/.test(err.fields.startLon));
});
