// E-invoicing's provider instances (docs/design/adaptability.md §8, R3-32): the adapters' test
// connection (the GSP's against a fake NIC API), the internal route core-api's console asks (ok or
// a reason only, Payments' kinds only), and the switch: a document keeps the instance it was first
// sent through for its cancellation, while new documents go to the instance activated since.
import {
  createAdapterRegistry,
  envSecrets,
  secretEnvName,
  testInstance,
  type DeployEnv,
} from '@platform/kernel/providers';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { einvoiceRequests, invoices } from '../src/db/schema';
import { einvoiceAdapters, GSP_HOST_KEY } from '../src/einvoice/adapters';
import { GSP_SECRET_NAMES } from '../src/einvoice/gsp';
import type { MockEInvoiceProvider } from '../src/einvoice/mock';
import { createEInvoiceService } from '../src/einvoice/service';
import type { EInvoiceProvider } from '../src/einvoice/types';
import { SYSTEM } from '../src/holds/shared';
import { createPaymentsProviders, instanceItems, type RemoteItem } from '../src/provider-instances';
import { createSettingsReader } from '../src/settings';
import { activePayee, fundedHold, releaseHold, VENDOR_9_5, WORKED } from './fixtures';
import { startHarness, type Harness } from './harness';

const GSTIN = '29AAAAA0000A1Z5';
const ENV: DeployEnv = 'development';
const ref = (name: string) => `${ENV}/providers/einvoice/${name}`;
const MOCK_KEY = 'mock-irp-signing-key-000';

/** Secrets as the environment variables named after them hold them (the local port). */
const secretsOf = (values: Record<string, Record<string, string>>) =>
  envSecrets(
    Object.fromEntries(
      Object.entries(values).map(([name, value]) => [secretEnvName(name), JSON.stringify(value)]),
    ),
  );

const GSP_SECRETS = {
  [GSP_SECRET_NAMES.clientId]: 'gsp-client',
  [GSP_SECRET_NAMES.clientSecret]: 'gsp-secret',
  [GSP_SECRET_NAMES.users]: JSON.stringify({ [GSTIN]: { username: 'irp-user', password: 'pw' } }),
  // The host these credentials are for: the console's baseUrl must name it.
  [GSP_HOST_KEY]: 'gsp.test',
};

const AUTH = { Status: 1, Data: { AuthToken: 'tok-1', TokenExpiry: '2026-10-13 17:30:00' } };

