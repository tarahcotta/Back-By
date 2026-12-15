// HTTP layer: a small JSON API plus the static app. No framework, so the
// whole server is this file and the modules it imports.
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createTrip, markSafe, reopen, addTime, receiveReply, publicTrip, tick,
  checkToken, InputError,
} from './trips.js';
import { TRAILHEADS } from './trailheads.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
const json = (res, status, data) =>
  send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 10_000) throw new InputError({ body: 'Request too large.' });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
    throw new InputError({ body: 'Request was not valid JSON.' });
  }
}

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let path = decodeURIComponent(url.pathname);
  if (path === '/') path = '/index.html';
  const file = normalize(join(PUBLIC, path));
  if (!file.startsWith(PUBLIC)) return send(res, 404, 'Not found');
  try {
    const body = await readFile(file);
    const cache = path === '/sw.js' || path === '/index.html' ? 'no-cache' : 'public, max-age=300';
    send(res, 200, body, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': cache });
  } catch {
    send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  }
}

export function createHandler(store, clock = () => Date.now()) {
  // Loads a trip and checks its token. Every trip route needs the token
  // that only the phone that created the trip has.
  const load = (req, id) => {
    const trip = store.get(id);
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    return checkToken(trip, token) ? trip : null;
  };

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'api') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return serveStatic(req, res);
    }
    const now = clock();
    try {
      tick(store, now); // Keep every response current, even between clock ticks.
      if (req.method === 'GET' && url.pathname === '/api/trailheads') {
        return json(res, 200, { trailheads: TRAILHEADS });
      }
      if (req.method === 'POST' && url.pathname === '/api/trips') {
        const { trip, token } = createTrip(store, await readJson(req), now);
        return json(res, 201, { token, trip: publicTrip(store, trip, now) });
      }
      if (parts[1] === 'trips' && parts[2]) {
        const trip = load(req, parts[2]);
        if (!trip) return json(res, 404, { error: 'not_found' });
        const action = parts[3];
        if (req.method === 'GET' && !action) return json(res, 200, { trip: publicTrip(store, trip, now) });
        if (req.method === 'POST') {
          const body = await readJson(req);
          let result = trip;
          if (action === 'safe') result = markSafe(store, trip, now);
          else if (action === 'reopen') result = reopen(store, trip, now);
          else if (action === 'add-time') result = addTime(store, trip, Number(body.minutes), now);
          else if (action === 'reply' && (body.from === 'hiker' || body.from === 'contact')) {
            result = receiveReply(store, trip, body.from, body.body, now);
          } else return json(res, 404, { error: 'not_found' });
          if (!result) return json(res, 409, { error: 'conflict' });
          return json(res, 200, { trip: publicTrip(store, result, now) });
        }
      }
      return json(res, 404, { error: 'not_found' });
    } catch (err) {
      if (err instanceof InputError) return json(res, 400, { error: 'invalid', fields: err.fields });
      console.error(err);
      return json(res, 500, { error: 'server' });
    }
  };
}
