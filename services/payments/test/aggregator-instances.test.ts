// The payments aggregator's provider instances (docs/design/adaptability.md §8, D41, R3-33): the
// adapters' test connection, the readiness check (a second instance takes no intents until every
// active payee has an activated linked account there, then routes), money taken on an instance
// staying there for its refunds and payouts, webhooks per instance, reconciliation per instance,
// and the environment's provider unchanged with no instance in force.
import { randomUUID } from 'node:crypto';
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import {
  createAdapterRegistry,
  envSecrets,
  secretEnvName,
  testInstance,
  type DeployEnv,
} from '@platform/kernel/providers';
import { injectFetch } from '@platform/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app';
import {
  paymentIntents,
  payouts,
  providerEvents,
  reconciliationRuns,
  refunds,
  settlementLines,
  settlementReports,
  subMerchants,
} from '../src/db/schema';
import { SYSTEM } from '../src/holds/shared';
import { createPaymentsProviders, type RemoteItem } from '../src/provider-instances';
import { paymentAdapters } from '../src/providers/adapters';
import { MockProvider } from '../src/providers/mock';
import type { ProviderEvent } from '../src/providers/types';
import { createServices, type PaymentServices } from '../src/services';
import { eventTypes, kyc, VENDOR, VENDOR_9_5, WORKED } from './fixtures';
import { CUSTOMER, startHarness, type Harness } from './harness';

const ENV: DeployEnv = 'development';
const ref = (kind: string, name: string) => `${ENV}/providers/${kind}/${name}`;
const BETA_SECRET = 'beta-webhook-secret-000000';
/** An instance named as the environment's mock aggregator is, with a secret of its own. */
const TWIN_SECRET = 'twin-webhook-secret-000000';

/** Secrets as the environment variables named after them hold them (the local port). */
const secretsOf = (values: Record<string, Record<string, string>>) =>
  envSecrets(
    Object.fromEntries(
      Object.entries(values).map(([name, value]) => [secretEnvName(name), JSON.stringify(value)]),
    ),
  );

