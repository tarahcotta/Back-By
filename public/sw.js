// Caches the app shell so Due Back opens with no signal. Trip data always
// comes from the server; it is never cached here.
const CACHE = 'due-back-v3';
const SHELL = [
  '/', '/index.html', '/app.js', '/styles.css', '/tokens.css', '/shared/stages.js', '/shared/coords.js',
  '/manifest.webmanifest',
  '/js/core.js', '/js/hold.js', '/js/setup.js', '/js/plan.js', '/js/trip.js', '/js/settings.js', '/js/texts.js', '/js/responder.js', '/js/spot.js', '/icons/icon.svg', '/icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Network first, so updates show up; the cache is the no-signal fallback.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html'))),
  );
});
