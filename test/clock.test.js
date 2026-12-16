import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPglite } from '../server/store.js';
import { createTrip, tick } from '../server/trips.js';
import { handle } from '../neon/clock.js';

const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-15T09:00:00-07:00');

const delivery = (id = 'inv-1', headerId = id) => new Request('https://clock.example/', {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(headerId ? { 'x-neon-trigger-invocation-id': headerId } : {}) },
  body: JSON.stringify({
    version: 1, invocation_id: id,
    trigger: { type: 'schedule', id: 'trigger-1', name: 'clock-every-minute' },
    data: { scheduled_at: '2026-12-15T20:00:00Z' },
  }),
});

async function lateTrip() {
  const store = await openPglite();
  const { trip } = await createTrip(store, {
    backBy: T0 + 60 * MIN, hikerName: 'Sam', hikerPhone: '303-555-0142',
    contactName: 'Alex', contactPhone: '(720) 555-0199', startName: 'Herman Gulch Trailhead',
  }, T0);
  return { store, id: trip.id, backBy: trip.backBy };
}

test('a schedule delivery runs the steps that are due', async () => {
  const { store, id, backBy } = await lateTrip();
  const now = backBy + 80 * MIN; // past steps 1 to 3
  const res = await handle(delivery(), { openStore: async () => store, now: () => now });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
  assert.equal((await store.get(id)).stage, 3);
});

test('running alongside the Vercel clock sends each step once', async () => {
  const { store, id, backBy } = await lateTrip();
  const now = backBy + 80 * MIN;
  const before = (await store.events(id)).length;
  await Promise.all([
    handle(delivery('a'), { openStore: async () => store, now: () => now }),
    tick(store, now),
    handle(delivery('b'), { openStore: async () => store, now: () => now }),
  ]);
  const once = (await store.events(id)).length;
  await handle(delivery('c'), { openStore: async () => store, now: () => now });
  assert.equal((await store.events(id)).length, once, 'a repeat run adds nothing');
  assert.ok(once > before);
  assert.equal((await store.get(id)).stage, 3);
});

test('anything other than a Neon trigger delivery is refused', async () => {
  const { store, id, backBy } = await lateTrip();
  const opts = { openStore: async () => store, now: () => backBy + 80 * MIN };
  assert.equal((await handle(delivery('x', null), opts)).status, 401);
  assert.equal((await handle(delivery('x', 'other'), opts)).status, 401);
  assert.equal((await handle(new Request('https://clock.example/'), opts)).status, 405);
  const bad = new Request('https://clock.example/', { method: 'POST', headers: { 'x-neon-trigger-invocation-id': 'x' }, body: 'not json' });
  assert.equal((await handle(bad, opts)).status, 400);
  assert.equal((await store.get(id)).stage, 0, 'nothing ran');
});

test('without DATABASE_URL the clock fails instead of using an empty database', async () => {
  const saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  const errors = [];
  const orig = console.error; console.error = (...a) => errors.push(a);
  try {
    assert.equal((await handle(delivery())).status, 500);
  } finally {
    console.error = orig;
    if (saved !== undefined) process.env.DATABASE_URL = saved;
  }
  assert.match(String(errors[0][1]), /DATABASE_URL is not set/);
});
