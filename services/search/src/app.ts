// Search's HTTP app (docs/design/search.md §4): the storefront's product search and search by
// photo (visual-search.md §4), public and rate limited, with the first page's sponsored results
// and a collection's (sponsored-placement.md §4), and the rebuild for a service client.
// Answers 503 SEARCH_UNAVAILABLE while OpenSearch is down or has no index yet.
import type { AuthzOptions } from '@platform/authz';
import { createApp, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { z } from 'zod';
import { DISPATCH_WINDOWS, SORTS } from './offer-filters';
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTO_SIDE,
  PHOTO_SEARCHES_PER_MINUTE,
  PHOTO_TYPES,
} from './photo-limits';
import {
  cleanQuery,
  MAX_PAGE,
  MAX_PAGE_SIZE,
  MAX_QUERY_LENGTH,
  SIMILAR_LIMIT,
  type ProductSearch,
} from './query';
import type { Rebuild } from './rebuild-index';
import type { Sponsor } from './sponsored';
import type { PhotoSearch } from './visual-query';

export const SERVICE_NAME = 'search';

export interface SearchDeps {
  auth: AuthzOptions;
  search: {
    query: ProductSearch;
    rebuild: Rebuild;
    photo: PhotoSearch;
    /** A collection's sponsored results; none without it. */
    sponsored?: Sponsor | undefined;
  };
  logger?: Logger | false;
}

/** Storefront reads: no sign-in, a limit per client (search as you type stays well under it). */
const PUBLIC = {
  auth: { public: true },
  rateLimit: { max: 240, timeWindow: '1 minute' },
} as const;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FILTER_PREFIX = 'f.';
const Values = (max: number) =>
  z.union([z.string().max(100), z.array(z.string().max(100)).max(max)]);
const list = (value: string | string[] | undefined) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** `f.<key>=<value>` parameters by key; anything else left over is not a filter. */
const facetFilters = (named: Record<string, string | string[] | undefined>) =>
  Object.fromEntries(
    Object.entries(named)
      .filter(([name]) => name.startsWith(FILTER_PREFIX))
      .map(([name, value]) => [name.slice(FILTER_PREFIX.length), list(value)]),
  );

const Count = z.object({ value: z.string(), count: z.number().int(), selected: z.boolean() });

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
  /** The buy-box winner's unit price with GST, in paise; null when it has none. */
  price: z.string().nullable(),
  inStock: z.boolean(),
  /** The winner's days to dispatch. */
  dispatchDays: z.number().int().nullable(),
});

/**
 * A sponsored result (sponsored-placement.md A1): a product as `hits` show it, never among them,
 * labelled "Sponsored" where shown, with the token its click carries to core-api.
 */
const SponsoredHit = Hit.extend({ adToken: z.string() });

const SearchResponse = z.object({
  total: z.number().int(),
  page: z.number().int(),
  size: z.number().int(),
  hits: z.array(Hit),
  /** The category's facets, in its order, each value with its count (none without a category). */
  facets: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      type: z.enum(['text', 'number', 'boolean', 'enum', 'multi_enum']),
      unit: z.string().optional(),
      values: z.array(Count),
    }),
  ),
  brands: z.array(Count),
  /**
   * The fixed price bands in paise, each counted under every other filter: `from` inclusive, `to`
   * exclusive (null for the top band), the same as `minPrice` and `maxPrice` filter.
   */
  price: z.array(
    z.object({
      from: z.number().int().nullable(),
      to: z.number().int().nullable(),
      count: z.number().int(),
    }),
  ),
  /** Products in stock under every other filter. */
  inStock: z.number().int(),
  /** `key=value` filters left out: not one of the category's facets or values, or invalid (S4). */
  ignored: z.array(z.string()),
});

/**
 * Offer filters arrive as text and are checked in the query, so a bad value is only ignored; a
 * repeated one arrives as a list, of which the first applies and the rest are ignored (S4).
 */
const OfferParam = Values(50).optional();

/** The filters, order and page a word search and a photo search share. */
const FILTERS = {
  category: z.string().max(120).regex(SLUG).optional(),
  brand: Values(20).optional(),
  minPrice: OfferParam,
  maxPrice: OfferParam,
  inStock: OfferParam,
  dispatchWithin: OfferParam,
  sort: OfferParam,
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
  size: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(24),
};

/** A photo search's route: anyone, at most 30 a minute per client (visual-search.md §4). */
const PUBLIC_WRITE = {
  auth: { public: true },
  rateLimit: { max: PHOTO_SEARCHES_PER_MINUTE, timeWindow: '1 minute' },
} as const;

/** At most two (A1), on the first page only, and only while ads are on. */
const ProductsResponse = SearchResponse.extend({ sponsored: z.array(SponsoredHit).optional() });

/** Products a collection already shows: comma-separated ids, at most 48 are read. */
const Exclude = z.string().max(2_000).optional();
const excluded = (value: string | undefined) => {
  const ids = (value ?? '').split(',').filter(Boolean);
  return ids.slice(0, 48);
};

const unsupportedPhoto = () =>
  new AppError('UNSUPPORTED_MEDIA_TYPE', 415, 'Send the photo itself as a JPEG, PNG or WebP.');

