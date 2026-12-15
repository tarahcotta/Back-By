import { createServer } from 'node:http';
import { openStore } from './store.js';
import { createHandler } from './app.js';
import { tick } from './trips.js';

const port = Number(process.env.PORT || 3000);
const store = openStore(process.env.DATABASE_PATH || 'due-back.db');

// The server-side clock: checks every trip every 5 seconds, so escalation
// runs even when the phone is off or out of signal.
setInterval(() => {
  try { tick(store, Date.now()); } catch (err) { console.error('Clock tick failed', err); }
}, 5000);

createServer(createHandler(store)).listen(port, () => {
  console.log(`Due Back is running at http://localhost:${port}`);
});
