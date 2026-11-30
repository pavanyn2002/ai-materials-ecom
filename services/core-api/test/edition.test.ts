// The edition (docs/design/editions.md, FE-02): the apps read which product this deployment is,
// and each part's state, from the public settings; Combined is the default and turns every part
// on (E4).
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { DEFAULT_EDITION, EDITION_PART_NAMES, partOn } from '@platform/kernel';
import { injectFetch } from '@platform/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { MATERIALS, PROJECTS } from '../src/editions/load';
import { startHarness, type Harness } from './harness';

// A product's own tree (FE-06) builds only its product: the other edition refuses to build.
const hasMaterials = MATERIALS.builder !== undefined;
const hasProjects = PROJECTS.builder !== undefined;

describe('the edition in the public settings', () => {
  let h: Harness;
  let materials: Awaited<ReturnType<typeof buildApp>>;
  let projects: Awaited<ReturnType<typeof buildApp>>;
  const clientOf = (app: Awaited<ReturnType<typeof buildApp>>) =>
    createCoreApiClient({ baseUrl: 'http://core-api.test', fetch: injectFetch(app) });

  beforeAll(async () => {
    h = await startHarness();
    if (hasMaterials) materials = await buildApp({ ...h.deps, platformEdition: 'materials' });
    if (hasProjects) projects = await buildApp({ ...h.deps, platformEdition: 'projects' });
  });
  afterAll(async () => {
    await materials?.close();
    await projects?.close();
    await h?.close();
  });

  it('is the default edition (Combined, every part on) when none is set', async () => {
    const pub = await h.client().GET('/v1/settings/public');
    expect(pub.data?.platform.edition).toBe(DEFAULT_EDITION);
    const parts: Record<string, boolean> = pub.data?.platform.parts ?? {};
    expect(Object.keys(parts).sort()).toEqual([...EDITION_PART_NAMES].sort());
    for (const part of EDITION_PART_NAMES)
      expect(parts[part], part).toBe(partOn(DEFAULT_EDITION, part));
  });

  it.skipIf(!hasMaterials)(
    'tells a Materials deployment its parts: no Projects parts, no links',
    async () => {
      const pub = await clientOf(materials).GET('/v1/settings/public');
      expect(pub.data?.platform.edition).toBe('materials');
      expect(pub.data?.platform.parts).toMatchObject({
        commerce: true,
        'app.seller': true,
        'app.pro': false,
        projects: false,
        'link.siteBuying': false,
        settings: true,
      });
    },
  );

  it.skipIf(!hasProjects)(
    'tells a Projects deployment its parts: no Materials parts, no links',
    async () => {
      const pub = await clientOf(projects).GET('/v1/settings/public');
      expect(pub.data?.platform.edition).toBe('projects');
      expect(pub.data?.platform.parts).toMatchObject({
        projects: true,
        'app.pro': true,
        'app.seller': false,
        commerce: false,
        'service.search': false,
        'link.installations': false,
        network: true,
      });
    },
  );
});
