const CACHE_NAME = 'toeic-master-pwa-v2';
const APP_SHELL = [
  '/',
  '/index.html',
  '/exam.html',
  '/result.html',
  '/review.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/css/styles.css',
  '/js/vendor/pdf.min.js',
  '/js/vendor/pdf.worker.min.js',
  '/js/icons.js',
  '/js/storage.js',
  '/js/answers-bundle.js',
  '/js/toeic-score.js',
  '/js/data.js',
  '/js/media-viewer.js',
  '/js/spa-app.js',
  '/js/app.js',
  '/js/exam.js',
  '/js/result.js',
  '/js/review.js',
  '/data/answers_2024.json',
  '/data/answers_2025.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(APP_SHELL);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return Promise.resolve();
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Không cache file APK lớn hoặc luồng Audio/PDF Range Request
  if (
    url.pathname.endsWith('.apk') ||
    url.pathname.startsWith('/media/') ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then(function (networkRes) {
        if (networkRes && networkRes.status === 200) {
          const clone = networkRes.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(req, clone);
          });
        }
        return networkRes;
      })
      .catch(function () {
        return caches.match(req).then(function (cached) {
          if (cached) return cached;
          if (req.mode === 'navigate') {
            return caches.match('/index.html');
          }
          return Response.error();
        });
      })
  );
});
