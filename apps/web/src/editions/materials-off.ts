// The Materials product's parts of the shared pages where the edition has no shop (editions.md
// §4.4, §8): a Projects tree reads these through `./index.ts`, so its home shows no shop bands, its
// sitemap lists no shop pages, sign-in moves no guest cart and a coupon offers no cart to apply to.
// The same names and shapes as `./materials.tsx`.
import type { ReactNode } from 'react';

export interface HomeShop {
  categories: number;
  index: ReactNode;
  collections: ReactNode;
}

export interface SitemapShop {
  categories: { slug: string }[];
  products: { slug: string }[];
  collections: { slug: string }[];
  events: { slug: string; updatedAt: string }[];
}

/** No cart to apply a coupon to. */
export const applyCartCoupon: ((form: FormData) => Promise<void>) | null = null;

/** No shop: no categories and no bands. */
export async function homeShop(_featured?: unknown, _taste?: unknown): Promise<HomeShop> {
  return { categories: 0, index: null, collections: null };
}

/** No shop pages for the sitemap. */
export async function sitemapShop(_reader?: unknown): Promise<SitemapShop> {
  return { categories: [], products: [], collections: [], events: [] };
}

/** No guest board or cart to move. */
export async function moveGuestShopInto(_token?: string, _locale?: unknown) {
  return { skipped: 0 };
}
