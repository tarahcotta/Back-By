// The server-side clock on Vercel. A cron in vercel.json calls this once a
// minute. Vercel sends CRON_SECRET in the Authorization header; anyone
// else gets a 401.
import { timingSafeEqual } from 'node:crypto';
import { openStore } from '../server/store.js';
import { tick } from '../server/trips.js';
import { remindSessions } from '../server/sms.js';

function authorized(header) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const a = Buffer.from(String(header || ''));
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (!authorized(req.headers.authorization)) {
    res.statusCode = 401;
    return res.end('Unauthorized');
  }
  const started = Date.now();
  try {
    await tick(await openStore(), started, remindSessions);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, ms: Date.now() - started }));
  } catch (err) {
    console.error('Cron tick failed', err);
    res.statusCode = 500;
    res.end('Tick failed');
  }
}
