// The edition in Ops (editions.md §4.4, FE-03): each module names its part and `modulesFor` keeps
// the edition's; pages of hidden modules are refused by path; search leaves out the other
// product; Combined, and an unreadable edition, change nothing (E4).
import { COMBINED_VIEW, DEFAULT_EDITION, editionFrom, partsOf } from '@platform/kernel';
import { describe, expect, it, vi } from 'vitest';
import { editionOf, opsPathOn } from '../src/lib/edition';
import { editionStateOf, featurePart, partnerKinds } from '../src/lib/features';
import { subjectHref } from '../src/lib/reviews';
import { classify, idPage, sectionsFor } from '../src/lib/search';
import { MODULES, modulesFor } from '../src/modules';

const MATERIALS = editionFrom({ edition: 'materials', parts: partsOf('materials') });
const PROJECTS = editionFrom({ edition: 'projects', parts: partsOf('projects') });
/** Every permission any module asks for: what each edition leaves is the edition's doing. */
const ALL = MODULES.flatMap((m) => [m.permission].flat());
const keys = (parts?: typeof MATERIALS.parts) => modulesFor(ALL, parts).map((m) => m.key);

/** Combined itself, whatever this tree's default edition is (a product's tree defaults to it). */
const COMBINED = editionFrom({ edition: 'combined' });

describe('reading the edition', () => {
  it('is the default edition (Combined) when core-api is not configured, fails or answers none', async () => {
    expect(await editionOf(undefined)).toBe(COMBINED_VIEW);
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await editionOf('http://core.test', down)).toBe(COMBINED_VIEW);
    const failing = vi.fn(async () => new Response('{}', { status: 503 }));
    expect(await editionOf('http://core.test', failing)).toBe(COMBINED_VIEW);
    const bare = vi.fn(async () => new Response('{"values":{}}', { status: 200 }));
    expect((await editionOf('http://core.test', bare)).edition).toBe(DEFAULT_EDITION);
  });

  it('reads the edition from the public settings', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ platform: { edition: 'projects', parts: partsOf('projects') } }),
          {
            status: 200,
          },
        ),
    );
    const view = await editionOf('http://core.test', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith('http://core.test/v1/settings/public', {
      signal: expect.any(AbortSignal),
    });
    expect(view.edition).toBe('projects');
    expect(view.parts.commerce).toBe(false);
  });
});

describe('the modules of each edition', () => {
  it('leaves Combined, and no edition given, exactly as before', () => {
    expect(keys(COMBINED.parts)).toEqual(keys());
    expect(keys()).toEqual(MODULES.map((m) => m.key).filter((k) => keys().includes(k)));
    expect(modulesFor([]).map((m) => m.key)).toEqual(['tasks']);
  });

  it('keeps the store and the shared base in Materials, without Projects or the links', () => {
    const materials = keys(MATERIALS.parts);
    expect(materials).toEqual(expect.arrayContaining(['marketplace', 'catalogue', 'promotions']));
    expect(materials).toEqual(expect.arrayContaining(['holds', 'support', 'reviews', 'tasks']));
    for (const key of [
      'projects',
      'dispatch',
      'services',
      'escrow',
      'pro-plan',
      'materials-orders',
    ]) {
      expect(materials).not.toContain(key);
    }
  });

  it('keeps projects and the shared base in Projects, without the store or the links', () => {
    const projects = keys(PROJECTS.parts);
    expect(projects).toEqual(
      expect.arrayContaining(['projects', 'dispatch', 'services', 'escrow']),
    );
    expect(projects).toEqual(expect.arrayContaining(['holds', 'support', 'calendars', 'tasks']));
    for (const key of [
      'marketplace',
      'catalogue',
      'promotions',
      'ads',
      'shipments',
      'materials-orders',
    ]) {
      expect(projects).not.toContain(key);
    }
  });
});

