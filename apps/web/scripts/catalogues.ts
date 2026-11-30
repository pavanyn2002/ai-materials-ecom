// The app's catalogues as the i18n manifest is built from them (R3-34, docs/design/
// adaptability.md §9): every catalogue exported from src/i18n/messages, by its namespace, with its
// English. Used by the generator (scripts/i18n-manifest.ts) and by the i18n key check, so the
// manifest in @platform/contracts always equals what the catalogues say.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CatalogueSource } from '@platform/contracts/i18n-manifest';

export const MESSAGES_DIR = fileURLToPath(new URL('../src/i18n/messages/', import.meta.url));

type Raw = { namespace?: unknown; en?: unknown; hi?: unknown; kn?: unknown };
const isCatalogue = (value: unknown): value is Raw =>
  typeof value === 'object' &&
  value !== null &&
  ['en', 'hi', 'kn'].every((language) => typeof (value as Raw)[language as keyof Raw] === 'object');

/**
 * Every catalogue, sorted by namespace. A catalogue's namespace is its export's name, so it is
 * unique in the app and a pack names it as the code does; anything else throws.
 */
export async function loadCatalogues(dir: string = MESSAGES_DIR): Promise<CatalogueSource[]> {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.ts'))
    .sort();
  const found: CatalogueSource[] = [];
  for (const file of files) {
    const module = (await import(pathToFileURL(join(dir, file)).href)) as Record<string, unknown>;
    for (const [name, value] of Object.entries(module)) {
      if (!isCatalogue(value)) continue;
      if (value.namespace !== name) {
        throw new Error(
          `${file}: catalogue ${name} names its namespace "${String(value.namespace)}"`,
        );
      }
      found.push({ namespace: name, en: value.en as Record<string, string> });
    }
  }
  return found.sort((a, b) => (a.namespace < b.namespace ? -1 : a.namespace > b.namespace ? 1 : 0));
}
