// Trades as data (docs/design/services-and-pages.md S1–S3, D38): Ops add a trade, vendors and
// services take it, and only a classified trade takes unregistered vendors.
import { auditLog, createSealer, keyedHash } from '@platform/db-kit';
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createNetworkService, networkParties } from '../src/modules/network';
import { ORG_A, startHarness, type Harness } from './harness';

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

const admin = () => h.client('staff-admin');
const ops = () => h.client('staff-ops');
const at = (orgId: string) => ({ params: { path: { orgId } } });

const REGISTERED = {
  legalName: 'Ravi Kumar',
  businessType: 'proprietorship',
  pan: 'ABCPE1234F',
  gstClassification: 'registered',
  gstin: '29ABCPE1234F1Z5',
  suppliesMaterials: true,
  trades: ['solar'],
  servicePincodes: ['560038'],
  maxConcurrentJobs: 3,
  registeredAddress: {
    line1: '42 Indiranagar 100 Feet Road',
    city: 'Bengaluru',
    state: 'KA',
    pincode: '560038',
  },
} as const;

const LABOUR_ONLY = {
  legalName: 'Suresh Garden Works',
  businessType: 'individual',
  pan: 'BCDPS4321K',
  gstClassification: 'unregistered',
  declaresTurnoverBelowThreshold: true,
  suppliesMaterials: false,
  trades: ['landscaping'],
  servicePincodes: ['560038'],
  maxConcurrentJobs: 2,
} as const;

const apply = (body: object, token: string, orgId: string) =>
  h.client(token).PUT('/v1/orgs/{orgId}/network', { ...at(orgId), body: body as never });

const addTrade = (code: string, name: string) =>
  ops().POST('/admin/network/trades', { body: { code, name } });

describe('trades Ops add (S1, S2)', () => {
  it('lists the R1 trades and a new one, which is not house-keeping', async () => {
    const before = await h.client().GET('/v1/network/trades');
    expect(before.data?.trades.map((t) => t.code)).toContain('plumbing');
    expect(before.data?.trades).toHaveLength(14);

    const made = await addTrade('solar', 'Solar and energy');
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(made.data).toMatchObject({ code: 'solar', houseKeeping: false, status: 'active' });
    expect((await addTrade('solar', 'Solar again')).error?.error.code).toBe('CONFLICT');

    const after = await h.client().GET('/v1/network/trades');
    expect(after.data?.trades.find((t) => t.code === 'solar')?.name).toBe('Solar and energy');
    // The public list carries no classification.
    expect(after.data?.trades[0]).not.toHaveProperty('houseKeeping');
  });

  it('classifies only with network:trades:classify and a note, audited', async () => {
    await addTrade('landscaping', 'Landscaping');
    const classify = (token: string, note: string) =>
      h.client(token).POST('/admin/network/trades/{code}/classify', {
        params: { path: { code: 'landscaping' } },
        body: { houseKeeping: true, note },
      });
    expect(
      (await classify('staff-ops', 'Gardening upkeep is house-keeping.')).response.status,
    ).toBe(403);
    expect((await classify('staff-admin', 'too short')).response.status).toBe(400);
    const done = await classify('staff-admin', 'Garden upkeep reads as house-keeping (§5.3).');
    expect(done.data).toMatchObject({ houseKeeping: true });
    const [entry] = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'network.trade.classified'));
    expect(entry?.after).toMatchObject({ from: false, to: true });
  });

  it('keeps unregistered vendors to classified trades', async () => {
    await addTrade('landscaping', 'Landscaping');
    const refused = await apply(LABOUR_ONLY, 'org-owner', ORG_A);
    expect(refused.error?.error.code).toBe('APPLICATION_INVALID');
    await admin().POST('/admin/network/trades/{code}/classify', {
      params: { path: { code: 'landscaping' } },
      body: { houseKeeping: true, note: 'Garden upkeep reads as house-keeping (§5.3).' },
    });
    const taken = await apply(LABOUR_ONLY, 'org-owner', ORG_A);
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
  });

  it('lets a registered vendor take a new trade, and refuses unknown or archived ones', async () => {
    expect((await apply(REGISTERED, 'org-owner', ORG_A)).error?.error.code).toBe(
      'APPLICATION_INVALID',
    );
    await addTrade('solar', 'Solar and energy');
    const status = (to: 'active' | 'archived') =>
      ops().PATCH('/admin/network/trades/{code}', {
        params: { path: { code: 'solar' } },
        body: { status: to },
      });

    // An archived trade is not offered to a party that does not have it.
    expect((await status('archived')).data?.status).toBe('archived');
    const listed = await h.client().GET('/v1/network/trades');
    expect(listed.data?.trades.map((t) => t.code)).not.toContain('solar');
    expect((await apply(REGISTERED, 'org-owner', ORG_A)).error?.error.code).toBe(
      'APPLICATION_INVALID',
    );

    await status('active');
    const taken = await apply(REGISTERED, 'org-owner', ORG_A);
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);

    // S1: archived again, the vendor that has it keeps it through its next save.
    await status('archived');
    const kept = await apply({ ...REGISTERED, maxConcurrentJobs: 4 }, 'org-owner', ORG_A);
    expect(kept.response.status, JSON.stringify(kept.error)).toBe(200);
  });
});