describe('the aggregator adapters’ test connection (§8)', () => {
  const clock = { now: () => new Date('2026-10-13T06:00:00.000Z') };
  const options = (production: boolean, values: Record<string, Record<string, string>>) => ({
    secrets: secretsOf(values),
    env: ENV,
    production,
    clock,
  });

  it('passes the mock with a webhook secret; refuses it in production or short', async () => {
    const registry = createAdapterRegistry(paymentAdapters());
    const spec = {
      kind: 'payments',
      adapter: 'mock',
      name: 'beta',
      config: {},
      secretRef: ref('payments', 'beta'),
    };
    const good = { [ref('payments', 'beta')]: { WEBHOOK_SECRET: BETA_SECRET } };
    await expect(testInstance(registry, spec, options(false, good))).resolves.toEqual({ ok: true });
    await expect(testInstance(registry, spec, options(true, good))).resolves.toEqual({
      ok: false,
      reason: 'not_for_production',
    });
    const short = { [ref('payments', 'beta')]: { WEBHOOK_SECRET: 'short' } };
    await expect(testInstance(registry, spec, options(false, short))).resolves.toEqual({
      ok: false,
      reason: 'secret_missing',
    });
    const bank = { ...spec, kind: 'escrow_bank', secretRef: ref('escrow_bank', 'beta') };
    const bankSecret = { [ref('escrow_bank', 'beta')]: { WEBHOOK_SECRET: BETA_SECRET } };
    await expect(testInstance(registry, bank, options(false, bankSecret))).resolves.toEqual({
      ok: true,
    });
  });

  it('reads Razorpay’s payment methods and names why it failed, nothing it said', async () => {
    const answers: (number | 'down')[] = [];
    const seen: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      seen.push(new URL(String(input)).pathname);
      const answer = answers.shift();
      if (answer === 'down' || answer === undefined) throw new TypeError('fetch failed');
      const body = answer === 200 ? { card: true, upi: true } : { error: { code: 'BAD_KEY' } };
      return new Response(JSON.stringify(body), { status: answer });
    }) as typeof fetch;
    const registry = createAdapterRegistry(paymentAdapters({ fetch: fetchImpl }));
    const spec = {
      kind: 'payments',
      adapter: 'razorpay',
      name: 'rzp-two',
      config: {},
      secretRef: ref('payments', 'rzp-two'),
    };
    const values = {
      [ref('payments', 'rzp-two')]: {
        RAZORPAY_KEY_ID: 'rzp_test_two',
        RAZORPAY_KEY_SECRET: 'not-a-real-secret',
        WEBHOOK_SECRET: BETA_SECRET,
      },
    };
    for (const [answer, outcome] of [
      [200, { ok: true }],
      [401, { ok: false, reason: 'credentials_refused' }],
      [400, { ok: false, reason: 'unexpected_answer' }],
      [503, { ok: false, reason: 'unreachable' }],
      ['down', { ok: false, reason: 'unreachable' }],
    ] as const) {
      answers.push(answer);
      const result = await testInstance(registry, spec, options(true, values));
      expect(result, String(answer)).toEqual(outcome);
      expect(JSON.stringify(result)).not.toMatch(/BAD_KEY|not-a-real-secret/);
    }
    expect(new Set(seen)).toEqual(new Set(['/v1/methods']));
  });

  it('sends Razorpay’s key to Razorpay’s hosts only, never a host a draft names', async () => {
    const hosts: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      hosts.push(new URL(String(input)).host);
      return new Response(JSON.stringify({ card: true, upi: true }), { status: 200 });
    }) as typeof fetch;
    const registry = createAdapterRegistry(paymentAdapters({ fetch: fetchImpl }));
    const values = {
      [ref('payments', 'rzp-two')]: {
        RAZORPAY_KEY_ID: 'rzp_test_two',
        RAZORPAY_KEY_SECRET: 'not-a-real-secret',
        WEBHOOK_SECRET: BETA_SECRET,
      },
    };
    const spec = (baseUrl: string) => ({
      kind: 'payments',
      adapter: 'razorpay',
      name: 'rzp-two',
      config: { baseUrl },
      secretRef: ref('payments', 'rzp-two'),
    });
    for (const elsewhere of [
      'https://collector.example.com',
      'https://razorpay.com.example.com',
      'http://api.razorpay.com',
      'https://api.razorpay.com:8443',
      'https://user@api.razorpay.com',
      'https://api.razorpay.com/proxy',
    ]) {
      const result = await testInstance(registry, spec(elsewhere), options(true, values));
      expect(result, elsewhere).toEqual({ ok: false, reason: 'config_invalid' });
    }
    expect(hosts).toEqual([]);
    const live = spec('https://api.razorpay.com/');
    expect(await testInstance(registry, live, options(true, values))).toEqual({ ok: true });
    expect(hosts).toEqual(['api.razorpay.com']);
  });
});

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const item = (name: string, active: boolean, itemId = `cfi_${name}1`): RemoteItem => ({
  kind: 'provider_instance',
  key: `payments:${name}`,
  itemId,
  revision: 1,
  body: {
    kind: 'payments',
    adapter: 'mock',
    config: {},
    secretRef: ref('payments', name),
    active,
  },
});

