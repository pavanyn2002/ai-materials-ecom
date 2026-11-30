// The shop's parts of the shared pages where the edition has no shop (docs/design/editions.md §4.4,
// §8): a Projects tree reads these through src/editions, so its home shows no shop bands, its
// sitemap lists no shop pages, sign-in moves no guest cart and a coupon has no cart to apply to.
import { describe, expect, it } from 'vitest';
import {
  applyCartCoupon,
  homeShop,
  moveGuestShopInto,
  sitemapShop,
} from '../src/editions/materials-off';

describe('a tree without the shop', () => {
  it('shows no shop on the home', async () => {
    expect(await homeShop(Promise.resolve([]), Promise.resolve(null))).toEqual({
      categories: 0,
      index: null,
      collections: null,
    });
  });

  it('lists no shop pages in the sitemap', async () => {
    expect(await sitemapShop()).toEqual({
      categories: [],
      products: [],
      collections: [],
      events: [],
    });
  });

  it('moves no guest board or cart at sign-in, and offers no cart for a coupon', async () => {
    expect(await moveGuestShopInto('token', 'en')).toEqual({ skipped: 0 });
    expect(applyCartCoupon).toBeNull();
  });
});
