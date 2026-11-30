// Collections (docs/design/marketplace-operations.md §1, M3, §9 Q1): groups of products Ops
// merchandise. The CMS names the homepage's by slug, in its own order; Ops place others on category
// pages. Catalogue answers only published collections, and only their active products, as cards.
// A band's reads fail quietly (the page shows the rest); the collection's own page lets core-api
// failing reach the error page, as a product page does. A smart collection (recommendations.md
// RC5, RC6) carries a search rule instead of products: its products are what Search answers for
// the rule, in stock, up to its limit; Search down or nothing found leaves it out.
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopCollections } from '../../i18n/messages/lib-shop-collections';
import { Card, isSlug, listCard, type CatalogueCard, type Fetch } from './catalogue';
import { SORTS, type Hit, type SearchAnswer, type SearchRequest } from './search';

/** As fresh as a category's list: a collection Ops publish or withdraw shows within a minute. */
export const COLLECTION_TTL_SECONDS = 60;
/** The CMS's limit on the homepage's featured collections (content.md §2, `featuredCollections`). */
export const MAX_FEATURED = 6;
/** Catalogue places at most three on a category's page. */
export const MAX_PLACED = 3;
/** Cards a band shows of each collection; the collection's page shows them all. */
export const BAND_CARDS = 4;
/** Search answers at most 48 a page, so a rule shows at most that many. */
export const RULE_LIMIT_MAX = 48;
/** How long a smart collection waits for Search before the page goes without it. */
export const RULE_SEARCH_TIMEOUT_MS = 1_500;

/** A smart collection's rule (RC5): Search's own query and how many it shows; prices in paise. */
const Rule = z.object({
  category: z.string(),
  brands: z.array(z.string()).default([]),
  filters: z.record(z.string(), z.array(z.string())).default({}),
  minPrice: z.string().regex(/^\d+$/).nullable().default(null),
  maxPrice: z.string().regex(/^\d+$/).nullable().default(null),
  sort: z.enum(SORTS).nullable().default(null),
  limit: z
    .number()
    .int()
    .positive()
    .transform((n) => Math.min(n, RULE_LIMIT_MAX)),
});
export type CollectionRule = z.infer<typeof Rule>;

export const Collection = z.object({
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  /** Its style and room codes (style-quiz.md §2), which order it for a visitor's style. */
  styles: z.array(z.string()).default([]),
  rooms: z.array(z.string()).default([]),
  /** A smart collection's rule; a curated one has none. */
  rule: Rule.nullish(),
  products: z.array(Card).default([]),
});
export type Collection = z.infer<typeof Collection>;

/** How a smart collection asks Search: a page of `size` results, given up when `signal` aborts. */
export type RuleSearch = (
  request: SearchRequest,
  size: number,
  signal: AbortSignal,
) => Promise<SearchAnswer>;

/** The rule as Search's request: always in stock only (RC5), first page, Search's own sorts. */
export function ruleRequest(rule: CollectionRule): SearchRequest {
  const price =
    rule.minPrice === null && rule.maxPrice === null
      ? null
      : {
          min: rule.minPrice === null ? null : Number(rule.minPrice),
          max: rule.maxPrice === null ? null : Number(rule.maxPrice),
        };
  return {
    q: '',
    category: rule.category,
    facets: Object.entries(rule.filters).flatMap(([key, values]) =>
      values.map((value) => [key, value] as const),
    ),
    brands: [...rule.brands],
    price,
    inStock: true,
    dispatchWithin: null,
    sort: rule.sort,
    page: 1,
  };
}

/** A hit as Catalogue's card; Search does not count variants, and no shelf shows the count. */
const hitAsCard = (hit: Hit): CatalogueCard => ({
  id: hit.id,
  slug: hit.slug,
  title: hit.title,
  brand: hit.brand,
  image: hit.image,
  variantCount: 0,
});

/**
 * The collection with its products: a curated one as it is; a smart one with Search's in-stock
 * answer for its rule, up to its limit, or none when Search cannot answer (RC6 leaves it out).
 */
