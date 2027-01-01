const CACHE_NAME = 'yugen-music-v36';
const ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/css/styles.css',
  '/js/firebase-config.js',
  '/js/db.js',
  '/js/data.js',
  '/js/sound.js',
  '/js/fluid.js',
  '/js/recommender.js',
  '/js/share.js',
  '/js/pixel-scene.js',
  '/js/app.js',
  '/sounds/futuristic-open.mp3',
  '/sounds/futuristic-close.mp3',
  '/assets/sfx/stamp-don.mp3',
  '/assets/sfx/gem-pickaxe.mp3',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-192-maskable.png',
  '/icons/icon-512-maskable.png'
];

const EXCLUDED_HOSTS = [
  'googleapis.com',
  'firebaseapp.com',
  'firebaseio.com',
  'firebasestorage.app',
  'gstatic.com',
  'accounts.google.com',
  'youtube.com',
  'ytimg.com',
  'googlevideo.com'
];

function shouldBypassCache(requestUrl) {
  let url;
  try {
    url = new URL(requestUrl);
  } catch (_) {
    return true;
  }

  // Firebase Auth reserved handler paths, /api/* endpoints & non-http(s) schemes
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (url.pathname.startsWith('/__/')) return true;
  if (url.pathname.startsWith('/api/')) return true;

  // Exclude external API / Firebase / YouTube hosts
  const host = url.hostname.toLowerCase();
  if (EXCLUDED_HOSTS.some((domain) => host === domain || host.endsWith('.' + domain))) {
    return true;
  }

  // Only cache same-origin static assets
  if (url.origin !== self.location.origin) {
    return true;
  }

  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (shouldBypassCache(event.request.url)) return;

  let pathname = '';
  try {
    pathname = new URL(event.request.url).pathname;
  } catch (_) {}

  // manifest.json と data/catalog.json は最新更新を即時反映させるため network-first（失敗時キャッシュ）
  if (pathname === '/manifest.json' || pathname === '/data/catalog.json') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
