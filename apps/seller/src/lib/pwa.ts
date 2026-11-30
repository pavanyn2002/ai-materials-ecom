// The installable counter's manifest (seller-pos.md §4.1, R1 plan T8), named and coloured from the
// brand in force (R2-75), opening on the counter in landscape for a shop's tablet, with shortcuts
// to the orders (docs/design/pwa.md §6).
import { brand as shipped, type BrandConfig } from '@brand/config';
import type { MetadataRoute } from 'next';

export function sellerManifest(brand: BrandConfig = shipped): MetadataRoute.Manifest {
  return {
    id: '/',
    name: `${brand.names.seller} counter`,
    short_name: 'Counter',
    description: 'Bill walk-in customers from your shop’s stock, with or without a signal.',
    start_url: '/pos',
    scope: '/',
    display: 'standalone',
    orientation: 'landscape',
    background_color: brand.theme.paper,
    // The page cream, so the splash screen matches the first paint (ADR-0025, owner 2026-10-31).
    theme_color: brand.theme.paper,
    // The brand's icons are raster; the 512 one keeps the mask's safe zone, so it serves both.
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Orders', url: '/orders' },
      { name: 'Payouts', url: '/payouts' },
      { name: 'Counter', url: '/pos' },
    ],
  };
}
