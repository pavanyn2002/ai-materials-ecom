// No copy of the GST state list (adaptability.md §4.1, D-ADAPT-5; R3-14, configuration-inventory.md
// §26 defect 5): the list is core-api's `tax.gst.states` and its shipped snapshot here, in
// `src/gst-states.ts`. This scans every app's, service's and package's source for a hand-kept list
// coming back: many state names in one file, many address state codes, or a map of letters to
// GST codes. Generated clients and OpenAPI documents are left out: they follow the services.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GST_STATES } from '../src/gst-states';

const REPO = join(__dirname, '..', '..', '..');
const SNAPSHOT = 'packages/contracts/src/gst-states.ts';
/** Generated from the services' schemas, which are scanned themselves. */
const GENERATED = ['packages/contracts/src/clients/', 'packages/contracts/openapi/'];

/** More than a few states named in one file is a list (an address line names one). */
const MAX_NAMES = 7;
/** The web's address form offers seven common states first; more is a list. */
const MAX_LETTER_CODES = 9;
/** `KA: '29'`: a map from an address's state to its GST code. */
const MAX_LETTER_PAIRS = 4;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NAMES = GST_STATES.map((s) => s.name);
const LETTERS = GST_STATES.flatMap((s) => (s.addressCode ? [s.addressCode] : []));
const NAME = new RegExp(`\\b(?:${NAMES.map(escape).join('|')})\\b`, 'g');
const QUOTED_LETTERS = new RegExp(`['"\`](${LETTERS.join('|')})['"\`]`, 'g');
const LETTER_PAIR = new RegExp(`\\b(${LETTERS.join('|')})\\s*:\\s*['"]\\d{2}['"]`, 'g');

const distinct = (text: string, pattern: RegExp) =>
  new Set([...text.matchAll(pattern)].map((m) => m[1] ?? m[0])).size;

/** Why a source file looks like a copy of the list; empty when it does not. */
function copyProblems(text: string): string[] {
  const problems: string[] = [];
  const names = distinct(text, NAME);
  if (names > MAX_NAMES) problems.push(`${names} state names`);
  const letters = distinct(text, QUOTED_LETTERS);
  if (letters > MAX_LETTER_CODES) problems.push(`${letters} address state codes`);
  const pairs = distinct(text, LETTER_PAIR);
  if (pairs > MAX_LETTER_PAIRS) problems.push(`${pairs} state codes mapped to GST codes`);
  return problems;
}

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const rel = (path: string) => relative(REPO, path).split(sep).join('/');

/** `apps/*\/src`, `services/*\/src` and `packages/*\/src`. */
const sources = ['apps', 'services', 'packages'].flatMap((group) =>
  readdirSync(join(REPO, group))
    .map((name) => join(REPO, group, name, 'src'))
    .filter((src) => {
      try {
        return statSync(src).isDirectory();
      } catch {
        return false;
      }
    })
    .flatMap(walk)
    .filter((path) => /\.(ts|tsx|js|mjs)$/.test(path) && !path.endsWith('.d.ts'))
    .filter((path) => rel(path) !== SNAPSHOT && !GENERATED.some((g) => rel(path).startsWith(g))),
);

describe('the GST state list has one home (R3-14)', () => {
  it('finds a copy when one is written', () => {
    const copy = GST_STATES.map((s) => `'${s.code}': '${s.name}',`).join('\n');
    expect(copyProblems(copy)).toEqual([`${NAMES.length} state names`]);
    const letters = `export const CODES = [${LETTERS.map((l) => `'${l}'`).join(', ')}];`;
    expect(copyProblems(letters)).toEqual([`${LETTERS.length} address state codes`]);
    const map = "{ JK: '01', HP: '02', PB: '03', CH: '04', UT: '05', KA: '29' }";
    expect(copyProblems(map)).toEqual(['6 state codes mapped to GST codes']);
    expect(copyProblems("address: 'Bengaluru, Karnataka, India'")).toEqual([]);
    expect(copyProblems('Goals: Assamese, Punjabi and Goan food')).toEqual([]);
    expect(copyProblems(readFileSync(join(REPO, SNAPSHOT), 'utf8'))).not.toEqual([]);
  });

  it('scans the apps, services and packages', () => {
    expect(sources.length).toBeGreaterThan(100);
    expect(sources.some((path) => rel(path) === 'services/core-api/src/app.ts')).toBe(true);
  });

  it('finds no other copy of the list in any source file', () => {
    const copies = sources.flatMap((path) =>
      copyProblems(readFileSync(path, 'utf8')).map((p) => `${rel(path)}: ${p}`),
    );
    expect(copies).toEqual([]);
  });
});
