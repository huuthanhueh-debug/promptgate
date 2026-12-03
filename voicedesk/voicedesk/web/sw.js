/* Keeps the app's own screens available when the PC is switched off, so the phone shows
   "Chưa thấy máy tính" instead of a browser error page. Nothing from the PC screen is ever stored. */
const CACHE = 'voicedesk-shell-v1';
const SHELL = ['/', '/app.js', '/style.css', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !SHELL.includes(url.pathname)) return;

  // The PC's copy always wins. The saved copy is used only when the PC does not answer within 3 seconds.
  const fresh = fetch(e.request).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(url.pathname, copy));
    }
    return res;
  });
  const saved = caches.match(url.pathname);
  const slow = new Promise((resolve) => setTimeout(resolve, 3000)).then(() => saved);
  e.respondWith(
    Promise.race([fresh.catch(() => saved), slow]).then((res) => res || fresh),
  );
});
