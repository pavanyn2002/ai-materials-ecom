// Frequently bought together and complete the look (docs/design/recommendations.md §1, §4, §7):
// Growth's rails for the products a page is about (the product page's one, the cart's lines, a
// board's items), each card active, offered and in stock when read (RC1). The rails sit below the
// fold and never hold the page: core-api failing, refusing (503 RECOMMENDATIONS_UNAVAILABLE) or
// slow means no rail, quietly.
import { z } from 'zod';
import { Card, type CatalogueCard, type Fetch } from './catalogue';

export const RECOMMENDATION_KINDS = ['together', 'look'] as const;
export type RecommendationKind = (typeof RECOMMENDATION_KINDS)[number];

/** The products core-api takes in one ask (§4). */
export const MAX_ASKED = 20;
/** Cards a rail shows, as core-api answers at most. */
export const RAIL_CARDS = 8;
/** Stock moves, so only briefly cached; the pairs themselves change nightly. */
export const RECOMMENDATIONS_TTL_SECONDS = 60;
/** How long a rail waits before the page goes without it. */
export const RECOMMENDATIONS_TIMEOUT_MS = 1_500;

export type Recommendations = Record<RecommendationKind, CatalogueCard[]>;

const NONE: Recommendations = { together: [], look: [] };

const Answer = z.object({
  together: z.array(Card).default([]),
  look: z.array(Card).default([]),
});

/** The rails for these products; empty ones when there is nothing to ask or core-api cannot say. */
export async function recommendationsFor(
  coreApiUrl: string,
  productIds: readonly string[],
  kinds: readonly RecommendationKind[],
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
): Promise<Recommendations> {
  // Sorted, so the same products asked from another page share the cached answer.
  const ids = [...new Set(productIds.filter(Boolean))].slice(0, MAX_ASKED).sort();
  if (ids.length === 0 || kinds.length === 0) return NONE;
  const url = new URL('/v1/recommendations', coreApiUrl);
  url.searchParams.set('productIds', ids.join(','));
  url.searchParams.set('kinds', [...new Set(kinds)].join(','));
  try {
    const res = await fetchImpl(url.toString(), {
      next: { revalidate: RECOMMENDATIONS_TTL_SECONDS },
      signal: AbortSignal.timeout(RECOMMENDATIONS_TIMEOUT_MS),
      // Headers key the fetch cache, so this caches per visitor: the price of per-visitor limits.
      ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
    });
    if (!res.ok) return NONE;
    const parsed = Answer.safeParse(await res.json());
    if (!parsed.success) return NONE;
    // Only the kinds asked for, never one of the asked products, each product once (RC1).
    const shown = (kind: RecommendationKind) => {
      if (!kinds.includes(kind)) return [];
      const seen = new Set(ids);
      return parsed.data[kind]
        .filter((card) => !seen.has(card.id) && seen.add(card.id))
        .slice(0, RAIL_CARDS);
    };
    return { together: shown('together'), look: shown('look') };
  } catch {
    return NONE;
  }
}
