/* global self, caches, importScripts */
// web's service worker (docs/design/public-site.md W6, Q10): keeps the offline page, the icons and
// public build assets so a page opened without a signal says so instead of failing. It never caches
// any other page: every page is rendered per request, and the customer area holds personal data.
// Keep the list in step with OFFLINE_SHELL in src/lib/pwa.ts. Web push: sw-push.js (pwa.md §5.1).
importScripts('/sw-push.js');

const CACHE = 'web-shell-v1';
/** Build assets kept at most; the oldest go first, so the cache stays small across deploys. */
const MAX_ASSETS = 60;
const SHELL = ['/offline', '/icon-192.png'];

/** The build assets a cached page links to (its styles and scripts), each once for `addAll`. */
const assetsOf = async (response) => {
  if (!response) return [];
  const paths = (await response.text()).matchAll(/\/_next\/static\/[^"'\\\s)<>]+/g);
  return [...new Set([...paths].map((m) => new URL(m[0], self.location.origin).href))];
};

self.addEventListener('install', (event) => {
  // The offline page with its own styles, so it keeps its look offline from the first visit.
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      await cache.addAll(SHELL);
      await cache.addAll(await assetsOf(await cache.match('/offline')));
    }),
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

/** Next's build assets are public and immutable (their names carry their hash). */
const isBuildAsset = (url) =>
  url.origin === self.location.origin && url.pathname.startsWith('/_next/static/');

/**
 * A route handler's own path (`/api/…`), never a page. A navigation to one is left to the browser:
 * re-fetched here it would reach the server with `Sec-Fetch-Dest: empty` and no `Sec-Fetch-User`,
 * and the sponsored click route (`/api/ads/click`) counts only a shopper's own navigation
 * (sponsored-placement.md §5), so every click of a visitor this worker controls went unpaid.
 */
const isRouteHandler = (url) =>
  url.origin === self.location.origin && url.pathname.startsWith('/api/');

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
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    if (isRouteHandler(new URL(request.url))) return;
    event.respondWith(fromNetwork(request).catch(() => caches.match('/offline')));
    return;
  }
  // Styles, scripts and fonts the pages already used, so the offline page keeps its look.
  if (isBuildAsset(new URL(request.url))) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then(async (cache) => {
                await cache.put(request, copy);
                // The offline page's own assets are never evicted, whatever later deploys bring.
                const pinned = new Set(await assetsOf(await cache.match('/offline')));
                const assets = (await cache.keys()).filter(
                  (r) => isBuildAsset(new URL(r.url)) && !pinned.has(r.url),
                );
                await Promise.all(
                  assets
                    .slice(0, Math.max(0, assets.length - MAX_ASSETS))
                    .map((r) => cache.delete(r)),
                );
              });
            }
            return response;
          }),
      ),
    );
  }
});
