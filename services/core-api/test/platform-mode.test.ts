// The deployment mode and the feature catalogue (docs/design/platform-mode.md, TV-01, TP-00):
// each mode's shipped defaults, what each mode refuses, the read-only views for Ops and the apps,
// and the catalogue's checks against the registry. A mode change deletes nothing (M3).
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { DEFAULT_EDITION, partOn, type EditionPart } from '@platform/kernel';
import { injectFetch } from '@platform/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildApp,
  createCoreCustomise,
  createCoreSettings,
  FEATURE_CATALOGUE,
  SETTING_DEFINITIONS,
  SETTING_GROUPS,
} from '../src/app';
import { networkProSubscriptions } from '../src/modules/network';
import {
  assertCatalogue,
  boolean,
  catalogueProblems,
  createRegistry,
  defineFeature,
  defineSetting,
  definitionsForMode,
  int,
  registryProblems,
  uncatalogued,
  type SettingDefinition,
} from '../src/modules/settings';
import { ORG_A, startHarness, type Harness } from './harness';

/**
 * Whether the default edition has a part: a setting or feature of one product is checked where it
 * is registered (every one in Combined), as the shortlist (Projects) and purchase orders (Materials).
 */
const has = (part: EditionPart) => partOn(DEFAULT_EDITION, part);

const flag = (key: string, extra: Partial<SettingDefinition> = {}): SettingDefinition =>
  defineSetting({
    key,
    type: boolean(),
    unit: 'flag',
    default: false,
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'config:manage',
    scopes: ['default', 'party'],
    public: false,
    group: 'Test',
    label: key,
    help: 'A test switch.',
    ...extra,
  } as SettingDefinition);

describe('mode defaults (platform-mode.md M4)', () => {
  const size = defineSetting({
    key: 'test.shortlist.size',
    type: int({ min: 1, max: 10 }),
    unit: 'count',
    default: 3,
    modeDefaults: { company: 1 },
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'config:manage',
    scopes: ['default'],
    public: false,
    group: 'Test',
    label: 'Size',
    help: 'A test size.',
  });

  it('ships saas’s default unless the mode declares its own, keeping every mode listed', () => {
    const [saas] = definitionsForMode([size], 'saas');
    const [company] = definitionsForMode([size], 'company');
    expect(saas!.default).toBe(3);
    expect(company!.default).toBe(1);
    expect(company!.modeDefaults).toEqual({ saas: 3, company: 1 });
    // The declaration itself is never changed.
    expect(size.default).toBe(3);
  });

  it('checks each mode’s default against the type, and refuses one on a statutory key', () => {
    expect(registryProblems([{ ...size, modeDefaults: { company: 0 } }])).toEqual([
      expect.stringMatching(/test.shortlist.size: the company default/),
    ]);
    expect(
      registryProblems([
        { ...size, kind: 'statutory', approval: 'two', timing: 'dated' } as SettingDefinition,
      ]),
    ).toContain('test.shortlist.size: a statutory key has no default to vary by mode (C6)');
  });

  it.runIf(has('projects'))('gives a company one vendor proposed and a marketplace three', () => {
    const registry = (mode: 'saas' | 'company') =>
      createRegistry(definitionsForMode(SETTING_DEFINITIONS, mode), SETTING_GROUPS);
    expect(registry('saas').get('projects.shortlist.size')?.default).toBe(3);
    expect(registry('company').get('projects.shortlist.size')?.default).toBe(1);
  });
});

