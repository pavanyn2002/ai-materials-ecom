// Product search (docs/design/search.md §4, S4). What a visitor types goes to OpenSearch only as
// the text of match queries, never as query syntax; filters are kept only when they name the
// category's own facet keys and allowed values. Facet counts follow the usual multi-select rule:
// each facet counts with every other filter applied, but not its own. Only offered products are
// listed (storefront-gaps.md G2); price, stock and dispatch filter and sort (offer-filters.ts).
// A photo's vector takes the place of the words: its nearest products, filtered and counted the
// same way (visual-search.md §4, §5).
import { AppError } from '@platform/kernel';
import type { CategoryCache } from './categories';
import type { CatalogueCategory, FacetDef, IndexedProduct } from './documents';
import {
  dispatchFilter,
  inStockFilter,
  offerPlan,
  priceBands,
  priceBandsAggregation,
  priceFilter,
  sortOrder,
  type OfferParams,
  type OfferPlan,
  type PriceBand,
  type PriceBandCount,
} from './offer-filters';
import { OpenSearchError, searchUnavailable, type OpenSearch } from './opensearch';
import {
  dispatchWindows,
  priceBandsInForce,
  shippedSearchSettings,
  type SearchSettings,
} from './settings';
import type { ProbeResult, Sponsor, SponsoredHit } from './sponsored';

export const MAX_QUERY_LENGTH = 100;
export const MAX_PAGE_SIZE = 48;
export const MAX_PAGE = 100;
/** No edits for words of three letters or fewer, one up to five, two beyond (§4). */
export const FUZZINESS = 'AUTO:4,6';
/** Words that must match: all of one or two, three in four, and so on. */
const MINIMUM_MATCH = '2<75%';
const MAX_FILTER_VALUES = 50;
const MAX_FACET_VALUES = 100;
const QUERY_TIMEOUT_MS = 5_000;
/** How many of the most similar products a photo finds (visual-search.md §4, Q4). */
export const SIMILAR_LIMIT = 100;
const SKU = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
/** The other filters' own names: attribute keys are snake_case, so none can take them. */
const BRAND = '@brand';
const PRICE = '@price';
const IN_STOCK = '@inStock';
const DISPATCH = '@dispatch';

export interface SearchParams extends OfferParams {
  q?: string | undefined;
  /** A category slug: results at or below it, and its facets. */
  category?: string | undefined;
  brands: readonly string[];
  /** `f.<key>=<value>` from the query string, by key. */
  filters: Readonly<Record<string, readonly string[]>>;
  page: number;
  size: number;
}

/** A photo search's parameters: a word search's without the words. */
export type SimilarParams = Omit<SearchParams, 'q'>;

/** Search by photo is off, failing, or the index has no vectors yet (visual-search.md §7). */
export const photoSearchUnavailable = () =>
  new AppError('PHOTO_SEARCH_UNAVAILABLE', 503, 'Search by photo is unavailable just now.');

export interface FacetValueCount {
  value: string;
  count: number;
  selected: boolean;
}

export interface SearchHit extends Pick<
  IndexedProduct,
  'id' | 'slug' | 'title' | 'brand' | 'image' | 'category'
> {
  /** The buy-box winner's unit price in paise (G1); null when it has none. */
  price: string | null;
  inStock: boolean;
  dispatchDays: number | null;
}

export interface SearchResult {
  total: number;
  page: number;
  size: number;
  hits: SearchHit[];
  facets: (Pick<FacetDef, 'key' | 'label' | 'type' | 'unit'> & { values: FacetValueCount[] })[];
  brands: FacetValueCount[];
  /** The fixed price bands, each counted with every other filter applied. */
  price: PriceBandCount[];
  /** Products in stock, counted with every other filter applied. */
  inStock: number;
  /** Filters left out: not a facet of the category, not one of its values, or invalid (S4). */
  ignored: string[];
  /** The first page's sponsored results, apart from the hits (sponsored-placement.md A1). */
  sponsored?: SponsoredHit[] | undefined;
}

