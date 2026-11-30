// What search reads from the catalogue and Commerce, and what it stores (docs/design/search.md
// §2, §6). Both are reached through a port, so tests and the benchmark can stand in for core-api.
import type { CoreApiPaths, createCoreApiClient } from '@platform/contracts/clients/core-api';
import { z } from 'zod';

type ExportResponse =
  CoreApiPaths['/internal/catalogue/search-documents']['get']['responses'][200]['content']['application/json'];
type TreeResponse =
  CoreApiPaths['/v1/catalogue/categories']['get']['responses'][200]['content']['application/json'];

/** A findable product as core-api's export gives it, with its catalogue version. */
export type SearchDocument = ExportResponse['documents'][number];
export type ExportPage = ExportResponse;
/** A live category with its own and inherited facet attributes. */
export type CatalogueCategory = TreeResponse['categories'][number];
export type FacetDef = CatalogueCategory['facets'][number];

/** Products per call to Commerce's offer facts (its limit). */
export const OFFER_FACTS_BATCH = 100;

/** Commerce's facts about a product's buy box (storefront-gaps.md G1, §3). */
export const OfferFacts = z.object({
  productId: z.string().min(1),
  offered: z.boolean(),
  /** The cheapest variant's winner's unit price with GST, in paise; null when not offered. */
  pricePaise: z
    .string()
    .regex(/^\d{1,15}$/)
    .nullable(),
  inStock: z.boolean(),
  dispatchDays: z.number().int().min(0).nullable(),
  /** When Commerce computed them: an older fact never replaces a newer one (G3). */
  at: z.iso.datetime({ offset: true }),
});
export type OfferFacts = z.infer<typeof OfferFacts>;
const OfferFactsResponse = z.object({ facts: z.array(OfferFacts) });

/** The catalogue and Commerce as the indexer and the query API see them. */
export interface CatalogueSource {
  /** Documents for the findable ones among `ids`; the rest come back in `gone`. */
  byIds(ids: readonly string[]): Promise<ExportPage>;
  /** A page of findable products in id order, optionally at or below one category. */
  page(query: { after?: string; limit?: number; categoryId?: string }): Promise<ExportPage>;
  /** The live category tree with each category's facets. */
  tree(): Promise<CatalogueCategory[]>;
  /** Commerce's offer facts for at most 100 products; unknown ones come back not offered. */
  offerFacts(productIds: readonly string[]): Promise<OfferFacts[]>;
}

/** The offer fields of a document (§2), as the index stores them. */
export interface OfferFields {
  offered: boolean;
  /** Paise as decimal text: the index maps it as a long, the API answers the text. */
  price: string | null;
  inStock: boolean;
  dispatchDays: number | null;
  /** Epoch milliseconds of the facts (G3). */
  offersAt: number;
}

/** The document fields that come from Commerce rather than the catalogue. */
export const OFFER_FIELDS = [
  'offered',
  'price',
  'inStock',
  'dispatchDays',
  'offersAt',
] as const satisfies readonly (keyof OfferFields)[];

export const toOfferFields = (facts: OfferFacts): OfferFields => ({
  offered: facts.offered,
  price: facts.pricePaise,
  inStock: facts.inStock,
  dispatchDays: facts.dispatchDays,
  offersAt: Date.parse(facts.at),
});

/** The document in the index: the export's, with facet values as keywords (§2). */
export interface IndexedProduct extends Omit<SearchDocument, 'facets'>, Partial<OfferFields> {
  facets: Record<string, string[]>;
}

/** Facet values as they are stored and filtered on: `true`/`false`, numbers in decimal text. */
export const facetKeyword = (value: string | number | boolean): string => String(value);

export function toIndexed(document: SearchDocument): IndexedProduct {
  return {
    ...document,
    facets: Object.fromEntries(
      Object.entries(document.facets).map(([key, values]) => [
        key,
        [...new Set(values.map(facetKeyword))],
      ]),
    ),
  };
}

/** core-api over its generated client, with the search service's token. */
export function coreApiSource(client: ReturnType<typeof createCoreApiClient>): CatalogueSource {
  const read = async <T>(
    what: string,
    call: Promise<{ data?: T; error?: unknown; response: Response }>,
  ) => {
    const { data, error, response } = await call;
    if (!data)
      throw new Error(`core-api ${what}: HTTP ${response.status} ${JSON.stringify(error)}`);
    return data;
  };
  return {
    byIds: (ids) =>
      read(
        'search documents',
        client.GET('/internal/catalogue/search-documents', {
          params: { query: { ids: ids.join(',') } },
        }),
      ),
    page: (query) =>
      read(
        'search documents',
        client.GET('/internal/catalogue/search-documents', { params: { query } }),
      ),
    tree: async () =>
      (await read('category tree', client.GET('/v1/catalogue/categories'))).categories,
    offerFacts: async (productIds) => {
      const body = await read(
        'offer facts',
        client.GET('/internal/commerce/offer-facts', {
          params: { query: { productIds: productIds.join(',') } },
        }),
      );
      // Another service's answer: its values are checked before any of them reaches the index.
      const parsed = OfferFactsResponse.safeParse(body);
      if (!parsed.success) throw new Error(`core-api offer facts: ${parsed.error.message}`);
      return parsed.data.facts;
    },
  };
}
