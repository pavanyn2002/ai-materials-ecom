// Table ownership across core-api modules (plan §4, T1): each module reads and writes only its
// own tables and reaches other modules through their services. The lint already confines
// imports to a module's index.ts; this also stops a module importing another module's table, or
// naming it in raw SQL, so any module can later move to its own service with its data.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

const MODULES = fileURLToPath(new URL('../src/modules', import.meta.url));
const modules = readdirSync(MODULES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(dir, entry.name))
      : entry.name.endsWith('.ts')
        ? [join(dir, entry.name)]
        : [],
  );

/**
 * Code without comments, so prose may mention another module's table, and without permission
 * names such as 'org:templates:read', URLs such as '…/account/projects/…' (or `${WEB}/account/projects/…`
 * built on a brand origin), route paths such as
 * '/v1/projects/:projectId/materials', setting keys such as 'projects.milestones.auto_release_days'
 * (three or more dotted words, which no table reference has), or another module's
 * index such as '../templates', which name a capability, a page or a module, not a table.
 */
const code = (file: string) =>
  readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/'[a-z_]+(:[a-z_]+)+'/g, "''")
    .replace(/'https?:\/\/[^']*'/g, "''")
    .replace(/`\$\{[A-Z_]+\}\/[^`$]*`/g, "''")
    .replace(/'\/(v1|admin|internal)\/[^']*'/g, "''")
    .replace(/\b[a-z_]+(\.[a-z_]+){2,}\b/g, '')
    .replace(/from '\.\.\/[a-z-]+'/g, "from ''")
    // A module's own files (`./document-templates`) name no other module's table.
    .replace(/from '\.\/[a-z-]+'/g, "from ''");

/** Each module's tables: export name and database name. */
async function tablesOf(module: string) {
  // Resolved at run time: a templated path is frozen into a list when Vite compiles (and caches)
  // this file, which would miss modules added later.
  const url = pathToFileURL(join(MODULES, module, 'index.ts')).href;
  const exports = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
  return Object.entries(exports)
    .flatMap(([name, value]) =>
      isNamespace(value) ? Object.entries(value) : [[name, value] as const],
    )
    .filter(([, value]) => !isNamespace(value) && is(value, PgTable))
    .map(([name, value]) => ({ name, table: getTableName(value as PgTable) }));
}

/**
 * A namespace re-export (`export * as rules`): it has no prototype, which `is` cannot read, so
 * its own exports are looked at instead.
 */
const isNamespace = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === null;

/**
 * Words in prose that happen to be a table's name, each with its reason: the working-capital
 * consent (working-capital-credit.md WC1) says "the projects and quick jobs it completed", and its
 * wording is versioned with the consent, so it is not reworded to please this check. A translation
 * pack's body has `templates` (adaptability.md §9): Languages reads that property, names its
 * problems `templates.<key>…`, and reaches the Templates module through its service only.
 * A price term's routes (TP-07, price-watch.md) live under a project's URL,
 * `/v1/projects/:projectId/price-term`; Commerce reaches the project through its port only.
 * The edition's description in the public settings (editions.md, FE-02) names the Projects product.
 */
const PROSE = new Set([
  "commerce/routes-price-watch.ts names projects's table projects",
  "financing/rules.ts names projects's table projects",
  "languages/definitions.ts names templates's table templates",
  "languages/service.ts names templates's table templates",
  "languages/template-rules.ts names templates's table templates",
  "settings/routes-platform.ts names projects's table projects",
  // An edition part's name (`part: 'projects'`), not the table.
  "templates/seeds-documents.ts names projects's table projects",
]);

describe('table ownership', () => {
  it('finds the modules and their tables', async () => {
    expect(modules).toEqual(expect.arrayContaining(['catalogue', 'media', 'network', 'pricing']));
    expect((await tablesOf('pricing')).map((t) => t.table)).toContain('pricing_rules');
  });

  it.each(modules)('%s uses only its own tables', async (module) => {
    const others = (
      await Promise.all(
        modules
          .filter((other) => other !== module)
          .map(async (other) => (await tablesOf(other)).map((t) => ({ ...t, owner: other }))),
      )
    ).flat();
    const breaches: string[] = [];
    for (const file of sourceFiles(join(MODULES, module))) {
      const text = code(file);
      // `/` on every platform, as PROSE names files (Windows' paths are joined with `\`).
      const where = relative(MODULES, file).split(sep).join('/');
      if (/from '(\.\.\/)+db\/schema'/.test(text)) breaches.push(`${where} imports db/schema`);
      for (const { name, table, owner } of others) {
        const imported = new RegExp(
          `import\\s*(type\\s*)?\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'\\.\\./${owner}(/[^']*)?'`,
        );
        if (imported.test(text)) breaches.push(`${where} imports ${owner}'s ${name}`);
        if (new RegExp(`\\b${table}\\b`).test(text)) {
          breaches.push(`${where} names ${owner}'s table ${table}`);
        }
      }
    }
    expect(breaches.filter((b) => !PROSE.has(b))).toEqual([]);
  });
});
