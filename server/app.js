// HTTP layer: a small JSON API plus the static app. No framework, so the
// whole server is this file and the modules it imports.
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createTrip, markSafe, reopen, addTime, editTrip, cancelTrip, sendHelp, responderAction,
  receiveReply, publicTrip, loadTrip, checkToken, InputError, COUNTIES, OUTCOMES,
} from './trips.js';
import {
  createProfile, loadProfile, publicProfile, updateProfile, sendCode, verifyCode,
  addContact, shareInvite, resendInvite, removeContact, contactInbound, saveTrip,
  deleteSaved, deleteProfile, CaseOpenError, suggestWord, checkWord, inviteText,
} from './profiles.js';
import { createSession, loadSession, webPlan, inbound, contactInbound as smsContactInbound, sessionView } from './sms.js';
import { hikerTexts, DUE_BACK_NUMBER } from './messages.js';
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
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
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
      return await api(store, req, res, path, parts, now);
    } catch (err) {
      if (err instanceof InputError) return json(res, 400, { error: 'invalid', fields: err.fields });
      if (err instanceof CaseOpenError) return json(res, 409, { error: 'case_open' });
      console.error(err);
      return json(res, 500, { error: 'server' });
    }
  };
}

// "id.token" from a header, for a profile or a sticker conversation.
function pair(req, name) {
  const v = String(req.headers[name] || '');
  const i = v.indexOf('.');
  return i > 0 ? [v.slice(0, i), v.slice(i + 1)] : [null, null];
}

