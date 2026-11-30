// The product index (docs/design/search.md §2): settings, the `product_text` analyser and the
// mappings. Every versioned index `<alias>-<n>` is created from this, so a rebuild picks up any
// change here, the synonyms included. With an image embeddings provider the index also holds each
// product's image vector in a k-NN field (visual-search.md §2).
import { SYNONYMS } from './synonyms';

const text = {
  type: 'text',
  analyzer: 'product_text',
  search_analyzer: 'product_text_search',
} as const;

/**
 * Standard tokens, lowercase, ASCII folding; the search side adds the synonyms (§2), the register's
 * in force when the index is made (`search.synonyms.rules`), none when the list is empty.
 */
const analysis = (synonyms: readonly string[]) => ({
  filter:
    synonyms.length > 0
      ? { product_synonyms: { type: 'synonym_graph', synonyms: [...synonyms] } }
      : {},
  analyzer: {
    product_text: {
      type: 'custom',
      tokenizer: 'standard',
      filter: ['lowercase', 'asciifolding'],
    },
    product_text_search: {
      type: 'custom',
      tokenizer: 'standard',
      filter: ['lowercase', 'asciifolding', ...(synonyms.length > 0 ? ['product_synonyms'] : [])],
    },
  },
});

const MAPPINGS = {
  // Only the fields below; a typo in the indexer fails loudly instead of growing the mapping.
  dynamic: 'strict',
  dynamic_templates: [
    // Every facet value is a keyword, numbers as their decimal text, so a key that is a number in
    // one category and an option in another can never clash (§2).
    { facet_values: { path_match: 'facets.*', mapping: { type: 'keyword' } } },
  ],
  properties: {
    id: { type: 'keyword' },
    slug: { type: 'keyword' },
    /** The catalogue version, also the document's external version (S2). */
    version: { type: 'long' },
    title: { ...text, copy_to: 'matchText', fields: { keyword: { type: 'keyword' } } },
    brand: { ...text, copy_to: 'matchText', fields: { keyword: { type: 'keyword' } } },
    description: text,
    categoryId: { type: 'keyword' },
    categoryPath: { type: 'keyword' },
    categoryNames: { ...text, copy_to: 'matchText' },
    /** Title, brand and category names together, so the words of one query may span them. */
    matchText: text,
    category: { type: 'object', enabled: false },
    facets: { type: 'object', dynamic: true },
    skus: { type: 'keyword' },
    image: { type: 'object', enabled: false },
    publishedAt: { type: 'date' },
    // The offer fields, from Commerce's facts (storefront-gaps.md G1–G3): only an offered product
    // is listed; `offersAt` orders the facts, so an older one never replaces a newer one.
    offered: { type: 'boolean' },
    /** Paise; the source keeps Commerce's decimal text. */
    price: { type: 'long' },
    inStock: { type: 'boolean' },
    dispatchDays: { type: 'integer' },
    offersAt: { type: 'date', format: 'epoch_millis' },
    /** A tombstone: the product left search at `version` (S2); never listed. */
    removed: { type: 'boolean' },
  },
};

/** The image vectors in force: the provider's model and the length of its vectors. */
export interface VectorSettings {
  model: string;
  dimension: number;
}

/**
 * A product's image vector (visual-search.md §2, V3): HNSW on the Lucene engine, which filters
 * during the search, compared by cosine; with the media id and model it was computed from.
 */
const vectorMappings = (dimension: number) => ({
  imageVector: {
    type: 'knn_vector',
    dimension,
    method: {
      name: 'hnsw',
      space_type: 'cosinesimil',
      engine: 'lucene',
      parameters: { m: 16, ef_construction: 128 },
    },
  },
  imageVectorMedia: { type: 'keyword' },
  imageVectorModel: { type: 'keyword' },
});

/**
 * The body that creates one versioned product index, with the synonyms in force and, when an
 * image embeddings provider is on, the k-NN field for its vectors.
 */
export function indexDefinition(
  synonyms: readonly string[] = SYNONYMS,
  vectors?: Pick<VectorSettings, 'dimension'>,
) {
  const properties = vectors
    ? { ...MAPPINGS.properties, ...vectorMappings(vectors.dimension) }
    : MAPPINGS.properties;
  return {
    settings: {
      index: {
        number_of_shards: 1,
        // One copy per extra node: none on the local single node, one on a two-AZ domain.
        auto_expand_replicas: '0-1',
        ...(vectors ? { knn: true } : {}),
      },
      analysis: analysis(synonyms),
    },
    mappings: { ...MAPPINGS, properties },
  };
}
