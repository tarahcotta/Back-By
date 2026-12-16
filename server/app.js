// HTTP layer: a small JSON API plus the static app. No framework, so the
// whole server is this file and the modules it imports.
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createTrip, markSafe, reopen, addTime, receiveReply, publicTrip, loadTrip,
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
  // On Vercel the body arrives already read and parsed.
  if (process.env.VERCEL) {
    const b = req.body;
    const data = typeof b === 'string' ? JSON.parse(b || '{}') : (b || {});
    if (JSON.stringify(data).length > 10_000) throw new InputError({ body: 'Request too large.' });
    return data;
  }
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
  // Pages like /privacy are served from privacy.html, as on Vercel (cleanUrls).
  else if (!extname(path)) path += '.html';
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

// `getStore` returns a promise for the store, so the database connects on
// first use. `pathname` lets Vercel pass the original path after a rewrite.
export function createHandler(getStore, clock = () => Date.now()) {
  return async function handle(req, res, pathname) {
    const url = new URL(req.url, 'http://x');
    const path = pathname || url.pathname;
    const parts = path.split('/').filter(Boolean);
    if (parts[0] !== 'api') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return serveStatic(req, res);
    }
    const now = clock();
    try {
      const store = await getStore();
      // Loads a trip, checks its token and runs any steps that are due.
      // Every trip route needs the token that only the phone that created
      // the trip has.
      const load = async (id) => {
        const auth = req.headers.authorization || '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
        if (!checkToken(await store.get(id), token)) return null;
        return loadTrip(store, id, now);
      };
      if (req.method === 'GET' && path === '/api/trailheads') {
        return json(res, 200, { trailheads: TRAILHEADS });
      }
      if (req.method === 'POST' && path === '/api/trips') {
        const { trip, token } = await createTrip(store, await readJson(req), now);
        return json(res, 201, { token, trip: await publicTrip(store, trip, now) });
      }
      if (parts[1] === 'trips' && parts[2]) {
        const id = parts[2];
        const trip = await load(id);
        if (!trip) return json(res, 404, { error: 'not_found' });
        const action = parts[3];
        if (req.method === 'GET' && !action) return json(res, 200, { trip: await publicTrip(store, trip, now) });
        if (req.method === 'POST') {
          const body = await readJson(req);
          let result;
          if (action === 'safe') result = await markSafe(store, id, now);
          else if (action === 'reopen') result = await reopen(store, id, now);
          else if (action === 'add-time') result = await addTime(store, id, Number(body.minutes), now);
          else if (action === 'reply' && (body.from === 'hiker' || body.from === 'contact')) {
            result = await receiveReply(store, id, body.from, body.body, now);
          } else return json(res, 404, { error: 'not_found' });
          if (!result) return json(res, 409, { error: 'conflict' });
          return json(res, 200, { trip: await publicTrip(store, result, now) });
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