export async function buildApp(deps: SearchDeps): Promise<ZodApp> {
  return createApp(
    { service: SERVICE_NAME, title: 'Search', logger: deps.logger ?? false, auth: deps.auth },
    async (app) => {
      app.get(
        '/v1/search/products',
        {
          config: PUBLIC,
          schema: {
            operationId: 'searchProducts',
            tags: ['search'],
            description: [
              'Facet filters are `f.<key>=<value>`, repeatable; only the category’s own facet keys and values apply.',
              'Only offered products are listed. `minPrice` (inclusive) and `maxPrice` (exclusive) are paise;',
              `\`inStock=true\`; \`dispatchWithin\` is one of the windows in force (${DISPATCH_WINDOWS.join(', ')} days unless changed);`,
              `\`sort\` is ${SORTS.join(', ')} (relevance with words, newest without by default).`,
              'Invalid values, and repeats of these (the first applies), are left out and named in `ignored`.',
            ].join(' '),
            querystring: z
              .object({ q: z.string().max(MAX_QUERY_LENGTH).optional(), ...FILTERS })
              .catchall(Values(50)),
            response: { 200: ProductsResponse },
          },
        },
        async (request) => {
          const { q, category, brand, page, size, ...rest } = request.query;
          const { minPrice, maxPrice, inStock, dispatchWithin, sort, ...named } = rest;
          return deps.search.query({
            q,
            category,
            brands: list(brand),
            filters: facetFilters(named),
            page,
            size,
            minPrice,
            maxPrice,
            inStock,
            dispatchWithin,
            sort,
          });
        },
      );

      // The photo is the body itself, read into one buffer of at most 5 MB; no other body is taken.
      await app.register(async (scope) => {
        scope.removeAllContentTypeParsers();
        scope.addContentTypeParser(
          [...PHOTO_TYPES],
          { parseAs: 'buffer', bodyLimit: MAX_PHOTO_BYTES },
          (_request, body, done) => done(null, body),
        );
        (scope as ZodApp).post(
          '/v1/search/products/by-photo',
          {
            config: PUBLIC_WRITE,
            schema: {
              operationId: 'searchProductsByPhoto',
              tags: ['search'],
              description: [
                'The body is the photo itself: `image/jpeg`, `image/png` or `image/webp`,',
                'at most 5 MB, used for this search only and never kept. Answers the offered',
                `products most like it (the ${SIMILAR_LIMIT} nearest, in the category when given),`,
                'most alike first unless `sort` asks otherwise, narrowed and counted by the',
                'filters of `GET /v1/search/products` (no `q`). 413 PHOTO_TOO_LARGE over 5 MB',
                `or ${MAX_PHOTO_SIDE} px on a side; 422 PHOTO_UNREADABLE when it is not a readable`,
                'photo; 503 PHOTO_SEARCH_BUSY when too many are being read at once, and',
                'PHOTO_SEARCH_UNAVAILABLE while search by photo is off.',
              ].join(' '),
              querystring: z.object(FILTERS).catchall(Values(50)),
              response: { 200: SearchResponse },
            },
          },
          async (request) => {
            const photo = request.body;
            if (!(photo instanceof Uint8Array) || photo.byteLength === 0) throw unsupportedPhoto();
            const { category, brand, page, size, ...rest } = request.query;
            const { minPrice, maxPrice, inStock, dispatchWithin, sort, ...named } = rest;
            try {
              return await deps.search.photo(photo, {
                category,
                brands: list(brand),
                filters: facetFilters(named),
                page,
                size,
                minPrice,
                maxPrice,
                inStock,
                dispatchWithin,
                sort,
              });
            } finally {
              // V1: nothing of the photo outlives its request.
              photo.fill(0);
            }
          },
        );
      });

      app.get(
        '/v1/search/sponsored',
        {
          config: PUBLIC,
          schema: {
            operationId: 'sponsoredProducts',
            tags: ['search'],
            description: [
              'A page’s sponsored results, fresh for each view (a click is charged once per',
              'impression): the same words and filters as `GET /v1/search/products`, the',
              '`placement` (a collection by default) and `exclude` for the products the page',
              'already shows. At most two, each a product the query finds, never failing: with',
              'ads off or unreadable the list is empty (sponsored-placement.md §4).',
            ].join(' '),
            querystring: z
              .object({
                q: z.string().max(MAX_QUERY_LENGTH).optional(),
                ...FILTERS,
                exclude: Exclude,
                placement: z.enum(['search', 'category', 'collection']).default('collection'),
              })
              .catchall(Values(50)),
            response: { 200: z.object({ sponsored: z.array(SponsoredHit) }) },
          },
        },
        async (request) => {
          const { q, category, brand, page, size, exclude, placement, ...rest } = request.query;
          const { minPrice, maxPrice, inStock, dispatchWithin, sort, ...named } = rest;
          if (!deps.search.sponsored) return { sponsored: [] };
          const params = {
            category,
            brands: list(brand),
            filters: facetFilters(named),
            page,
            size,
            minPrice,
            maxPrice,
            inStock,
            dispatchWithin,
            sort,
          };
          const sponsored = await deps.search.sponsored({
            params,
            q: cleanQuery(q),
            placement,
            exclude: excluded(exclude),
          });
          return { sponsored };
        },
      );

      app.post(
        '/internal/search/rebuild',
        {
          config: { auth: { permission: 'search:rebuild', kinds: ['service'] } },
          schema: {
            operationId: 'rebuildSearchIndex',
            tags: ['internal'],
            response: {
              200: z.object({
                index: z.string(),
                documents: z.number().int(),
                removedIndexes: z.array(z.string()),
              }),
            },
          },
        },
        async () => deps.search.rebuild(),
      );
    },
  );
}
