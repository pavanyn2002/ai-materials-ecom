// The installable site (public-site.md §1, W6; R1 plan T8): the manifest, named and coloured from
// the brand in force (R2-75), so a rename is a setting. The service worker (public/sw.js) keeps only the offline page,
// the icons and public build assets; every other page holds per-request data and is never cached.
import { brand as shipped, type BrandConfig } from '@brand/config';
import { languageTag } from '@platform/contracts/locales';
import type { MetadataRoute } from 'next';
import { translator, type Locale } from '../i18n/catalogue';
import { libPwa } from '../i18n/messages/lib-pwa';
import { localeHref } from '../i18n/routing';
import { accountHome, COMBINED, pathOn, type EditionView } from './edition';

/** The shipped paper the site is printed on; the splash screen and the browser chrome match it. */
export const PAPER = shipped.theme.paper;

/** What the service worker keeps for a visit without a signal. Nothing personal. */
export const OFFLINE_SHELL = ['/offline', '/icon-192.png'] as const;

/**
 * The manifest in a language: its shortcuts' names and its declared `lang`. The edition decides
 * where it opens and which shortcuts it has: none to a page of a product the install leaves out.
 */
export function webManifest(
  locale: Locale,
  brand: BrandConfig = shipped,
  view: EditionView = COMBINED,
): MetadataRoute.Manifest {
  const t = translator(locale, libPwa);
  // Each with its page as the edition's table knows it (the address may carry the language).
  const shortcuts = [
    view.parts.projects
      ? { name: t('projects'), path: '/account/projects', url: '/account/projects' }
      : { name: t('orders'), path: '/account/orders', url: '/account/orders' },
    { name: t('jobs'), path: '/account/jobs', url: '/account/jobs' },
    { name: t('quickJob'), path: '/quick-jobs', url: localeHref(locale, '/quick-jobs') },
  ];
  return {
    name: brand.names.product,
    short_name: brand.names.product,
    description: brand.copy.description,
    id: '/',
    start_url: accountHome(view),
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
    shortcuts: shortcuts
      .filter((s) => pathOn(view, s.path))
      .map(({ name, url }) => ({ name, url })),
  };
}
