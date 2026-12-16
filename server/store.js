// Postgres storage. In production this is a hosted Postgres (Neon, from the
// Vercel Marketplace) through the `pg` driver. Locally and in tests it is
// PGlite, Postgres compiled to WebAssembly, so there is no database to
// install. Both speak the same SQL.

const TRIP_FIELDS = [
  'id', 'tokenHash', 'createdAt', 'status', 'practice', 'backBy', 'startName',
  'startCounty', 'hikerName', 'hikerPhone', 'contactName', 'contactPhone',
  'stage', 'safeAt', 'deleteAt', 'contactReply', 'contactTold', 'timeZone',
  // Added for the full set of flows (16 Dec 2026).
  'profileId', 'smsSessionId', 'kind', 'discreet', 'under18', 'startsAt',
  'graceMinutes', 'lateSyncAt', 'lastSeenAt', 'contacts', 'route', 'car',
  'clothing', 'groupSize', 'groupNames', 'meetPlan', 'helpAt', 'helpVia',
  'caseCounty', 'caseStatus', 'awaiting', 'originalBackBy',
  // Starting-point coordinates (16 Dec 2026).
  'startLat', 'startLon',
];
const col = (f) => f.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const COLS = TRIP_FIELDS.map(col);
const NUMBER_FIELDS = new Set([
  'createdAt', 'backBy', 'stage', 'safeAt', 'deleteAt', 'startsAt', 'graceMinutes',
  'lateSyncAt', 'lastSeenAt', 'groupSize', 'helpAt', 'originalBackBy', 'startLat', 'startLon',
]);
const BOOL_FIELDS = ['practice', 'contactTold', 'discreet', 'under18'];
const JSON_FIELDS = new Set(['contacts']);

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

  ALTER TABLE trips ADD COLUMN IF NOT EXISTS profile_id TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS sms_session_id TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'trip';
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS discreet BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS under18 BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS starts_at BIGINT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS grace_minutes INTEGER;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS late_sync_at BIGINT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS last_seen_at BIGINT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS contacts JSONB;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS route TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS car TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS clothing TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS group_size INTEGER;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS group_names TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS meet_plan TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS help_at BIGINT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS help_via TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS case_county TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS case_status TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS awaiting TEXT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS original_back_by BIGINT;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS start_lat DOUBLE PRECISION;
  ALTER TABLE trips ADD COLUMN IF NOT EXISTS start_lon DOUBLE PRECISION;
  CREATE INDEX IF NOT EXISTS trips_profile ON trips (profile_id);

  -- A person's settings and trusted contacts, kept on Due Back so contacts
  -- can say yes by text. No account: the phone holds a random token.
  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    under18 BOOLEAN,
    name TEXT,
    phone TEXT,
    phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
    pending_phone TEXT,
    code_hash TEXT,
    code_expires BIGINT,
    code_sent_at BIGINT,
    code_attempts INTEGER NOT NULL DEFAULT 0,
    grace_minutes INTEGER NOT NULL DEFAULT 60,
    text_checkin BOOLEAN NOT NULL DEFAULT FALSE,
    discreet BOOLEAN NOT NULL DEFAULT FALSE,
    delete_pending BOOLEAN NOT NULL DEFAULT FALSE
  );
  CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('adult', 'friend')),
    nickname TEXT,
    word TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('waiting', 'yes', 'no', 'stopped')),
    invited_at BIGINT NOT NULL,
    answered_at BIGINT,
    shared BOOLEAN NOT NULL DEFAULT FALSE
  );
  CREATE INDEX IF NOT EXISTS contacts_profile ON contacts (profile_id);
  CREATE TABLE IF NOT EXISTS saved_trips (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    data JSONB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS saved_trips_profile ON saved_trips (profile_id);
  -- The sticker text path: a conversation with someone who has no app.
  CREATE TABLE IF NOT EXISTS sms_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    sticker TEXT NOT NULL,
    phone TEXT,
    state TEXT NOT NULL,
    draft JSONB NOT NULL,
    trip_id TEXT,
    reminded BOOLEAN NOT NULL DEFAULT FALSE
  );
  -- Simulated texts that aren't about one trip: codes, invites, opt-ins,
  -- and the sticker conversations. Owned by a profile or a session.
  CREATE TABLE IF NOT EXISTS messages (
    id BIGSERIAL PRIMARY KEY,
    profile_id TEXT REFERENCES profiles (id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sms_sessions (id) ON DELETE CASCADE,
    at BIGINT NOT NULL,
    kind TEXT NOT NULL,
    party TEXT NOT NULL,
    contact_id TEXT,
    body TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_profile ON messages (profile_id, id);
  CREATE INDEX IF NOT EXISTS messages_session ON messages (session_id, id);
`;

function toTrip(row) {
  if (!row) return null;
  const t = {};
  for (const f of TRIP_FIELDS) {
    const v = row[col(f)];
    if (NUMBER_FIELDS.has(f) && v !== null && v !== undefined) t[f] = Number(v);
    else if (JSON_FIELDS.has(f) && typeof v === 'string') t[f] = JSON.parse(v);
    else t[f] = v === undefined ? null : v;
  }
  for (const f of BOOL_FIELDS) t[f] = !!t[f];
  t.kind ||= 'trip';
  // Trips saved before contact lists existed had one contact in columns.
  if (!Array.isArray(t.contacts)) {
    t.contacts = t.contactPhone ? [{
      id: null, name: t.contactName, phone: t.contactPhone, kind: 'adult',
      told: t.contactTold, reply: t.contactReply,
    }] : [];
  }
  return t;
}
const values = (t) => TRIP_FIELDS.map((f) => {
  const v = t[f] === undefined ? null : t[f];
  return JSON_FIELDS.has(f) && v !== null ? JSON.stringify(v) : v;
});

const camel = (c) => c.replace(/_([a-z0-9])/g, (_, x) => x.toUpperCase());
const NUMERIC_COLS = /(_at|_expires|_minutes|_attempts)$/;
function fromRow(row) {
  if (!row) return null;
  const o = {};
  for (const [k, v] of Object.entries(row)) {
    o[camel(k)] = v !== null && NUMERIC_COLS.test(k) && typeof v !== 'boolean' ? Number(v) : v;
  }
  if (typeof o.data === 'string') o.data = JSON.parse(o.data);
  if (typeof o.draft === 'string') o.draft = JSON.parse(o.draft);
  return o;
}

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
    async deleteTrip(id) {
      await q('DELETE FROM trips WHERE id = $1', [id]);
    },
    // Simple tables (profiles, contacts, saved trips, sessions) go through
    // these, with camelCase fields mapped to snake_case columns.
    async row(table, id, forUpdate = false) {
      const { rows } = await q(`SELECT * FROM ${table} WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
      return fromRow(rows[0]);
    },
    async rows(table, where, params) {
      const { rows } = await q(`SELECT * FROM ${table} WHERE ${where} ORDER BY created_at`, params);
      return rows.map(fromRow);
    },
    async put(table, obj) {
      const keys = Object.keys(obj);
      const cols = keys.map(col);
      const vals = keys.map((k) => (obj[k] !== null && typeof obj[k] === 'object' ? JSON.stringify(obj[k]) : obj[k]));
      await q(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
        ON CONFLICT (id) DO UPDATE SET ${cols.slice(1).map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`, vals);
    },
    async remove(table, id) {
      await q(`DELETE FROM ${table} WHERE id = $1`, [id]);
    },
    async addMessage(m) {
      await q('INSERT INTO messages (profile_id, session_id, at, kind, party, contact_id, body) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [m.profileId || null, m.sessionId || null, m.at, m.kind, m.party, m.contactId || null, m.body]);
    },
    async messages(owner, id) {
      const { rows } = await q(`SELECT * FROM messages WHERE ${owner === 'session' ? 'session_id' : 'profile_id'} = $1 ORDER BY id`, [id]);
      return rows.map((r) => ({ id: Number(r.id), at: Number(r.at), kind: r.kind, party: r.party, contactId: r.contact_id, body: r.body }));
    },
    async profileTrips(profileId) {
      const { rows } = await q('SELECT * FROM trips WHERE profile_id = $1 ORDER BY created_at', [profileId]);
      return rows.map(toTrip);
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
    // Deletes plans whose 5-minute undo window has closed. Events go with
    // them. Also deletes trips nobody ever checked in on, a week after their
    // back-by time, and sticker conversations that never became a trip.
    async deleteExpired(now) {
      await init();
      await db.query("DELETE FROM trips WHERE status = 'safe' AND delete_at <= $1", [now]);
      await db.query("DELETE FROM trips WHERE status = 'active' AND back_by <= $1", [now - 7 * 24 * 3600 * 1000]);
      await db.query('DELETE FROM sms_sessions WHERE trip_id IS NULL AND updated_at <= $1', [now - 24 * 3600 * 1000]);
      // Sticker conversations whose trip has ended.
      await db.query('DELETE FROM sms_sessions s WHERE trip_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.id = s.trip_id) AND updated_at <= $1', [now - 10 * 60 * 1000]);
      // "Delete when the case closes": once no trip is left, the profile goes.
      await db.query('DELETE FROM profiles p WHERE delete_pending AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.profile_id = p.id)');
    },
    // Sticker conversations waiting for YES for over 10 minutes.
    async staleSessions(now) {
      await init();
      const { rows } = await db.query(
        "SELECT * FROM sms_sessions WHERE state = 'confirm' AND reminded = FALSE AND updated_at <= $1", [now - 10 * 60 * 1000]);
      return rows.map(fromRow);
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
  // An idle connection the server closes (Neon scales to zero) emits
  // 'error' on the pool. Without a listener that crashes the process.
  pool.on('error', (err) => console.error('Idle database connection closed', err.message));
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