/** A NIC-shaped GSP answering auth from a queue: an envelope, an HTTP status, or no answer. */
function fakeGsp(answers: (unknown | number | 'down')[]) {
  const seen: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    seen.push(new URL(String(input)).pathname);
    const answer = answers.shift();
    if (answer === 'down' || answer === undefined) throw new TypeError('fetch failed');
    if (typeof answer === 'number') {
      return new Response('{"secret":"gsp-secret"}', { status: answer });
    }
    return new Response(JSON.stringify(answer), { status: 200 });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

describe('the adapters’ test connection (§8)', () => {
  const clock = { now: () => new Date('2026-10-13T06:00:00.000Z') };
  const gspSpec = {
    kind: 'einvoice',
    adapter: 'gsp',
    name: 'nic',
    config: { baseUrl: 'https://gsp.test/' },
    secretRef: ref('nic'),
  };
  const run = (
    answers: (unknown | number | 'down')[],
    secrets: Record<string, string> = GSP_SECRETS,
  ) => {
    const gsp = fakeGsp(answers);
    return {
      gsp,
      result: testInstance(
        createAdapterRegistry(einvoiceAdapters({ fetch: gsp.fetchImpl })),
        gspSpec,
        { secrets: secretsOf({ [ref('nic')]: secrets }), env: ENV, production: true, clock },
      ),
    };
  };

  it('passes the GSP with a fresh token for one registration, sending nothing else', async () => {
    const { gsp, result } = run([AUTH]);
    await expect(result).resolves.toEqual({ ok: true });
    expect(gsp.seen).toEqual(['/eivital/v1.04/auth']);
  });

  it('names why the GSP failed, and nothing it said', async () => {
    const refusal = {
      Status: 0,
      ErrorDetails: [{ ErrorCode: '1002', ErrorMessage: 'Invalid user irp-user' }],
    };
    for (const [answers, reason] of [
      [[refusal], 'credentials_refused'],
      [[401], 'credentials_refused'],
      [[503], 'unreachable'],
      [['down'], 'unreachable'],
      [[{ unexpected: true }], 'unexpected_answer'],
    ] as const) {
      const outcome = await run([...answers]).result;
      expect(outcome, JSON.stringify(answers)).toEqual({ ok: false, reason });
      expect(JSON.stringify(outcome)).not.toMatch(/irp-user|gsp-secret|1002/);
    }
    // No IRP user for any registration: the secret lacks what the adapter needs.
    const noUsers = { ...GSP_SECRETS, [GSP_SECRET_NAMES.users]: '{}' };
    await expect(run([], noUsers).result).resolves.toEqual({
      ok: false,
      reason: 'secret_missing',
    });
  });

  it('sends credentials only to the host their secret names, never a local one', async () => {
    // A draft pointing an instance's own secret at another host: refused before any call.
    const elsewhere = { ...GSP_SECRETS, [GSP_HOST_KEY]: 'gsp.example.in' };
    const { gsp, result } = run([AUTH], elsewhere);
    await expect(result).resolves.toEqual({ ok: false, reason: 'config_invalid' });
    expect(gsp.seen).toEqual([]);
    const unbound = Object.fromEntries(
      Object.entries(GSP_SECRETS).filter(([key]) => key !== GSP_HOST_KEY),
    );
    await expect(run([AUTH], unbound).result).resolves.toEqual({
      ok: false,
      reason: 'secret_missing',
    });
    // W1: https to a public host only.
    const local = fakeGsp([AUTH]);
    const registry = createAdapterRegistry(einvoiceAdapters({ fetch: local.fetchImpl }));
    for (const baseUrl of [
      'http://gsp.test/',
      'https://169.254.169.254/',
      'https://localhost/',
      'https://gsp.internal/',
    ]) {
      const outcome = await testInstance(
        registry,
        { ...gspSpec, config: { baseUrl } },
        { secrets: secretsOf({ [ref('nic')]: GSP_SECRETS }), env: ENV, production: true, clock },
      );
      expect(outcome, baseUrl).toEqual({ ok: false, reason: 'config_invalid' });
    }
    expect(local.seen).toEqual([]);
  });

  it('refuses the mock in production and a short signing key', async () => {
    const registry = createAdapterRegistry(einvoiceAdapters());
    const spec = { kind: 'einvoice', adapter: 'mock', name: 'local', secretRef: ref('local') };
    const options = (key: string, production: boolean) => ({
      secrets: secretsOf({ [ref('local')]: { EINVOICE_MOCK_SIGNING_KEY: key } }),
      env: ENV,
      production,
      clock,
    });
    const tested = (key: string, production: boolean) =>
      testInstance(registry, { ...spec, config: {} }, options(key, production));
    await expect(tested(MOCK_KEY, false)).resolves.toEqual({ ok: true });
    await expect(tested(MOCK_KEY, true)).resolves.toEqual({
      ok: false,
      reason: 'not_for_production',
    });
    await expect(tested('short', false)).resolves.toEqual({ ok: false, reason: 'secret_missing' });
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
  await h.service.db.execute(sql`truncate ad_recoveries, ad_invoices`);
  // {Brand}'s Karnataka registration e-invoices from 1 October 2026 (as einvoice.test.ts).
  h.settings.rows.push(
    {
      key: 'brand.legal.address',
      value: '12 MG Road, Bengaluru 560001, Karnataka',
      from: new Date(0),
    },
    {
      key: 'tax.einvoice.applicable_from',
      value: '2026-10-01',
      from: new Date(0),
      scope: 'state:29',
    },
  );
});

describe('the internal test route (§8)', () => {
  const secrets = secretsOf({
    [ref('local')]: { EINVOICE_MOCK_SIGNING_KEY: MOCK_KEY },
    [ref('short')]: { EINVOICE_MOCK_SIGNING_KEY: 'hunter2' },
  });
  type App = Awaited<ReturnType<typeof buildApp>>;
  const ask = async (app: App, body: object, token = 'svc-core-api') => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/providers/test',
      headers: { authorization: `Bearer ${token}` },
      payload: body,
    });
    return { status: res.statusCode, text: res.body, json: res.json() as Record<string, unknown> };
  };

  it('answers ok or a reason, nothing else, for Payments’ kinds only', async () => {
    const app = await buildApp(
      { ...h.deps, providers: { secrets, env: ENV, production: false } },
      h.services,
    );
    try {
      const mock = { kind: 'einvoice', adapter: 'mock', config: {} };
      const ok = await ask(app, { ...mock, name: 'local', secretRef: ref('local') });
      expect(ok).toMatchObject({ status: 200, json: { ok: true, reason: null } });
      expect(Object.keys(ok.json).sort()).toEqual(['ok', 'reason']);

      const short = await ask(app, { ...mock, name: 'short', secretRef: ref('short') });
      expect(short.json).toEqual({ ok: false, reason: 'secret_missing' });
      expect(short.text).not.toContain('hunter2');

      const missing = await ask(app, { ...mock, name: 'gone', secretRef: ref('gone') });
      expect(missing.json).toEqual({ ok: false, reason: 'secret_missing' });

      const elsewhere = await ask(app, {
        kind: 'logistics',
        adapter: 'mock',
        name: 'local',
        config: {},
      });
      expect(elsewhere.status).toBe(422);
      expect((elsewhere.json as { error: { code: string } }).error.code).toBe(
        'PROVIDER_KIND_NOT_HERE',
      );

      // No name, no secret: another instance's credentials are never reached.
      const nameless = await ask(app, { ...mock, secretRef: ref('local') });
      expect(nameless.status).toBe(400);

      const local = { ...mock, name: 'local', secretRef: ref('local') };
      const staff = await ask(app, local, 'finance-1');
      expect(staff.status).toBe(403);
    } finally {
      await app.close();
    }
  });
});