type Clause = Record<string, unknown>;
type HitSource = Pick<IndexedProduct, keyof SearchHit & keyof IndexedProduct>;
type Hit = {
  _source: HitSource & Partial<Pick<IndexedProduct, 'categoryPath'>>;
  _score?: number | null;
};
type Buckets = {
  doc_count: number;
  values: { buckets: { key: string | number; doc_count: number }[] };
};
interface SearchResponse {
  hits: { total: { value: number }; hits: Hit[] };
  aggregations?: Record<string, Buckets>;
}

const HIT_FIELDS = [
  'id',
  'slug',
  'title',
  'brand',
  'image',
  'category',
  'price',
  'inStock',
  'dispatchDays',
] as const satisfies readonly (keyof SearchHit)[];

/** A hit as the API answers it; the offer fields are always there on an offered product. */
const toHit = ({ _source: doc }: Hit): SearchHit => ({
  id: doc.id,
  slug: doc.slug,
  title: doc.title,
  brand: doc.brand,
  image: doc.image,
  category: doc.category,
  price: doc.price === undefined || doc.price === null ? null : String(doc.price),
  inStock: doc.inStock === true,
  dispatchDays: doc.dispatchDays ?? null,
});

/** One line of plain text: no control characters, single spaces. */
export const cleanQuery = (q: string | undefined): string =>
  (q ?? '')
    .normalize('NFKC')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();

/** The value as the index stores it, or undefined when the facet does not allow it (S4). */
function accepted(def: FacetDef, raw: string): string | undefined {
  const value = raw.trim();
  if (!value || value.length > 80) return undefined;
  switch (def.type) {
    case 'enum':
    case 'multi_enum':
      return def.options?.includes(value) ? value : undefined;
    case 'boolean':
      return value === 'true' || value === 'false' ? value : undefined;
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? String(n) : undefined;
    }
    default:
      return value;
  }
}

/** The filters the category allows, by key, and a note of everything else. */
function applicable(category: CatalogueCategory | undefined, params: SimilarParams) {
  const kept = new Map<string, string[]>();
  const ignored: string[] = [];
  let budget = MAX_FILTER_VALUES;
  for (const [key, values] of Object.entries(params.filters)) {
    const def = category?.facets.find((facet) => facet.key === key);
    for (const raw of values) {
      const value = def && budget > 0 ? accepted(def, raw) : undefined;
      if (!def || value === undefined) {
        ignored.push(`${key}=${raw}`.slice(0, 120));
        continue;
      }
      budget -= 1;
      kept.set(key, [...new Set([...(kept.get(key) ?? []), value])]);
    }
  }
  return { kept, ignored };
}

/** Words to OpenSearch as match queries only; a SKU typed exactly ranks first (§4). */
function textClauses(q: string): { gate: Clause; scoring: Clause[] } {
  const fuzzy = { query: q, fuzziness: FUZZINESS };
  const sku = q.toUpperCase();
  const exactSku = SKU.test(sku) ? [{ term: { skus: sku } }] : [];
  return {
    gate: {
      bool: {
        should: [
          { match: { matchText: { ...fuzzy, minimum_should_match: MINIMUM_MATCH } } },
          { match: { description: { query: q, minimum_should_match: MINIMUM_MATCH } } },
          ...exactSku,
        ],
        minimum_should_match: 1,
      },
    },
    scoring: [
      { match: { title: { ...fuzzy, boost: 3 } } },
      { match_phrase: { title: { query: q, boost: 2 } } },
      { match: { brand: { ...fuzzy, boost: 2 } } },
      { match: { categoryNames: { ...fuzzy, boost: 1.5 } } },
      { match: { description: { query: q, boost: 0.5 } } },
      ...exactSku.map((filter) => ({ constant_score: { filter, boost: 1_000 } })),
    ],
  };
}