/** Payments over core-api's items in force, as server.ts builds it, with its own app. */
async function withInstances() {
  let inForce: RemoteItem[] = [];
  const providers = createPaymentsProviders({
    read: async () => inForce,
    secrets: secretsOf({
      [ref('payments', 'beta')]: { WEBHOOK_SECRET: BETA_SECRET },
      [ref('payments', 'mock')]: { WEBHOOK_SECRET: TWIN_SECRET },
    }),
    clock: h.clock,
    env: ENV,
    production: false,
  });
  await providers.sync();
  const deps = {
    ...h.deps,
    providers: { instances: providers, secrets: secretsOf({}), env: ENV, production: false },
  };
  const services: PaymentServices = createServices(deps);
  const app = await buildApp(deps, services);
  const client = (token: string) =>
    createPaymentsClient({
      baseUrl: 'http://payments.test',
      fetch: injectFetch(app),
      getToken: () => token,
    });
  /** A signed webhook to `/v1/webhooks/<name>` from that provider. */
  const webhook = async (from: MockProvider, name: string, event: ProviderEvent) => {
    const signed = from.webhook(event, { at: h.clock.now(), eventId: randomUUID() });
    const res = await app.inject({
      method: 'POST',
      url: `/v1/webhooks/${name}`,
      headers: signed.headers,
      payload: signed.body,
    });
    return { status: res.statusCode, outcome: (res.json() as { outcome?: string }).outcome };
  };
  const onboard = (partyRef: string) =>
    client('svc-vendor-network').POST('/v1/sub-merchants', {
      body: kyc(partyRef, 'registered'),
    });
  const openIntent = async (amountPaise = 11_800_000n) => {
    const res = await client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'order',
        purposeRef: `ord_${randomUUID()}`,
        amountPaise: amountPaise.toString(),
      },
    });
    if (!res.data) throw new Error(`intent failed: ${JSON.stringify(res.error)}`);
    const [row] = await h.service.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, res.data.intent.id));
    return { ...res.data, row: row! };
  };
  return {
    providers,
    services,
    app,
    client,
    webhook,
    onboard,
    openIntent,
    /** Puts these instances in force, as core-api's register would, before any check. */
    async syncOnly(items: RemoteItem[]) {
      inForce = items;
      await providers.sync();
    },
    /** Puts these instances in force, as core-api's register would, and checks readiness. */
    async inForceNow(items: RemoteItem[]) {
      inForce = items;
      await providers.sync();
      return services.readiness.check();
    },
    beta: () => services.aggregators.of('payments:beta') as MockProvider,
  };
}

type Setup = Awaited<ReturnType<typeof withInstances>>;

/** VENDOR onboarded and activated at the environment's aggregator only. */
async function activeHere(s: Setup, partyRef = VENDOR) {
  expect((await s.onboard(partyRef)).response.status).toBe(201);
  const account = h.provider.accounts.get(partyRef)!.providerAccountRef;
  const sent = await s.webhook(h.provider, 'mock', {
    type: 'submerchant.updated',
    providerAccountRef: account,
    status: 'activated',
  });
  expect(sent.outcome).toBe('processed');
}

/** Beta in force and active, VENDOR's account there opened and activated: beta is ready. */
async function readyBeta(s: Setup) {
  await activeHere(s);
  await s.inForceNow([item('beta', true)]);
  // The onboarding again (its details are at hand only then) opens VENDOR's account at beta.
  expect((await s.onboard(VENDOR)).response.status).toBe(201);
  const account = s.beta().accounts.get(VENDOR)!.providerAccountRef;
  await s.webhook(s.beta(), 'beta', {
    type: 'submerchant.updated',
    providerAccountRef: account,
    status: 'activated',
  });
  const [checked] = await s.services.readiness.check();
  expect(checked).toMatchObject({ providerInstance: 'payments:beta', missing: 0 });
  expect(checked?.readyAt).not.toBeNull();
}

