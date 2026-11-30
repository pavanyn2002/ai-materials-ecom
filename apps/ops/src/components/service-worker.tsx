'use client';
// Installable field mode (field-mode.md §1): registers the service worker that shows an offline
// notice for pages opened without a signal. Field reports queue in IndexedDB either way.
import { useEffect } from 'react';

export function ServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }, []);
  return null;
}
