// The edition as the apps read it (editions.md §4.4, FE-03): from core-api's public settings,
// Combined whenever it cannot be read; and the apps' tables of pages by path prefix.
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_EDITION, EDITION_PART_NAMES, partOn, partsOf } from '../src/edition';
import {
  COMBINED_VIEW,
  createEditionHolder,
  editionFrom,
  partOfPath,
  pathOn,
  readEdition,
  type PathParts,
} from '../src/edition-view';

describe('the edition the apps read', () => {
  it('is the default edition (Combined, every part on) without an edition in the answer', () => {
    for (const platform of [null, undefined, {}, { edition: 'retail' }, 'materials']) {
      const view = editionFrom(platform);
      expect(view.edition).toBe(DEFAULT_EDITION);
      expect(EDITION_PART_NAMES.every((p) => view.parts[p] === partOn(DEFAULT_EDITION, p))).toBe(
        true,
      );
    }
  });

  it('takes each part as core-api states it, else as the edition’s table says', () => {
    const view = editionFrom({ edition: 'materials', parts: { commerce: true, 'app.pro': 'no' } });
    expect(view.edition).toBe('materials');
    expect(view.parts).toEqual(partsOf('materials'));
  });

  it('reads the public settings, Combined when core-api is absent, failing or slow', async () => {
    expect(await readEdition(undefined)).toBe(COMBINED_VIEW);
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await readEdition('http://core.test', down)).toBe(COMBINED_VIEW);
    const failing = vi.fn(async () => new Response('{}', { status: 500 }));
    expect(await readEdition('http://core.test', failing)).toBe(COMBINED_VIEW);
    const projects = vi.fn(
      async () => new Response(JSON.stringify({ platform: { edition: 'projects' } })),
    );
    expect((await readEdition('http://core.test', projects, 60)).edition).toBe('projects');
    expect(projects).toHaveBeenCalledWith('http://core.test/v1/settings/public', {
      next: { revalidate: 60 },
      signal: expect.any(AbortSignal),
    });
  });

  it('holds the edition, Combined until the first answer, read again after a minute', async () => {
    let clock = 0;
    const materials = editionFrom({ edition: 'materials' });
    const read = vi.fn(async () => materials);
    const held = createEditionHolder(read, () => clock);
    expect(held()).toBe(COMBINED_VIEW);
    await vi.waitFor(() => expect(held()).toBe(materials));
    clock = 59_000;
    held();
    expect(read).toHaveBeenCalledTimes(1);
    clock = 60_000;
    held();
    expect(read).toHaveBeenCalledTimes(2);
    const failing = createEditionHolder(async () => {
      throw new Error('down');
    });
    failing();
    await Promise.resolve();
    expect(failing()).toBe(COMBINED_VIEW);
  });
});

describe('an app’s pages by path prefix', () => {
  const table: PathParts = [
    ['/services', 'catalogue.services'],
    ['/account/projects', 'projects'],
    ['/account/projects/*/materials', 'link.projectMaterials'],
    ['/catalogue', 'catalogue.products'],
    ['/catalogue/style', null],
    ['/#how', 'projects'],
  ];

  it('takes the longest matching prefix, whole segments only', () => {
    expect(partOfPath(table, '/services/tiling?q=1')).toBe('catalogue.services');
    expect(partOfPath(table, '/servicesx')).toBeNull();
    expect(partOfPath(table, '/account/projects/prj_1')).toBe('projects');
    expect(partOfPath(table, '/account/projects/prj_1/materials/order')).toBe(
      'link.projectMaterials',
    );
    expect(partOfPath(table, '/catalogue/style/rooms')).toBeNull();
    expect(partOfPath(table, '/#how')).toBe('projects');
    expect(partOfPath(table, '/')).toBeNull();
  });

  it('turns a page off only when its part is off', () => {
    const projects = editionFrom({ edition: 'projects' });
    expect(pathOn(table, projects, '/catalogue/products')).toBe(false);
    expect(pathOn(table, projects, '/catalogue/style')).toBe(true);
    expect(pathOn(table, projects, '/account/projects/prj_1/materials')).toBe(false);
    expect(pathOn(table, projects, '/services')).toBe(true);
    expect(pathOn(table, editionFrom({ edition: 'combined' }), '/catalogue/products')).toBe(true);
  });
});
