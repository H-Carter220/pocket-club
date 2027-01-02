const CACHE_NAME = 'pocket-club-box-v4';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './games/billiards/index.html',
  './games/guandan/index.html',
  './games/guandan/css/style.css',
  './games/guandan/js/rules.js',
  './games/guandan/js/ai.js',
  './games/guandan/js/game.js',
  './games/guandan/js/ui.js',
  './games/prism-breaker/index.html',
  './games/peglin-alchemy/index.html',
  './games/neon-survivor/index.html',
  './games/royal-chips/index.html',
  './games/gravity-merge/index.html',
  './games/vector-maze-td/index.html',
  './games/dungeon-sweeper/index.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        PRECACHE_ASSETS.map((url) =>
          fetch(new Request(url, { cache: 'no-cache' })).then((res) => {
            if (!res.ok) throw new Error(`Precache failed: ${url}`);
            return cache.put(url, res);
          })
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        // Silent background refresh when online
        fetch(req)
          .then((fresh) => {
            if (fresh && fresh.status === 200) {
              caches.open(CACHE_NAME).then((cache) => cache.put(req, fresh));
            }
          })
          .catch(() => {});
        return cached;
      }

      return fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
