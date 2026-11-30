// Seller analytics (docs/design/seller-analytics.md A3): what a page showed, reported to core-api
// with the storefront's own service credential, for every visitor. Counts only: no customer,
// cookie, address or PIN code travels; crawlers and prefetches are not counted. Pure but the
// sender, which never throws.
import type { Fetch } from './catalogue';

export type Signal =
  | { kind: 'listed'; productIds: string[]; search: boolean }
  | {
      kind: 'viewed';
      variantId: string;
      quantity: number;
      city: string;
      /** The offer the page showed first, for the visitor's place; null when none. */
      shownOfferId: string | null;
    }
  | { kind: 'carted'; variantId: string; offerId: string; quantity: number };

/** What core-api takes in one listing (a page of results). */
export const MAX_LISTED = 60;

/** Crawlers, link previews and audits: their visits are not shoppers'. */
const CRAWLER =
  /bot\b|bot\/|crawl|spider|slurp|facebookexternalhit|whatsapp|telegram|preview|lighthouse|pagespeed/i;

/** A server action's request: the page it redirects to is rendered in the same response. */
export const fromAction = (get: (name: string) => string | null): boolean =>
  get('next-action') !== null;

/**
 * The notices the product page's own forms come back with (an add to the cart, a place, a board):
 * the browser loads the page again after the form's redirect, which is the same visit, not a view.
 */
const ACTION_NOTICES = ['cart', 'place', 'board'] as const;

export const backFromAction = (param: (name: string) => string | undefined): boolean =>
  ACTION_NOTICES.some((name) => param(name) !== undefined);

/** Whether a request is not a shopper's: no user agent, a crawler's, or a prefetch. */
export function notAShopper(get: (name: string) => string | null): boolean {
  const agent = get('user-agent');
  if (!agent || CRAWLER.test(agent)) return true;
  const purpose = `${get('sec-purpose') ?? ''} ${get('purpose') ?? ''}`;
  return get('next-router-prefetch') !== null || /prefetch/i.test(purpose);
}

/** A page's products, each once, as many as core-api counts; null when it showed none. */
export function listedSignal(
  productIds: readonly string[],
  search: boolean,
): Extract<Signal, { kind: 'listed' }> | null {
  const ids = [...new Set(productIds)].slice(0, MAX_LISTED);
  return ids.length > 0 ? { kind: 'listed', productIds: ids, search } : null;
}

/** A product page's view of a variant, for the quantity and city it was priced for. */
export const viewSignal = (input: {
  variantId: string;
  quantity: number;
  city: string;
  shownOfferId: string | null;
}): Signal => ({ kind: 'viewed', ...input });

/** An add to a cart from the buy box, naming its offer. */
export const cartSignal = (input: {
  variantId: string;
  offerId: string;
  quantity: number;
}): Signal => ({
  kind: 'carted',
  ...input,
});

/** Sends a report as the storefront; whether core-api took it (never throws, §7). */
export async function sendSignals(
  coreApiUrl: string,
  token: string,
  signals: readonly Signal[],
  fetchImpl: Fetch = fetch,
): Promise<boolean> {
  if (signals.length === 0) return true;
  try {
    const res = await fetchImpl(new URL('/internal/storefront/signals', coreApiUrl).toString(), {
      method: 'POST',
      cache: 'no-store',
      // i18n-ignore: HTTP header
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ signals }),
    });
    return res.status === 202;
  } catch {
    return false;
  }
}
