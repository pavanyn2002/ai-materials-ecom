// The installable site (public-site.md §1, W6; R1 plan T8): the manifest, named and coloured from
// the brand in force (R2-75), so a rename is a setting. The service worker (public/sw.js) keeps only the offline page,
// the icons and public build assets; every other page holds per-request data and is never cached.
import { brand as shipped, type BrandConfig } from '@brand/config';
import { languageTag } from '@platform/contracts/locales';
import type { MetadataRoute } from 'next';
import { translator, type Locale } from '../i18n/catalogue';
import { libPwa } from '../i18n/messages/lib-pwa';
import { localeHref } from '../i18n/routing';

/** The shipped paper the site is printed on; the splash screen and the browser chrome match it. */
export const PAPER = shipped.theme.paper;

/** What the service worker keeps for a visit without a signal. Nothing personal. */
export const OFFLINE_SHELL = ['/offline', '/icon-192.png'] as const;

/** The manifest in a language: its shortcuts' names and its declared `lang`. */
export function webManifest(locale: Locale, brand: BrandConfig = shipped): MetadataRoute.Manifest {
  const t = translator(locale, libPwa);
  return {
    name: brand.names.product,
    short_name: brand.names.product,
    description: brand.copy.description,
    id: '/',
    start_url: '/account/projects',
    scope: '/',
    display: 'standalone',
    background_color: brand.theme.paper,
    theme_color: brand.theme.paper,
    lang: languageTag(locale),
    categories: ['lifestyle', 'shopping'],
    // The brand's icons are raster; the 512 one keeps the mask's safe zone, so it serves both.
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: t('projects'), url: '/account/projects' },
      { name: t('jobs'), url: '/account/jobs' },
      { name: t('quickJob'), url: localeHref(locale, '/quick-jobs') },
    ],
  };
}
