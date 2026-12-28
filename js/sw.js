// sw.js — Axelr service worker. Must stay at site root (scope law).
// Caches the app shell only. Never API, auth, model weights, or range requests.
const VERSION = 'axelr-shell-v4';
const CACHE_PREFIX = 'axelr-shell-';
const PRECACHE_URLS = [
  '/', '/index.html',
  '/css/00-tokens.css', '/css/05-brand.css', '/css/10-base.css', '/css/20-shell.css',
  '/js/00-core.js', '/js/input/axelr-core.js',
  '/js/axelr-master.js', '/js/axelr-worker.js', '/js/twin-master.js', '/js/local-master.js',
];
const NEVER_CACHE = /^\/api\/|\/auth\/|\.gguf$|\.onnx$|\.wasm$|huggingface\.co|hf\.co/;

self.addEventListener('install', (event) => {
  // addAll is atomic: one 404 kills the whole install. Cache what exists.
  event.waitUntil(caches.open(VERSION).then((cache) =>
    Promise.allSettled(PRECACHE_URLS.map((u) => cache.add(u)))));
  // No skipWaiting here: new shell activates on next load, not mid-session.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    // Delete ONLY our old shell caches. Deleting every other cache
    // would wipe locally stored model/data caches on this origin.
    .then((keys) => Promise.all(keys
      .filter((k) => k.startsWith(CACHE_PREFIX) && k !== VERSION)
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  // Test pathname alone: pathname+hostname broke the $-anchored
  // .gguf/.onnx/.wasm rules, so model files were NOT excluded.
  if (url.origin !== self.location.origin) return;
  if (NEVER_CACHE.test(url.pathname)) return;

  // Navigations: network-first so users never get a stale shell, cache fallback offline.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request)
      .then((res) => {
        // Never cache an error/login redirect as the app shell.
        if (res.ok && !res.redirected) {
          const c = res.clone();
          caches.open(VERSION).then((k) => k.put('/index.html', c));
        }
        return res;
      })
      .catch(() => caches.match('/index.html')));
    return;
  }
  // Static shell assets: cache-first, refresh in background.
  if (/\.(?:css|js|mjs|png|jpg|jpeg|svg|webp|ico|woff2?)$/.test(url.pathname)) {
    event.respondWith(caches.match(request).then((cached) => {
      const network = fetch(request).then((res) => {
        if (res.ok) { const c = res.clone(); caches.open(VERSION).then((k) => k.put(request, c)); }
        return res;
      }).catch(() => cached);
      return cached || network;
    }));
  }
});
