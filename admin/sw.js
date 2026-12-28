/* Keeps the dashboard opening when the internet is down. The network always comes first, so an update is never
   hidden. Store data (/api) and the password reset page are never kept here. */
const CACHE = 'sama-dashboard-v1';
const FILES = [
  './', 'admin.css', 'register.css', 'scan-engine.js', 'returns.js', 'stock.js', 'offline.js', 'register.js', 'owner.js',
  'admin.js', 'forgot.js', 'dashboard.webmanifest', 'vendor/scanner.js', 'vendor/qr.js', '/products.js', '/sales.js', '/copy.js'
].map(file => new URL(file, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => name.startsWith('sama-dashboard-') && name !== CACHE)
    .map(name => caches.delete(name)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const key = url.origin + url.pathname;
  if (event.request.method !== 'GET' || !FILES.includes(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const network = fetch(event.request).then(response => {
      if (response.ok && !response.redirected) event.waitUntil(cache.put(key, response.clone()));
      return response;
    });
    const saved = await cache.match(key);
    if (!saved) return network;
    // A connection that is up but answers nothing should not hold the till back.
    const slow = new Promise(resolve => setTimeout(resolve, 4000, saved));
    return Promise.race([network.catch(() => saved), slow]);
  })());
});
