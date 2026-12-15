// Vercel function for every /api/* route. vercel.json rewrites
// /api/<path> to /api/handler?path=<path>.
import { createHandler } from '../server/app.js';
import { openStore } from '../server/store.js';

const handle = createHandler(openStore);

export default function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const path = url.searchParams.get('path');
  return handle(req, res, path ? `/api/${path}` : url.pathname);
}