export async function resolveRule(collection: Collection, search: RuleSearch): Promise<Collection> {
  const rule = collection.rule;
  if (!rule) return collection;
  // A hung Search must not hold the homepage, the collection's page or the sitemap.
  const answer = await search(
    ruleRequest(rule),
    rule.limit,
    AbortSignal.timeout(RULE_SEARCH_TIMEOUT_MS),
  ).catch(() => null);
  const hits = answer?.ok ? answer.result.hits : [];
  // An older Search ignores `inStock`; a hit it says is out of stock still stays out (RC1).
  const products = hits
    .filter((hit) => hit.inStock !== false)
    .slice(0, rule.limit)
    .map(hitAsCard);
  return { ...collection, products };
}

const cacheTags = (slug?: string) => ({
  tags: ['catalogue:collections', ...(slug ? [`collection:${slug}`] : [])],
  revalidate: COLLECTION_TTL_SECONDS,
});

/**
 * The published collection with this slug, or null when there is none (an unknown, draft or
 * archived collection, or a slug core-api refuses). core-api failing throws.
 */
export async function collectionPage(
  coreApiUrl: string,
  slug: string,
  fetchImpl: Fetch = fetch,
): Promise<Collection | null> {
  if (!isSlug(slug)) return null;
  const res = await fetchImpl(new URL(`/v1/catalogue/collections/${slug}`, coreApiUrl).toString(), {
    next: cacheTags(slug),
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`collection page answered ${res.status}`);
  return Collection.parse(await res.json());
}

/**
 * The collections Ops placed on a category's page (M3), newest first, each with a product on
 * sale; none when core-api cannot answer, so the category page still shows its results. Smart
 * ones are resolved through `search`; without it they have no products and are left out.
 */
export async function placedCollections(
  coreApiUrl: string,
  categorySlug: string,
  fetchImpl: Fetch = fetch,
  search?: RuleSearch,
): Promise<Collection[]> {
  if (!isSlug(categorySlug)) return [];
  const url = new URL('/v1/catalogue/collections', coreApiUrl);
  url.searchParams.set('category', categorySlug);
  try {
    const res = await fetchImpl(url.toString(), { next: cacheTags() });
    if (!res.ok) return [];
    const parsed = z.object({ collections: z.array(Collection) }).safeParse(await res.json());
    if (!parsed.success) return [];
    // Only the first few that can show are worth a search (a rule finding nothing leaves fewer).
    const found = await Promise.all(
      parsed.data.collections
        .filter((c) => c.rule || c.products.length > 0)
        .slice(0, MAX_PLACED)
        .map((c) => (search ? resolveRule(c, search) : c)),
    );
    return shownCollections(found);
  } catch {
    return [];
  }
}

/** The CMS's featured slugs in its order: well formed, each once, at most six. */
export function featuredSlugs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const slugs = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => isSlug(v));
  return [...new Set(slugs)].slice(0, MAX_FEATURED);
}

/** What a band shows: the collections found, in order, that still have a product on sale. */
export const shownCollections = (found: readonly (Collection | null)[]): Collection[] =>
  found.filter((c): c is Collection => c !== null && c.products.length > 0);

/**
 * The homepage's featured collections in the CMS's order. One that is unpublished, gone or fails
 * to load is left out quietly; the rest still show.
 */
export async function featuredCollections(
  value: unknown,
  read: (slug: string) => Promise<Collection | null>,
): Promise<Collection[]> {
  const found = await Promise.all(featuredSlugs(value).map((slug) => read(slug).catch(() => null)));
  return shownCollections(found);
}

/** The first few of a collection's products as the shop's cards. */
export const bandCards = (collection: Collection, limit = BAND_CARDS) =>
  collection.products.slice(0, Math.max(0, limit)).map((card) => listCard(card));

/** "1 product", "1,240 products". */
export function productCountText(count: number, locale: Locale): string {
  return translator(locale, libShopCollections)('productCount', {
    n: count,
    count: new Intl.NumberFormat('en-IN').format(count),
  });
}

/** The page's description for search engines: Ops' words, else a plain line; at most 160. */
export const collectionDescription = (collection: Collection, locale: Locale): string =>
  (
    collection.description.trim() ||
    translator(locale, libShopCollections)('description', { title: collection.title })
  ).slice(0, 160);

/**
 * Whether a category page shows the collections placed on it: on its first page, before the
 * visitor narrows it with words, filters or brands. Once they narrow, the results come first.
 */
export const showsPlacements = (
  request: Pick<SearchRequest, 'q' | 'facets' | 'brands' | 'page'>,
  after?: string,
): boolean =>
  request.q === '' &&
  request.facets.length === 0 &&
  request.brands.length === 0 &&
  request.page <= 1 &&
  !after;