function order(def: FacetDef, values: FacetValueCount[]): FacetValueCount[] {
  const options = def.options ?? [];
  switch (def.type) {
    case 'enum':
    case 'multi_enum':
      return [...values].sort((a, b) => options.indexOf(a.value) - options.indexOf(b.value));
    case 'number':
      return [...values].sort((a, b) => Number(a.value) - Number(b.value));
    case 'boolean':
      return [...values].sort((a, b) => b.value.localeCompare(a.value));
    default:
      return byCount(values);
  }
}

const byCount = (values: FacetValueCount[]) =>
  [...values].sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));

/** Counted values, plus selected ones that no longer match anything (count 0). */
function counted(buckets: Buckets | undefined, selected: readonly string[]): FacetValueCount[] {
  const values = (buckets?.values.buckets ?? []).map((bucket) => ({
    value: String(bucket.key),
    count: bucket.doc_count,
    selected: selected.includes(String(bucket.key)),
  }));
  const missing = selected
    .filter((value) => !values.some((v) => v.value === value))
    .map((value) => ({ value, count: 0, selected: true }));
  return [...values, ...missing];
}

interface Plan {
  category: CatalogueCategory | undefined;
  /** Accepted facet filters by key, and the brands. */
  kept: Map<string, string[]>;
  brands: string[];
  q: string;
  offers: OfferPlan;
  /** The price bands in force (a setting). */
  bands: readonly PriceBand[];
  /** A photo's vector and its model: the query is its nearest neighbours instead of words. */
  vector?: { values: readonly number[]; model: string } | undefined;
}

/**
 * The query proper: words (or a photo's nearest neighbours) among the offered products at or
 * below the category. The neighbours are found among those only (the k-NN filter), and only with
 * vectors of the model in force.
 */
function mainQuery(plan: Plan, text: ReturnType<typeof textClauses> | undefined): Clause {
  const scope: Clause[] = [
    // A product nobody offers is not listed (G2); nor is a tombstone, which has no offer.
    { term: { offered: true } },
    ...(plan.category ? [{ term: { categoryPath: plan.category.id } }] : []),
  ];
  if (plan.vector) {
    const own = { term: { imageVectorModel: plan.vector.model } };
    return {
      knn: {
        imageVector: {
          vector: plan.vector.values,
          k: SIMILAR_LIMIT,
          filter: { bool: { filter: [...scope, own] } },
        },
      },
    };
  }
  return {
    bool: {
      filter: [...scope, ...(text ? [text.gate] : [])],
      ...(text ? { should: text.scoring } : {}),
    },
  };
}

/** Every filter of the page together, as the post filter applies them. */
function allFilters(plan: Plan): Clause[] {
  const facets = [...plan.kept.entries()].map(([key, values]) => ({
    terms: { [`facets.${key}`]: values },
  }));
  return [
    ...(plan.brands.length ? [{ terms: { 'brand.keyword': plan.brands } }] : []),
    ...priceFilter(plan.offers),
    ...inStockFilter(plan.offers),
    ...dispatchFilter(plan.offers),
    ...facets,
  ];
}

/**
 * The page's own query with every filter, scored (sponsored-placement.md A5): its best result,
 * and the candidates among the products named, for the auction's relevance floor.
 */
function probeBodies(plan: Plan, productIds: readonly string[]) {
  const text = plan.q ? textClauses(plan.q) : undefined;
  const filters = allFilters(plan);
  const query = (more: Clause[]) => ({
    bool: { must: [mainQuery(plan, text)], filter: [...filters, ...more] },
  });
  return {
    top: { size: 1, _source: false, track_total_hits: false, query: query([]) },
    candidates: {
      size: productIds.length,
      _source: [...HIT_FIELDS, 'categoryPath'],
      track_total_hits: false,
      query: query([{ terms: { id: [...productIds] } }]),
    },
  };
}

