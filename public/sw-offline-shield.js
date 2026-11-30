// WAQAS POS SOFTWARE - Offline Shield & Background Sync Extension
// Imported into Workbox-generated sw.js via importScripts.
// IMPORTANT: Never auto-clear IndexedDB or business records inside Service Worker.

self.addEventListener('sync', (event) => {
  if (event && event.tag === 'waqas-pos-sync-queue') {
    event.waitUntil(
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            client.postMessage({
              type: 'WAQAS_FLUSH_OFFLINE_QUEUE',
              timestamp: Date.now(),
            });
          }
        })
        .catch(() => {})
    );
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => name.startsWith('waqas-mart-cache-'))
            .map((name) => caches.delete(name))
        )
      )
      .catch(() => {})
  );
});

self.addEventListener('message', (event) => {
  const data = event && event.data;
  if (!data) return;
  if (data.type === 'SKIP_WAITING' && typeof self.skipWaiting === 'function') {
    self.skipWaiting();
  }
});
