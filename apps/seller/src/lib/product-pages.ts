// Product pages to catalogue ids (supply-chain.md §4): a brand's restricted lines and a
// distributor's price list are typed as product page addresses; core-api takes ids. Server only.
import 'server-only';
import { coreApi, type Seller } from './session';

/** The products' ids from their slugs, in order; null when one is unknown. */
export async function productIdsOf(seller: Seller, slugs: readonly string[]) {
  const api = coreApi(seller.token);
  const pages = await Promise.all(
    slugs.map((slug) => api.GET('/v1/catalogue/products/{slug}', { params: { path: { slug } } })),
  );
  const ids = pages.map((page) => page.data?.id);
  return ids.every((id): id is string => typeof id === 'string') ? ids : null;
}
