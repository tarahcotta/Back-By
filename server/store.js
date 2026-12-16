// Postgres storage. In production this is a hosted Postgres (Neon, from the
// Vercel Marketplace) through the `pg` driver. Locally and in tests it is
// PGlite, Postgres compiled to WebAssembly, so there is no database to
// install. Both speak the same SQL.

const TRIP_FIELDS = [
  'id', 'tokenHash', 'createdAt', 'status', 'practice', 'backBy', 'startName',
  'startCounty', 'hikerName', 'hikerPhone', 'contactName', 'contactPhone',
  'stage', 'safeAt', 'deleteAt', 'contactReply', 'contactTold', 'timeZone',
];
const col = (f) => f.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const COLS = TRIP_FIELDS.map(col);
const NUMBER_FIELDS = new Set(['createdAt', 'backBy', 'stage', 'safeAt', 'deleteAt']);

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS trips (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'safe')),
    practice BOOLEAN NOT NULL DEFAULT FALSE,
    back_by BIGINT NOT NULL,
    start_name TEXT,
    start_county TEXT,
    hiker_name TEXT,
    hiker_phone TEXT,
    contact_name TEXT,
    contact_phone TEXT,
    stage INTEGER NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 5),
    safe_at BIGINT,
    delete_at BIGINT,
    contact_reply TEXT,
    contact_told BOOLEAN NOT NULL DEFAULT FALSE,
    time_zone TEXT
  );
  CREATE INDEX IF NOT EXISTS trips_active ON trips (back_by) WHERE status = 'active';
  CREATE INDEX IF NOT EXISTS trips_expiring ON trips (delete_at) WHERE status = 'safe';
  CREATE TABLE IF NOT EXISTS events (
    id BIGSERIAL PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
    at BIGINT NOT NULL,
    kind TEXT NOT NULL,
    party TEXT NOT NULL,
    body TEXT NOT NULL,
    data JSONB
  );
  CREATE INDEX IF NOT EXISTS events_trip ON events (trip_id, id);
`;

function toTrip(row) {
  if (!row) return null;
  const t = {};
  for (const f of TRIP_FIELDS) {
    const v = row[col(f)];
    t[f] = NUMBER_FIELDS.has(f) && v !== null && v !== undefined ? Number(v) : v;
  }
  t.practice = !!t.practice;
  t.contactTold = !!t.contactTold;
  return t;
}
const values = (t) => TRIP_FIELDS.map((f) => (t[f] === undefined ? null : t[f]));

// Queries that work inside or outside a transaction. `q` is (sql, params).
function queries(q) {
  return {
    async insert(trip) {
      await q(`INSERT INTO trips (${COLS.join(', ')}) VALUES (${COLS.map((_, i) => `$${i + 1}`).join(', ')})`, values(trip));
    },
    async save(trip) {
      const sets = COLS.slice(1).map((c, i) => `${c} = $${i + 2}`).join(', ');
      await q(`UPDATE trips SET ${sets} WHERE id = $1`, values(trip));
    },
    async get(id) {
      const { rows } = await q('SELECT * FROM trips WHERE id = $1', [id]);
      return toTrip(rows[0]);
    },
    // Locks the trip until the transaction ends, so the cron and a phone
    // tapping "I'm safe" at the same moment can't both act on it.
    async lock(id) {
      const { rows } = await q('SELECT * FROM trips WHERE id = $1 FOR UPDATE', [id]);
      return toTrip(rows[0]);
    },
    async addEvent(tripId, e) {
      await q('INSERT INTO events (trip_id, at, kind, party, body, data) VALUES ($1, $2, $3, $4, $5, $6)',
        [tripId, e.at, e.kind, e.party, e.body, e.data ? JSON.stringify(e.data) : null]);
    },
    async events(tripId) {
      const { rows } = await q('SELECT * FROM events WHERE trip_id = $1 ORDER BY id', [tripId]);
      return rows.map((r) => ({
        id: Number(r.id), at: Number(r.at), kind: r.kind, party: r.party, body: r.body,
        data: typeof r.data === 'string' ? JSON.parse(r.data) : r.data,
      }));
    },
  };
}

// `db` is { exec(sql), query(sql, params), transaction(fn), close() }.
// transaction's fn gets a query function bound to one connection.
function makeStore(db) {
  let ready = null;
  const init = () => (ready ||= db.exec(SCHEMA));
  const store = {};
  for (const [name, fn] of Object.entries(queries((s, p) => db.query(s, p)))) {
    store[name] = async (...args) => { await init(); return fn(...args); };
  }
  return Object.assign(store, {
    init,
    // Active trips past their back-by time that still have steps left.
    async dueTripIds(now) {
      await init();
      const { rows } = await db.query(
        "SELECT id FROM trips WHERE status = 'active' AND back_by <= $1 AND stage < 5", [now]);
      return rows.map((r) => r.id);
    },
    // Deletes plans whose 5-minute undo window has closed, and plans never
    // checked in whose back-by time is older than `oldestBackBy`. Events go
    // with them.
    async deleteExpired(now, oldestBackBy) {
      await init();
      await db.query("DELETE FROM trips WHERE status = 'safe' AND delete_at <= $1", [now]);
      if (oldestBackBy != null) {
        await db.query("DELETE FROM trips WHERE status = 'active' AND back_by <= $1", [oldestBackBy]);
      }
    },
    async transaction(fn) {
      await init();
      return db.transaction((q) => fn(queries(q)));
    },
    close: () => db.close(),
  });
}

export async function openPglite(dataDir) {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dataDir) (await import('node:fs')).mkdirSync(dataDir, { recursive: true });
  const pg = dataDir ? new PGlite(dataDir) : new PGlite();
  // PGlite runs one thing at a time; a queue keeps each transaction whole.
  let queue = Promise.resolve();
  const serial = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };
  return makeStore({
    exec: (sql) => serial(() => pg.exec(sql)),
    query: (sql, params) => serial(() => pg.query(sql, params)),
    transaction: (fn) => serial(() => pg.transaction((tx) => fn((s, p) => tx.query(s, p)))),
    close: () => pg.close(),
  });
}

export async function openPostgres(connectionString) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(20, (v) => Number(v)); // BIGINT millisecond times
  const pool = new pg.Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000 });
  return makeStore({
    exec: (sql) => pool.query(sql),
    query: (sql, params) => pool.query(sql, params),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn((s, p) => client.query(s, p));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  });
}

// Picks the database from the environment: DATABASE_URL in production,
// a local PGlite folder otherwise. One per running instance.
// Vercel adds a prefix to the name when a store is connected with one
// (for example DUE_BACK_DB_DATABASE_URL), so any name ending in
// DATABASE_URL counts. The plain name wins.
export function databaseUrl(env = process.env) {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const key = Object.keys(env).sort().find((k) => k.endsWith('_DATABASE_URL') && k !== 'TEST_DATABASE_URL' && env[k]);
  return key ? env[key] : '';
}

let shared = null;
export function openStore() {
  const url = databaseUrl();
  if (process.env.VERCEL && !url) {
    return Promise.reject(new Error('DATABASE_URL is not set. Connect a Postgres database to the Vercel project.'));
  }
  shared ||= url
    ? openPostgres(url)
    : openPglite(process.env.PGLITE_DIR || '.data/pglite');
  return shared;
}
