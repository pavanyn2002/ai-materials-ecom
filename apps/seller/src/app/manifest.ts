// The installable counter's manifest (rules in src/lib/pwa.ts), named and coloured from the brand
// in force (R2-75).
import type { MetadataRoute } from 'next';
import { runtimeBrand } from '../lib/brand';
import { sellerManifest } from '../lib/pwa';

// The brand in force (R2-75): read per request, never prerendered at build.
export const dynamic = 'force-dynamic';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  return sellerManifest(await runtimeBrand());
}
