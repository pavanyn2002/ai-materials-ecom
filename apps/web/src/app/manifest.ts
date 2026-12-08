// /manifest.webmanifest: the installable site (public-site.md §1; rules in src/lib/pwa.ts). The
// manifest is not under the proxy, so its language is the `locale` cookie's, English by default
// (R3-02, i18n.md §4). Its start page and shortcuts follow the edition (editions.md §4.4).
import { DEFAULT_LOCALE, LOCALE_COOKIE, parseLocale } from '@platform/contracts/locales';
import type { MetadataRoute } from 'next';
import { cookies } from 'next/headers';
import { languages } from '../i18n/catalogue';
import { runtimeBrand } from '../lib/brand';
import { edition } from '../lib/edition';
import { webManifest } from '../lib/pwa';

// The brand in force (R2-75): read per request, never prerendered at build.
export const dynamic = 'force-dynamic';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const [brand, jar, view] = await Promise.all([runtimeBrand(), cookies(), edition()]);
  const locale = parseLocale(jar.get(LOCALE_COOKIE)?.value, languages()) ?? DEFAULT_LOCALE;
  return webManifest(locale, brand, view);
}