describe('a second aggregator instance and the readiness check (§8, D41)', () => {
  it('takes no intents until every active payee is ready there, then routes', async () => {
    const s = await withInstances();
    await activeHere(s);
    const [before] = await s.inForceNow([item('beta', true)]);
    expect(before).toMatchObject({ payees: 1, missing: 1, readyAt: null });

    // Not ready: the environment's aggregator keeps new intents.
    const first = await s.openIntent();
    expect(first.row.providerInstance).toBeNull();
    expect(h.provider.orders.has(first.intent.providerOrderRef)).toBe(true);
    expect(s.beta().orders.size).toBe(0);

    // VENDOR's details come through again: its account at beta opens, still to be activated.
    expect((await s.onboard(VENDOR)).response.status).toBe(201);
    const accounts = await h.service.db
      .select()
      .from(subMerchants)
      .where(eq(subMerchants.partyRef, VENDOR));
    // sort() compares the rows as strings: the environment's null instance prints empty, so first.
    expect(accounts.map((a) => [a.providerInstance, a.status]).sort()).toEqual([
      [null, 'activated'],
      ['payments:beta', 'created'],
    ]);
    expect((await s.services.readiness.check())[0]).toMatchObject({ missing: 1, readyAt: null });
    expect((await s.openIntent()).row.providerInstance).toBeNull();

    // Activated at beta: every active payee is ready, and beta takes the next intent.
    const account = s.beta().accounts.get(VENDOR)!.providerAccountRef;
    await s.webhook(s.beta(), 'beta', {
      type: 'submerchant.updated',
      providerAccountRef: account,
      status: 'activated',
    });
    const [ready] = await s.services.readiness.check();
    expect(ready).toMatchObject({ missing: 0, payees: 1 });
    expect(ready?.readyAt).toEqual(h.clock.now());
    const second = await s.openIntent();
    expect(second.row).toMatchObject({ provider: 'mock', providerInstance: 'payments:beta' });
    expect(s.beta().orders.has(second.intent.providerOrderRef)).toBe(true);
    // Vendor Network hears of the environment's account only.
    expect(
      (await eventTypes(h)).filter((t) => t === 'payments.submerchant.activated.v1'),
    ).toHaveLength(1);

    // A payee onboarded later (its account at beta opened, not yet activated) takes nothing back.
    await activeHere(s, VENDOR_9_5);
    const [later] = await s.services.readiness.check();
    expect(later).toMatchObject({ payees: 2, missing: 1 });
    expect(later?.readyAt).toEqual(ready?.readyAt);
    expect((await s.openIntent()).row.providerInstance).toBe('payments:beta');

    // The same key made again (retired, then re-created) takes nothing on the old item's
    // readiness, even before the next check, and is checked afresh.
    await s.syncOnly([item('beta', true, 'cfi_beta2')]);
    expect((await s.openIntent()).row.providerInstance).toBeNull();
    const [again] = await s.inForceNow([item('beta', true, 'cfi_beta2')]);
    expect(again).toMatchObject({ itemId: 'cfi_beta2', missing: 1, readyAt: null });
    expect((await s.openIntent()).row.providerInstance).toBeNull();
  });

  it('keeps money taken on an instance there for its refund, release and webhooks', async () => {
    const s = await withInstances();
    // Taken before the switch: the environment's aggregator.
    await activeHere(s);
    const old = await s.openIntent();
    const capturedOld = await s.webhook(h.provider, 'mock', {
      type: 'payment.captured',
      providerOrderRef: old.intent.providerOrderRef,
      providerPaymentRef: 'pay_env_1',
      amountPaise: '11800000',
      method: 'upi',
    });
    expect(capturedOld.outcome).toBe('processed');

    await s.inForceNow([item('beta', true)]);
    expect((await s.onboard(VENDOR)).response.status).toBe(201);
    await s.webhook(s.beta(), 'beta', {
      type: 'submerchant.updated',
      providerAccountRef: s.beta().accounts.get(VENDOR)!.providerAccountRef,
      status: 'activated',
    });
    await s.services.readiness.check();
    const beta = s.beta();
    const fresh = await s.openIntent();
    expect(fresh.row.providerInstance).toBe('payments:beta');

    // The environment's path does not speak for beta's order: stored, not acted on.
    const crossed = await s.webhook(h.provider, 'mock', {
      type: 'payment.captured',
      providerOrderRef: fresh.intent.providerOrderRef,
      providerPaymentRef: 'pay_cross_1',
      amountPaise: '11800000',
      method: 'upi',
    });
    expect(crossed.outcome).toBe('processed');
    const [still] = await h.service.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, fresh.intent.id));
    expect(still?.status).toBe('created');
    // A wrong secret on beta's path is refused.
    const forged = h.provider.webhook(
      {
        type: 'payment.captured',
        providerOrderRef: fresh.intent.providerOrderRef,
        providerPaymentRef: 'pay_forged_1',
        amountPaise: '11800000',
      },
      { at: h.clock.now() },
    );
    const refused = await s.app.inject({
      method: 'POST',
      url: '/v1/webhooks/beta',
      headers: forged.headers,
      payload: forged.body,
    });
    expect(refused.statusCode).toBe(401);
    // Beta's own capture funds it.
    const captured = await s.webhook(beta, 'beta', {
      type: 'payment.captured',
      providerOrderRef: fresh.intent.providerOrderRef,
      providerPaymentRef: 'pay_beta_1',
      amountPaise: '11800000',
      method: 'upi',
    });
    expect(captured.outcome).toBe('processed');

    // Refunds go where the money was taken: the old hold's to the environment's, the new one's
    // to beta, after the switch alike.
    const here = vi.spyOn(h.provider, 'createRefund');
    const there = vi.spyOn(beta, 'createRefund');
    for (const holdId of [old.hold.id, fresh.hold.id]) {
      const res = await s.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
        params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
        body: { amountPaise: '100000', reason: 'Order changed' },
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    }
    expect(
      here.mock.calls.map((c) => (c[0] as { providerPaymentRef?: string }).providerPaymentRef),
    ).toEqual(['pay_env_1']);
    expect(
      there.mock.calls.map((c) => (c[0] as { providerPaymentRef?: string }).providerPaymentRef),
    ).toEqual(['pay_beta_1']);
    const done = await h.service.db.select().from(refunds);
    expect(done.every((r) => r.status === 'instructed')).toBe(true);

    // The release of another hold taken at beta pays VENDOR's account at beta, through beta.
    const toRelease = await s.openIntent();
    expect(toRelease.row.providerInstance).toBe('payments:beta');
    await s.webhook(beta, 'beta', {
      type: 'payment.captured',
      providerOrderRef: toRelease.intent.providerOrderRef,
      providerPaymentRef: 'pay_beta_2',
      amountPaise: '11800000',
      method: 'upi',
    });
    const released = await s.client('svc-projects').POST('/v1/holds/{holdId}/release', {
      params: { path: { holdId: toRelease.hold.id } },
      body: WORKED,
    });
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    const [payout] = await h.service.db
      .select()
      .from(payouts)
      .where(eq(payouts.holdId, toRelease.hold.id));
    expect(payout).toMatchObject({ provider: 'mock', status: 'instructed' });
    const transfer = [...beta.transfers.values()].find((t) => t.payoutId === payout?.id);
    expect(transfer?.linkedAccountRef).toBe(beta.accounts.get(VENDOR)!.providerAccountRef);
    expect([...h.provider.transfers.values()].some((t) => t.payoutId === payout?.id)).toBe(false);

    // Beta retired: its money waits as for an outage, never on the environment's aggregator.
    await s.inForceNow([]);
    here.mockClear();
    const late = await s.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: fresh.hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '100000', reason: 'Order changed again' },
    });
    expect(late.response.status).toBe(201);
    expect(here).not.toHaveBeenCalled();
    const waiting = await h.service.db
      .select()
      .from(refunds)
      .where(and(eq(refunds.holdId, fresh.hold.id), eq(refunds.status, 'requested')));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.lastError).toMatch(/unavailable/i);
  });

  it('checks a refund or transfer event against the record its handler acts on', async () => {
    const s = await withInstances();
    await activeHere(s);
    const old = await s.openIntent();
    await s.webhook(h.provider, 'mock', {
      type: 'payment.captured',
      providerOrderRef: old.intent.providerOrderRef,
      providerPaymentRef: 'pay_env_x1',
      amountPaise: '11800000',
      method: 'upi',
    });
    await s.inForceNow([item('beta', true)]);
    expect((await s.onboard(VENDOR)).response.status).toBe(201);
    await s.webhook(s.beta(), 'beta', {
      type: 'submerchant.updated',
      providerAccountRef: s.beta().accounts.get(VENDOR)!.providerAccountRef,
      status: 'activated',
    });
    await s.services.readiness.check();
    const fresh = await s.openIntent();
    expect(fresh.row.providerInstance).toBe('payments:beta');
    await s.webhook(s.beta(), 'beta', {
      type: 'payment.captured',
      providerOrderRef: fresh.intent.providerOrderRef,
      providerPaymentRef: 'pay_beta_x1',
      amountPaise: '11800000',
      method: 'upi',
    });
    for (const holdId of [old.hold.id, fresh.hold.id]) {
      const res = await s.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
        params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
        body: { amountPaise: '100000', reason: 'Order changed' },
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    }
    const [envRefund] = await h.service.db
      .select()
      .from(refunds)
      .where(eq(refunds.holdId, old.hold.id));
    const [betaRefund] = await h.service.db
      .select()
      .from(refunds)
      .where(eq(refunds.holdId, fresh.hold.id));
    expect(envRefund?.providerRefundRef && betaRefund?.providerRefundRef).toBeTruthy();

    // Beta names its own refund's ref but the environment's refund's id, which the handler acts
    // on: refused, whichever of the two the database would list first.
    const crossed = await s.webhook(s.beta(), 'beta', {
      type: 'refund.processed',
      refundId: envRefund!.id,
      providerRefundRef: betaRefund!.providerRefundRef!,
    });
    expect(crossed.outcome).toBe('processed');
    const [after] = await h.service.db.select().from(refunds).where(eq(refunds.id, envRefund!.id));
    expect(after?.status).toBe('instructed');
  });
});

