// Keeps the app opening with no network. Change the version after each update.
const V = 'hayasm-6';
const FILES = ['./', 'index.html', 'app.js', 'config.js', 'manifest.json', 'logo.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES))); self.skipWaiting() });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x))))));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); if (r.ok) caches.open(V).then(c => c.put(e.request, copy)); return r })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
