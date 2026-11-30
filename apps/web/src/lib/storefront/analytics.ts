// Storefront analytics (docs/design/storefront.md §5, SF9; ADR-0016): app events through Workers'
// `POST /v1/events` as the signed-in customer, only with Identity's `analytics` consent granted.
// Events carry ids, slugs and counts, never the words typed or a PIN code. Pure but the sender.
import type { Fetch } from './catalogue';

export interface StorefrontEvent {
  event: 'products_searched' | 'product_viewed' | 'products_compared' | 'board_item_saved';
  props: Record<string, string | number | boolean | null>;
}

export const searched = (input: {
  category: string | null;
  hasWords: boolean;
  filters: number;
  results: number;
}): StorefrontEvent => ({
  event: 'products_searched',
  props: {
    category: input.category,
    has_words: input.hasWords,
    filters: input.filters,
    results: input.results,
  },
});

export const viewed = (input: {
  productId: string;
  category: string | null;
  hasOffer: boolean;
}): StorefrontEvent => ({
  event: 'product_viewed',
  props: { product_id: input.productId, category: input.category, has_offer: input.hasOffer },
});

export const compared = (input: { category: string | null; items: number }): StorefrontEvent => ({
  event: 'products_compared',
  props: { category: input.category, items: input.items },
});

export const saved = (input: { productId: string; guest: boolean }): StorefrontEvent => ({
  event: 'board_item_saved',
  props: { product_id: input.productId, guest: input.guest },
});

/** SF9: whether Identity's consents say the customer turned analytics on. */
export function analyticsAllowed(
  consents: readonly { purpose: string; granted: boolean }[] | null | undefined,
): boolean {
  return consents?.find((c) => c.purpose === 'analytics')?.granted === true;
}

/** Sends events as the customer; failures are reported, never thrown (§7). */
export async function sendEvents(
  workersUrl: string,
  token: string,
  events: readonly StorefrontEvent[],
  fetchImpl: Fetch = fetch,
): Promise<boolean> {
  if (events.length === 0) return true;
  try {
    const res = await fetchImpl(new URL('/v1/events', workersUrl).toString(), {
      method: 'POST',
      cache: 'no-store',
      // i18n-ignore: HTTP header
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ events }),
    });
    return res.status === 202;
  } catch {
    return false;
  }
}
