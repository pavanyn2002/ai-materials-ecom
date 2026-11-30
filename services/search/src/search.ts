// Search's parts wired together (docs/design/search.md): the index, the category tree, the query
// API, the indexer and the rebuild, search by photo with its image vectors when a provider is on
// (visual-search.md), and sponsored results when ads are on (sponsored-placement.md §4). The
// server, the rebuild command, tests and the benchmark each build one around their own OpenSearch
// and catalogue.
import type { Clock } from '@platform/kernel';
import { categoryCache } from './categories';
import type { CatalogueSource } from './documents';
import { vectorIndexer, type ProductVectors } from './image-vectors';
import { createIndexer } from './indexer';
import type { OpenSearch } from './opensearch';
import { productIndex } from './product-index';
import { productSearch, relevanceProbe, similarProducts } from './query';
import { createRebuilder } from './rebuild-index';
import { shippedSearchSettings, type SearchSettings } from './settings';
import { adBidCache, createSponsor, type AdBidSource, type SponsoredRequest } from './sponsored';
import { photoSearch } from './visual-query';

/** core-api's live bids, the key their click tokens are signed with, and where failures go. */
export interface SearchAds {
  bids: AdBidSource;
  key: string;
  onError?: ((error: unknown) => void) | undefined;
}

export function createSearch(deps: {
  opensearch: OpenSearch;
  alias: string;
  source: CatalogueSource;
  clock: Clock;
  /** core-api's register (configuration.md S3): windows, bands, synonyms; shipped without. */
  settings?: SearchSettings | undefined;
  /** The image embeddings provider and how images are read; none while it is off. */
  vectors?: ProductVectors | undefined;
  /** The provider failing on a photo, or OpenSearch refusing its query; logged without it. */
  onPhotoError?: ((error: unknown) => void) | undefined;
  /** Sponsored results (sponsored-placement.md §4); off without. */
  ads?: SearchAds | undefined;
}) {
  const settings = deps.settings ?? shippedSearchSettings;
  const embeddings = deps.vectors?.embeddings;
  const inForce = embeddings
    ? { model: embeddings.model, dimension: embeddings.dimension }
    : undefined;
  // The first index a starting service makes never waits on core-api; a rebuild reads afresh and
  // stops when it cannot, rather than keep the shipped synonyms for the index's life.
  const index = productIndex(deps.opensearch, deps.alias, () => settings.synonyms(), inForce);
  const categories = categoryCache({ source: deps.source, clock: deps.clock });
  const queries = { opensearch: deps.opensearch, alias: deps.alias, categories, settings };
  const vectors = deps.vectors ? vectorIndexer(index, deps.vectors) : undefined;
  const ads = deps.ads;
  const sponsor = ads
    ? createSponsor({
        bids: adBidCache({ source: ads.bids, clock: deps.clock, onError: ads.onError }),
        probe: relevanceProbe(queries),
        key: ads.key,
        clock: deps.clock,
        onError: ads.onError,
      })
    : undefined;
  return {
    index,
    categories,
    vectors,
    query: productSearch({ ...queries, sponsor }),
    /** A collection's sponsored results (sponsored-placement.md §4); none while ads are off. */
    sponsored: (request: SponsoredRequest) => (sponsor ? sponsor(request) : Promise.resolve([])),
    photo: photoSearch({
      embeddings,
      similar: similarProducts({ ...queries, onRefused: deps.onPhotoError }),
      onError: deps.onPhotoError,
    }),
    indexer: createIndexer({ index, source: deps.source, categories, vectors }),
    rebuild: createRebuilder({
      opensearch: deps.opensearch,
      index,
      source: deps.source,
      synonyms: () => (settings.freshSynonyms ?? settings.synonyms)(),
      vectors,
    }),
  };
}

export type Search = ReturnType<typeof createSearch>;
