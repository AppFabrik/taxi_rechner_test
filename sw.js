const CACHE_NAME = 'taxi-pfeiffer-v8';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png'
];

// Installiere die lokale App-Shell. Externe CDNs und Kartenkacheln sind
// bewusst nicht Teil des Installations-Caches, damit ein Ausfall dort
// die Installation bzw. Aktualisierung der PWA nicht verhindert.
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const results = await Promise.allSettled(
      APP_SHELL.map(asset => cache.add(asset))
    );
    const failed = results.filter(result => result.status === 'rejected');
    if (failed.length) {
      console.warn('Einige App-Shell-Dateien konnten nicht gecacht werden:', failed);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter(key => (key.startsWith('taxi-harz-') || key.startsWith('taxi-pfeiffer-')) && key !== CACHE_NAME)
        .map(key => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Externe Dienste (Leaflet-CDN, OpenStreetMap-Kartenkacheln) direkt laden.
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch (error) {
        const cachedPage = await caches.match('./index.html');
        if (cachedPage) return cachedPage;
        throw error;
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  })());
});
