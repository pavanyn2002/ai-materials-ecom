// The products' builders are found by name (editions.md §4.2, E7): only a missing file means a
// cut product; any other failure to load is a broken builder and must not pass for an absent one.
import { EDITION_PARTS, PRODUCTS, type PartOwner } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { isMissingFile, MATERIALS, PROJECTS } from '../src/editions/load';
import { builtCatalogue, FEATURE_CATALOGUE } from '../src/feature-catalogue';
import { assertCatalogue } from '../src/modules/settings';
import { SETTING_DEFINITIONS } from '../src/registries';

const nodeMissing = (file: string) =>
  Object.assign(new Error(`Cannot find module '/srv/src/editions/${file}.ts'`), {
    code: 'ERR_MODULE_NOT_FOUND',
  });

describe('isMissingFile', () => {
  it('reads Node, Vite and esbuild-bundle misses of that file as absent', () => {
    expect(isMissingFile(nodeMissing('projects'), 'projects')).toBe(true);
    expect(isMissingFile(new Error('Failed to load url ./projects.ts'), 'projects')).toBe(true);
    expect(isMissingFile(new Error('Module not found in bundle: ./both.ts'), 'both')).toBe(true);
    // Vite's pattern import (`./harness-${name}.ts`) where that file is cut.
    expect(
      isMissingFile(
        new Error('Unknown variable dynamic import: ./harness-projects.ts'),
        'harness-projects',
      ),
    ).toBe(true);
  });

  it('never reads a broken builder as absent', () => {
    expect(
      isMissingFile(new TypeError("Cannot read properties of undefined (reading 'x')"), 'projects'),
    ).toBe(false);
    expect(isMissingFile(new SyntaxError('Unexpected token in ./projects.ts'), 'projects')).toBe(
      false,
    );
    // A file the builder imports is missing: the builder is broken, not cut.
    expect(isMissingFile(nodeMissing('projects/wiring'), 'materials')).toBe(false);
    expect(isMissingFile('not an error', 'projects')).toBe(false);
  });
});

// A product cut (FE-06) deletes the product's modules and their settings: the catalogue it boots
// with must leave that product's features out, or core-api refuses to start.
describe('builtCatalogue', () => {
  const owner = (key: string) => (EDITION_PARTS as Record<string, PartOwner>)[key.split('.')[0]!];

  it('keeps the whole catalogue where both products are built (E4)', () => {
    expect(builtCatalogue(FEATURE_CATALOGUE, { materials: true, projects: true })).toEqual(
      FEATURE_CATALOGUE,
    );
  });

  it.each(PRODUCTS)(
    'leaves out a cut %s product and the dependencies on it; boot passes',
    (cut) => {
      // Against this build's settings: a product's own tree (FE-06) has only that product's.
      const built = {
        materials: cut !== 'materials' && MATERIALS.builder !== undefined,
        projects: cut !== 'projects' && PROJECTS.builder !== undefined,
      };
      const kept = builtCatalogue(FEATURE_CATALOGUE, built);
      const left = (key: string) => {
        const by = owner(key);
        return by === 'materials' || by === 'projects' ? built[by] : true;
      };
      expect(kept.map((e) => e.key)).toEqual(
        FEATURE_CATALOGUE.filter((e) => left(e.key)).map((e) => e.key),
      );
      const keys = new Set(kept.map((e) => e.key));
      for (const e of kept) for (const d of e.dependsOn ?? []) expect(keys.has(d), d).toBe(true);
      const definitions = SETTING_DEFINITIONS.filter((d) => owner(d.key) !== cut);
      expect(() => assertCatalogue(kept, definitions)).not.toThrow();
      expect(() => assertCatalogue(FEATURE_CATALOGUE, definitions)).toThrow(
        /not a declared setting/,
      );
    },
  );
});
