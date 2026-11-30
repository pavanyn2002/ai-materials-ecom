// The edition on the customer site (editions.md §4.4, FE-03): read from the public settings and
// Combined whenever it cannot be; the proxy's table answers not found for the other product's
// pages, and Combined serves every page as before (E4).
import { DEFAULT_EDITION, partsOf } from '@platform/kernel';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import {
  accountHome,
  COMBINED,
  editionFrom,
  editionOf,
  PATH_PARTS,
  partOfPath,
  pathOn,
} from '../src/lib/edition';
import { editionRoute, NOT_IN_EDITION, proxy } from '../src/proxy';
import { FRAME_PAGE } from './default-edition';

const CORE = 'http://core.test';
const MATERIALS = editionFrom({ edition: 'materials', parts: partsOf('materials') });
const PROJECTS = editionFrom({ edition: 'projects', parts: partsOf('projects') });
/** Combined itself, whatever this tree's default edition (COMBINED, the fallback) is. */
const WHOLE = editionFrom({ edition: 'combined', parts: partsOf('combined') });

describe('reading the edition', () => {
  it('is the default edition (Combined, every part on) when core-api fails, cannot be reached or answers none', async () => {
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const failing = vi.fn(async () => new Response('{}', { status: 503 }));
    const bare = vi.fn(async () => new Response(JSON.stringify({ values: {} }), { status: 200 }));
    const odd = vi.fn(
      async () =>
        new Response(JSON.stringify({ values: {}, platform: { edition: 'retail' } }), {
          status: 200,
        }),
    );
    for (const fetchImpl of [down, failing, bare, odd]) {
      const view = await editionOf(CORE, fetchImpl);
      expect(view.edition).toBe(DEFAULT_EDITION);
      expect(view.parts).toEqual(partsOf(DEFAULT_EDITION));
    }
    expect(COMBINED.edition).toBe(DEFAULT_EDITION);
  });

  it('reads the edition and its parts from the public settings', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            values: {},
            platform: {
              mode: 'saas',
              edition: 'materials',
              parts: { commerce: true, projects: false },
            },
          }),
          { status: 200 },
        ),
    );
    const view = await editionOf(CORE, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith('http://core.test/v1/settings/public', {
      next: { revalidate: 60 },
      signal: expect.any(AbortSignal),
    });
    expect(view.edition).toBe('materials');
    expect(view.parts.commerce).toBe(true);
    expect(view.parts.projects).toBe(false);
    // A part core-api does not state follows the edition's table.
    expect(view.parts['app.pro']).toBe(false);
    expect(view.parts['link.projectMaterials']).toBe(false);
  });
});

describe('the pages of each product', () => {
  it('belong to their part by the longest prefix; anything else is shared', () => {
    expect(partOfPath('/services/tiling')).toBe('catalogue.services');
    expect(partOfPath('/products/vitrified-tile')).toBe('catalogue.products');
    expect(partOfPath('/account/projects/prj_1')).toBe('projects');
    expect(partOfPath('/account/projects/prj_1/materials/order')).toBe('link.projectMaterials');
    expect(partOfPath('/account/addresses/adr_1/site')).toBe('logistics');
    expect(partOfPath('/account/addresses')).toBeNull();
    expect(partOfPath('/#how')).toBe('projects');
    expect(partOfPath('/')).toBeNull();
    expect(partOfPath('/support')).toBeNull();
    // A prefix is whole segments: `/cart` is not `/cartography`.
    expect(partOfPath('/cartography')).toBeNull();
  });

  it('refuses a Projects page in Materials and a Materials page in Projects', () => {
    expect(editionRoute(MATERIALS, '/services/tiling')).toBe('notFound');
    expect(editionRoute(MATERIALS, '/account/jobs/qj_1')).toBe('notFound');
    expect(editionRoute(MATERIALS, '/products/tile')).toBeNull();
    expect(editionRoute(PROJECTS, '/products/tile')).toBe('notFound');
    expect(editionRoute(PROJECTS, '/account/purchases/budgets')).toBe('notFound');
    expect(editionRoute(PROJECTS, '/services/tiling')).toBeNull();
    // A link between the two is on only in Combined.
    expect(editionRoute(PROJECTS, '/account/projects/prj_1/materials')).toBe('notFound');
    expect(editionRoute(PROJECTS, '/account/projects/prj_1')).toBeNull();
    // Shared pages stay in both.
    expect(editionRoute(MATERIALS, '/support')).toBeNull();
    expect(editionRoute(PROJECTS, '/account/statement')).toBeNull();
  });

  it('sends "Your account" to the orders without Projects', () => {
    expect(accountHome(MATERIALS)).toBe('/account/orders');
    expect(accountHome(PROJECTS)).toBe('/account/projects');
    expect(editionRoute(MATERIALS, '/account/projects')).toBe('/account/orders');
  });

  it('serves every page in Combined, as before editions', () => {
    for (const [prefix] of PATH_PARTS) {
      const path = prefix.replace('*', 'x_1');
      expect(pathOn(WHOLE, path)).toBe(true);
      expect(editionRoute(WHOLE, path)).toBeNull();
    }
    expect(accountHome(WHOLE)).toBe('/account/projects');
  });

  it('lets the proxy serve a page of the default edition (Combined) as before', () => {
    const response = proxy(new NextRequest(`https://site.test${FRAME_PAGE.path}/tiling`));
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(NOT_IN_EDITION).toBe('/not-in-edition');
  });
});
