// SQLite storage using Node's built-in node:sqlite, so there is nothing to
// install. One file on disk; ':memory:' for tests.
import { DatabaseSync } from 'node:sqlite';

const TRIP_FIELDS = [
  'id', 'tokenHash', 'createdAt', 'status', 'practice', 'backBy', 'startName',
  'startCounty', 'hikerName', 'hikerPhone', 'contactName', 'contactPhone',
  'stage', 'safeAt', 'deleteAt', 'contactReply', 'contactTold', 'timeZone',
];
const col = (f) => f.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS trips (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'safe')),
      practice INTEGER NOT NULL DEFAULT 0,
      back_by INTEGER NOT NULL,
      start_name TEXT,
      start_county TEXT,
      hiker_name TEXT,
      hiker_phone TEXT,
      contact_name TEXT,
      contact_phone TEXT,
      stage INTEGER NOT NULL DEFAULT 0,
      safe_at INTEGER,
      delete_at INTEGER,
      contact_reply TEXT,
      contact_told INTEGER NOT NULL DEFAULT 0,
      time_zone TEXT
    );
    CREATE INDEX IF NOT EXISTS trips_status ON trips (status);
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id TEXT NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      party TEXT NOT NULL,
      body TEXT NOT NULL,
      data TEXT
    );
    CREATE INDEX IF NOT EXISTS events_trip ON events (trip_id, id);
    PRAGMA foreign_keys = ON;
  `);

  const toTrip = (row) => {
    if (!row) return null;
    const t = {};
    for (const f of TRIP_FIELDS) t[f] = row[col(f)];
    t.practice = !!t.practice;
    t.contactTold = !!t.contactTold;
    return t;
  };
  const cols = TRIP_FIELDS.map(col);
  const insertTrip = db.prepare(
    `INSERT INTO trips (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
  const updateTrip = db.prepare(
    `UPDATE trips SET ${cols.slice(1).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`);
  const getTrip = db.prepare('SELECT * FROM trips WHERE id = ?');
  const activeTrips = db.prepare("SELECT * FROM trips WHERE status = 'active'");
  const expiredTrips = db.prepare("SELECT id FROM trips WHERE status = 'safe' AND delete_at <= ?");
  const deleteTrip = db.prepare('DELETE FROM trips WHERE id = ?');
  const deleteEvents = db.prepare('DELETE FROM events WHERE trip_id = ?');
  const insertEvent = db.prepare(
    'INSERT INTO events (trip_id, at, kind, party, body, data) VALUES (?, ?, ?, ?, ?, ?)');
  const listEvents = db.prepare('SELECT * FROM events WHERE trip_id = ? ORDER BY id');

  const values = (t) => TRIP_FIELDS.map((f) => {
    const v = t[f];
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v === undefined ? null : v;
  });

  return {
    insert(trip) { insertTrip.run(...values(trip)); },
    save(trip) { const v = values(trip); updateTrip.run(...v.slice(1), v[0]); },
    get(id) { return toTrip(getTrip.get(id)); },
    active() { return activeTrips.all().map(toTrip); },
    expired(now) { return expiredTrips.all(now).map((r) => r.id); },
    remove(id) { deleteEvents.run(id); deleteTrip.run(id); },
    addEvent(tripId, e) {
      insertEvent.run(tripId, e.at, e.kind, e.party, e.body, e.data ? JSON.stringify(e.data) : null);
    },
    events(tripId) {
      return listEvents.all(tripId).map((r) => ({
        id: r.id, at: r.at, kind: r.kind, party: r.party, body: r.body,
        data: r.data ? JSON.parse(r.data) : null,
      }));
    },
    transaction(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    close() { db.close(); },
  };
}
