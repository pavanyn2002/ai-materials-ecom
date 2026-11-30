// The source check (R3-02, docs/design/i18n.md §8): pages, components and their helpers hold no
// English of their own (text, labels and metadata come from the catalogues; i18n-scan.ts says what
// counts), every page and layout reads the request's language before it renders, and the
// language reaches each component the safe way: `useT` only in client components, the server's
// helpers never in the browser's bundle.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clientGraph, englishIn, importsOf, isClient } from './i18n-scan';

const ROOT = join(__dirname, '..');
const SRC = join(ROOT, 'src');

/**
 * Files whose English stays, each with its reason (the design doc's "Known limits"). The check
 * fails when a listed file has no English left, so the list only shrinks.
 */
const NOT_EXTRACTED: Readonly<Record<string, string>> = {
  'src/lib/policies/privacy.tsx': 'legal text: English governs until a legal translation',
  'src/lib/policies/terms.tsx': 'legal text: English governs until a legal translation',
  'src/lib/policies/refunds.tsx': 'legal text: English governs until a legal translation',
  'src/lib/policies/ranking.tsx': 'legal text: English governs until a legal translation',
  'src/lib/dark-patterns.tsx': 'legal text: English governs until a legal translation',
};

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const sourceFiles = walk(SRC).filter((path) => /\.tsx?$/.test(path) && !path.endsWith('.d.ts'));
const scanned = sourceFiles.filter(
  (path) => !path.includes(`${sep}i18n${sep}`) && !path.endsWith(`${sep}proxy.ts`),
);
const rel = (path: string) => relative(ROOT, path).split(sep).join('/');
const I18N_SERVER = join(SRC, 'i18n', 'server.ts');
const I18N_CLIENT = join(SRC, 'i18n', 'client.tsx');
// Each check parses the whole source tree with TypeScript: a few seconds alone, more on a loaded
// gate machine, so the default 5 s is too tight.
const SCAN_TIMEOUT = 60_000;

describe('the source (R3-02)', () => {
  it(
    'shows no English of its own outside the catalogues',
    () => {
      const problems = scanned
        .filter((path) => !NOT_EXTRACTED[rel(path)])
        .flatMap((path) => englishIn(path).map((line) => `${rel(path)}:${line}`));
      expect(problems).toEqual([]);
    },
    SCAN_TIMEOUT,
  );

  it(
    'lists only files that still hold English as not extracted',
    () => {
      const stale = Object.keys(NOT_EXTRACTED).filter((file) => {
        const path = join(ROOT, file);
        return !existsSync(path) || englishIn(path).length === 0;
      });
      expect(stale).toEqual([]);
    },
    SCAN_TIMEOUT,
  );

  it(
    'reads the language in every page and layout before rendering',
    () => {
      const missing = sourceFiles.filter(
        (path) =>
          /[\\/](page|layout|not-found|default)\.tsx$/.test(path) &&
          !isClient(path) &&
          !/\b(getLocale|getT)\(/.test(readFileSync(path, 'utf8')),
      );
      expect(missing.map(rel)).toEqual([]);
    },
    SCAN_TIMEOUT,
  );

  it(
    'keeps useT and useLocale in client components only',
    () => {
      const misplaced = sourceFiles.filter(
        (path) =>
          path !== I18N_CLIENT &&
          !isClient(path) &&
          importsOf(path).some(
            ({ target, names }) =>
              target === I18N_CLIENT &&
              names.some((name) => name === 'useT' || name === 'useLocale'),
          ),
      );
      expect(misplaced.map(rel)).toEqual([]);
    },
    SCAN_TIMEOUT,
  );

  it(
    'never brings the server’s language helpers into the browser’s bundle',
    () => {
      const offenders = [...clientGraph(sourceFiles)].filter((path) =>
        importsOf(path).some(({ target }) => target === I18N_SERVER),
      );
      expect(offenders.map(rel)).toEqual([]);
    },
    SCAN_TIMEOUT,
  );
});
