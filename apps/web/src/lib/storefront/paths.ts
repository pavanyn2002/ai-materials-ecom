// The shop's own links (docs/design/storefront.md §4) and where its forms may send a visitor back to
// (W5): only the shop's pages, with a query of plain values, so a crafted form cannot redirect off
// the site or carry text into a page.

const SHOP_PATH =
  /^\/(products|categories|search|compare|boards)(\/[a-z0-9]+(-[a-z0-9]+)*)?(\?[A-Za-z0-9=&_.%+~,-]{0,400})?$/;
/** A shared cart's page (shared-carts.md §3), where its recipient chooses where to deliver. */
const SHARED_CART_PATH = /^\/c\/[A-Za-z0-9_-]{43}$/;
/** One of the customer's boards, where its visualiser saves to a board (room-visualiser.md §6). */
const BOARD_PAGE_PATH =
  /^\/account\/boards\/brd_[0-9A-HJKMNP-TV-Z]{26}(\?[A-Za-z0-9=&_.%+~,-]{0,400})?$/;

/**
 * Whether a path is one of the shop's own pages (a product, a category, the search, the compare
 * page, the boards), with a query of plain values at most: the pages a visitor may be brought back
 * to after signing in from them.
 */
export const isShopPage = (path: string): boolean => !path.includes('//') && SHOP_PATH.test(path);

/** Where a shop form returns to: one of the shop's pages, else the shop's front. */
export function shopReturnPath(value: unknown): string {
  const path = typeof value === 'string' ? value : '';
  if (path.includes('//')) return '/products';
  return SHOP_PATH.test(path) || SHARED_CART_PATH.test(path) || BOARD_PAGE_PATH.test(path)
    ? path
    : '/products';
}

/** The path with one query value set (replacing any), and a fragment to bring into view. */
export function withQuery(path: string, name: string, value: string, fragment?: string): string {
  const [base = '', query = ''] = path.split('#')[0]!.split('?');
  const params = new URLSearchParams(query);
  params.set(name, value);
  return `${base}?${params.toString()}${fragment ? `#${fragment}` : ''}`;
}

/**
 * A product's page, for a variant and quantity when they are not the defaults. A variant is named
 * by SKU, or by id where only that is known (an alternative, alternatives.md §3).
 */
export function productPath(
  slug: string,
  options: { sku?: string | null; variant?: string; quantity?: number } = {},
) {
  const params = new URLSearchParams();
  if (options.sku) params.set('sku', options.sku);
  else if (options.variant) params.set('variant', options.variant);
  if (options.quantity && options.quantity > 1) params.set('quantity', String(options.quantity));
  const query = params.toString();
  return `/products/${slug}${query ? `?${query}` : ''}`;
}

/** The trade section and a trade event's page (trade-events.md §3). */
export const TRADE_SECTION = '/trade';
export const eventPath = (slug: string) => `${TRADE_SECTION}/events/${slug}`;

export const categoryPath = (slug: string) => `/categories/${slug}`;

export const collectionPath = (slug: string) => `/collections/${slug}`;
