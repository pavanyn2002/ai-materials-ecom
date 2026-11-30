// Category and search pages from the search service (docs/design/storefront.md §4, SF8;
// search.md §4): the page's query read from its URL, sent as Search takes it, and the answer
// turned back into links that add or remove one filter. Typos and synonyms are Search's. With
// offers in the index (storefront-gaps.md §3): price bands, stock, dispatch and the sort too.
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopSearch } from '../../i18n/messages/lib-shop-search';
import { rupees } from '../account/format';
import { param, type Search } from '../site';
import type { Fetch } from './catalogue';

/** Results change when the catalogue does; a minute old is fine (Search is rebuilt from it). */
export const SEARCH_TTL_SECONDS = 60;
export const PAGE_SIZE = 24;
/** As Search takes them. */
export const MAX_WORDS = 100;
export const MAX_PAGE = 100;
const MAX_FILTERS = 30;
const FACET_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** The orders Search sorts by (storefront-gaps.md §3); without one, its default. */
export const SORTS = ['relevance', 'newest', 'price_asc', 'price_desc', 'dispatch'] as const;
export type Sort = (typeof SORTS)[number];
/**
 * The longest "ships within" the register takes, in days. The choices offered are
 * `search.offers.dispatch_windows_days` in force (R2-74, `dispatchWindows()`); a link naming
 * another goes to Search, which answers it as ignored, so the page shows no such filter.
 */
export const MAX_DISPATCH_DAYS = 60;

/** A price range in paise, either end open; the page's URL says it in rupees (`price=500-2000`). */
export interface PriceRange {
  min: number | null;
  max: number | null;
}

export interface SearchRequest {
  /** The visitor's words, sent only as `q` (S4). */
  q: string;
  category: string | null;
  /** `f.<key>=<value>` pairs, in the URL's order. */
  facets: (readonly [string, string])[];
  brands: string[];
  price: PriceRange | null;
  inStock: boolean;
  /** Whole days, as Search takes `dispatchWithin`. */
  dispatchWithin: number | null;
  /** Null for Search's default: best match with words, newest without. */
  sort: Sort | null;
  page: number;
}

const values = (search: Search, name: string): string[] => {
  const value = search[name];
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
};

const clean = (value: string) => value.trim().slice(0, MAX_WORDS);

/** Whole rupees, up to ₹1 crore less a rupee: more than any listing costs. */
const RUPEES = /^(\d{1,8})?-(\d{1,8})?$/;

/** `500-2000`, `-500` or `50000-` in rupees as a range in paise; null when malformed or empty. */
export function priceRange(value: string | undefined): PriceRange | null {
  const match = RUPEES.exec(value?.trim() ?? '');
  if (!match || (match[1] === undefined && match[2] === undefined)) return null;
  const min = match[1] === undefined ? null : Number(match[1]) * 100;
  const max = match[2] === undefined ? null : Number(match[2]) * 100;
  return min !== null && max !== null && min > max ? null : { min, max };
}

/** A range as the page's URL says it, in rupees: `500-2000`. */
export const priceParam = (range: PriceRange) =>
  `${range.min === null ? '' : Math.floor(range.min / 100)}-${range.max === null ? '' : Math.ceil(range.max / 100)}`;

/** Search's own order for a request without a choice. */
const defaultSort = (q: string): Sort => (q ? 'relevance' : 'newest');

/** The order a request asks Search for. */
export const sortOf = (request: Pick<SearchRequest, 'q' | 'sort'>): Sort =>
  request.sort ?? defaultSort(request.q);

/** The choice a sort link makes: none for the default, so the URL stays plain. */
export const sortChoice = (request: Pick<SearchRequest, 'q'>, sort: Sort): Sort | null =>
  sort === defaultSort(request.q) ? null : sort;

function sortFrom(value: string | undefined, q: string): Sort | null {
  const sort = SORTS.find((s) => s === value);
  // Best match without words has nothing to match; Search's default stands.
  return sort === undefined || (sort === 'relevance' && !q) ? null : sortChoice({ q }, sort);
}

const dispatchFrom = (value: string | undefined): number | null => {
  const days = /^\d{1,2}$/.test(value ?? '') ? Number(value) : 0;
  return days >= 1 && days <= MAX_DISPATCH_DAYS ? days : null;
};

