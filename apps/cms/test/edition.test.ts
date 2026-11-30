// The edition in the CMS (editions.md §4.4, FE-03): the collections of a product the edition leaves
// out are hidden from editors (their rows stay, E2); Combined shows every collection as before.
import { editionFrom, partsOf, type EditionView } from '@platform/kernel';
import type { CollectionConfig } from 'payload';
import { describe, expect, it } from 'vitest';
import { COLLECTION_PARTS, inEdition } from '../src/build-config';

const MATERIALS = editionFrom({ edition: 'materials', parts: partsOf('materials') });
const PROJECTS = editionFrom({ edition: 'projects', parts: partsOf('projects') });
const collection = (slug: string): CollectionConfig => ({
  slug,
  admin: { group: 'Pages' },
  fields: [],
});
/** Whether editors see the collection in this edition. */
const shown = (slug: string, view: EditionView) => {
  const hidden = inEdition(collection(slug), () => view).admin?.hidden;
  return typeof hidden === 'function' ? !hidden({ user: {} as never }) : hidden !== true;
};

/** Combined itself, whatever this tree's default edition is (a product's tree defaults to it). */
const COMBINED = editionFrom({ edition: 'combined' });

describe('collections in each edition', () => {
  it('hides the service pages, cost guides, galleries and courses without Projects', () => {
    for (const slug of ['service-pages', 'cost-guides', 'galleries', 'courses']) {
      expect(shown(slug, MATERIALS)).toBe(false);
      expect(shown(slug, PROJECTS)).toBe(true);
    }
  });

  it('hides the material guides and trade events without Materials', () => {
    for (const slug of ['material-guides', 'events']) {
      expect(shown(slug, PROJECTS)).toBe(false);
      expect(shown(slug, MATERIALS)).toBe(true);
    }
  });

  it('keeps the shared collections in every edition, and every collection in Combined', () => {
    for (const view of [MATERIALS, PROJECTS, COMBINED]) {
      for (const slug of ['cities', 'localities', 'articles', 'media', 'redirects', 'editors']) {
        expect(shown(slug, view)).toBe(true);
      }
    }
    for (const slug of Object.keys(COLLECTION_PARTS)) expect(shown(slug, COMBINED)).toBe(true);
    // A shared collection is passed through as it was.
    const cities = collection('cities');
    expect(inEdition(cities, () => MATERIALS)).toBe(cities);
    // The rest of a hidden collection's admin stays.
    expect(inEdition(collection('events'), () => PROJECTS).admin?.group).toBe('Pages');
  });
});