// The services catalogue is Projects' (editions.md §2.2): where the default edition has it.
describe.runIf(partOn(DEFAULT_EDITION, 'catalogue.services'))(
  'Catalogue services name active trades (S3)',
  () => {
    it('take a trade Ops added and refuse an archived one', async () => {
      await admin().POST('/admin/pricing/tax-rates', {
        body: { code: '995461', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
      });
      await addTrade('solar', 'Solar and energy');
      const service = {
        code: 'solar_rooftop',
        name: 'Rooftop solar',
        trade: 'solar',
        sacCode: '995461',
      };
      const made = await admin().POST('/admin/catalogue/services', { body: service as never });
      expect(made.response.status, JSON.stringify(made.error)).toBe(201);

      await ops().PATCH('/admin/network/trades/{code}', {
        params: { path: { code: 'solar' } },
        body: { status: 'archived' },
      });
      // A service that has it keeps it through an edit; a new one cannot take it.
      const renamed = await admin().PUT('/admin/catalogue/services/{code}', {
        params: { path: { code: 'solar_rooftop' } },
        body: { ...service, name: 'Rooftop solar panels' } as never,
      });
      expect(renamed.response.status, JSON.stringify(renamed.error)).toBe(200);
      const another = await admin().POST('/admin/catalogue/services', {
        body: { ...service, code: 'solar_water' } as never,
      });
      expect(another.error?.error.code).toBe('SERVICE_INVALID');
    });
  },
);

describe('matching and reclassifying (S2)', () => {
  const network = () =>
    createNetworkService({
      db: h.service.db,
      clock: h.clock,
      provider: h.verification,
      payouts: h.payouts,
      keys: h.crm,
    });

  /** A verified vendor as Network holds it; registered or not. */
  async function vendor(orgId: string, trades: string[], registered: boolean) {
    const now = h.clock.now();
    await h.service.db.insert(networkParties).values({
      orgId,
      kind: 'vendor',
      status: 'verified',
      legalName: `Vendor ${orgId.slice(-2)}`,
      businessType: 'proprietorship',
      panEnc: createSealer(h.crm.dataKey).seal('ABCDE1234F'),
      panHash: keyedHash(h.crm.hmacKey, 'ABCDE1234F'),
      gstClassification: registered ? 'registered' : 'unregistered',
      gstin: registered ? '29ABCDE1234F1Z5' : null,
      suppliesMaterials: false,
      trades,
      servicePincodes: ['560038'],
      maxConcurrentJobs: 2,
      verifiedAt: now,
      payoutStatus: 'activated',
      createdBy: 'usr_ops',
      createdAt: now,
      updatedAt: now,
    });
  }
  const REGISTERED_ORG = 'org_01M4T0000000000000000REG1';
  const UNREGISTERED_ORG = 'org_01M4T0000000000000000UNR1';
  const matched = async (trade: string) =>
    (await network().candidates(trade, '560038')).map((c) => c.orgId).sort();

  it('matches vendors to work in a trade Ops added', async () => {
    await addTrade('solar', 'Solar and energy');
    await vendor(REGISTERED_ORG, ['solar'], true);
    expect(await matched('solar')).toEqual([REGISTERED_ORG]);
  });

  it('stops offering an unregistered vendor work once its trade is no longer house-keeping', async () => {
    await vendor(REGISTERED_ORG, ['cleaning'], true);
    await vendor(UNREGISTERED_ORG, ['cleaning'], false);
    expect(await matched('cleaning')).toEqual([REGISTERED_ORG, UNREGISTERED_ORG].sort());
    await admin().POST('/admin/network/trades/{code}/classify', {
      params: { path: { code: 'cleaning' } },
      body: { houseKeeping: false, note: 'Deep cleaning reads as a works contract now.' },
    });
    expect(await matched('cleaning')).toEqual([REGISTERED_ORG]);
  });

  it('checks an unregistered application again at submit', async () => {
    await addTrade('landscaping', 'Landscaping');
    const classify = (houseKeeping: boolean) =>
      admin().POST('/admin/network/trades/{code}/classify', {
        params: { path: { code: 'landscaping' } },
        body: { houseKeeping, note: 'Garden upkeep, as compliance read it.' },
      });
    await classify(true);
    expect((await apply(LABOUR_ONLY, 'org-owner', ORG_A)).response.status).toBe(200);
    await classify(false);
    const submitted = await h
      .client('org-owner')
      .POST('/v1/orgs/{orgId}/network/submit', at(ORG_A));
    expect(submitted.error?.error.code).toBe('APPLICATION_INCOMPLETE');
    expect(JSON.stringify(submitted.error)).toContain('trades');
  });

  it('answers 404 for a trade nobody added', async () => {
    const patched = await ops().PATCH('/admin/network/trades/{code}', {
      params: { path: { code: 'nothing_here' } },
      body: { name: 'Nothing' },
    });
    expect(patched.response.status).toBe(404);
    const classified = await admin().POST('/admin/network/trades/{code}/classify', {
      params: { path: { code: 'nothing_here' } },
      body: { houseKeeping: true, note: 'There is no such trade at all.' },
    });
    expect(classified.response.status).toBe(404);
  });

  it('puts a trade added without an order last', async () => {
    const made = await addTrade('solar', 'Solar and energy');
    expect(made.data?.position).toBe(150);
  });
});
