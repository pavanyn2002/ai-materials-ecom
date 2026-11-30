// A rebuild from zero (docs/design/search.md S3, §7): a new versioned index filled from core-api's
// export and Commerce's offer facts, then swapped in behind the alias in one step, and the old
// index deleted. While it fills, the indexer writes to it too (through `<alias>_next`), so
// nothing that changes meanwhile is lost; its own writes never replace what the indexer wrote at
// the same version. A rebuild that fails leaves the alias where it was; the next one deletes the
// half-built index. Image vectors are computed afresh for the new index (visual-search.md §5).
import { AppError } from '@platform/kernel';
import type { CatalogueSource } from './documents';
import type { EnsureVectors } from './image-vectors';
import { EXPORT_BATCH, readOffers } from './indexer';
import type { OpenSearch } from './opensearch';
import type { ProductIndex } from './product-index';

export interface RebuildResult {
  /** The index now behind the alias. */
  index: string;
  /** Products read from the catalogue and written to it. */
  documents: number;
  /** The previous index and any half-built ones, now deleted. */
  removedIndexes: string[];
}

export function createRebuilder(deps: {
  opensearch: OpenSearch;
  index: ProductIndex;
  source: CatalogueSource;
  /** The synonyms in force (settings.ts), read when the new index is made; shipped without. */
  synonyms?: (() => Promise<readonly string[]>) | undefined;
  /** Image vectors for each page (visual-search.md §5); none without a provider. */
  vectors?: EnsureVectors | undefined;
}) {
  const { opensearch, index, source } = deps;
  let running = false;

  const drop = (name: string) => opensearch.call('DELETE', `/${name}`, undefined, { allow: [404] });

  /** The synonyms in force, read afresh; a rebuild stops when core-api cannot answer (503). */
  async function synonymsForIndex(): Promise<readonly string[] | undefined> {
    if (!deps.synonyms) return undefined;
    try {
      return await deps.synonyms();
    } catch (error) {
      throw new AppError(
        'SETTINGS_UNAVAILABLE',
        503,
        `Rebuild stopped: ${(error as Error).message}`,
      );
    }
  }

  async function fill(): Promise<number> {
    let documents = 0;
    let after: string | undefined;
    do {
      const page = await source.page({ limit: EXPORT_BATCH, ...(after ? { after } : {}) });
      await index.put(page.documents, { to: index.nextAlias, rule: 'newer' });
      // Read after the page is written, as the indexer does (G3); a failure fails the rebuild.
      const ids = page.documents.map((document) => document.id);
      if (ids.length > 0) {
        await index.putOffers(await readOffers(source, ids), { to: index.nextAlias });
        // Never fails the rebuild: a product without its vector is logged (V6).
        await deps.vectors?.(page.documents, { to: index.nextAlias });
      }
      documents += page.documents.length;
      after = page.next ?? undefined;
    } while (after);
    return documents;
  }

  return async function rebuild(): Promise<RebuildResult> {
    if (running) throw new AppError('REBUILD_RUNNING', 409, 'A rebuild is already running.');
    running = true;
    try {
      // First, before anything changes: the new index lives with these synonyms (settings.ts).
      const synonyms = await synonymsForIndex();
      const live = await index.behind(index.alias);
      // Named before the clean-up, so a name is never used twice.
      const name = await index.nextName();
      const leftovers = (await index.versions()).filter((old) => !live.includes(old));
      for (const old of leftovers) await drop(old);

      await opensearch.call('PUT', `/${name}`, index.definition(synonyms));
      await opensearch.call('POST', '/_aliases', {
        actions: [{ add: { index: name, alias: index.nextAlias } }],
      });
      const documents = await fill();
      await index.refresh(name);
      // One step: queries move from the old index to the new one with nothing in between.
      await opensearch.call('POST', '/_aliases', {
        actions: [
          ...live.map((old) => ({ remove: { index: old, alias: index.alias } })),
          { add: { index: name, alias: index.alias } },
          { remove: { index: name, alias: index.nextAlias } },
        ],
      });
      for (const old of live) await drop(old);
      return { index: name, documents, removedIndexes: [...leftovers, ...live] };
    } finally {
      running = false;
    }
  };
}

export type Rebuild = ReturnType<typeof createRebuilder>;
