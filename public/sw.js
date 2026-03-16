const CACHE_NAME = 'zakmess-v2';
const APP_FILES = ['/', '/index.html', '/admin.html', '/styles.css', '/app.js', '/admin.js', '/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)));
});

self.addEventListener('fetch', (event) => {
  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});
