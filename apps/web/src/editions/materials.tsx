// The Materials product's parts of the pages every product has (docs/design/editions.md §4.4,
// §8): the home's shop bands, the sitemap's shop pages, the guest board and cart moved in at
// sign-in, and a coupon applied to the cart. Shared pages reach them through `./index.ts`; a
// Projects tree is cut without this file and reads `./materials-off.ts` instead, so nothing it
// keeps names the shop's code (E7).
import type { ReactNode } from 'react';
import type { Locale } from '../i18n/catalogue';
import { MaterialIndex } from '../components/home/bands';
import { CollectionsBand } from '../components/storefront/collections';
import type { CmsReader } from '../lib/cms';
import { treeIndex } from '../lib/storefront/catalogue';
import { homepageCollections, shopForSitemap, tree } from '../lib/storefront/data';
import { moveGuestBoardInto, moveGuestCartInto } from '../lib/storefront/guest-move';
import { byStyle, suitsAny, type StyleTaste } from '../lib/storefront/style';
import { EVENTS_COLLECTION } from '../lib/trade-events';
import type { Homepage } from '../lib/types';

export { applyCartCoupon } from '../app/actions/cart';

export interface HomeShop {
  /** How many top categories the shop has (the home's facts). */
  categories: number;
  /** The top categories' band. */
  index: ReactNode;
  /** The featured collections, in the visitor's taste. */
  collections: ReactNode;
}

/** The home's shop: its top categories and the CMS's featured collections (storefront.md §4). */
export async function homeShop(
  featured: Promise<unknown>,
  taste: Promise<StyleTaste | null>,
): Promise<HomeShop> {
  const [categories, collections, style] = await Promise.all([
    tree(),
    // A collection that fails is left out; the CMS failing leaves the band out.
    featured.then(homepageCollections, () => []),
    taste,
  ]);
  const roots = categories ? treeIndex(categories).roots : [];
  const ordered = byStyle(collections, style);
  return {
    categories: roots.length,
    index: <MaterialIndex categories={roots.slice(0, 8)} />,
    collections: <CollectionsBand collections={ordered} styled={suitsAny(ordered, style)} />,
  };
}

export interface SitemapShop {
  categories: { slug: string }[];
  products: { slug: string }[];
  collections: { slug: string }[];
  /** The published trade events (trade-events.md §3). */
  events: { slug: string; updatedAt: string }[];
}

/** The shop's pages for the sitemap: categories, products on sale, collections, trade events. */
export async function sitemapShop(reader: CmsReader): Promise<SitemapShop> {
  const [shop, collections, events] = await Promise.all([
    shopForSitemap(),
    reader
      .global<Homepage>('homepage')
      .then((home) => homepageCollections(home?.featuredCollections))
      .catch(() => []),
    reader.all(EVENTS_COLLECTION).catch(() => []),
  ]);
  return { ...shop, collections: collections.map((c) => ({ slug: c.slug })), events };
}

/**
 * The guest board and cart moved into the account at sign-in (storefront.md SF7, SF11): how many
 * cart lines no seller offers now were left out.
 */
export async function moveGuestShopInto(
  token: string,
  locale: Locale,
): Promise<{ skipped: number }> {
  await moveGuestBoardInto(token, locale);
  return moveGuestCartInto(token);
}
