// Trade accounts in Network over HTTP (docs/design/trade-accounts.md §4, §8): a design firm applies
// as a trade buyer, registered for GST or not; Ops verify it with a tier Pricing knows, change the
// tier, and see its last 90 days of purchases; vendors may have a tier too; trade buyers are never
// paid, so they open no payout account.
import { auditLog } from '@platform/db-kit';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commerceFixtures } from './commerce-fixtures';
import { ORG_B, ORG_T, startHarness, type Harness } from './harness';
import { DESIGN_FIRM } from './trade-fixtures';

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const at = (orgId: string) => ({ params: { path: { orgId } } });

const apply = (body: object = DESIGN_FIRM) =>
  h.client('trade-owner').PUT('/v1/orgs/{orgId}/network', { ...at(ORG_T), body: body as never });
const submit = () => h.client('trade-owner').POST('/v1/orgs/{orgId}/network/submit', at(ORG_T));
const approve = (tradeTier?: string, orgId = ORG_T) =>
  h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at(orgId),
    body: {
      decision: 'approve',
      note: 'GST and PAN checked.',
      ...(tradeTier ? { tradeTier } : {}),
    },
  });
const setTier = (tier: string | null, orgId = ORG_T) =>
  h.client('staff-ops').POST('/admin/network/parties/{orgId}/trade-tier', {
    ...at(orgId),
    body: { tier, note: 'Volumes reviewed.' },
  });

async function addTier(tier: string, discountBps: number, scope = 'default') {
  const res = await f.admin().POST('/admin/pricing/trade-tiers', {
    body: { tier, scope, discountBps, effectiveFrom: h.clock.now().toISOString() },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
}

/** The firm applied and submitted, waiting for Ops. */
async function inReview(body: object = DESIGN_FIRM) {
  const saved = await apply(body);
  expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
  const sent = await submit();
  expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
  return sent.data!;
}

const tierAudits = () =>
  h.service.db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.action, 'network.party.tier_changed'), eq(auditLog.aggregateId, ORG_T)));

describe('a trade buyer’s application (T5)', () => {
  it('needs a profession, no trades, background check or payout account', async () => {
    const bare = await apply({ ...DESIGN_FIRM, profession: undefined });
    expect(bare.response.status).toBe(422);
    expect(bare.error).toMatchObject({ error: { code: 'APPLICATION_INVALID' } });
    const trades = await apply({ ...DESIGN_FIRM, trades: ['tiling'] });
    expect(trades.response.status).toBe(422);

    const view = await inReview();
    expect(view.party).toMatchObject({
      kind: 'trade_buyer',
      status: 'in_review',
      profession: 'interior_designer',
      gstinVerified: true,
      tradeTier: null,
    });
    // Verified with nothing more to do: no background check, declaration or payout account.
    expect(view.eligibility.reasons).toEqual(['not_verified']);
    const payout = await h.client('trade-owner').POST('/v1/orgs/{orgId}/network/payout-account', {
      ...at(ORG_T),
      body: {
        email: 'accounts@nagudesign.example',
        bank: { accountNumber: '123456789012', ifsc: 'HDFC0001234', holderName: 'Nagu Design' },
      },
    });
    expect(payout.response.status).toBe(422);
    expect(payout.error).toMatchObject({ error: { code: 'PAYOUT_NOT_ALLOWED' } });
  });

  it('takes an unregistered business without a GSTIN or address', async () => {
    const view = await inReview({
      legalName: 'Meera Rao',
      businessType: 'proprietorship',
      pan: 'ABCPR1234K',
      gstClassification: 'unregistered',
      suppliesMaterials: false,
      profession: 'architect',
    });
    expect(view.party).toMatchObject({ gstin: null, turnoverDeclaredFy: null });
    const ok = await approve();
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(200);
    expect(ok.data!.eligibility).toEqual({ eligible: true, reasons: [] });
  });

  it('is not open to a household', async () => {
    const res = await h.client('household-owner').PUT('/v1/orgs/{orgId}/network', {
      params: { path: { orgId: 'org_01M4T00000000000000000000C' } },
      body: DESIGN_FIRM as never,
    });
    expect(res.response.status).toBe(422);
    expect(res.error).toMatchObject({ error: { code: 'NETWORK_KIND_INVALID' } });
  });
});