describe('a switch of e-invoicing instances (§8: new work only, in-flight work pinned)', () => {
  const SUPPLIER = {
    supplierGstin: '29ABCDE1234F1Z5',
    supplierName: 'Sharma Interiors',
    supplierAddress: '4 Residency Road, Bengaluru 560025, Karnataka',
  };
  /** A registered vendor's release: its commission invoice waits for its IRN. */
  async function commissionOf(payeeRef?: string): Promise<string> {
    await activePayee(h, payeeRef);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      ...WORKED,
      ...SUPPLIER,
      ...(payeeRef ? { payeeRef } : {}),
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const [row] = await h.service.db
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.holdId, hold.id), eq(invoices.kind, 'commission')));
    return row!.id;
  }
  const item = (name: string, active: boolean, itemId: string): RemoteItem => ({
    kind: 'provider_instance',
    key: `einvoice:${name}`,
    itemId,
    revision: 1,
    body: { kind: 'einvoice', adapter: 'mock', config: {}, secretRef: ref(name), active },
  });

  it('cancels through the instance that registered; new documents go to the new one', async () => {
    let inForce: RemoteItem[] = [item('alpha', true, 'cfi_alpha1')];
    const providers = createPaymentsProviders({
      read: async () => inForce,
      secrets: secretsOf({
        [ref('alpha')]: { EINVOICE_MOCK_SIGNING_KEY: 'alpha-signing-key-0000' },
        [ref('beta')]: { EINVOICE_MOCK_SIGNING_KEY: 'beta-signing-key-00000' },
      }),
      clock: h.clock,
      env: ENV,
      production: false,
    });
    await providers.sync();
    const set = providers.set<EInvoiceProvider>('einvoice', h.einvoice, (p) => p.name);
    const service = createEInvoiceService({
      db: h.service.db,
      clock: h.clock,
      provider: h.einvoice,
      providers: set,
      settings: createSettingsReader({ source: h.settings.source, clock: h.clock }),
    });
    const alpha = set.of('einvoice:alpha') as MockEInvoiceProvider;

    const first = await commissionOf();
    expect(await service.attempt(first)).toBe('registered');
    const [pinned] = await h.service.db
      .select()
      .from(einvoiceRequests)
      .where(eq(einvoiceRequests.invoiceId, first));
    expect(pinned).toMatchObject({ provider: 'mock', providerInstance: 'einvoice:alpha' });
    expect(alpha.payloads).toHaveLength(1);
    // The environment's adapter took nothing while an instance takes new work.
    expect(h.einvoice.payloads).toEqual([]);

    // The switch: beta takes new work; alpha stays in force for what it registered.
    inForce = [item('alpha', false, 'cfi_alpha2'), item('beta', true, 'cfi_beta1')];
    await providers.sync();
    const beta = set.of('einvoice:beta') as MockEInvoiceProvider;
    const second = await commissionOf(VENDOR_9_5);
    expect(await service.attempt(second)).toBe('registered');
    expect(beta.payloads).toHaveLength(1);
    const [moved] = await h.service.db
      .select()
      .from(einvoiceRequests)
      .where(eq(einvoiceRequests.invoiceId, second));
    expect(moved?.providerInstance).toBe('einvoice:beta');

    // Alpha's new revision only stops its new work: the provider it built is kept.
    expect(set.of('einvoice:alpha')).toBe(alpha);
    // The first document's cancellation goes to the instance that registered it, never beta.
    const cancel = (id: string) =>
      service.cancel(id, { reason: 'data_entry_mistake', remark: 'Rate keyed wrongly' }, SYSTEM);
    await expect(cancel(first)).resolves.toMatchObject({
      invoice: { einvoiceStatus: 'cancelled' },
    });
    expect(alpha.lookup((await service.entry(first)).invoice.irn!)?.cancelledAt).toEqual(
      h.clock.now(),
    );
    expect(beta.lookup((await service.entry(first)).invoice.irn!)).toBeUndefined();
    // Retired: what beta registered is not reached here any more, and never through alpha.
    inForce = [item('alpha', false, 'cfi_alpha2')];
    await providers.sync();
    await expect(cancel(second)).rejects.toMatchObject({
      code: 'EINVOICE_PROVIDER_MISSING',
      message: expect.stringContaining('einvoice:beta'),
    });
    expect(alpha.lookup((await service.entry(second)).invoice.irn!)).toBeUndefined();
  });

  it('takes no new work until core-api has been read once (fail closed)', async () => {
    let fail = true;
    const providers = createPaymentsProviders({
      read: async () => {
        if (fail) throw new Error('core-api down');
        return [];
      },
      secrets: secretsOf({}),
      clock: h.clock,
      env: ENV,
      production: false,
    });
    const set = providers.set<EInvoiceProvider>('einvoice', h.einvoice, (p) => p.name);
    await providers.sync();
    // An instance may be active there: the environment's adapter does not take its work.
    expect(set.current()).toBeNull();
    expect(set.of(null)).toBe(h.einvoice);
    fail = false;
    await providers.sync();
    expect(set.current()).toEqual({ instance: null, provider: h.einvoice });
  });

  it('reads core-api again soon until it first answers, not an interval later', async () => {
    let reads = 0;
    const providers = createPaymentsProviders({
      read: async () => {
        reads += 1;
        if (reads < 3) throw new Error('core-api starting');
        return [];
      },
      secrets: secretsOf({}),
      clock: h.clock,
      env: ENV,
      production: false,
      intervalMs: 3_600_000,
      firstRetryMs: 10,
    });
    const set = providers.set<EInvoiceProvider>('einvoice', h.einvoice, (p) => p.name);
    try {
      await providers.start();
      expect(set.current()).toBeNull();
      await expect
        .poll(() => set.current(), { timeout: 5_000 })
        .toEqual({ instance: null, provider: h.einvoice });
      // Read once more after the failures, then left to the interval.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(reads).toBe(3);
    } finally {
      providers.stop();
    }
  });

  it('keeps the last good answer while core-api is down; skips bodies it cannot read', async () => {
    let fail = false;
    const providers = createPaymentsProviders({
      read: async () => {
        if (fail) throw new Error('core-api down');
        return [item('alpha', true, 'cfi_alpha1')];
      },
      secrets: secretsOf({
        [ref('alpha')]: { EINVOICE_MOCK_SIGNING_KEY: 'alpha-signing-key-0000' },
      }),
      clock: h.clock,
      env: ENV,
      production: false,
    });
    await providers.sync();
    fail = true;
    await providers.sync();
    expect(providers.states().map((s) => [s.key, s.ready])).toEqual([['einvoice:alpha', true]]);
    const skipped: string[] = [];
    expect(
      instanceItems(
        [
          { kind: 'provider_instance', key: 'einvoice:bad', itemId: 'x', revision: 1, body: {} },
          {
            kind: 'provider_instance',
            key: 'sms:a',
            itemId: 'y',
            revision: 1,
            body: { kind: 'sms', adapter: 'mock', config: {}, active: true },
          },
          { kind: 'other', key: 'k', itemId: 'z', revision: 1, body: {} },
        ],
        (key) => skipped.push(key),
      ),
    ).toEqual([]);
    expect(skipped).toEqual(['einvoice:bad']);
  });
});
