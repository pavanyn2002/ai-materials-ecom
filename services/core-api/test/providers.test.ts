// Providers from the console (docs/design/adaptability.md §8, §14; R3-32): a provider instance is
// a definition item holding names of secrets, never their values (A5); it activates only with a
// second person and a passed test of that revision within 24 hours; the test answers ok or a safe
// reason; and a logistics switch sends new shipments to the new instance while those already made
// finish on the old one, each instance's webhooks checked with its own secret. No secret reaches
// the database, the audit log or the events.
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { auditLog } from '@platform/db-kit';
import { envSecrets, ProviderInstanceBody, secretEnvName } from '@platform/kernel/providers';
import { injectFetch } from '@platform/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, PROVIDER_ADAPTERS, PROVIDER_INSTANCE, type CoreApiDeps } from '../src/app';
import { logisticsShipments, logisticsTrackingEvents } from './schema';
import { configItems } from '../src/modules/customise';
import { mockLogistics, type TrackingEvent } from '../src/modules/logistics';
import { FREIGHT_SAC } from '../src/modules/pricing';
import {
  createCoreProviders,
  instanceProblems,
  providerTests,
  type CoreProviders,
} from '../src/modules/providers';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;
let app: Awaited<ReturnType<typeof buildApp>>;
let instances: CoreProviders;
const f = commerceFixtures(() => h);

/** The new carrier's webhook secret, as the owner put it under the instance's secret name. */
const ACME_SECRET = 'acme-webhook-secret-0000000000';
/** The harness's environment carrier (LOGISTICS_PROVIDER=mock) signs with this. */
const DEFAULT_SECRET = 'logistics-webhook-secret-0000';
const ACME_REF = 'development/providers/logistics/acme';
/** The environment the local secrets port reads at each read: a test may take a secret away. */
const secretEnv: Record<string, string | undefined> = {
  [secretEnvName(ACME_REF)]: JSON.stringify({ WEBHOOK_SECRET: ACME_SECRET }),
};
const secrets = envSecrets(secretEnv);

/** Low enough to reach in a test; the provider admin's own tests in this file stay under it. */
const TESTS_PER_MINUTE = 6;

const client = (token: string) =>
  createCoreApiClient({
    baseUrl: 'http://core-api.test',
    fetch: injectFetch(app),
    getToken: () => token,
  });
const admin = () => client('staff-providers');
const second = () => client('staff-providers-second');
const staff = () => client('staff-admin');

const acme = (over: Record<string, unknown> = {}) => ({
  kind: 'provider_instance',
  key: 'logistics:acme',
  body: {
    kind: 'logistics',
    adapter: 'mock',
    config: {},
    webhookSecretRef: ACME_REF,
    active: true,
    ...over,
  },
});
const draft = (item: Record<string, unknown>, who = admin()) =>
  who.POST('/admin/customise/items', { body: item as never });
const activate = (id: string, who = second()) =>
  who.POST('/admin/customise/items/{id}/activate', { params: { path: { id } } });
const runTest = (itemId: string, who = admin()) =>
  who.POST('/admin/customise/providers/{itemId}/test', { params: { path: { itemId } } });

beforeAll(async () => {
  h = await startHarness();
  instances = createCoreProviders({
    customise: h.deps.customise,
    kind: PROVIDER_INSTANCE,
    adapters: PROVIDER_ADAPTERS,
    secrets,
    clock: h.clock,
    env: 'development',
    production: false,
  });
  const deps: CoreApiDeps = {
    ...h.deps,
    providers: {
      instances,
      secrets,
      env: 'development',
      production: false,
      testsPerMinute: TESTS_PER_MINUTE,
    },
  };
  app = await buildApp(deps);
});
afterAll(async () => {
  instances?.stop();
  await app?.close();
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.deps.customise.reload();
  await instances.sync();
});

