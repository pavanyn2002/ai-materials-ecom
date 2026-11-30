/* global self, caches, importScripts */
// Seller Hub's service worker (docs/design/seller-pos.md §4.1): keeps the counter's page and the
// app's hashed scripts and styles, so a tablet with no signal opens /pos and keeps billing. The
// counter page holds no business data (the tablet's own store does); every other page and every
// API call goes to the network as before and is never cached. Web push: sw-push.js (pwa.md §5.1),
// with Seller Hub's own icon.
self.PUSH_ICON = '/icon-192.png';
importScripts('/sw-push.js');

const CACHE = 'seller-pos-v1';
const SHELL = '/pos';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll(['/icon-192.png', '/manifest.webmanifest']).catch(() => undefined),
      ),
  );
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

/** The counter's page: from the network, kept when it answers itself; else the kept copy. */
async function counter(request) {
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected && response.type === 'basic') {
      const cache = await caches.open(CACHE);
      await cache.put(SHELL, response.clone());
    }
    return response;
  } catch {
    const kept = await caches.match(SHELL);
    if (kept) return kept;
    throw new Error('offline');
  }
}

/** Hashed build files never change: the kept copy first, else the network (and keep it). */
async function asset(request) {
  const kept = await caches.match(request);
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && url.pathname === SHELL) {
    event.respondWith(counter(request));
  } else if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(asset(request));
  }
});