describe('an instance named as the environment’s aggregator is (§8, R3-33 review)', () => {
  it('leaves the environment’s webhooks its own; each verifies with its own secret', async () => {
    const s = await withInstances();
    await activeHere(s);
    const opened = await s.openIntent();
    // `payments:mock` in force beside PAYMENTS_PROVIDER=mock, taking no new work.
    await s.inForceNow([item('mock', false)]);
    const twin = s.services.aggregators.of('payments:mock') as MockProvider;
    expect(twin).not.toBe(h.provider);

    // The environment's capture still arrives at `/v1/webhooks/mock` and funds its intent.
    const sent = await s.webhook(h.provider, 'mock', {
      type: 'payment.captured',
      providerOrderRef: opened.intent.providerOrderRef,
      providerPaymentRef: 'pay_env_twin_1',
      amountPaise: '11800000',
      method: 'upi',
    });
    expect(sent).toMatchObject({ status: 200, outcome: 'processed' });
    const [captured] = await h.service.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, opened.intent.id));
    expect(captured?.providerPaymentRef).toBe('pay_env_twin_1');

    // The instance's own webhook at the same path is stored as the instance's, and its claim on
    // the environment's intent is not acted on.
    const fromTwin = await s.webhook(twin, 'mock', {
      type: 'payment.failed',
      providerOrderRef: opened.intent.providerOrderRef,
      providerPaymentRef: 'pay_twin_1',
      failureCode: 'declined',
    });
    expect(fromTwin.status).toBe(200);
    const stored = await h.service.db.select().from(providerEvents);
    expect(stored.map((e) => e.provider).sort()).toEqual(['mock', 'mock', 'payments:mock']);
    const [still] = await h.service.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, opened.intent.id));
    expect(still?.status).toBe(captured?.status);

    // Neither secret: refused.
    const stranger = new MockProvider('stranger-webhook-secret-00');
    const refused = await s.webhook(stranger, 'mock', {
      type: 'payment.captured',
      providerOrderRef: opened.intent.providerOrderRef,
      providerPaymentRef: 'pay_stranger_1',
      amountPaise: '11800000',
    });
    expect(refused.status).toBe(401);
  });
});

