// Search by offer (storefront-gaps.md §3, R2-04): price range, in stock, dispatch within a few
// days, and the sorts. What a visitor sends is kept only when it is a valid value; anything else
// is left out and named in `ignored` (S4), so an old or hand-edited link never fails.

/** The sorts; `relevance` needs words, `newest` is the default without them. */
export const SORTS = ['relevance', 'newest', 'price_asc', 'price_desc', 'dispatch'] as const;
export type Sort = (typeof SORTS)[number];

/**
 * Days a winner may take to dispatch, as the storefront offers them: the shipped windows, the
 * register's `search.offers.dispatch_windows_days` in force (settings.ts).
 */
export const DISPATCH_WINDOWS: readonly number[] = [1, 3, 7];

/** A price band in paise, `from` inclusive to `to` exclusive (none: open at the top). */
export interface PriceBand {
  from: number;
  to?: number;
}

/**
 * Fixed price bands for every category (storefront-gaps.md Q1), in paise: ₹0–500, 500–2,000,
 * 2,000–10,000, 10,000–50,000 and 50,000+. Each band is `from` (inclusive) to `to` (exclusive),
 * as the range aggregation counts it and as `minPrice` and `maxPrice` filter, so a band's ends
 * sent as those select exactly the products it counted. The shipped bands: the register's edges
 * (`search.offers.price_band_edges_paise`) are in force (settings.ts).
 */
export const PRICE_BANDS: readonly PriceBand[] = [
  { from: 0, to: 50_000 },
  { from: 50_000, to: 200_000 },
  { from: 200_000, to: 1_000_000 },
  { from: 1_000_000, to: 5_000_000 },
  { from: 5_000_000 },
];

/** Paise: a whole number of at most 15 digits. */
const PAISE = /^\d{1,15}$/;

/** A query-string value: a list when the parameter is repeated. */
type Param = string | readonly string[] | undefined;

/** The offer parameters as they arrive in the query string. */
export interface OfferParams {
  minPrice?: Param;
  maxPrice?: Param;
  inStock?: Param;
  dispatchWithin?: Param;
  sort?: Param;
}

/** The offer parameters that apply, and the ones left out. */
export interface OfferPlan {
  minPrice?: number;
  maxPrice?: number;
  inStock: boolean;
  dispatchWithin?: number;
  sort: Sort;
  ignored: string[];
}

export interface PriceBandCount {
  /** Paise, inclusive: send as `minPrice`. */
  from: number;
  /** Paise, exclusive: send as `maxPrice`; null for the open top band. */
  to: number | null;
  count: number;
}

const note = (name: string, value: string) => `${name}=${value}`.slice(0, 120);

/** Keeps the valid offer parameters; `hasWords` picks the default sort. */
export function offerPlan(
  params: OfferParams,
  hasWords: boolean,
  /** The dispatch windows in force (a setting). */
  windows: readonly number[] = DISPATCH_WINDOWS,
): OfferPlan {
  const ignored: string[] = [];
  /** A parameter's first value; repeats are left out and named (S4). */
  const first = (name: keyof OfferParams): string | undefined => {
    const value = params[name];
    if (value === undefined || typeof value === 'string') return value;
    for (const repeat of value.slice(1)) ignored.push(note(name, repeat));
    return value[0];
  };
  const raw = {
    minPrice: first('minPrice'),
    maxPrice: first('maxPrice'),
    inStock: first('inStock'),
    dispatchWithin: first('dispatchWithin'),
    sort: first('sort'),
  };
  const paise = (name: 'minPrice' | 'maxPrice'): number | undefined => {
    const value = raw[name]?.trim();
    if (value === undefined || value === '') return undefined;
    if (PAISE.test(value)) return Number(value);
    ignored.push(note(name, raw[name] ?? ''));
    return undefined;
  };
  const minPrice = paise('minPrice');
  const maxPrice = paise('maxPrice');

  // `inStock=true` narrows; `false` is the same as leaving it out.
  const stock = raw.inStock?.trim();
  if (stock !== undefined && stock !== 'true' && stock !== 'false' && stock !== '') {
    ignored.push(note('inStock', raw.inStock ?? ''));
  }

  const within = raw.dispatchWithin?.trim();
  const days = windows.find((window) => String(window) === within);
  if (within !== undefined && within !== '' && days === undefined) {
    ignored.push(note('dispatchWithin', raw.dispatchWithin ?? ''));
  }

  const asked = raw.sort?.trim();
  const known = SORTS.find((sort) => sort === asked);
  if (asked !== undefined && asked !== '' && known === undefined) {
    ignored.push(note('sort', raw.sort ?? ''));
  }
  const fallback: Sort = hasWords ? 'relevance' : 'newest';
  // Relevance without words has nothing to rank by: newest first, as before.
  const sort = known === 'relevance' && !hasWords ? 'newest' : (known ?? fallback);

  return {
    ...(minPrice === undefined ? {} : { minPrice }),
    ...(maxPrice === undefined ? {} : { maxPrice }),
    inStock: stock === 'true',
    ...(days === undefined ? {} : { dispatchWithin: days }),
    sort,
    ignored,
  };
}

type Clause = Record<string, unknown>;

/** The price range as a filter, when one is asked for. */
export function priceFilter(plan: OfferPlan): Clause[] {
  if (plan.minPrice === undefined && plan.maxPrice === undefined) return [];
  return [
    {
      range: {
        price: {
          ...(plan.minPrice === undefined ? {} : { gte: plan.minPrice }),
          // Exclusive, as a band's `to` is (§4).
          ...(plan.maxPrice === undefined ? {} : { lt: plan.maxPrice }),
        },
      },
    },
  ];
}

export const inStockFilter = (plan: OfferPlan): Clause[] =>
  plan.inStock ? [{ term: { inStock: true } }] : [];

export const dispatchFilter = (plan: OfferPlan): Clause[] =>
  plan.dispatchWithin === undefined
    ? []
    : [{ range: { dispatchDays: { lte: plan.dispatchWithin } } }];

/** The price bands as a range aggregation (counted under the other filters). */
export const priceBandsAggregation = (bands: readonly PriceBand[] = PRICE_BANDS) => ({
  range: {
    field: 'price',
    ranges: bands.map((band) => ({
      from: band.from,
      ...(band.to === undefined ? {} : { to: band.to }),
    })),
  },
});

/** Each band with its count, in the aggregation's order. */
export const priceBands = (
  buckets: readonly { doc_count: number }[] | undefined,
  bands: readonly PriceBand[] = PRICE_BANDS,
): PriceBandCount[] =>
  bands.map((band, i) => ({
    from: band.from,
    to: band.to ?? null,
    count: buckets?.[i]?.doc_count ?? 0,
  }));

/**
 * The sort, then the usual tie-breaks: relevance with words, newest, then id (§4). The web policy
 * page `/policies/ranking` states this order (compliance.md K4, TC-01 CP5): change both.
 */
export function sortOrder(plan: OfferPlan, hasWords: boolean): unknown[] {
  const newest = [{ publishedAt: { order: 'desc', missing: '_last' } }, { id: 'asc' }];
  const ties = [...(hasWords ? ['_score'] : []), ...newest];
  switch (plan.sort) {
    case 'newest':
      return newest;
    case 'price_asc':
      return [{ price: { order: 'asc', missing: '_last' } }, ...ties];
    case 'price_desc':
      return [{ price: { order: 'desc', missing: '_last' } }, ...ties];
    case 'dispatch':
      return [{ dispatchDays: { order: 'asc', missing: '_last' } }, ...ties];
    default:
      return ties;
  }
}
