// An anchor seller's range loaded into the catalogue (catalogue.md §4, D16; ops-projects-catalogue.md,
// FS-05): the file read as core-api's import body (a JSON list of products, or `{ "products": … }`,
// 1 to 200, each with its slug), and core-api's one result per row summed up. core-api validates
// every field and upserts by slug as drafts; a check only (`dryRun`) changes nothing. Pure:
// unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type ImportBody = NonNullable<
  CoreApiPaths['/admin/catalogue/import']['post']['requestBody']
>['content']['application/json'];
export type ImportProduct = ImportBody['products'][number];
export type ImportResult =
  CoreApiPaths['/admin/catalogue/import']['post']['responses'][200]['content']['application/json']['results'][number];

export const MAX_PRODUCTS = 200;
/** A file's size the form takes: well within a server action's body. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

export type RangeRead =
  | { ok: true; products: ImportProduct[] }
  | { ok: false; error: 'range_json' | 'range_shape' | 'range_count' };

/** The file's text as the import's products, or what is wrong with it. */
export function readRange(text: string): RangeRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'range_json' };
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { products?: unknown } | null)?.products;
  if (!Array.isArray(list)) return { ok: false, error: 'range_shape' };
  if (list.length < 1 || list.length > MAX_PRODUCTS) return { ok: false, error: 'range_count' };
  const wellFormed = list.every(
    (p) =>
      typeof p === 'object' &&
      p !== null &&
      !Array.isArray(p) &&
      typeof (p as { slug?: unknown }).slug === 'string',
  );
  return wellFormed
    ? { ok: true, products: list as ImportProduct[] }
    : { ok: false, error: 'range_shape' };
}

/** How many rows would be (or were) created, updated, and failed. */
export function tally(results: readonly Pick<ImportResult, 'outcome'>[]) {
  return {
    created: results.filter((r) => r.outcome === 'create' || r.outcome === 'created').length,
    updated: results.filter((r) => r.outcome === 'update' || r.outcome === 'updated').length,
    failed: results.filter((r) => r.outcome === 'failed').length,
  };
}

export const OUTCOME: Record<ImportResult['outcome'], string> = {
  create: 'Would be added',
  update: 'Would be updated',
  created: 'Added as a draft',
  updated: 'Updated',
  failed: 'Refused',
};