/** The request a page's URL asks for; anything malformed is left out rather than refused. */
export function searchRequest(search: Search, category: string | null = null): SearchRequest {
  const facets: (readonly [string, string])[] = [];
  for (const name of Object.keys(search)) {
    const key = name.slice(2);
    if (!name.startsWith('f.') || !FACET_KEY.test(key)) continue;
    for (const value of values(search, name).map(clean).filter(Boolean)) {
      if (facets.length < MAX_FILTERS && !facets.some(([k, v]) => k === key && v === value)) {
        facets.push([key, value] as const);
      }
    }
  }
  const brands = [...new Set(values(search, 'brand').map(clean).filter(Boolean))].slice(0, 20);
  const page = Number(param(search, 'page') ?? '1');
  const q = clean(param(search, 'q') ?? '');
  return {
    q,
    category,
    facets,
    brands,
    price: priceRange(param(search, 'price')),
    inStock: param(search, 'inStock') === 'true',
    dispatchWithin: dispatchFrom(param(search, 'dispatchWithin')),
    sort: sortFrom(param(search, 'sort'), q),
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

/** The request as query parameters, in a stable order; `size` only for the service. */
export function queryParams(
  request: SearchRequest,
  options: { forService?: boolean; size?: number } = {},
) {
  const query = new URLSearchParams();
  if (request.q) query.set('q', request.q);
  if (options.forService && request.category) query.set('category', request.category);
  for (const [key, value] of request.facets) query.append(`f.${key}`, value);
  for (const brand of request.brands) query.append('brand', brand);
  if (request.price && options.forService) {
    if (request.price.min !== null) query.set('minPrice', String(request.price.min));
    if (request.price.max !== null) query.set('maxPrice', String(request.price.max));
  } else if (request.price) {
    query.set('price', priceParam(request.price));
  }
  if (request.inStock) query.set('inStock', 'true');
  if (request.dispatchWithin) query.set('dispatchWithin', String(request.dispatchWithin));
  if (request.sort) query.set('sort', request.sort);
  if (request.page > 1) query.set('page', String(request.page));
  if (options.forService) query.set('size', String(options.size ?? PAGE_SIZE));
  return query;
}

/** A page's own link for a request: `/categories/tiles?f.finish=matt`. */
export function pageHref(path: string, request: SearchRequest): string {
  const query = queryParams(request).toString();
  return query ? `${path}?${query}` : path;
}

/** The same request with one facet value added or removed, back on the first page. */
export function toggleFacet(request: SearchRequest, key: string, value: string): SearchRequest {
  const has = request.facets.some(([k, v]) => k === key && v === value);
  return {
    ...request,
    page: 1,
    facets: has
      ? request.facets.filter(([k, v]) => !(k === key && v === value))
      : [...request.facets, [key, value] as const],
  };
}

export function toggleBrand(request: SearchRequest, brand: string): SearchRequest {
  return {
    ...request,
    page: 1,
    brands: request.brands.includes(brand)
      ? request.brands.filter((b) => b !== brand)
      : [...request.brands, brand],
  };
}

const Hit = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  brand: z.string(),
  image: z
    .object({
      id: z.string(),
      url: z.string(),
      thumb: z.string().nullable(),
      medium: z.string().nullable(),
    })
    .nullable(),
  category: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
  // Offer facts (storefront-gaps.md G1), absent from a Search that does not index offers yet.
  /** The cheapest variant's buy-box price per unit with GST, in paise. */
  price: z.string().regex(/^\d+$/).nullable().optional(),
  inStock: z.boolean().optional(),
  dispatchDays: z.number().int().min(0).nullable().optional(),
});
export type Hit = z.infer<typeof Hit>;

const Counted = z.object({ value: z.string(), count: z.number(), selected: z.boolean() });

const Facet = z.object({
  key: z.string(),
  label: z.string(),
  type: z.enum(['text', 'number', 'boolean', 'enum', 'multi_enum']),
  unit: z.string().optional(),
  values: z.array(Counted),
});

/** A fixed price band and its count, in paise; either end open. */
const PriceBand = z.object({
  from: z.number().int().min(0).nullable(),
  to: z.number().int().min(0).nullable(),
  count: z.number(),
});
export type PriceBand = z.infer<typeof PriceBand>;

const Result = z.object({
  total: z.number(),
  page: z.number(),
  size: z.number(),
  hits: z.array(Hit),
  // A facet of a kind this page does not know is left out rather than failing the page.
  facets: z.array(z.unknown()).transform((all) =>
    all.flatMap((f) => {
      const facet = Facet.safeParse(f);
      return facet.success ? [facet.data] : [];
    }),
  ),
  brands: z.array(Counted),
  /** The price bands with their counts; absent before Search indexes offers. */
  price: z.array(PriceBand).optional(),
  /** How many results are in stock; absent before Search indexes offers. */
  inStock: z.number().optional(),
  ignored: z.array(z.string()),
});
export type SearchResult = z.infer<typeof Result>;
export type FacetResult = SearchResult['facets'][number];

/** Search's answer checked as the pages read it; a photo search answers the same shape. */
export const parseSearchResult = (body: unknown) => Result.safeParse(body);

export type SearchAnswer =
  { ok: true; result: SearchResult } | { ok: false; reason: 'not_found' | 'unavailable' };