/** The OpenSearch request: words and category as the query, filters after it, a count per facet. */
function requestBody(plan: Plan, params: SimilarParams) {
  const { category, kept, brands, offers } = plan;
  const filterFor = (key: string): Clause[] => {
    if (key === BRAND) return brands.length ? [{ terms: { 'brand.keyword': brands } }] : [];
    if (key === PRICE) return priceFilter(offers);
    if (key === IN_STOCK) return inStockFilter(offers);
    if (key === DISPATCH) return dispatchFilter(offers);
    const values = kept.get(key);
    return values ? [{ terms: { [`facets.${key}`]: values } }] : [];
  };
  const keys = [BRAND, PRICE, IN_STOCK, DISPATCH, ...kept.keys()];
  const othersThan = (key: string, ...more: Clause[]) => ({
    bool: { filter: [...keys.filter((k) => k !== key).flatMap(filterFor), ...more] },
  });
  const count = (field: string, key: string) => ({
    filter: othersThan(key),
    aggs: { values: { terms: { field, size: MAX_FACET_VALUES } } },
  });
  const text = plan.q ? textClauses(plan.q) : undefined;
  return {
    from: (params.page - 1) * params.size,
    size: params.size,
    track_total_hits: true,
    _source: [...HIT_FIELDS],
    query: mainQuery(plan, text),
    post_filter: { bool: { filter: keys.flatMap(filterFor) } },
    aggs: {
      brand: count('brand.keyword', BRAND),
      price_bands: {
        filter: othersThan(PRICE),
        aggs: { values: priceBandsAggregation(plan.bands) },
      },
      in_stock: { filter: othersThan(IN_STOCK, { term: { inStock: true } }) },
      ...Object.fromEntries(
        (category?.facets ?? []).map((def) => [
          `facet_${def.key}`,
          count(`facets.${def.key}`, def.key),
        ]),
      ),
    },
    // A photo ranks by likeness as words do by relevance.
    sort: sortOrder(offers, text !== undefined || plan.vector !== undefined),
  };
}

export interface QueryDeps {
  opensearch: OpenSearch;
  alias: string;
  categories: CategoryCache;
  /** The register's windows and bands (settings.ts); the shipped ones without it. */
  settings?: SearchSettings | undefined;
  /** A query OpenSearch refused (400), with its type and reasons; logged by the server. */
  onRefused?: ((error: OpenSearchError) => void) | undefined;
}

/**
 * What OpenSearch says when an index cannot take a photo's query: the vector field is not there
 * (an index made before R2-12) or holds vectors of another length (the provider changed).
 */
const VECTORLESS = /is not knn_vector|imageVector|dimension/i;

