'use client';
// The installable site (public-site.md W6): registers the service worker that shows an offline page
// for a page opened without a signal. Production builds only, so development never serves stale
// assets.
import { useEffect } from 'react';

export function ServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }, []);
  return null;
}
