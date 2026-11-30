// The indexer (docs/design/search.md §5): catalogue events in, documents re-read from core-api's
// export and written at their catalogue version (S2), or removed when no longer findable (S1);
// Commerce's offer events in, the product's offer facts re-read and written where newer (G3).
// Events carry ids only, so a replayed or late event re-reads the current state and changes
// nothing that is newer. With an image embeddings provider, written products then get their image
// vectors (visual-search.md §5).
import { parseEvent } from '@platform/contracts';
import type { CategoryCache } from './categories';
import {
  OFFER_FACTS_BATCH,
  toOfferFields,
  type CatalogueSource,
  type ExportPage,
} from './documents';
import type { EnsureVectors } from './image-vectors';
import type { Held, ProductIndex, ProductOffers } from './product-index';

/** Ids per call to the export (its limit). */
export const EXPORT_BATCH = 200;

export interface IndexCounts {
  /** Documents sent; the index keeps any it holds at a newer version (S2). */
  indexed: number;
  removed: number;
}

export type Outcome = 'indexed' | 'stale' | 'ignored';

const NONE: IndexCounts = { indexed: 0, removed: 0 };
const sum = (a: IndexCounts, b: IndexCounts): IndexCounts => ({
  indexed: a.indexed + b.indexed,
  removed: a.removed + b.removed,
});

export const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );

/** Commerce's facts for these products, in calls of at most 100 (storefront-gaps.md §3). */
export async function readOffers(
  source: Pick<CatalogueSource, 'offerFacts'>,
  productIds: readonly string[],
): Promise<ProductOffers[]> {
  const offers: ProductOffers[] = [];
  for (const batch of chunks(productIds, OFFER_FACTS_BATCH)) {
    const facts = await source.offerFacts(batch);
    offers.push(...facts.map((fact) => ({ productId: fact.productId, ...toOfferFields(fact) })));
  }
  return offers;
}

export function createIndexer(deps: {
  index: ProductIndex;
  source: CatalogueSource;
  categories: CategoryCache;
  /** Image vectors for written products (visual-search.md §5); none without a provider. */
  vectors?: EnsureVectors | undefined;
}) {
  const { index, source } = deps;

  /**
   * Writes a page's documents and removes its gone products, then writes their offer facts. The
   * facts are read after the documents are written, so an offer event that found a document
   * missing (and skipped it) read older facts than these (G3). When Commerce does not answer,
   * the documents stay written (keeping any stored offer fields) and this throws, so the event
   * is retried: a category event redoes its pages, a product event reads only the facts (below).
   * Image vectors come last and never throw (visual-search.md V6).
   */
  async function apply(page: ExportPage): Promise<IndexCounts> {
    await index.put(page.documents);
    if (page.gone.length > 0) await index.remove(page.gone);
    const ids = page.documents.map((document) => document.id);
    if (ids.length > 0) await index.putOffers(await readOffers(source, ids));
    if (ids.length > 0) await deps.vectors?.(page.documents);
    return { indexed: page.documents.length, removed: page.gone.length };
  }

  /**
   * A stored document that shows an image without its vector (one that failed earlier, V6) gets
   * it now; true when one was written.
   */
  async function repairVector(productId: string, held: Held): Promise<boolean> {
    if (!deps.vectors || !held.image || held.vectorMedia === held.image.id) return false;
    const { written } = await deps.vectors([{ id: productId, image: held.image }]);
    return written > 0;
  }

  /** Re-reads these products and writes or removes each one. */
  async function reindex(ids: readonly string[]): Promise<IndexCounts> {
    let counts = NONE;
    for (const batch of chunks([...new Set(ids)], EXPORT_BATCH)) {
      counts = sum(counts, await apply(await source.byIds(batch)));
    }
    return counts;
  }

  /**
   * A category changed (§5): its products' path, names, facets or findability may have. Re-reads
   * every findable product at or below it, then the ones the index still holds under it, which
   * have since left it or stopped being findable.
   */
  async function reindexCategory(categoryId: string): Promise<IndexCounts> {
    const before = await index.idsInCategory(categoryId);
    let counts = NONE;
    const seen = new Set<string>();
    let after: string | undefined;
    do {
      const page = await source.page({
        categoryId,
        limit: EXPORT_BATCH,
        ...(after ? { after } : {}),
      });
      for (const document of page.documents) seen.add(document.id);
      counts = sum(counts, await apply(page));
      after = page.next ?? undefined;
    } while (after);
    return sum(counts, await reindex(before.filter((id) => !seen.has(id))));
  }

  /**
   * An offer changed (G3): the product's facts are read now and written over older ones. A
   * product the index does not hold is skipped; its own indexing reads the facts. Throws when
   * Commerce does not answer, so the message is retried.
   */
  async function reindexOffers(productId: string): Promise<Outcome> {
    const offers = await readOffers(source, [productId]);
    const own = offers.filter((offer) => offer.productId === productId);
    if (own.length !== 1) throw new Error(`core-api offer facts: none for ${productId}`);
    const result = await index.putOffers(own);
    if (result.applied > 0) return 'indexed';
    return result.stale > 0 ? 'stale' : 'ignored';
  }

  /**
   * A product changed (§5). Older than what the index holds, or as new, nothing happens, not
   * even a read (S2), unless the stored document still lacks its offer facts (Commerce did not
   * answer when it was written): then only the facts are read and written, so the retried event
   * lists the product rather than leaving it hidden until its next offer event. A document that
   * lacks its image vector gets it either way (visual-search.md §5).
   */
  async function reindexProduct(productId: string, version: number): Promise<Outcome> {
    const held = await index.held(productId);
    if (held === undefined || held.version < version) {
      await reindex([productId]);
      return 'indexed';
    }
    if (held.removed) return 'stale';
    if (!held.hasOffers) {
      const outcome = await reindexOffers(productId);
      await repairVector(productId, held);
      return outcome;
    }
    return (await repairVector(productId, held)) ? 'indexed' : 'stale';
  }

  return {
    reindex,
    reindexCategory,

    /** Handles one queue message. Throwing leaves it on the queue to retry, then its DLQ. */
    async handle(raw: unknown): Promise<Outcome> {
      const parsed = parseEvent(raw);
      // An unknown or malformed message is a producer bug; throwing sends it to the DLQ.
      if (!parsed.ok) throw new Error(`${parsed.error}: ${String(parsed.type)}`);
      const event = parsed.event;
      if (event.type === 'catalogue.product.changed.v1') {
        return reindexProduct(event.data.productId, event.data.version);
      }
      if (event.type === 'catalogue.category.changed.v1') {
        deps.categories.invalidate();
        await reindexCategory(event.data.categoryId);
        return 'indexed';
      }
      if (event.type === 'commerce.offer.changed.v1') {
        return reindexOffers(event.data.productId);
      }
      return 'ignored';
    },
  };
}

export type Indexer = ReturnType<typeof createIndexer>;
