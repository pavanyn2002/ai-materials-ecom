// Test helpers: an in-memory catalogue that answers like core-api's export and public tree and
// Commerce's offer facts, with its product images served from memory, and a search built around it
// and the run's OpenSearch container, called through the generated client.
import { mockImageEmbeddings } from '@platform/ai/image-embeddings';
import type { Principal } from '@platform/authz';
import { createSearchClient } from '@platform/contracts/clients/search';
import { newId } from '@platform/kernel';
import { fakeClock, injectFetch } from '@platform/testing';
import { inject } from 'vitest';
import { buildApp } from '../src/app';
import type {
  CatalogueCategory,
  CatalogueSource,
  ExportPage,
  FacetDef,
  OfferFacts,
  SearchDocument,
} from '../src/documents';
import type { ProductVectors } from '../src/image-vectors';
import { createOpenSearch, type OpenSearch } from '../src/opensearch';
import type { DocumentImage } from '../src/product-index';
import { createSearch, type SearchAds } from '../src/search';
import type { SearchSettings } from '../src/settings';

export const PRINCIPALS: Record<string, Principal> = {
  'svc-ops-tool': { kind: 'service', clientId: 'svc_ops', permissions: ['search:rebuild'] },
  'svc-other': { kind: 'service', clientId: 'svc_other', permissions: ['catalogue:export'] },
  staff: {
    kind: 'staff',
    userId: 'usr_01M4T0000000000000000STAFF',
    sessionId: 'ses_1',
    roles: ['admin'],
    permissions: ['search:rebuild'],
  },
};
export const testAuth = { authenticate: async (token: string) => PRINCIPALS[token] ?? null };

interface FakeCategory {
  id: string;
  parentId: string | null;
  slug: string;
  name: string;
  status: 'active' | 'archived';
  facets: FacetDef[];
}

interface FakeProduct {
  id: string;
  slug: string;
  version: number;
  status: 'draft' | 'active' | 'archived';
  title: string;
  brand: string;
  description: string;
  categoryId: string;
  facets: SearchDocument['facets'];
  skus: string[];
  publishedAt: string | null;
  /** The listing image (the first ready catalogue image); none by default. */
  image: DocumentImage | null;
}

/** Where the fake catalogue's images are served from (Media's public base URL). */
export const MEDIA_BASE = 'https://media.test/brand-media';

export type ProductInput = Partial<Omit<FakeProduct, 'id' | 'version'>> &
  Pick<FakeProduct, 'title' | 'categoryId'>;

/** A product's buy box as Commerce answers it (storefront-gaps.md §3). */
export type FakeOffer = Omit<OfferFacts, 'productId'>;

/** Every product is offered at ₹1,000, in stock, dispatched in two days, unless a test says. */
export const DEFAULT_OFFER: FakeOffer = {
  offered: true,
  pricePaise: '100000',
  inStock: true,
  dispatchDays: 2,
  at: '2026-10-17T06:00:00.000Z',
};