describe('the feature catalogue (platform-mode.md §6, TP-00)', () => {
  it('fits this release’s registry and leaves no switch out', () => {
    expect(catalogueProblems(FEATURE_CATALOGUE, SETTING_DEFINITIONS)).toEqual([]);
    expect(uncatalogued(FEATURE_CATALOGUE, SETTING_DEFINITIONS)).toEqual([]);
    expect(() => assertCatalogue(FEATURE_CATALOGUE, SETTING_DEFINITIONS)).not.toThrow();
  });

  it('refuses an unknown key, a non-boolean, a bad dependency, a cycle and a term shipped on', () => {
    const defs = [
      flag('t.a.enabled'),
      flag('t.b.enabled'),
      flag('t.on.enabled', { default: true }),
      flag('t.company.enabled', { modeDefaults: { company: true } }),
      { ...flag('t.n.enabled'), type: int({ min: 0, max: 1 }), default: 0 } as SettingDefinition,
    ];
    const does = 'Does something useful.';
    const problems = catalogueProblems(
      [
        defineFeature('t.a.enabled', { does, suits: ['saas'], dependsOn: ['t.b.enabled'] }),
        defineFeature('t.b.enabled', { does, suits: ['saas'], dependsOn: ['t.a.enabled'] }),
        defineFeature('t.on.enabled', { does, suits: ['saas'], reviewFirst: true }),
        defineFeature('t.company.enabled', { does, suits: ['company'], reviewFirst: true }),
        defineFeature('t.n.enabled', { does, suits: ['saas'] }),
        defineFeature('t.gone.enabled', { does, suits: ['saas'], dependsOn: ['t.x.enabled'] }),
        defineFeature('t.a.on', { does, suits: [] }),
      ],
      defs,
    );
    expect(problems).toEqual(
      expect.arrayContaining([
        't.on.enabled: a money or contract term ships off in every mode',
        't.company.enabled: a money or contract term ships off in every mode',
        't.n.enabled: a feature’s setting is a boolean',
        't.gone.enabled: is not a declared setting',
        't.gone.enabled: depends on t.x.enabled, which is not a feature',
        't.a.on: a feature’s key ends .enabled',
        't.a.on: suits no mode',
        't.a.enabled: depends on itself through others',
        't.b.enabled: depends on itself through others',
      ]),
    );
    expect(uncatalogued([], defs)).toEqual([
      't.a.enabled',
      't.b.enabled',
      't.on.enabled',
      't.company.enabled',
    ]);
  });

  it('ships every money or contract term off in both modes', () => {
    const terms = FEATURE_CATALOGUE.filter((f) => f.reviewFirst).map((f) => f.key);
    expect(terms).toEqual(
      expect.arrayContaining([
        ...(has('labour') ? ['labour.worker_terms.enabled'] : []),
        'financing.invoice_discounting.enabled',
      ]),
    );
  });
});

