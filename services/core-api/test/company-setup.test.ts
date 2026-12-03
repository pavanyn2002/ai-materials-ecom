// `pnpm kit:apply --api` against the API (FE-10, docs/design/company-kit.md §5.2): the kit's
// package arrives as accepted drafts that nothing puts in force until a second person activates
// the import; cities arrive planned and service lines offered; a second run changes nothing; a
// setting the release does not know is named, not accepted; a refusal names its code. The shipped
// template's settings are registered settings the import takes.
import { readFileSync } from 'node:fs';
import { injectFetch } from '@platform/testing';
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checksumOf } from '../src/modules/customise';
import { applyCompanySetup, SetupError, type CompanySetup } from '../scripts/company-setup';
import { startHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  // A service line needs an active trade and a GST rate for its SAC, as in the console.
  const rate = await h.client('staff-admin').POST('/admin/pricing/tax-rates', {
    body: { code: '995454', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  expect(rate.response.status).toBe(201);
});

/** Service lines are Projects' (editions.md §2.2): sent only where the default edition has them. */
const LINES = partOn(DEFAULT_EDITION, 'catalogue.services');

const API = 'http://core.test';
const KIT = 'staff-company-kit';
const SECOND = 'staff-company-kit-second';

const io = (token = KIT) => ({ fetch: injectFetch(h.app), api: API, token });

const item = (key: string, value: unknown) => ({
  kind: 'setting',
  key: `${key}@default`,
  revision: 0,
  body: { value },
  checksum: checksumOf({ value }),
  requires: [],
  twoPerson: true,
  environmentSpecific: false,
});

const pkg = (items: ReturnType<typeof item>[]) => ({
  format: 'brand:config-package/1',
  manifest: {
    packageId: 'cpk_company_kit',
    packageVersion: 1,
    producedAt: '2026-12-02T00:00:00.000Z',
    producedBy: 'company-kit',
    release: 'company-kit-1',
    environment: 'repository',
    kinds: ['setting'],
    includesEnvironment: false,
  },
  items,
});

const setup = (items = [item('reviews.replies.enabled', false)]): CompanySetup => ({
  package: pkg(items),
  cities: [
    {
      slug: 'mysuru',
      name: 'Mysuru',
      stateCode: '29',
      pincodePrefixes: ['570'],
      aliases: ['Mysore'],
    },
  ],
  serviceLines: LINES
    ? [{ code: 'kit_tiling', name: 'Floor tiling', trade: 'tiling', sacCode: '995454' }]
    : [],
});

async function get<T>(path: string, token = KIT): Promise<T> {
  const response = await h.app.inject({
    method: 'GET',
    url: path,
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json() as T;
}

const importIdOf = (lines: string[]) => /import (cpi_\w+)/.exec(lines[0] ?? '')?.[1] ?? '';

describe('kit:apply against a deployment', () => {
  it('leaves the configuration as accepted drafts for a second person, a city planned and a service line offered', async () => {
    const lines = await applyCompanySetup(setup(), io());
    expect(lines[0]).toMatch(
      /^configuration: import cpi_\w+: 1 accepted as drafts, 0 already in force$/,
    );
    expect(lines).toContain(
      `  a second person activates it in Ops: /settings/packages/${importIdOf(lines)}`,
    );
    expect(lines).toContain('cities: 1 created as planned (mysuru), 0 already there');
    if (LINES) expect(lines).toContain('service lines: 1 created, 0 already there');

    const id = importIdOf(lines);
    const view = await get<{ status: string; entries: { decision: string; draft: unknown }[] }>(
      `/admin/customise/packages/${id}`,
    );
    expect(view.status).toBe('open');
    expect(view.entries.map((e) => e.decision)).toEqual(['accepted']);

    const cities = await get<{ cities: { city: { slug: string; status: string } }[] }>(
      '/admin/cities',
    );
    expect(cities.cities.find((c) => c.city.slug === 'mysuru')?.city.status).toBe('planned');
    if (LINES) {
      const services = await get<{ services: { code: string; status: string }[] }>(
        '/admin/catalogue/services',
      );
      expect(services.services.find((s) => s.code === 'kit_tiling')?.status).toBe('active');
    }

    // The second person activates the import; the one who sent it cannot.
    const own = await h.app.inject({
      method: 'POST',
      url: `/admin/customise/packages/${id}/activate`,
      headers: { authorization: `Bearer ${KIT}` },
    });
    expect(own.statusCode).not.toBe(200);
    const second = await h.app.inject({
      method: 'POST',
      url: `/admin/customise/packages/${id}/activate`,
      headers: { authorization: `Bearer ${SECOND}` },
    });
    expect(second.statusCode, second.body).toBe(200);
    expect((second.json() as { status: string }).status).toBe('activated');
  });

  it('changes nothing when run again: what is in force is skipped, what exists is left', async () => {
    const first = await applyCompanySetup(setup(), io());
    await h.app.inject({
      method: 'POST',
      url: `/admin/customise/packages/${importIdOf(first)}/activate`,
      headers: { authorization: `Bearer ${SECOND}` },
    });
    h.clock.advance(1_000);
    const again = await applyCompanySetup(setup(), io());
    expect(again[0]).toMatch(/: 0 accepted as drafts, 1 already in force$/);
    expect(again).toContain('  nothing to activate');
    expect(again).toContain('cities: 0 created as planned, 1 already there');
    if (LINES) expect(again).toContain('service lines: 0 created, 1 already there');
  });

  it('sends no second import while the kit’s first still waits for its second person', async () => {
    const first = await applyCompanySetup(setup(), io());
    const again = await applyCompanySetup(setup(), io());
    expect(again[0]).toBe(
      `configuration: the kit's import ${importIdOf(first)} is still open; nothing new is sent`,
    );
  });

  it('names a setting the release does not know instead of accepting it', async () => {
    const lines = await applyCompanySetup(setup([item('nothing.like.this', true)]), io());
    expect(lines[0]).toMatch(/: 0 accepted as drafts/);
    expect(lines[1]).toMatch(/^ {2}nothing\.like\.this@default: not accepted: /);
  });

  it('takes the shipped template’s settings as registered settings', async () => {
    const template = JSON.parse(
      readFileSync(new URL('../../../company-kit/configuration.json', import.meta.url), 'utf8'),
    ) as { settings: Record<string, unknown> };
    const items = Object.entries(template.settings).map(([key, value]) => item(key, value));
    const lines = await applyCompanySetup(
      { package: pkg(items), cities: [], serviceLines: [] },
      io(),
    );
    expect(lines.filter((l) => l.includes('not accepted'))).toEqual([]);
  });

  it('stops at a refusal, naming its code, and sends nothing without a package', async () => {
    await expect(applyCompanySetup(setup(), io('staff-packages'))).rejects.toThrow(SetupError);
    await expect(
      applyCompanySetup({ package: null, cities: [], serviceLines: [] }, io()),
    ).resolves.toEqual([
      'configuration: nothing set',
      'cities: 0 created as planned, 0 already there',
    ]);
    const refused = applyCompanySetup(
      { package: null, cities: [{ ...setup().cities[0]!, stateCode: '99' }], serviceLines: [] },
      io(),
    );
    await expect(refused).rejects.toThrow(/^POST \/admin\/cities answered [A-Z_]+: /);
  });
});
