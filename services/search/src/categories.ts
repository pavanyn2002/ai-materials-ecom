// The live category tree, for a query's category and its facets (docs/design/search.md §4, S4).
// Read from the catalogue at most once a minute, again at once after a category event, and kept
// when a refresh fails, so a short core-api outage does not stop category searches.
import type { Clock } from '@platform/kernel';
import type { CatalogueCategory, CatalogueSource } from './documents';
import { searchUnavailable } from './opensearch';

export const TREE_TTL_MS = 60_000;
/** After a failed refresh, the old tree is used this long before trying again. */
export const TREE_RETRY_MS = 5_000;

export interface CategoryCache {
  /** A live category by slug, or undefined when there is none. */
  bySlug(slug: string): Promise<CatalogueCategory | undefined>;
  /** Forgets the tree's age, so the next read loads it again (a category changed). */
  invalidate(): void;
}

export function categoryCache(deps: {
  source: Pick<CatalogueSource, 'tree'>;
  clock: Clock;
  ttlMs?: number;
}): CategoryCache {
  const ttl = deps.ttlMs ?? TREE_TTL_MS;
  let tree: Map<string, CatalogueCategory> | undefined;
  let freshUntil = 0;

  async function current(): Promise<Map<string, CatalogueCategory>> {
    const now = deps.clock.now().getTime();
    if (tree && now < freshUntil) return tree;
    try {
      const categories = await deps.source.tree();
      tree = new Map(categories.map((category) => [category.slug, category]));
      freshUntil = now + ttl;
    } catch (error) {
      // Keep answering from the last tree; without one there is nothing to answer from.
      if (!tree) throw Object.assign(searchUnavailable(), { cause: error });
      freshUntil = now + TREE_RETRY_MS;
    }
    return tree;
  }

  return {
    bySlug: async (slug) => (await current()).get(slug),
    invalidate: () => {
      freshUntil = 0;
    },
  };
}