describe('the mode at runtime (platform-mode.md §4, §5)', () => {
  let h: Harness;
  let company: Awaited<ReturnType<typeof buildApp>>;
  const companyClient = (token?: string) =>
    createCoreApiClient({
      baseUrl: 'http://core-api.test',
      fetch: injectFetch(company),
      getToken: () => token,
    });

  beforeAll(async () => {
    h = await startHarness();
    const settings = createCoreSettings({ db: h.service.db, clock: h.clock, mode: 'company' });
    await settings.start();
    const customise = createCoreCustomise({ db: h.service.db, clock: h.clock, settings });
    await customise.start();
    company = await buildApp({ ...h.deps, settings, customise, platformMode: 'company' });
  });
  afterAll(async () => {
    await company?.close();
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    h.subjects.set(ORG_A, { createdAt: h.clock.now(), orgKind: 'vendor' });
  });

  it('tells the apps the mode and the features on (saas by default)', async () => {
    const saas = await h.client().GET('/v1/settings/public');
    expect(saas.data?.platform).toMatchObject({ mode: 'saas', operator: 'marketplace' });
    expect(saas.data?.platform.features).toMatchObject({ proPlans: true, publicDirectory: true });
    if (has('projects')) expect(saas.data?.values['projects.shortlist.size']).toBe(3);
    if (has('commerce')) expect(saas.data?.features['commerce.purchase_orders.enabled']).toBe(true);
    if (has('labour')) expect(saas.data?.features['labour.worker_terms.enabled']).toBe(false);

    const own = await companyClient().GET('/v1/settings/public');
    expect(own.data?.platform).toMatchObject({ mode: 'company', operator: 'company' });
    expect(own.data?.platform.features).toMatchObject({
      partnerSelfOnboarding: false,
      proPlans: false,
      projectBilling: false,
      publicDirectory: false,
      vendorWorkspaces: true,
    });
    if (has('projects')) expect(own.data?.values['projects.shortlist.size']).toBe(1);
  });

  it('shows Ops the mode, the table and the mode-dependent defaults, read-only', async () => {
    const page = await companyClient('staff-settings').GET('/admin/platform');
    expect(page.data).toMatchObject({ mode: 'company', operator: 'company' });
    expect(page.data?.table).toContainEqual({ feature: 'proPlans', saas: true, company: false });
    if (has('projects')) {
      expect(page.data?.modeDefaults).toContainEqual(
        expect.objectContaining({
          key: 'projects.shortlist.size',
          defaults: { saas: 3, company: 1 },
          value: 1,
        }),
      );
    }
    expect((await companyClient('org-owner').GET('/admin/platform')).response.status).toBe(403);
  });

  it('lists every feature with its defaults, value, gate and missing dependencies', async () => {
    const page = await companyClient('staff-settings').GET('/admin/features');
    expect(page.response.status).toBe(200);
    const matching = page.data?.catalogue.find((f) => f.key === 'commerce.matching.enabled');
    if (has('commerce')) {
      expect(matching).toMatchObject({
        on: true,
        defaults: { saas: true, company: true },
        dependsOn: ['commerce.purchase_orders.enabled'],
        missing: [],
        businessOverride: true,
        gate: 'materialsMarketplace',
      });
    }
    const terms = page.data?.catalogue.find((f) => f.key === 'labour.worker_terms.enabled');
    if (has('labour')) {
      expect(terms).toMatchObject({
        on: false,
        reviewFirst: true,
        missing: ['labour.hiring.enabled'],
      });
    }
    expect(page.data?.catalogue).toHaveLength(FEATURE_CATALOGUE.length);
  });

  it.runIf(has('commerce'))(
    'switching a feature off is a setting row; the page warns what depended on it',
    async () => {
      const off = await h.client('staff-settings').POST('/admin/settings/{key}/values', {
        params: { path: { key: 'commerce.purchase_orders.enabled' } },
        body: { scope: 'default', value: false },
      });
      expect(off.response.status, JSON.stringify(off.error)).toBeLessThan(300);
      const page = await h.client('staff-settings').GET('/admin/features');
      const matching = page.data?.catalogue.find((f) => f.key === 'commerce.matching.enabled');
      expect(matching?.missing).toEqual(['commerce.purchase_orders.enabled']);
      const pub = await h.client().GET('/v1/settings/public');
      expect(pub.data?.features['commerce.purchase_orders.enabled']).toBe(false);
    },
  );

  it.runIf(has('network.pro'))(
    'gives a company’s vendors Pro unbilled and refuses buying it, deleting nothing',
    async () => {
      const owner = companyClient('org-owner');
      const path = { params: { path: { orgId: ORG_A } } };
      const plan = await owner.GET('/v1/orgs/{orgId}/network/pro', path);
      expect(plan.data).toMatchObject({
        plan: 'pro',
        basis: 'included',
        trialAvailable: false,
        price: null,
      });
      const trial = await owner.POST('/v1/orgs/{orgId}/network/pro/trial', path);
      expect(trial.response.status).toBe(403);
      expect(trial.error?.error).toMatchObject({
        code: 'FEATURE_OFF',
        details: { feature: 'proPlans' },
      });
      const seats = await companyClient('svc-identity').GET(
        '/internal/network/orgs/{orgId}/entitlements',
        path,
      );
      expect(seats.data).toMatchObject({ plan: 'pro' });

      // A trial started while the deployment was a marketplace is kept through the switch (M3).
      const started = await h.client('org-owner').POST('/v1/orgs/{orgId}/network/pro/trial', path);
      expect(started.response.status).toBe(201);
      const rows = await h.service.db.select().from(networkProSubscriptions);
      expect(rows).toHaveLength(1);
      const after = await owner.GET('/v1/orgs/{orgId}/network/pro', path);
      expect(after.data).toMatchObject({ plan: 'pro', basis: 'included', status: 'trialing' });
    },
  );
});
