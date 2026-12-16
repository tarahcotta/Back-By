// The backup escalation clock, run as a Neon Function.
//
// The main clock is the Vercel cron at /api/cron. This one runs the same
// check on Neon's own scheduler, next to the database, so escalation keeps
// going if a Vercel cron run is skipped. Running both is safe: each trip
// row is locked while a step runs and trip.stage records how far it got,
// so a step is never sent twice.
//
// The Function's URL is public. Only a Neon schedule trigger delivery is
// accepted: Neon's proxy strips x-neon-* headers from outside requests,
// so parseTriggerDelivery rejects anyone else with a 401.
import { parseTriggerDelivery } from '@neon/functions/triggers';
import { openPostgres } from '../server/store.js';
import { tick } from '../server/trips.js';
import { remindSessions } from '../server/sms.js';

// Neon injects DATABASE_URL. There is deliberately no fallback: without it
// the clock must fail loudly rather than check an empty local database.
let shared = null;
const productionStore = () => {
  const url = process.env.DATABASE_URL;
  if (!url) return Promise.reject(new Error('DATABASE_URL is not set on this Neon branch.'));
  return (shared ||= openPostgres(url));
};

export async function handle(request, { openStore = productionStore, now = Date.now } = {}) {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  }
  const parsed = await parseTriggerDelivery(request);
  if (!parsed.ok) {
    return new Response(parsed.error, { status: parsed.error === 'invalid_body' ? 400 : 401 });
  }
  if (parsed.invocation.type !== 'schedule') {
    return new Response('Only schedule triggers run the clock', { status: 400 });
  }
  const started = now();
  try {
    await tick(await openStore(), started, remindSessions);
    const ms = now() - started;
    // Neon's function logs don't record status codes, so say it here.
    console.log(`Backup clock tick ok in ${ms} ms (invocation ${parsed.invocation.invocationId})`);
    return Response.json({ ok: true, ms });
  } catch (err) {
    console.error('Backup clock tick failed', err);
    return new Response('Tick failed', { status: 500 });
  }
}

export default handle;
