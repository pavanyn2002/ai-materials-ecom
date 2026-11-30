// Recommendations' rules (docs/design/recommendations.md §5): frequently bought together counted
// over delivered baskets (RC2, RC3), merged across the products asked about, complete the look's
// candidates, the nightly run's IST window (RC4), and a smart collection's rule checked against
// the live category (RC5). Pure: the service and Catalogue apply them.

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;

/** Search's sorts (services/search offer-filters.ts SORTS): a rule may name only these. */
export const SEARCH_SORTS = ['relevance', 'newest', 'price_asc', 'price_desc', 'dispatch'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];
/** The rails a read may ask for (§4). */
export const RECOMMENDATION_KINDS = ['together', 'look'] as const;
export type RecommendationKind = (typeof RECOMMENDATION_KINDS)[number];
/** §4: a product page's one, the cart's lines or a board's items, at most this many. */
export const MAX_ASKED_PRODUCTS = 20;
/** Search's limits on a rule's brands and on a facet's values (search app.ts `Values`); a rule's
 * values across all its facets are held to the same limit. */
export const RULE_MAX_BRANDS = 20;
export const RULE_MAX_VALUES = 50;
const FACET_VALUE_MAX = 80;

export interface Basket {
  checkoutId: string;
  productIds: readonly string[];
}

/** A kept pair A→B (RC3): the stored numbers are these counts exactly. */
export interface FbtPair {
  productId: string;
  otherProductId: string;
  together: number;
  /** Baskets holding A. */
  baskets: number;
}

/** together desc, then together / the candidate's own baskets desc, then the candidate's id. */
const byRank = (
  a: { id: string; together: number; baskets: number },
  b: { id: string; together: number; baskets: number },
) =>
  b.together - a.together ||
  b.together * a.baskets - a.together * b.baskets ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * RC3 over RC2's baskets: each basket's products counted once; a single-product basket counts
 * towards `baskets(A)` and makes no pair, and one of more than `maxItems` products is skipped.
 * Pairs below `minSupport` are dropped and the best `keep` per product kept.
 */
export function pairCounts(
  baskets: readonly Basket[],
  minSupport: number,
  keep: number,
  maxItems = Number.POSITIVE_INFINITY,
): FbtPair[] {
  const holding = new Map<string, number>();
  const together = new Map<string, Map<string, number>>();
  for (const basket of baskets) {
    const items = [...new Set(basket.productIds)];
    if (items.length > maxItems) continue;
    for (const a of items) {
      holding.set(a, (holding.get(a) ?? 0) + 1);
      const row = together.get(a) ?? new Map<string, number>();
      for (const b of items) if (b !== a) row.set(b, (row.get(b) ?? 0) + 1);
      together.set(a, row);
    }
  }
  return [...together.entries()].flatMap(([productId, row]) => {
    const baskets = holding.get(productId) ?? 0;
    return [...row.entries()]
      .filter(([, count]) => count >= minSupport)
      .map(([id, count]) => ({ id, together: count, baskets: holding.get(id) ?? 0 }))
      .sort(byRank)
      .slice(0, keep)
      .map((p) => ({ productId, otherProductId: p.id, together: p.together, baskets }));
  });
}

/**
 * §5: each candidate's `together` summed over the products asked about, the asked ones dropped,
 * ranked as RC3 against the candidate's own baskets (`basketsOf`).
 */