describe('reconciliation per aggregator instance (§8)', () => {
  it('imports each instance’s own report and checks the escrow balance together', async () => {
    const s = await withInstances();
    await readyBeta(s);
    const capture = async (
      from: MockProvider,
      name: string,
      intent: Awaited<ReturnType<Setup['openIntent']>>,
      payment: string,
    ) =>
      s.webhook(from, name, {
        type: 'payment.captured',
        providerOrderRef: intent.intent.providerOrderRef,
        providerPaymentRef: payment,
        amountPaise: intent.row.amountPaise.toString(),
        method: 'upi',
      });
    const onBeta = await s.openIntent(500_000n);
    expect(onBeta.row.providerInstance).toBe('payments:beta');
    expect((await capture(s.beta(), 'beta', onBeta, 'pay_beta_r1')).outcome).toBe('processed');
    // Beta stops taking new work; the environment's aggregator takes it again.
    await s.inForceNow([item('beta', false)]);
    const here = await s.openIntent(300_000n);
    expect(here.row.providerInstance).toBeNull();
    expect((await capture(h.provider, 'mock', here, 'pay_env_r1')).outcome).toBe('processed');

    const day = '2026-10-13';
    const line = (providerRef: string, amountPaise: bigint) => ({
      type: 'payment' as const,
      providerRef,
      amountPaise,
      feePaise: 0n,
      taxPaise: 0n,
      occurredAt: new Date('2026-10-13T07:00:00.000Z'),
    });
    h.provider.reports.set(day, [line('pay_env_r1', 300_000n)]);
    s.beta().reports.set(day, [line('pay_beta_r1', 500_000n)]);
    h.provider.escrowBalancePaise = 300_000n;
    s.beta().escrowBalancePaise = 500_000n;
    // 08:30 IST the next day: yesterday's reports are out.
    h.clock.set(new Date('2026-10-14T03:00:00.000Z'));
    const fetched = vi.spyOn(s.beta(), 'fetchSettlementReport');
    await s.services.reconciliation.dailyIfDue();
    expect(fetched).toHaveBeenCalledWith(day);

    const reports = await h.service.db.select().from(settlementReports);
    expect(reports.map((r) => [r.provider, r.providerInstance, r.reportDate]).sort()).toEqual([
      ['mock', null, day],
      ['mock', 'payments:beta', day],
    ]);
    const lines = await h.service.db.select().from(settlementLines);
    expect(lines.map((l) => [l.providerRef, l.matchedRecordType]).sort()).toEqual([
      ['pay_beta_r1', 'capture'],
      ['pay_env_r1', 'capture'],
    ]);
    const [run] = await h.service.db
      .select()
      .from(reconciliationRuns)
      .where(eq(reconciliationRuns.runDate, day));
    expect(run?.paEscrowBalancePaise).toBe(800_000n);
    expect(run?.ledgerFundsAtPaPaise).toBe(800_000n);
    // Each report once: the next pass imports nothing again.
    fetched.mockClear();
    await s.services.reconciliation.dailyIfDue();
    expect(fetched).not.toHaveBeenCalled();
    // Finance re-imports one instance's day by its key.
    await s.services.reconciliation.importReport(day, SYSTEM, 'payments:beta');
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});

describe('no aggregator instance in force: unchanged (C10)', () => {
  it('routes, pins nothing and reconciles as before', async () => {
    const s = await withInstances();
    expect(await s.services.readiness.check()).toEqual([]);
    await activeHere(s);
    const opened = await s.openIntent();
    expect(opened.row).toMatchObject({ provider: 'mock', providerInstance: null });
    const accounts = await h.service.db.select().from(subMerchants);
    expect(accounts.map((a) => a.providerInstance)).toEqual([null]);
    // The environment's webhooks keep their path and secret; no other name is known.
    const sent = await s.webhook(h.provider, 'mock', {
      type: 'payment.captured',
      providerOrderRef: opened.intent.providerOrderRef,
      providerPaymentRef: 'pay_env_1',
      amountPaise: '11800000',
      method: 'upi',
    });
    expect(sent.outcome).toBe('processed');
    const unknown = await s.webhook(h.provider, 'beta', {
      type: 'payment.captured',
      providerOrderRef: opened.intent.providerOrderRef,
      providerPaymentRef: 'pay_env_2',
      amountPaise: '11800000',
    });
    expect(unknown.status).toBe(404);
    expect(s.services.aggregators.inForce().map((p) => p.instance)).toEqual([null]);
  });
});
