/* global self, caches */
// Ops' service worker (field-mode.md §1): keeps an offline notice, the icon and the manifest so a
// page opened without a signal says so instead of failing. It never caches Ops' data: every page
// is per request and private. Field reports queue in IndexedDB on the page itself.
const CACHE = 'ops-shell-v1';
const SHELL = ['/offline', '/icon-192.png', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/**
 * A fetch that fails while the device says it is online is the server out of reach for a moment (a
 * deployment, a proxy restarting), not a lost signal: one more try before the offline notice.
 */
const RETRY_MS = 1500;
const deviceOnline = () => Boolean(self.navigator && self.navigator.onLine);
const fromNetwork = (request) =>
  fetch(request).catch((error) => {
    if (!deviceOnline()) throw error;
    return new Promise((resolve) => setTimeout(resolve, RETRY_MS)).then(() => fetch(request));
  });

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  event.respondWith(fromNetwork(request).catch(() => caches.match('/offline')));
});