describe('the provider_instance kind (§8, A5)', () => {
  it('holds names of secrets, never values, and fits this release', () => {
    const body = (over: Record<string, unknown>) =>
      ProviderInstanceBody.parse({ ...acme().body, ...over });
    expect(instanceProblems(body({}), 'logistics:acme', PROVIDER_ADAPTERS)).toEqual([]);
    // An adapter's name is the default's webhook path: an instance may not take it over.
    const mockRef = { webhookSecretRef: 'development/providers/logistics/mock' };
    expect(instanceProblems(body(mockRef), 'logistics:mock', PROVIDER_ADAPTERS)).toEqual([
      'the name "mock" is an adapter\'s, whose webhooks the default takes',
    ]);
    expect(
      instanceProblems(body({ config: { apiKey: 'k' } }), 'logistics:acme', PROVIDER_ADAPTERS),
    ).toEqual([
      'config.apiKey names a credential: put it in the secret secretRef names',
      expect.stringContaining('config'),
    ]);
    expect(
      instanceProblems(
        body({ config: { endpoint: 'https://u:hunter2@carrier.example' } }),
        'logistics:acme',
        PROVIDER_ADAPTERS,
      )[0],
    ).toContain('looks like a URL with a password');
    expect(instanceProblems(body({}), 'esign:acme', PROVIDER_ADAPTERS)).toEqual([
      "the key is <kind>:<name> with the body's kind: logistics:<name>",
    ]);
    expect(instanceProblems(body({}), 'logistics:beta', PROVIDER_ADAPTERS)).toEqual([
      'webhookSecretRef is not under <env>/providers/logistics/beta',
    ]);
    const problems = (over: Record<string, unknown>) =>
      instanceProblems(body(over), undefined, PROVIDER_ADAPTERS);
    expect(problems({ adapter: 'shiprocket' })).toEqual([
      'logistics has no adapter "shiprocket" in this release',
    ]);
    expect(problems({ webhookSecretRef: undefined })).toEqual([
      'webhookSecretRef: Mock carrier takes signed webhooks',
    ]);
    // Another service's kind: its adapters by name; their settings are checked there.
    const einvoice = body({ kind: 'einvoice', adapter: 'gsp', webhookSecretRef: undefined });
    expect(instanceProblems(einvoice, 'einvoice:nic', PROVIDER_ADAPTERS)).toEqual([]);
    expect(
      instanceProblems({ ...einvoice, adapter: 'other' }, 'einvoice:nic', PROVIDER_ADAPTERS),
    ).toEqual(['einvoice has no adapter "other" in this release']);
  });

  it('refuses a draft carrying a secret value, and needs providers:manage', async () => {
    const leaked = await draft(acme({ config: { token: ACME_SECRET } }));
    expect(leaked.response.status).toBe(422);
    expect(leaked.error).toMatchObject({ error: { code: 'ITEM_INVALID' } });
    expect(JSON.stringify(leaked.error)).not.toContain(ACME_SECRET);
    const notAdmin = await draft(acme(), client('staff-customise'));
    expect(notAdmin.response.status).toBe(403);
  });
});