async function api(store, req, res, path, parts, now) {
  const POST = req.method === 'POST';
  const GET = req.method === 'GET';
  const body = POST ? await readJson(req) : {};
  const [pid, ptoken] = pair(req, 'x-profile');
  const profile = pid ? await loadProfile(store, ptoken, pid) : null;
  const needProfile = () => {
    if (!profile) { json(res, 401, { error: 'no_profile' }); return false; }
    return true;
  };
  const sendProfile = async (status = 200, extra = {}) => {
    const p = await store.transaction((tx) => tx.row('profiles', profile.id));
    if (!p) return json(res, 404, { error: 'not_found' });
    const view = await publicProfile(store, p, now);
    view.contacts = view.contacts.map((c) => ({ ...c, invite: c.status === 'yes' ? null : inviteText(p, c) }));
    return json(res, status, { profile: view, ...extra });
  };

  if (GET && path === '/api/trailheads') return json(res, 200, { trailheads: TRAILHEADS });
  if (GET && path === '/api/config') return json(res, 200, { counties: COUNTIES, outcomes: OUTCOMES, number: DUE_BACK_NUMBER });

  // ---- Profile ----
  if (path === '/api/profile') {
    if (POST) {
      const { profile: p, token } = await createProfile(store, body, now);
      const view = await publicProfile(store, p, now);
      return json(res, 201, { key: `${p.id}.${token}`, profile: view });
    }
    if (!needProfile()) return;
    return sendProfile();
  }
  if (parts[1] === 'profile' && POST) {
    if (!needProfile()) return;
    const action = parts[2];
    if (action === 'update') await updateProfile(store, profile.id, body);
    else if (action === 'phone') await sendCode(store, profile.id, body.phone, now, body.consent);
    else if (action === 'verify') await verifyCode(store, profile.id, body.code, now);
    else if (action === 'delete') return json(res, 200, await deleteProfile(store, profile, now, { whenClosed: !!body.whenClosed }));
    else if (action === 'text') {
      // A text from the person's own phone to Due Back.
      const trips = (await store.profileTrips(profile.id)).filter((t) => t.status === 'active' || t.status === 'safe');
      const trip = trips.at(-1);
      if (trip) await receiveReply(store, trip.id, 'hiker', body.body, now);
      else {
        const t = String(body.body || '').trim().slice(0, 160);
        if (!t) throw new InputError({ body: 'Type a text.' });
        await store.transaction(async (tx) => {
          await tx.addMessage({ profileId: profile.id, at: now, kind: 'reply', party: 'me', body: t });
          await tx.addMessage({ profileId: profile.id, at: now, kind: 'text', party: 'me', body: hikerTexts.noTrip() });
        });
      }
    } else return json(res, 404, { error: 'not_found' });
    return sendProfile();
  }

  // ---- Code words ----
  if (POST && path === '/api/words/suggest') {
    return json(res, 200, { word: suggestWord(Array.isArray(body.not) ? body.not.map(String) : []) });
  }
  if (POST && path === '/api/words/check') return json(res, 200, checkWord(body.word, body));

  // ---- Contacts ----
  if (parts[1] === 'contacts' && POST) {
    if (!needProfile()) return;
    const p = await store.transaction((tx) => tx.row('profiles', profile.id));
    if (!parts[2]) {
      const contact = await addContact(store, p, body, now);
      return sendProfile(201, { contact });
    }
    const id = parts[2];
    let ok;
    if (parts[3] === 'share') ok = await shareInvite(store, p, id, now);
    else if (parts[3] === 'resend') ok = await resendInvite(store, p, id, now);
    else if (parts[3] === 'remove') ok = await removeContact(store, p, id);
    else if (parts[3] === 'text') ok = await contactInbound(store, p, id, body.body, now);
    else return json(res, 404, { error: 'not_found' });
    if (!ok) return json(res, 404, { error: 'not_found' });
    return sendProfile();
  }

  // ---- Saved trips ----
  if (parts[1] === 'saved' && POST) {
    if (!needProfile()) return;
    if (!parts[2]) { await saveTrip(store, profile, body, now); return sendProfile(201); }
    if (parts[3] === 'delete') {
      if (!(await deleteSaved(store, profile, parts[2]))) return json(res, 404, { error: 'not_found' });
      return sendProfile();
    }
  }

  // ---- Trips ----
  if (POST && path === '/api/trips') {
    const contacts = profile ? await store.transaction((tx) => tx.rows('contacts', 'profile_id = $1', [profile.id])) : [];
    const { trip, token } = await createTrip(store, body, now, { profile, contacts });
    return json(res, 201, { token, trip: await publicTrip(store, trip, now) });
  }
  if (parts[1] === 'trips' && parts[2]) {
    const id = parts[2];
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!checkToken(await store.get(id), token)) return json(res, 404, { error: 'not_found' });
    const trip = await loadTrip(store, id, now, { seen: true });
    if (!trip) return json(res, 404, { error: 'not_found' });
    const action = parts[3];
    if (GET && !action) return json(res, 200, { trip: await publicTrip(store, trip, now) });
    if (POST) {
      let result;
      if (action === 'safe') result = await markSafe(store, id, now);
      else if (action === 'reopen') result = await reopen(store, id, now);
      else if (action === 'add-time') result = await addTime(store, id, Number(body.minutes), now);
      else if (action === 'edit') result = await editTrip(store, id, body, now);
      else if (action === 'cancel') result = await cancelTrip(store, id, now);
      else if (action === 'help') result = await sendHelp(store, id, body.via, now);
      else if (action === 'responder') result = await responderAction(store, id, body, now);
      else if (action === 'reply' && (body.from === 'hiker' || body.from === 'contact')) {
        result = await receiveReply(store, id, body.from, body.body, now, { contactIndex: body.contactIndex });
      } else return json(res, 404, { error: 'not_found' });
      if (!result) return json(res, 409, { error: 'conflict' });
      if (result.deleted) return json(res, 200, { deleted: true });
      return json(res, 200, { trip: await publicTrip(store, result, now) });
    }
  }

  // ---- Sticker text path (simulated) ----
  if (parts[1] === 'sms') {
    if (POST && !parts[2]) {
      const { session, token } = await createSession(store, body, now);
      return json(res, 201, { key: `${session.id}.${token}`, session: await sessionView(store, session, now) });
    }
    const [sid, stoken] = pair(req, 'x-session');
    const session = await loadSession(store, sid, stoken);
    if (!session) return json(res, 404, { error: 'not_found' });
    if (POST && parts[2] === 'text') await inbound(store, session, body.body, now);
    else if (POST && parts[2] === 'contact') await smsContactInbound(store, session, body.body, now);
    else if (POST && parts[2] === 'web-plan') await webPlan(store, session, body, now);
    else if (!GET || parts[2]) return json(res, 404, { error: 'not_found' });
    const fresh = await loadSession(store, sid, stoken);
    return json(res, 200, { session: await sessionView(store, fresh, now) });
  }

  return json(res, 404, { error: 'not_found' });
}
