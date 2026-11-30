'use client';
// Installable counter (seller-pos.md §4.1, R1 plan T8): registers the service worker that keeps
// the counter's page and scripts, so a tablet with no signal opens it and keeps billing.
import { useEffect } from 'react';

export function ServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }, []);
  return null;
}
