// Local server. Uses PGlite (Postgres in WebAssembly, saved in .data/)
// unless DATABASE_URL points at a real Postgres.
import { createServer } from 'node:http';
import { openStore } from './store.js';
import { createHandler } from './app.js';
import { tick } from './trips.js';
import { remindSessions } from './sms.js';

const port = Number(process.env.PORT || 3000);

// The server-side clock, every 5 seconds. On Vercel a cron does this
// once a minute instead (see api/cron.js).
setInterval(async () => {
  try { await tick(await openStore(), Date.now(), remindSessions); } catch (err) { console.error('Clock tick failed', err); }
}, 5000);

createServer(createHandler(openStore)).listen(port, () => {
  console.log(`Due Back is running at http://localhost:${port}`);
});