describe('activation needs a second person and a passed test (§8, D-ADAPT-14)', () => {
  it('refuses without a passed test of that revision, and after 24 hours', async () => {
    const made = await draft(acme());
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(made.data).toMatchObject({ status: 'draft', twoPerson: true });
    const id = made.data!.id;
    const early = await activate(id);
    expect(early.response.status).toBe(409);
    expect(early.error).toMatchObject({ error: { code: 'PROVIDER_TEST_REQUIRED' } });

    const passed = await runTest(id);
    expect(passed.response.status, JSON.stringify(passed.error)).toBe(200);
    expect(passed.data).toEqual({
      itemId: id,
      revision: 1,
      ok: true,
      reason: null,
      message: null,
      testedAt: h.clock.now().toISOString(),
    });
    // Its author is not the second person, test or no test.
    const own = await activate(id, admin());
    expect(own.error).toMatchObject({ error: { code: 'SECOND_PERSON_REQUIRED' } });

    h.clock.advance(24 * 3_600_000 + 1);
    const stale = await activate(id);
    expect(stale.error).toMatchObject({ error: { code: 'PROVIDER_TEST_REQUIRED' } });
    expect((await runTest(id)).data?.ok).toBe(true);
    const done = await activate(id);
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(done.data?.status).toBe('active');
  });

  it('refuses when the latest test failed, though an earlier one passed', async () => {
    // A third admin drafts and tests, so the first stays under the per-person test limit.
    const third = () => client('staff-providers-third');
    const made = await draft(acme(), third());
    const id = made.data!.id;
    expect((await runTest(id, third())).data?.ok).toBe(true);
    const held = secretEnv[secretEnvName(ACME_REF)];
    try {
      // The credential is withdrawn after the pass: the re-test fails and activation waits.
      secretEnv[secretEnvName(ACME_REF)] = undefined;
      h.clock.advance(1_000);
      expect((await runTest(id, third())).data).toMatchObject({
        ok: false,
        reason: 'secret_missing',
      });
      expect((await activate(id)).error).toMatchObject({
        error: { code: 'PROVIDER_TEST_REQUIRED' },
      });
    } finally {
      secretEnv[secretEnvName(ACME_REF)] = held;
    }
    h.clock.advance(1_000);
    expect((await runTest(id, third())).data?.ok).toBe(true);
    expect((await activate(id)).data?.status).toBe('active');
  });

  it('stops an instance’s new work without a test, still with a second person', async () => {
    const third = () => client('staff-providers-third');
    const made = await draft(acme(), third());
    expect((await runTest(made.data!.id, third())).data?.ok).toBe(true);
    expect((await activate(made.data!.id)).data?.status).toBe('active');

    // Only `active` true → false: no test asked, but never by its author alone.
    const stop = await draft(acme({ active: false }), third());
    expect(stop.response.status, JSON.stringify(stop.error)).toBe(201);
    const own = await activate(stop.data!.id, third());
    expect(own.error).toMatchObject({ error: { code: 'SECOND_PERSON_REQUIRED' } });
    const stopped = await activate(stop.data!.id);
    expect(stopped.response.status, JSON.stringify(stopped.error)).toBe(200);
    expect(stopped.data?.status).toBe('active');

    // Stopping and changing anything else is a new configuration: it is tested first.
    const moved = await draft(
      acme({ active: false, webhookSecretRef: `${ACME_REF}/webhook` }),
      third(),
    );
    expect((await activate(moved.data!.id)).error).toMatchObject({
      error: { code: 'PROVIDER_TEST_REQUIRED' },
    });
    // And starting again is tested too.
    const restart = await draft(acme(), third());
    expect((await activate(restart.data!.id)).error).toMatchObject({
      error: { code: 'PROVIDER_TEST_REQUIRED' },
    });
  });

  it('answers a failed test with a safe reason only, stored and audited', async () => {
    const made = await draft({
      ...acme({ webhookSecretRef: 'development/providers/logistics/beta' }),
      key: 'logistics:beta',
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const failed = await runTest(made.data!.id);
    expect(failed.data).toMatchObject({
      ok: false,
      reason: 'secret_missing',
      message: 'A secret, or a key the adapter needs in it, is missing.',
    });
    expect((await activate(made.data!.id)).error).toMatchObject({
      error: { code: 'PROVIDER_TEST_REQUIRED' },
    });
    const rows = await h.service.db
      .select()
      .from(providerTests)
      .where(eq(providerTests.itemId, made.data!.id));
    expect(rows).toMatchObject([{ ok: false, reason: 'secret_missing', adapter: 'mock' }]);
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'providers.instance.tested'));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.after).toMatchObject({ key: 'logistics:beta', ok: false });
  });

  it('is rate limited, and only for providers:manage', async () => {
    const made = await draft(acme());
    const id = made.data!.id;
    expect((await runTest(id, client('staff-customise-reader'))).response.status).toBe(403);
    const statuses: number[] = [];
    for (let i = 0; i <= TESTS_PER_MINUTE; i += 1) {
      statuses.push((await runTest(id, second())).response.status);
    }
    expect(statuses).toEqual([...Array<number>(TESTS_PER_MINUTE).fill(200), 429]);
  });
});

