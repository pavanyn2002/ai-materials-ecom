// Field mode as an installable app (field-mode.md §1), named and coloured from the brand in force
// (R2-75), so a rename is a setting. It opens on the inspections to do.
import type { MetadataRoute } from 'next';
import { runtimeBrand } from '../lib/brand';

// The brand in force (R2-75): read per request, never prerendered at build.
export const dynamic = 'force-dynamic';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const brand = await runtimeBrand();
  return {
    name: brand.names.ops,
    short_name: 'Ops',
    description: 'Inspect sites and file reports, with or without a signal.',
    start_url: '/field',
    scope: '/',
    display: 'standalone',
    // The console's page (ADR-0025 Q3, Q5: Ops' colours are fixed), so the splash matches it.
    background_color: brand.theme.console.paper,
    theme_color: brand.theme.console.paper,
    // The brand's icons are raster; the 512 one keeps the mask's safe zone, so it serves both.
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
