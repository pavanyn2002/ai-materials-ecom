/* global self */
// Web push in the service worker (docs/design/pwa.md §5.1). The same file in web, Pro and Seller
// Hub, imported by each app's sw.js. Comms pushes `{ title, body, link }`: shown with the app's
// icon and the link kept, one notification per link; a tap opens the link, but only on this
// worker's own origin (A5), else the app's start page. An app without a PNG icon sets
// `self.PUSH_ICON` before importing this.

/** Where a notification's link may take the person: its own origin only. */
function linkTarget(link) {
  if (typeof link !== 'string' || link === '') return '/';
  try {
    const url = new URL(link, self.location.origin);
    return url.origin === self.location.origin ? url.href : '/';
  } catch {
    return '/';
  }
}

/** The pushed JSON, or null when there is none or it is not JSON. */
function payloadOf(data) {
  try {
    return data ? data.json() : null;
  } catch {
    return null;
  }
}

/** The pushed payload, or a plain line when it is not the JSON Comms sends. */
function pushedMessage(data) {
  const payload = payloadOf(data);
  const text = (value) => (typeof value === 'string' ? value.slice(0, 500) : '');
  return {
    title: text(payload && payload.title) || 'New notification',
    body: text(payload && payload.body),
    link: linkTarget(payload && payload.link),
  };
}

self.addEventListener('push', (event) => {
  const message = pushedMessage(event.data);
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      icon: self.PUSH_ICON || '/icon-192.png',
      badge: self.PUSH_ICON || '/icon-192.png',
      tag: message.link,
      data: { link: message.link },
    }),
  );
});

/**
 * Focuses a window of this app on the link, or opens one. A window already there is only focused;
 * another is focused and moved there, which a browser allows only for a window this worker
 * controls, so for one it does not (opened before the worker took over) a new window opens.
 */
async function openLink(link) {
  const target = new URL(linkTarget(link), self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const there = windows.find((client) => client.url === target && 'focus' in client);
  if (there) return there.focus();
  const open = windows.find((client) => 'focus' in client && 'navigate' in client);
  if (open) {
    try {
      const focused = await open.focus();
      await focused.navigate(target);
      return focused;
    } catch {
      // Not this worker's window: navigate() refuses it.
    }
  }
  return self.clients.openWindow(target);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openLink(event.notification.data && event.notification.data.link));
});
