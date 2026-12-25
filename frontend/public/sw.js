/* LexaTrip service worker — app-shell caching + offline fallback. API calls are never cached. */
const CACHE = 'lexatrip-shell-v2'; // bumped: v1 kept pages and pieces of an older build that no longer exist
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/manifest.webmanifest', '/icon-192.png'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
// ── Push notifications (Firebase Cloud Messaging data messages) ──
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json().data || {}; } catch { /* not JSON */ }
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    const visible = list.some((c) => c.visibilityState === 'visible');
    list.forEach((c) => c.postMessage({ type: 'lt-push' }));
    // The notification always shows. An open panel plays its own ring for these alerts (src/lib/sound.js), so the
    // notification is silent then (no second beep on top). Otherwise silent:false = the device plays its own default sound.
    const rung = d.ring === '1' && visible;
    return self.registration.showNotification(d.title || 'LexaTrip', {
      body: d.body || '', icon: '/api/v1/public/brand/icon/192.png', badge: '/api/v1/public/brand/icon/192.png',
      silent: rung, vibrate: rung ? [] : [200, 100, 200], requireInteraction: d.urgent === '1', data: { link: d.link || '/' },
    });
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.link || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  // Open it in a window of the same part (guest app/website, partner app/vendor panel, admin): a vendor alert never
  // takes over the guest app's window, and the installed partner app gets its own links
  const area = (path) => (path.startsWith('/vendor') ? 'vendor' : path.startsWith('/admin') ? 'admin' : 'guest');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    const open = list.find((c) => 'navigate' in c && area(new URL(c.url).pathname) === area(url.pathname));
    if (!open) return self.clients.openWindow(url.href);
    await open.focus();
    return open.navigate(url.href).catch(() => self.clients.openWindow(url.href));
  }));
});

const DEV = self.location.search.includes('dev'); // development: push only, no caching
self.addEventListener('fetch', (e) => {
  if (DEV) return;
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (/^\/(api|uploads|hotels|blog|sitemap|sitemaps|robots)/.test(url.pathname)) return; // server-owned, always live
  if (req.mode === 'navigate') { // SPA pages: network first, cached shell when offline
    // 'no-cache' = always ask the server whether the page changed, so an old index.html (naming pieces that were
    // replaced by a newer deploy) is never reused from the browser's own cache
    e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); } return res; }).catch(() => caches.match('/')));
    return;
  }
  // (only real files are kept: a missing file is answered with the home page, which must never be cached as a script)
  if (/\/assets\/|\.(png|jpg|svg|webp|woff2?)$/.test(url.pathname)) { // hashed assets & images: cache first
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok && !/text\/html/.test(res.headers.get('content-type') || '')) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })));
  }
});