describe('the pages of each edition', () => {
  it('refuses a page of the absent product and keeps the shared ones', () => {
    expect(opsPathOn(MATERIALS, '/projects/prj_1/schedule')).toBe(false);
    expect(opsPathOn(MATERIALS, '/admin/services/tiling')).toBe(false);
    expect(opsPathOn(MATERIALS, '/catalogue/packages')).toBe(false);
    expect(opsPathOn(MATERIALS, '/marketplace/orders/mto_1')).toBe(true);
    expect(opsPathOn(PROJECTS, '/marketplace/orders/mto_1')).toBe(false);
    expect(opsPathOn(PROJECTS, '/catalogue/products')).toBe(false);
    expect(opsPathOn(PROJECTS, '/projects/prj_1/materials')).toBe(false);
    expect(opsPathOn(PROJECTS, '/projects/prj_1')).toBe(true);
    // The style quiz is shared though it sits under the Catalogue.
    expect(opsPathOn(PROJECTS, '/catalogue/style-images')).toBe(true);
    for (const view of [MATERIALS, PROJECTS]) {
      expect(opsPathOn(view, '/support/tkt_1')).toBe(true);
      expect(opsPathOn(view, '/finance/holds')).toBe(true);
      expect(opsPathOn(view, '/settings/features')).toBe(true);
    }
  });

  it('serves every page in Combined', () => {
    for (const m of MODULES) expect(opsPathOn(COMBINED, m.href)).toBe(true);
    expect(opsPathOn(COMBINED, '/projects/prj_1/materials')).toBe(true);
  });

  it("refuses Projects' API routes without Projects, keeping the shared upload route", () => {
    for (const path of ['/api/field/prj_1/inspection', '/api/quick-jobs/qjb_1/candidates']) {
      expect(opsPathOn(MATERIALS, path)).toBe(false);
      expect(opsPathOn(PROJECTS, path)).toBe(true);
      expect(opsPathOn(COMBINED, path)).toBe(true);
    }
    for (const view of [MATERIALS, PROJECTS]) expect(opsPathOn(view, '/api/uploads')).toBe(true);
  });
});

describe('search in each edition', () => {
  const phone = classify('9900000002');
  const text = classify('acme tiles');

  it('drops the absent product’s sections and id shortcuts', () => {
    expect(sectionsFor(phone, MATERIALS.parts)).toEqual(['people']);
    expect(sectionsFor(phone, PROJECTS.parts)).toEqual(['people', 'projects', 'quickJobs']);
    expect(sectionsFor(text, PROJECTS.parts)).toEqual(['orgs', 'parties']);
    expect(idPage('prj', 'prj_1', MATERIALS.parts)).toBeNull();
    expect(idPage('prd', 'prd_1', PROJECTS.parts)).toBeNull();
    expect(idPage('mto', 'mto_1', PROJECTS.parts)).toBeNull();
    expect(idPage('mto', 'mto_1', MATERIALS.parts)).toBe('/marketplace/orders/mto_1');
  });

  it('is unchanged in Combined', () => {
    expect(sectionsFor(phone, COMBINED.parts)).toEqual(sectionsFor(phone));
    expect(idPage('mto', 'mto_1', COMBINED.parts)).toBe('/queues/materials-orders/mto_1');
    expect(idPage('prj', 'prj_1')).toBe('/projects/prj_1');
  });
});

describe('the Features page in each edition', () => {
  const feature = { on: true, value: true, gateOn: true, gate: null };

  it('marks the absent product’s features off in this edition', () => {
    expect(featurePart({ key: 'rentals.hire.enabled', gate: null })).toBe('rentals');
    expect(featurePart({ key: 'growth.points.enabled', gate: null })).toBeNull();
    expect(featurePart({ key: 'x.y', gate: 'materialsMarketplace' })).toBe('commerce');
    expect(editionStateOf({ ...feature, key: 'rentals.hire.enabled' }, PROJECTS.parts)).toEqual({
      word: 'Off in this edition',
      tone: 'neutral',
      inEdition: false,
    });
    expect(editionStateOf({ ...feature, key: 'rentals.hire.enabled' }, COMBINED.parts)).toEqual({
      word: 'On',
      tone: 'success',
      inEdition: true,
    });
  });

  it('offers only the edition’s partner kinds', () => {
    expect(partnerKinds(MATERIALS.parts).map((k) => k.value)).toEqual(['seller']);
    expect(partnerKinds(PROJECTS.parts).map((k) => k.value)).toEqual(['vendor']);
    expect(partnerKinds(COMBINED.parts).map((k) => k.value)).toEqual(['vendor', 'seller']);
  });
});

describe('a project review', () => {
  it('links to the project, not its materials list', () => {
    expect(subjectHref('project', 'prj_1')).toBe('/projects/prj_1');
  });
});