export function merge(
  pairs: readonly FbtPair[],
  asked: readonly string[],
  basketsOf: ReadonlyMap<string, number>,
): string[] {
  const skip = new Set(asked);
  const sums = new Map<string, number>();
  for (const pair of pairs) {
    if (!skip.has(pair.productId) || skip.has(pair.otherProductId)) continue;
    sums.set(pair.otherProductId, (sums.get(pair.otherProductId) ?? 0) + pair.together);
  }
  return [...sums]
    .map(([id, together]) => ({
      id,
      together,
      // Unknown only when a run replaced the pairs mid-read: ranked last among its ties.
      baskets: basketsOf.get(id) ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort(byRank)
    .map((s) => s.id);
}

export interface LookProduct {
  id: string;
  categoryId: string;
}

/**
 * §5: the other products of the published curated collections holding the product, from other
 * categories, newest collection first and then in each collection's order; when fewer than
 * `minimum`, the room matches (already most recently published first) from other categories after
 * them. Each once, never the product itself.
 */
export function lookCandidates(
  product: LookProduct,
  collections: readonly { publishedAt: Date; products: readonly LookProduct[] }[],
  roomMatches: readonly LookProduct[],
  minimum: number,
): string[] {
  const other = (p: LookProduct) => p.id !== product.id && p.categoryId !== product.categoryId;
  const fromCollections = [...collections]
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())
    .flatMap((c) => c.products.filter(other).map((p) => p.id));
  const first = [...new Set(fromCollections)];
  if (first.length >= minimum) return first;
  return [...new Set([...first, ...roomMatches.filter(other).map((p) => p.id)])];
}

/** RC4: the run's IST day, and the window of `days` IST days ending yesterday (`to` exclusive). */
export function fbtWindow(now: Date, days: number): { day: string; from: string; to: string } {
  const day = istDay(now);
  const from = new Date(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
  return { day, from, to: day };
}

export const istDay = (at: Date): string =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
export const istHourOf = (at: Date): number => new Date(at.getTime() + IST_OFFSET_MS).getUTCHours();
/** An IST date's first instant. */
export const istStartOf = (day: string): Date => new Date(`${day}T00:00:00+05:30`);

/** A smart collection's rule (RC5): search's own query, and how many it shows. */
export interface CollectionRule {
  /** The category's slug. */
  category: string;
  brands: string[];
  /** `f.<key>` values, by key. */
  filters: Record<string, string[]>;
  /** Paise: `minPrice` inclusive, `maxPrice` exclusive, as search reads them. */
  minPrice: string | null;
  maxPrice: string | null;
  sort: SearchSort | null;
  limit: number;
}

export interface RuleFacet {
  key: string;
  type: 'text' | 'number' | 'boolean' | 'enum' | 'multi_enum';
  options?: readonly string[] | undefined;
}

export interface RuleProblem {
  field: string;
  code: string;
  message: string;
}

/** Search's own check of a facet value (services/search query.ts `accepted`). */
function facetValueFits(facet: RuleFacet, raw: string): boolean {
  const value = raw.trim();
  if (!value || value.length > FACET_VALUE_MAX) return false;
  switch (facet.type) {
    case 'enum':
    case 'multi_enum':
      return facet.options?.includes(value) ?? false;
    case 'boolean':
      return value === 'true' || value === 'false';
    case 'number':
      return Number.isFinite(Number(value));
    default:
      return true;
  }
}

const PAISE = /^\d{1,12}$/;

/**
 * RC5: why a rule does not fit the live tree: its category (live, or undefined when unknown or
 * archived), the category's effective facets, search's sorts, the price range and the limit's
 * bounds. Empty when it fits.
 */
export function ruleCheck(
  rule: CollectionRule,
  category: { facets: readonly RuleFacet[] } | undefined,
  limits: { min: number; max: number },
): RuleProblem[] {
  const problems: RuleProblem[] = [];
  const add = (field: string, code: string, message: string) =>
    problems.push({ field, code, message });
  if (!category) add('category', 'unknown', `No live category "${rule.category}".`);
  if (rule.brands.length > RULE_MAX_BRANDS)
    add('brands', 'too_many', `At most ${RULE_MAX_BRANDS}.`);
  for (const brand of rule.brands) {
    if (!brand.trim() || brand.length > 100) add('brands', 'invalid_value', `"${brand}"`);
  }
  for (const [key, values] of Object.entries(rule.filters)) {
    const field = `f.${key}`;
    const facet = category?.facets.find((f) => f.key === key);
    if (category && !facet)
      add(field, 'not_a_facet', `"${key}" is not one of the category's facets.`);
    if (values.length === 0 || values.length > RULE_MAX_VALUES) {
      add(field, 'invalid_count', `1 to ${RULE_MAX_VALUES} values.`);
    }
    if (!facet) continue;
    for (const value of values) {
      if (!facetValueFits(facet, value)) add(field, 'invalid_value', `"${value}" is not allowed.`);
    }
  }
  const values = Object.values(rule.filters).reduce((n, v) => n + v.length, 0);
  if (values > RULE_MAX_VALUES) {
    add('filters', 'too_many', `At most ${RULE_MAX_VALUES} values across all facets.`);
  }
  for (const name of ['minPrice', 'maxPrice'] as const) {
    const value = rule[name];
    if (value !== null && !PAISE.test(value)) add(name, 'invalid_value', 'Whole paise.');
  }
  if (
    rule.minPrice !== null &&
    rule.maxPrice !== null &&
    PAISE.test(rule.minPrice) &&
    PAISE.test(rule.maxPrice) &&
    BigInt(rule.minPrice) >= BigInt(rule.maxPrice)
  ) {
    add('maxPrice', 'range', 'The highest price must be above the lowest.');
  }
  if (rule.sort !== null && !SEARCH_SORTS.includes(rule.sort)) {
    add('sort', 'invalid_value', `One of ${SEARCH_SORTS.join(', ')}.`);
  }
  if (limits.min > limits.max) {
    const message = `The smart collection limit settings conflict: the fewest (${limits.min}) is above the most (${limits.max}). Ask an admin to fix them.`;
    add('limit', 'limits_conflict', message);
  } else if (!Number.isInteger(rule.limit) || rule.limit < limits.min || rule.limit > limits.max) {
    add('limit', 'out_of_range', `Between ${limits.min} and ${limits.max}.`);
  }
  return problems;
}