/** One search: words, or a photo's vector, with the filters; the answer in the API's shape. */
function searchEngine(deps: QueryDeps) {
  const settings = deps.settings ?? shippedSearchSettings;
  async function send(body: unknown): Promise<SearchResponse> {
    try {
      const res = await deps.opensearch.call<SearchResponse>(
        'POST',
        `/${deps.alias}/_search`,
        body,
        { timeoutMs: QUERY_TIMEOUT_MS },
      );
      return res.body;
    } catch (error) {
      // No index yet: the service has not reached OpenSearch since it started.
      if (error instanceof OpenSearchError && error.status === 404) throw searchUnavailable();
      throw error;
    }
  }

  /** The query's plan, and what it left out (S4). */
  async function planOf(params: SimilarParams, q: string, vector?: Plan['vector']) {
    const category = params.category ? await deps.categories.bySlug(params.category) : undefined;
    if (params.category && !category) throw new AppError('NOT_FOUND', 404, 'No such category.');
    const { kept, ignored } = applicable(category, params);
    const brands = [...new Set(params.brands.map((b) => b.trim()).filter(Boolean))].slice(0, 20);
    // The values held answer at once: a query never waits on core-api (settings.ts).
    const [windows, bands] = await Promise.all([
      dispatchWindows(settings),
      priceBandsInForce(settings),
    ]);
    // A photo ranks by likeness: the default order is the best match, as with words.
    const offers = offerPlan(params, q !== '' || vector !== undefined, windows);
    const plan: Plan = { category, kept, brands, q, offers, bands, vector };
    return { plan, ignored };
  }

  /** The auction's look at the candidates (sponsored-placement.md §4), on the page's query. */
  async function probe(
    params: SimilarParams,
    q: string,
    productIds: readonly string[],
  ): Promise<ProbeResult> {
    const { plan } = await planOf(params, q);
    const bodies = probeBodies(plan, productIds);
    const [top, candidates] = await Promise.all([send(bodies.top), send(bodies.candidates)]);
    const found = new Map(
      candidates.hits.hits.map((hit) => [
        hit._source.id,
        {
          score: hit._score ?? 0,
          categoryPath: hit._source.categoryPath ?? [],
          hit: toHit(hit),
        },
      ]),
    );
    return { top: top.hits.hits[0]?._score ?? null, found };
  }

  async function run(
    params: SimilarParams,
    q: string,
    vector?: Plan['vector'],
  ): Promise<SearchResult> {
    const { plan, ignored } = await planOf(params, q, vector);
    const { category, kept, brands, offers, bands } = plan;
    const res = await send(requestBody(plan, params));
    const aggs = res.aggregations ?? {};
    return {
      total: res.hits.total.value,
      page: params.page,
      size: params.size,
      hits: res.hits.hits.map(toHit),
      facets: (category?.facets ?? []).map((def) => ({
        key: def.key,
        label: def.label,
        type: def.type,
        ...(def.unit ? { unit: def.unit } : {}),
        values: order(def, counted(aggs[`facet_${def.key}`], kept.get(def.key) ?? [])),
      })),
      brands: byCount(counted(aggs['brand'], brands)),
      price: priceBands(aggs['price_bands']?.values.buckets, bands),
      inStock: aggs['in_stock']?.doc_count ?? 0,
      ignored: [...ignored, ...offers.ignored],
    };
  }

  return { run, probe };
}

/** The page's own query over an auction's candidates (sponsored-placement.md A5). */
export const relevanceProbe = (deps: QueryDeps) => searchEngine(deps).probe;

export function productSearch(deps: QueryDeps & { sponsor?: Sponsor | undefined }) {
  const { run } = searchEngine(deps);
  return async function search(params: SearchParams): Promise<SearchResult> {
    const q = cleanQuery(params.q);
    // A1: only the first page carries sponsored results (D-R3-05-3); they never fail it.
    const placement = params.category ? 'category' : 'search';
    const [result, sponsored] = await Promise.all([
      run(params, q),
      deps.sponsor && params.page === 1 ? deps.sponsor({ params, q, placement }) : undefined,
    ]);
    return sponsored ? { ...result, sponsored } : result;
  };
}

export type ProductSearch = ReturnType<typeof productSearch>;

/**
 * The offered products most like a photo's vector, of the model in force, with the filters
 * (visual-search.md §4). An index without the vector field (made before R2-12, or for another
 * dimension) refuses the query: search by photo is unavailable until a rebuild. Any other refusal
 * is a fault of this query, logged and answered 500.
 */
export function similarProducts(deps: QueryDeps) {
  const { run } = searchEngine(deps);
  return async function similar(
    vector: readonly number[],
    model: string,
    params: SimilarParams,
  ): Promise<SearchResult> {
    try {
      return await run(params, '', { values: vector, model });
    } catch (error) {
      if (!(error instanceof OpenSearchError) || error.status !== 400) throw error;
      deps.onRefused?.(error);
      if (VECTORLESS.test([error.reason, ...error.causes].join(' '))) {
        throw photoSearchUnavailable();
      }
      throw error;
    }
  };
}

export type SimilarProducts = ReturnType<typeof similarProducts>;
