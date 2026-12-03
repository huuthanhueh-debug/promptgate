// PromptGate Deck service worker: keeps the app shell on the tablet so it opens instantly and shows
// a clear "waiting for the PC" state when the cable is out. API calls are never cached.
const CACHE = 'deck-shell-v3';
const FONTS = ['300-latin', '400-latin', '400-vietnamese', '500-latin', '500-vietnamese', '600-latin', '600-vietnamese'].map((x) => `/fonts/be-vietnam-pro-${x}.woff2`);
const SHELL = ['/', '/index.html', '/app.css', '/app.js', '/icons.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'].concat(FONTS);
self.addEventListener('install', (e) => {
  // Button taps (/api/...) go straight to the network without waking this worker: on a slow tablet,
  // starting an idle service worker can add a noticeable delay to every tap (Chrome 123+).
  try {
    if (e.addRoutes && typeof URLPattern !== 'undefined') {
      const p = e.addRoutes([{ condition: { urlPattern: new URLPattern({ pathname: '/api/*' }) }, source: 'network' }]);
      if (p && p.catch) p.catch(() => {});
    }
  } catch (_) { /* older browser: the fetch handler below skips /api/ anyway */ }
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || u.pathname.startsWith('/api/') || e.request.method !== 'GET') return;
  // network first (the PC is the source of truth), cache as fallback when the cable is out
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(u.pathname === '/' ? '/' : e.request, copy)); }
    return r;
  }).catch(() => caches.match(u.pathname === '/' ? '/' : e.request).then((r) => r || caches.match('/'))));
});
