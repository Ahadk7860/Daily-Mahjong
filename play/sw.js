// Service worker for the table page (/play/). It makes repeat visits load from the device:
// - Files whose names carry a content hash (tile art, table pictures), the three.js library and the
//   font never change, so they come from the cache first and are fetched only once.
// - Everything else the table loads (its HTML and code) goes to the network first, so a new deploy
//   is picked up at once, and falls back to the cached copy when the network is down or slow.
// Other pages and other sites are left alone. Bump VERSION to drop every cached file.
const VERSION = 'table-v1';
const SAME = self.location.origin;
const KEEP = /\.[0-9a-f]{8}\.(webp|png|jpg)$|\/table3d\/vendor\/|\.ttf$/;
const TABLE = /^\/(play|table3d|rules)\//;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== SAME) return;
  if (KEEP.test(url.pathname)) { e.respondWith(cacheFirst(req)); return; }
  if (TABLE.test(url.pathname) && !url.pathname.endsWith('/sw.js')) e.respondWith(networkFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  const cache = await caches.open(VERSION);
  try {
    // A slow network still gets the cached copy after 3 s; the fresh one is stored when it arrives.
    const net = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; });
    net.catch(() => {});
    const late = new Promise(resolve => setTimeout(resolve, 3000));
    const first = await Promise.race([net, late]);
    if (first) return first;
    return (await cache.match(req)) || await net;
  } catch {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw new Error('offline');
  }
}
