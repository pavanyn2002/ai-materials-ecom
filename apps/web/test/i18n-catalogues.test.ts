// The missing-key check (R3-02, docs/design/i18n.md §8): every catalogue in src/i18n/messages has
// the same keys in English, Hindi and Kannada, every message parses, each language uses the same
// values and tags, and a sentence is really translated (Hindi in Devanagari, Kannada in Kannada
// script), not an English copy. With the source check (i18n-source.test.ts) this is what "every
// route renders in all three languages without missing keys" means in CI.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { messageShape } from '@brand/ui/i18n';
import { describe, expect, it } from 'vitest';
import { REVIEW_STATUS } from '../src/i18n/catalogue';

const DIR = join(__dirname, '..', 'src', 'i18n', 'messages');
const LANGUAGES = ['en', 'hi', 'kn'] as const;
const SCRIPT = { hi: /[ऀ-ॿ]/, kn: /[ಀ-೿]/ } as const;

type Raw = Record<string, Record<string, unknown>>;
const isCatalogue = (value: unknown): value is Raw =>
  typeof value === 'object' &&
  value !== null &&
  LANGUAGES.every((language) => typeof (value as Raw)[language] === 'object');

/** Words of English prose left once values and tags are taken out. */
const proseWords = (text: string) =>
  text
    .replace(/\{[^{}]*\}/g, ' ')
    .replace(/<\/?[A-Za-z][A-Za-z0-9]*>/g, ' ')
    .match(/[A-Za-z]{2,}/g) ?? [];

const files = readdirSync(DIR).filter((name) => name.endsWith('.ts'));
const catalogues = await Promise.all(
  files.map(async (file) => {
    const module = (await import(pathToFileURL(join(DIR, file)).href)) as Record<string, unknown>;
    return Object.entries(module)
      .filter(([, value]) => isCatalogue(value))
      .map(([name, value]) => ({ name: `${file}:${name}`, catalogue: value as Raw }));
  }),
).then((lists) => lists.flat());

describe('catalogues (R3-02)', () => {
  it('are found, and Hindi and Kannada are marked for the translator’s review', () => {
    expect(catalogues.length).toBeGreaterThan(0);
    expect(Object.keys(REVIEW_STATUS).sort()).toEqual(['hi', 'kn']);
  });

  it('have the same keys in every language, with no empty message', () => {
    const problems: string[] = [];
    for (const { name, catalogue } of catalogues) {
      const keys = Object.keys(catalogue['en'] ?? {}).sort();
      for (const language of LANGUAGES) {
        const own = Object.keys(catalogue[language] ?? {}).sort();
        for (const key of keys.filter((k) => !own.includes(k))) {
          problems.push(`${name} ${language}: missing "${key}"`);
        }
        for (const key of own.filter((k) => !keys.includes(k))) {
          problems.push(`${name} ${language}: extra "${key}"`);
        }
        for (const [key, value] of Object.entries(catalogue[language] ?? {})) {
          if (typeof value !== 'string' || value.trim() === '') {
            problems.push(`${name} ${language}: "${key}" is empty`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('use the same values, plurals and tags in every language, and parse', () => {
    const problems: string[] = [];
    for (const { name, catalogue } of catalogues) {
      for (const [key, source] of Object.entries(catalogue['en'] ?? {})) {
        let shape: string[];
        try {
          shape = messageShape(String(source));
        } catch (error) {
          problems.push(`${name} en "${key}": ${(error as Error).message}`);
          continue;
        }
        for (const language of ['hi', 'kn'] as const) {
          const text = String(catalogue[language]?.[key] ?? '');
          try {
            const own = messageShape(text);
            if (own.join('|') !== shape.join('|')) {
              problems.push(`${name} ${language} "${key}": ${own.join(' ')} ≠ ${shape.join(' ')}`);
            }
          } catch (error) {
            problems.push(`${name} ${language} "${key}": ${(error as Error).message}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('translate every sentence into the language’s own script', () => {
    const problems: string[] = [];
    for (const { name, catalogue } of catalogues) {
      for (const [key, source] of Object.entries(catalogue['en'] ?? {})) {
        if (proseWords(String(source)).length < 2) continue;
        for (const language of ['hi', 'kn'] as const) {
          const text = String(catalogue[language]?.[key] ?? '');
          if (!SCRIPT[language].test(text)) {
            problems.push(`${name} ${language} "${key}" is not translated: ${text}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