/** Search's answer for the request; 404 is an unknown category, anything else unavailable. */
export async function searchProducts(
  searchUrl: string,
  request: SearchRequest,
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
  size: number = PAGE_SIZE,
  /** Gives up the read (a timeout), answering unavailable. */
  signal?: AbortSignal,
): Promise<SearchAnswer> {
  const url = new URL('/v1/search/products', searchUrl);
  url.search = queryParams(request, { forService: true, size }).toString();
  try {
    const res = await fetchImpl(url.toString(), {
      next: { tags: ['search'], revalidate: SEARCH_TTL_SECONDS },
      ...(signal ? { signal } : {}),
      ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
    });
    if (res.status === 404) return { ok: false, reason: 'not_found' };
    if (!res.ok) return { ok: false, reason: 'unavailable' };
    const parsed = Result.safeParse(await res.json());
    return parsed.success
      ? { ok: true, result: parsed.data }
      : { ok: false, reason: 'unavailable' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

/** "true" as "Yes", "natural_stone" as "Natural stone", numbers with their unit. */
export function facetValueText(
  facet: Pick<FacetResult, 'type' | 'unit'>,
  value: string,
  locale: Locale,
): string {
  if (facet.type === 'boolean') {
    return translator(locale, libShopSearch)(value === 'true' ? 'yes' : 'no');
  }
  if (facet.type === 'number') return facet.unit ? `${value} ${facet.unit}` : value;
  if (facet.type === 'enum' || facet.type === 'multi_enum') {
    return value.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  }
  return value;
}

export interface Chip {
  label: string;
  /** The page without this filter. */
  href: string;
}

/**
 * SF8: the filters Search applied, each a link that removes it. A filter Search ignored (an old
 * link, a key the category no longer has) is not shown as applied.
 */
export function appliedChips(
  path: string,
  request: SearchRequest,
  result: SearchResult,
  locale: Locale,
): Chip[] {
  const t = translator(locale, libShopSearch);
  const chips: Chip[] = [];
  for (const facet of result.facets) {
    for (const value of facet.values.filter((v) => v.selected)) {
      chips.push({
        label: `${facet.label}: ${facetValueText(facet, value.value, locale)}`,
        href: pageHref(path, toggleFacet(request, facet.key, value.value)),
      });
    }
  }
  for (const brand of result.brands.filter((b) => b.selected)) {
    chips.push({
      label: t('brandChip', { brand: brand.value }),
      href: pageHref(path, toggleBrand(request, brand.value)),
    });
  }
  const applied = offerFiltersApplied(request, result);
  const without = (change: Partial<SearchRequest>) =>
    pageHref(path, { ...request, ...change, page: 1 });
  if (applied.price && request.price) {
    chips.push({
      label: t('priceChip', { price: priceRangeText(request.price, locale) }),
      href: without({ price: null }),
    });
  }
  if (applied.inStock) chips.push({ label: t('inStockOnly'), href: without({ inStock: false }) });
  if (applied.dispatchWithin && request.dispatchWithin) {
    chips.push({
      label: shipsWithinText(request.dispatchWithin, locale),
      href: without({ dispatchWithin: null }),
    });
  }
  return chips;
}

/** The request without any filter, keeping its words and order. */
export const withoutFilters = (request: SearchRequest): SearchRequest => ({
  ...request,
  facets: [],
  brands: [],
  price: null,
  inStock: false,
  dispatchWithin: null,
  page: 1,
});

/** Applied filters, counted as the analytics event counts them (SF9). */
export const filterCount = (request: SearchRequest) =>
  request.facets.length +
  request.brands.length +
  (request.price ? 1 : 0) +
  (request.inStock ? 1 : 0) +
  (request.dispatchWithin ? 1 : 0);

// ── Offers in the listing (storefront-gaps.md §3) ──

/** Whether this Search lists offers: an older one answers without price bands. */
export const listsOffers = (result: Pick<SearchResult, 'price'>) => result.price !== undefined;

/** Whether Search named a parameter as ignored (S4: `name=value`). */
const ignoredParam = (result: Pick<SearchResult, 'ignored'>, name: string) =>
  result.ignored.some((entry) => entry.startsWith(`${name}=`));

/** Which of the request's offer filters Search applied: an older Search applies none. */
export function offerFiltersApplied(
  request: SearchRequest,
  result: Pick<SearchResult, 'price' | 'ignored'>,
) {
  const listed = listsOffers(result);
  return {
    price:
      listed &&
      request.price !== null &&
      !ignoredParam(result, 'minPrice') &&
      !ignoredParam(result, 'maxPrice'),
    inStock: listed && request.inStock && !ignoredParam(result, 'inStock'),
    dispatchWithin:
      listed && request.dispatchWithin !== null && !ignoredParam(result, 'dispatchWithin'),
  };
}

/** "Under ₹500", "₹500–₹2,000" or "₹50,000 and above". */
export function priceRangeText(range: PriceRange, locale: Locale): string {
  const t = translator(locale, libShopSearch);
  if (!range.min) {
    return range.max === null ? t('anyPrice') : t('under', { max: rupees(BigInt(range.max)) });
  }
  if (range.max === null) return t('andAbove', { min: rupees(BigInt(range.min)) });
  return `${rupees(BigInt(range.min))}–${rupees(BigInt(range.max))}`;
}

/** A band as a range: its `from` as the minimum (none from zero), its `to` as the maximum. */
export const bandRange = (band: Pick<PriceBand, 'from' | 'to'>): PriceRange => ({
  min: band.from || null,
  max: band.to,
});

/** Whether the request's price range is this band. */
export function bandChosen(request: Pick<SearchRequest, 'price'>, band: PriceBand): boolean {
  if (!request.price) return false;
  const range = bandRange(band);
  return (request.price.min || null) === range.min && request.price.max === range.max;
}

/** "Ships within 3 days", for the filter and its chip. */
export const shipsWithinText = (days: number, locale: Locale) =>
  translator(locale, libShopSearch)('shipsWithin', { days });

/** "Ships in 3 days", from the winner's lead days. */
export const shipsInText = (days: number, locale: Locale) =>
  days <= 0
    ? translator(locale, libShopSearch)('shipsToday')
    : translator(locale, libShopSearch)('shipsIn', { days });

/** A sort choice in the shop's words; "Best match" only with words to match. */
export const sortLabel = (sort: Sort, locale: Locale): string =>
  translator(locale, libShopSearch)(`sort_${sort}`);

/** The sorts a page offers: by offer facts only when Search lists them. */
export function sortOptions(
  request: Pick<SearchRequest, 'q'>,
  result: Pick<SearchResult, 'price'>,
) {
  return SORTS.filter(
    (sort) =>
      (sort !== 'relevance' || request.q !== '') &&
      (listsOffers(result) || sort === 'relevance' || sort === 'newest'),
  );
}

/** The order the results are in: Search's default when it did not take the one asked for. */
export function sortShown(request: SearchRequest, result: Pick<SearchResult, 'price' | 'ignored'>) {
  const asked = sortOf(request);
  const taken =
    !ignoredParam(result, 'sort') && sortOptions(request, result).some((s) => s === asked);
  return taken ? asked : sortOf({ q: request.q, sort: null });
}

/** "best match first", the order in words for the result's head. */
export const orderText = (sort: Sort, locale: Locale) =>
  translator(locale, libShopSearch)(`order_${sort}`);

/** "1–24 of 312", or null without results. */
export function rangeText(
  result: Pick<SearchResult, 'total' | 'page' | 'size'>,
  locale: Locale,
): string | null {
  if (result.total === 0) return null;
  const first = (result.page - 1) * result.size + 1;
  const last = Math.min(result.total, result.page * result.size);
  const total = new Intl.NumberFormat('en-IN').format(result.total);
  return translator(locale, libShopSearch)('range', { first, last, total });
}

/** The pages to link: the previous and next, within what Search serves. */
export function pages(result: Pick<SearchResult, 'total' | 'page' | 'size'>) {
  const last = Math.min(MAX_PAGE, Math.max(1, Math.ceil(result.total / result.size)));
  return {
    previous: result.page > 1 ? result.page - 1 : null,
    next: result.page < last ? result.page + 1 : null,
    last,
  };
}

/** The distinct categories of a page of hits, to narrow a search to one of them. */
export function hitCategories(hits: readonly Hit[]) {
  const seen = new Map<string, Hit['category']>();
  for (const hit of hits)
    if (!seen.has(hit.category.slug)) seen.set(hit.category.slug, hit.category);
  return [...seen.values()];
}

/** Whether a hit can be bought now and how soon it ships, in words; null when not known. */
export function stockText(
  hit: Pick<Hit, 'inStock' | 'dispatchDays'>,
  locale: Locale,
): string | null {
  if (hit.inStock === false) return translator(locale, libShopSearch)('outOfStock');
  return typeof hit.dispatchDays === 'number' ? shipsInText(hit.dispatchDays, locale) : null;
}

/** A hit as the shop's card shows it, with its price with GST once Search lists offers. */
export const hitCard = (hit: Hit, locale: Locale) => ({
  href: `/products/${hit.slug}`,
  title: hit.title,
  brand: hit.brand,
  category: hit.category.name,
  image: hit.image,
  price: hit.price ? rupees(hit.price) : null,
  stock: stockText(hit, locale),
  inStock: hit.inStock !== false,
});