describe('tiers (T2, Q2)', () => {
  it('are given on approval, only ones Pricing knows, audited', async () => {
    await inReview();
    const unknown = await approve('gold');
    expect(unknown.response.status).toBe(422);
    expect(unknown.error).toMatchObject({ error: { code: 'TIER_UNKNOWN' } });
    await addTier('gold', 1000);
    const ok = await approve('gold');
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(200);
    expect(ok.data!.party).toMatchObject({ status: 'verified', tradeTier: 'gold' });
    expect(ok.data!.knownTiers).toEqual(['gold']);
    expect(ok.data!.tradeSpend90dPaise).toBe('0');
    expect((await tierAudits()).map((a) => a.after)).toEqual([{ from: null, to: 'gold' }]);
    // The queue filters trade buyers.
    const queue = await h.client('staff-ops').GET('/admin/network/parties', {
      params: { query: { kind: 'trade_buyer' } },
    });
    expect(queue.data!.parties.map((p) => p.orgId)).toEqual([ORG_T]);
  });

  it('change and go away for a verified party; never for one in review or a seller', async () => {
    await addTier('silver', 500);
    await addTier('gold', 1000);
    await inReview();
    const early = await setTier('silver');
    expect(early.response.status).toBe(409);
    expect((await approve()).data!.party.tradeTier).toBeNull();

    const silver = await setTier('silver');
    expect(silver.response.status, JSON.stringify(silver.error)).toBe(200);
    expect(silver.data!.party.tradeTier).toBe('silver');
    expect((await setTier('platinum')).error).toMatchObject({ error: { code: 'TIER_UNKNOWN' } });
    const none = await setTier(null);
    expect(none.data!.party.tradeTier).toBeNull();
    expect((await tierAudits()).map((a) => a.after)).toEqual([
      { from: null, to: 'silver', noteLength: 17 },
      { from: 'silver', to: null, noteLength: 17 },
    ]);

    // Sellers sell; they have no tier. Only network:manage changes one.
    await f.sellerParty(ORG_B);
    expect((await setTier('gold', ORG_B)).error).toMatchObject({
      error: { code: 'TIER_NOT_ALLOWED' },
    });
    const support = await h
      .client('staff-support')
      .POST('/admin/network/parties/{orgId}/trade-tier', {
        ...at(ORG_T),
        body: { tier: 'gold', note: 'Not mine to change.' },
      });
    expect(support.response.status).toBe(403);
  });

  it('keep the reason for Ops, and go away on a re-approval without one', async () => {
    await addTier('gold', 1000);
    await inReview();
    expect((await approve('gold')).data!.tradeTierNote).toBe('GST and PAN checked.');
    const changed = await setTier('gold');
    expect(changed.data!.tradeTierNote).toBe('Volumes reviewed.');
    // Returned to draft, sent again and approved with no tier: the tier goes, audited.
    await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
      ...at(ORG_T),
      body: { decision: 'return', note: 'Update the registered address.' },
    });
    await submit();
    const again = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
      ...at(ORG_T),
      body: { decision: 'approve', note: 'Address updated.', tradeTier: null },
    });
    expect(again.data!.party.tradeTier).toBeNull();
    expect((await tierAudits()).map((a) => a.after)).toEqual([
      { from: null, to: 'gold' },
      { from: 'gold', to: 'gold', noteLength: 17 },
      { from: 'gold', to: null },
    ]);
  });

  it('are set by another Ops member than the one who made the party (SVC-8)', async () => {
    await addTier('gold', 1000);
    await f.sellerParty('org_01M4T00000000000000000000A', {
      kind: 'vendor',
      trades: ['tiling'],
      servicePincodes: ['560038'],
      maxConcurrentJobs: 2,
      createdBy: 'usr_01M4T000000000000000000OPS',
    });
    const own = await setTier('gold', 'org_01M4T00000000000000000000A');
    expect(own.error).toMatchObject({ error: { code: 'OWN_APPLICATION' } });
  });

  it('may be given to a verified vendor buying in Pro (Q1)', async () => {
    await addTier('gold', 1000);
    await f.sellerParty('org_01M4T00000000000000000000A', {
      kind: 'vendor',
      trades: ['tiling'],
      servicePincodes: ['560038'],
      maxConcurrentJobs: 2,
    });
    const res = await setTier('gold', 'org_01M4T00000000000000000000A');
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data!.party).toMatchObject({ kind: 'vendor', tradeTier: 'gold' });
    expect(res.data!.tradeSpend90dPaise).toBe('0');
  });
});