/** The catalogue in memory, answering like core-api's export (search.md §4). */
export function fakeCatalogue() {
  const categories = new Map<string, FakeCategory>();
  const products = new Map<string, FakeProduct>();
  const offers = new Map<string, FakeOffer>();
  let published = Date.parse('2026-10-01T00:00:00.000Z');
  /** Facts are stamped in order, a minute apart, so tests can tell newer from older. */
  let factsAt = Date.parse(DEFAULT_OFFER.at);
  /** Runs before each page is answered: a rebuild test changes the catalogue mid-way. */
  let beforePage: ((query: { after?: string }) => Promise<void>) | undefined;
  /** Image bytes by URL, as Media's bucket serves them. */
  const images = new Map<string, Uint8Array>();
  /** URLs read so far, in order. */
  const reads: string[] = [];
  let imageNumber = 0;

  const path = (id: string): FakeCategory[] => {
    const node = categories.get(id);
    if (!node) return [];
    return [...(node.parentId ? path(node.parentId) : []), node];
  };
  const live = (id: string) => path(id).every((node) => node.status === 'active');
  const findable = (p: FakeProduct) => p.status === 'active' && live(p.categoryId);
  const document = (p: FakeProduct): SearchDocument => {
    const chain = path(p.categoryId);
    const leaf = chain.at(-1)!;
    return {
      id: p.id,
      slug: p.slug,
      version: p.version,
      title: p.title,
      brand: p.brand,
      description: p.description,
      category: { id: leaf.id, slug: leaf.slug, name: leaf.name },
      categoryPath: chain.map((node) => node.id),
      categoryNames: chain.map((node) => node.name),
      facets: p.facets,
      skus: p.skus,
      image: p.image,
      publishedAt: p.publishedAt,
    };
  };

  const source: CatalogueSource = {
    async byIds(ids): Promise<ExportPage> {
      const known = ids.map((id) => products.get(id));
      return {
        documents: known.filter((p) => p !== undefined && findable(p)).map((p) => document(p!)),
        gone: ids
          .filter((id) => {
            const p = products.get(id);
            return !p || !findable(p);
          })
          .map((id) => ({ id, version: products.get(id)?.version ?? null })),
        next: null,
      };
    },
    async page(query): Promise<ExportPage> {
      await beforePage?.(query);
      const limit = query.limit ?? 200;
      const rows = [...products.values()]
        .filter((p) => findable(p))
        .filter(
          (p) => !query.categoryId || path(p.categoryId).some((c) => c.id === query.categoryId),
        )
        .filter((p) => !query.after || p.id > query.after)
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      const page = rows.slice(0, limit);
      return {
        documents: page.map(document),
        gone: [],
        next: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    },
    async tree(): Promise<CatalogueCategory[]> {
      return [...categories.values()]
        .filter((c) => live(c.id))
        .map((c, position) => ({
          id: c.id,
          parentId: c.parentId,
          slug: c.slug,
          name: c.name,
          position,
          facets: path(c.id).flatMap((node) => node.facets),
        }));
    },
    async offerFacts(ids): Promise<OfferFacts[]> {
      if (ids.length > 100) throw new Error('core-api offer facts: at most 100 ids');
      return ids.map((productId) => ({
        productId,
        ...(offers.get(productId) ??
          // Unknown to Commerce: not offered.
          {
            offered: false,
            pricePaise: null,
            inStock: false,
            dispatchDays: null,
            at: DEFAULT_OFFER.at,
          }),
      }));
    },
  };

  return {
    source,
    categories,
    products,
    offers,
    images,
    reads,
    /** Stores an image as Media would, with its two variants; the document's `image`. */
    image(bytes: Uint8Array): DocumentImage {
      imageNumber += 1;
      const id = `med_${String(imageNumber).padStart(26, '0')}`;
      const key = `${MEDIA_BASE}/public/catalogue_image/2026/10/${id}`;
      const image = { id, url: key, thumb: `${key}-thumb.webp`, medium: `${key}-medium.webp` };
      // The test's own bytes stand in for the variants too.
      for (const url of [image.url, image.thumb, image.medium]) images.set(url, bytes);
      return image;
    },
    /** Reads an image as Search's reader would; a URL not stored answers 404. */
    async read(url: string): Promise<Uint8Array> {
      reads.push(url);
      const bytes = images.get(url);
      if (!bytes) throw new Error('the image answered HTTP 404');
      return bytes;
    },
    /** Changes a product's buy box; its facts are stamped a minute after the last change. */
    offer(productId: string, patch: Partial<Omit<FakeOffer, 'at'>>): FakeOffer {
      factsAt += 60_000;
      const row = {
        ...(offers.get(productId) ?? DEFAULT_OFFER),
        ...patch,
        at: new Date(factsAt).toISOString(),
      };
      offers.set(productId, row);
      return row;
    },
    category(input: { slug: string; name: string; parentId?: string; facets?: FacetDef[] }) {
      const row: FakeCategory = {
        id: newId('cat'),
        parentId: input.parentId ?? null,
        slug: input.slug,
        name: input.name,
        status: 'active',
        facets: input.facets ?? [],
      };
      categories.set(row.id, row);
      return row;
    },
    setCategory(id: string, patch: Partial<Pick<FakeCategory, 'name' | 'status' | 'facets'>>) {
      Object.assign(categories.get(id)!, patch);
    },
    product(input: ProductInput): FakeProduct {
      published += 60_000;
      const row: FakeProduct = {
        id: newId('prd'),
        slug: input.slug ?? input.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        version: 1,
        status: 'active',
        brand: '',
        description: '',
        facets: {},
        skus: [],
        publishedAt: new Date(published).toISOString(),
        image: null,
        ...input,
      };
      products.set(row.id, row);
      offers.set(row.id, DEFAULT_OFFER);
      return row;
    },
    /** A product write: the catalogue bumps the version on every change. */
    update(id: string, patch: Partial<Omit<FakeProduct, 'id' | 'version'>>): FakeProduct {
      const row = products.get(id)!;
      Object.assign(row, patch, { version: row.version + 1 });
      return row;
    },
    beforePage(hook: typeof beforePage) {
      beforePage = hook;
    },
  };
}

export type FakeCatalogue = ReturnType<typeof fakeCatalogue>;

export const productChanged = (p: {
  id: string;
  categoryId: string;
  status: string;
  version: number;
}) => ({
  id: newId('evt'),
  type: 'catalogue.product.changed.v1',
  occurredAt: '2026-10-17T06:00:00.000Z',
  producer: 'core-api',
  data: { productId: p.id, categoryId: p.categoryId, status: p.status, version: p.version },
});

export const offerChanged = (productId: string) => ({
  id: newId('evt'),
  type: 'commerce.offer.changed.v1',
  occurredAt: '2026-10-17T06:00:00.000Z',
  producer: 'core-api',
  data: { productId },
});

export const categoryChanged = (c: { id: string; status: string }) => ({
  id: newId('evt'),
  type: 'catalogue.category.changed.v1',
  occurredAt: '2026-10-17T06:00:00.000Z',
  producer: 'core-api',
  data: { categoryId: c.id, status: c.status },
});

/** A fresh alias name, so tests sharing the container never see each other's documents. */
export const freshAlias = (prefix: string) =>
  `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

export const realOpenSearch = (): OpenSearch => createOpenSearch({ url: inject('opensearchUrl') });

/** A search around the catalogue and an OpenSearch (the run's container by default). */
export async function startSearch(
  options: {
    catalogue?: FakeCatalogue;
    opensearch?: OpenSearch;
    alias?: string;
    ensure?: boolean;
    /** The register's values (configuration.md S3); the shipped ones by default. */
    settings?: SearchSettings;
    /**
     * Image vectors and search by photo (visual-search.md): `true` for the mock reading the
     * catalogue's images; off by default.
     */
    vectors?: boolean | ProductVectors;
    /** The provider failing on a photo, or OpenSearch refusing its query. */
    onPhotoError?: (error: unknown) => void;
    /** Sponsored results (sponsored-placement.md §4): the bids and the key; off by default. */
    ads?: SearchAds;
  } = {},
) {
  const catalogue = options.catalogue ?? fakeCatalogue();
  const opensearch = options.opensearch ?? realOpenSearch();
  const alias = options.alias ?? freshAlias('t');
  const clock = fakeClock(new Date('2026-10-17T06:00:00.000Z'));
  /** Products left without a vector, and why (V6). */
  const vectorErrors: { error: unknown; productIds: readonly string[] }[] = [];
  const vectors =
    options.vectors === true
      ? {
          embeddings: mockImageEmbeddings(),
          read: (url: string) => catalogue.read(url),
          onError: (error: unknown, productIds: readonly string[]) =>
            vectorErrors.push({ error, productIds }),
        }
      : options.vectors || undefined;
  const search = createSearch({
    opensearch,
    alias,
    source: catalogue.source,
    clock,
    ...(options.settings ? { settings: options.settings } : {}),
    vectors,
    onPhotoError: options.onPhotoError,
    ...(options.ads ? { ads: options.ads } : {}),
  });
  if (options.ensure !== false) await search.index.ensure();
  const app = await buildApp({ auth: testAuth, search });
  const client = (token?: string) =>
    createSearchClient({
      baseUrl: 'http://search.test',
      fetch: injectFetch(app),
      getToken: () => token,
    });
  return {
    catalogue,
    opensearch,
    alias,
    clock,
    search,
    app,
    client,
    vectorErrors,
    /** Indexes everything findable through product events, then makes it visible. */
    async indexAll() {
      for (const p of catalogue.products.values()) await search.indexer.handle(productChanged(p));
      await search.index.refresh();
    },
    refresh: () => search.index.refresh(),
    /** Every product document behind the alias with its catalogue version, by id. */
    async snapshot() {
      await search.index.refresh();
      const res = await opensearch.call<{
        hits: { hits: { _id: string; _source: { version: number } }[] };
      }>('POST', `/${alias}/_search`, {
        size: 10_000,
        // Tombstones (S2) are how the index remembers a removal, not documents.
        query: { bool: { must_not: [{ term: { removed: true } }] } },
        sort: [{ id: 'asc' }],
      });
      return Object.fromEntries(
        res.body.hits.hits.map((hit) => [
          hit._id,
          { version: hit._source.version, source: hit._source },
        ]),
      );
    },
    /** One stored document as it is, a tombstone included; undefined when there is none. */
    async stored(id: string): Promise<Record<string, unknown> | undefined> {
      const res = await opensearch.call<{ found?: boolean; _source?: Record<string, unknown> }>(
        'GET',
        `/${alias}/_doc/${id}`,
        undefined,
        { allow: [404] },
      );
      return res.body.found ? res.body._source : undefined;
    },
    close: () => app.close(),
  };
}

export type TestSearch = Awaited<ReturnType<typeof startSearch>>;

export const facet = (
  key: string,
  type: FacetDef['type'],
  extra: Partial<FacetDef> = {},
): FacetDef => ({ key, label: key.replace(/_/g, ' '), type, ...extra });