// ---- A logistics switch (the row's acceptance) ------------------------------------------------

const order = (n: number) => `mto_01M4T000000000000000000${String(n).padStart(3, '0')}`;
const PICKUP = {
  name: 'Kaveri Building Supplies',
  line1: '14 Old Madras Road',
  line2: null,
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560016',
  contactName: 'Dispatch desk',
  contactPhone: '9876543210',
};
const DELIVERY = {
  name: 'Asha Rao',
  line1: '22 Indiranagar 2nd Stage',
  line2: null,
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560038',
  contactName: 'Asha Rao',
  contactPhone: '9123456780',
  floor: '3rd floor, no lift',
  note: null,
};
/** Below the e-way bill threshold: booking needs no invoice. */
const DECLARED = '4000000';

async function catalogue(): Promise<string> {
  const category = await staff().POST('/admin/catalogue/categories', {
    body: { slug: 'materials', name: 'materials' } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const product = await staff().POST('/admin/catalogue/products', {
    body: {
      categoryId: category.data!.id,
      slug: 'grey-floor-tile',
      title: 'grey floor tile',
      hsn: '69072100',
      variants: [
        {
          attributes: {},
          sku: 'TILE-600-GRY',
          shippingWeightGrams: 25_000,
          shippingLengthMm: 620,
          shippingWidthMm: 620,
          shippingHeightMm: 80,
        },
      ],
    } as never,
  });
  expect(product.response.status, JSON.stringify(product.error)).toBe(201);
  return product.data!.product.variants[0]!.id;
}

/** Freight's GST, the seller (whose address is the pickup) and a tile to carry. */
async function setUp(): Promise<string> {
  const now = h.clock.now().toISOString();
  await staff().POST('/admin/pricing/tax-rates', {
    body: { code: FREIGHT_SAC.default, rateBps: 1800, effectiveFrom: now },
  });
  await f.sellerParty();
  return catalogue();
}

async function shipment(n: number, variantId: string) {
  const res = await staff().POST('/admin/logistics/shipments', {
    body: {
      referenceKind: 'materials_order',
      referenceId: order(n),
      sellerOrgId: SELLER,
      pickup: PICKUP,
      delivery: DELIVERY,
      items: [{ variantId, quantity: 1 }],
      declaredValuePaise: DECLARED,
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.id;
}

async function book(id: string) {
  const res = await staff().POST('/admin/logistics/shipments/{id}/book', {
    params: { path: { id } },
    body: {} as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}

const row = async (id: string) =>
  (await h.service.db.select().from(logisticsShipments).where(eq(logisticsShipments.id, id)))[0]!;

/** A webhook signed as a carrier with this secret would sign it, posted to `name`'s path. */
function hook(name: string, secret: string, events: TrackingEvent[]) {
  const { body, headers } = mockLogistics({ secret, clock: h.clock }).webhook(events);
  return app.inject({
    method: 'POST',
    url: `/v1/webhooks/logistics/${name}`,
    payload: body,
    headers,
  });
}

describe('a logistics switch: new work only, in-flight work pinned (§8)', () => {
  it('sends new shipments to the new instance; those made before finish on the old', async () => {
    const variant = await setUp();

    // Before the switch: the environment's carrier (no instance recorded).
    const before = await shipment(1, variant);
    expect(await row(before)).toMatchObject({ provider: 'mock', providerInstance: null });

    // The switch: drafted, tested, activated by a second person, built here with its secret.
    const made = await draft(acme());
    expect((await runTest(made.data!.id)).data?.ok).toBe(true);
    expect((await activate(made.data!.id)).response.status).toBe(200);
    await instances.sync();
    expect(instances.states()).toEqual([
      expect.objectContaining({ key: 'logistics:acme', ready: true, active: true }),
    ]);

    const after = await shipment(2, variant);
    expect(await row(after)).toMatchObject({
      provider: 'mock',
      providerInstance: 'logistics:acme',
    });

    // The one quoted before is booked with the carrier it was quoted with; the new one with acme.
    await book(before);
    await book(after);
    const old = await row(before);
    const fresh = await row(after);
    expect([...h.logistics.bookings.keys()]).toContain(old.providerRef);
    expect([...h.logistics.bookings.keys()]).not.toContain(fresh.providerRef);

    // Webhooks per instance: each path checks its own instance's secret.
    const update = (ref: string): TrackingEvent[] => [
      {
        eventId: `${ref}:info`,
        providerRef: ref,
        status: 'info',
        at: h.clock.now(),
        location: 'Bengaluru',
        note: null,
      },
    ];
    expect((await hook('acme', DEFAULT_SECRET, update(fresh.providerRef!))).statusCode).toBe(401);
    expect((await hook('mock', ACME_SECRET, update(old.providerRef!))).statusCode).toBe(401);
    expect((await hook('nope', ACME_SECRET, update(fresh.providerRef!))).statusCode).toBe(404);
    const viaAcme = await hook('acme', ACME_SECRET, update(fresh.providerRef!));
    expect(viaAcme.statusCode, viaAcme.body).toBe(200);
    // An update for the old shipment arriving at the new instance's path matches nothing.
    const crossed = await hook('acme', ACME_SECRET, update(old.providerRef!));
    expect(crossed.json()).toMatchObject({ applied: 0 });
    const events = await h.service.db
      .select({ shipmentId: logisticsTrackingEvents.shipmentId })
      .from(logisticsTrackingEvents);
    expect(events.map((e) => e.shipmentId)).not.toContain(before);

    // §8 "no secret in the database, logs or events": names only, everywhere.
    const stored = JSON.stringify([
      await h.service.db.select().from(configItems),
      await h.service.db.select().from(providerTests),
      await h.service.db.select().from(auditLog),
      (await h.service.db.execute(sql`select envelope from outbox_events`)).rows,
    ]);
    expect(stored).toContain(ACME_REF);
    expect(stored).not.toContain(ACME_SECRET);
  });

  it('fails closed while the active instance cannot be built, never to the old one', async () => {
    const variant = await setUp();
    const made = await draft(acme());
    expect((await runTest(made.data!.id)).data?.ok).toBe(true);
    expect((await activate(made.data!.id)).response.status).toBe(200);
    // Built from a port that has lost the secret (deleted after the test).
    const broken = createCoreProviders({
      customise: h.deps.customise,
      kind: PROVIDER_INSTANCE,
      adapters: PROVIDER_ADAPTERS,
      secrets: envSecrets({}),
      clock: h.clock,
      env: 'development',
      production: false,
    });
    await broken.sync();
    const brokenApp = await buildApp({
      ...h.deps,
      providers: { instances: broken, secrets, env: 'development', production: false },
    });
    try {
      const res = await brokenApp.inject({
        method: 'POST',
        url: '/v1/logistics/quote',
        payload: {
          deliveryPincode: '560038',
          items: [{ sellerOrgId: SELLER, variantId: variant, quantity: 1 }],
        },
      });
      expect(res.statusCode, res.body).toBe(503);
      expect(broken.states()).toEqual([
        expect.objectContaining({ key: 'logistics:acme', ready: false, problem: 'secret_missing' }),
      ]);
    } finally {
      broken.stop();
      await brokenApp.close();
    }
  });
});
