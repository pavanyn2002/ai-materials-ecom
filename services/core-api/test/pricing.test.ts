// Pricing configuration through the API (docs/design/pricing.md §5–§7): permissions, append-only
// rules with audit rows, resolution precedence, missing-rule errors, and the preview.
import { auditLog } from '@platform/db-kit';
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPricingService, seedTaxRates } from '../src/modules/pricing';
import { startHarness, type Harness } from './harness';
import { addPricingRule, type PricingRuleBody } from './preview-helpers';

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

const now = () => h.clock.now().toISOString();
const later = (days: number) => new Date(h.clock.now().getTime() + days * 86_400_000).toISOString();
const admin = () => h.client('staff-admin');
/** Trade tiers are Materials' (editions.md §2.2): a Projects tree refuses them. */
const hasTradePricing = partOn(DEFAULT_EDITION, 'pricing.tradePricing');

async function configure() {
  const rules = [
    { kind: 'commission' as const, scope: 'default', rateBps: 1200 },
    { kind: 'commission' as const, scope: 'service:tiling', rateBps: 1000 },
    { kind: 'platform_fee' as const, scope: 'service:tiling', amountPaise: '9900' },
  ];
  for (const rule of rules) {
    const res = await addPricingRule(h, admin(), { ...rule, effectiveFrom: now() });
    expect(res.response.status).toBe(201);
  }
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '995411', rateBps: 1800, effectiveFrom: now() },
  });
}

describe('permissions', () => {
  it('needs pricing:read to read and pricing:manage to change', async () => {
    expect((await h.client().GET('/admin/pricing/rules', {})).response.status).toBe(401);
    expect((await h.client('staff-support').GET('/admin/pricing/rules', {})).response.status).toBe(
      403,
    );
    const denied = await h.client('staff-support').POST('/admin/pricing/rules', {
      body: { kind: 'commission', scope: 'default', rateBps: 1000, effectiveFrom: now() },
    });
    expect(denied.response.status).toBe(403);
    expect((await h.client('org-owner').GET('/admin/pricing/trade-tiers')).response.status).toBe(
      403,
    );
  });
});

describe('configuration', () => {
  it('adds rules, tax rates and tiers with an audit row each', async () => {
    await configure();
    const tier = await admin().POST('/admin/pricing/trade-tiers', {
      body: { tier: 'gold', scope: 'default', discountBps: 500, effectiveFrom: now() },
    });
    if (!hasTradePricing) expect(tier.error?.error.code).toBe('FEATURE_OFF');
    const rules = await admin().GET('/admin/pricing/rules', {
      params: { query: { kind: 'commission' } },
    });
    expect(rules.data?.rules.map((r) => [r.scope, r.rateBps])).toEqual([
      ['default', 1200],
      ['service:tiling', 1000],
    ]);
    const fee = (
      await admin().GET('/admin/pricing/rules', { params: { query: { kind: 'platform_fee' } } })
    ).data?.rules[0];
    expect(fee).toMatchObject({ amountPaise: '9900', rateBps: null });
    expect(
      (await admin().GET('/admin/pricing/tax-rates', { params: { query: { code: '995411' } } }))
        .data,
    ).toEqual({ taxRates: [{ code: '995411', rateBps: 1800, effectiveFrom: now() }] });
    if (hasTradePricing) {
      expect((await admin().GET('/admin/pricing/trade-tiers')).data?.tradeTiers).toHaveLength(1);
    }

    const audit = await h.service.db.select().from(auditLog);
    expect(audit.map((a) => a.action).sort()).toEqual([
      // Each rule previewed first (adaptability.md §10.2, A6).
      'customise.preview.made',
      'customise.preview.made',
      'customise.preview.made',
      'pricing.rule.added',
      'pricing.rule.added',
      'pricing.rule.added',
      'pricing.tax_rate.added',
      ...(hasTradePricing ? ['pricing.trade_tier.added'] : []),
    ]);
  });

  it('refuses past dates, duplicates, bad shapes and GST rates not in force', async () => {
    const past = new Date(h.clock.now().getTime() - 3_600_000).toISOString();
    const add = (body: Record<string, unknown>) =>
      admin().POST('/admin/pricing/rules', { body: body as never });
    expect(
      (await add({ kind: 'commission', scope: 'default', rateBps: 1000, effectiveFrom: past }))
        .error?.error.code,
    ).toBe('EFFECTIVE_IN_PAST');
    expect(
      (
        await add({
          kind: 'commission',
          scope: 'default',
          amountPaise: '100',
          effectiveFrom: now(),
        })
      ).error?.error.code,
    ).toBe('PRICING_INPUT_INVALID');
    expect(
      (
        await add({
          kind: 'platform_fee',
          scope: 'default',
          rateBps: 100,
          amountPaise: '5',
          effectiveFrom: now(),
        })
      ).error?.error.code,
    ).toBe('PRICING_INPUT_INVALID');
    expect(
      (await add({ kind: 'commission', scope: 'nonsense', rateBps: 100, effectiveFrom: now() }))
        .response.status,
    ).toBe(400);
    // A rule that fits is previewed before it is added (A6); the same start again is a clash.
    const first = { kind: 'commission', scope: 'default', rateBps: 1000, effectiveFrom: now() };
    expect((await addPricingRule(h, admin(), first as PricingRuleBody)).response.status).toBe(201);
    const twice = { ...first, rateBps: 900 } as PricingRuleBody;
    expect((await addPricingRule(h, admin(), twice)).error?.error.code).toBe('CONFLICT');
    // A rate the register does not have in force then (configuration.md §5): refused.
    const tax = await admin().POST('/admin/pricing/tax-rates', {
      body: { code: '6907', rateBps: 1700, effectiveFrom: now() },
    });
    expect(tax.error?.error.code).toBe('GST_RATE_NOT_ALLOWED');
    const over = await admin().POST('/admin/pricing/tax-rates', {
      body: { code: '6907', rateBps: 10_001, effectiveFrom: now() },
    });
    expect(over.response.status).toBe(400);
  });

  it('is append-only in the database', async () => {
    await configure();
    // Drizzle wraps the database error; the trigger's message is on its cause.
    const appendOnly = {
      cause: expect.objectContaining({ message: expect.stringMatching(/append-only/) }),
    };
    await expect(
      h.service.db.execute(sql`update pricing_rules set rate_bps = 1`),
    ).rejects.toMatchObject(appendOnly);
    await expect(h.service.db.execute(sql`delete from tax_rates`)).rejects.toMatchObject(
      appendOnly,
    );
  });
});

describe('resolution', () => {
  it('takes the most specific scope, then the latest effective row, and schedules changes', async () => {
    await configure();
    await addPricingRule(h, admin(), {
      kind: 'commission',
      scope: 'service:tiling',
      rateBps: 800,
      effectiveFrom: later(7),
    });
    const pricing = createPricingService({
      db: h.service.db,
      clock: h.clock,
      settings: h.deps.settings,
    });
    const scopes = ['party:org_x', 'service:tiling', 'default'];
    expect((await pricing.commission(scopes, h.clock.now())).rateBps).toBe(1000);
    expect((await pricing.commission(['service:painting', 'default'], h.clock.now())).rateBps).toBe(
      1200,
    );
    expect((await pricing.commission(scopes, new Date(later(8)))).rateBps).toBe(800);
    expect(
      await pricing.platformFeeRule(['service:painting', 'default'], h.clock.now()),
    ).toBeUndefined();
    expect(await pricing.tierDiscountBps('gold', ['default'], h.clock.now())).toBe(0);
  });

  it('fails loudly when commission or a tax rate is missing', async () => {
    const pricing = createPricingService({
      db: h.service.db,
      clock: h.clock,
      settings: h.deps.settings,
    });
    await expect(pricing.commission(['default'], h.clock.now())).rejects.toMatchObject({
      code: 'PRICING_RULE_MISSING',
      status: 422,
    });
    await expect(pricing.taxRate('6907', h.clock.now())).rejects.toMatchObject({
      code: 'TAX_RATE_MISSING',
      status: 422,
    });
  });
});

describe('preview', () => {
  it('prices a quote and its release with the rules in force (compliance §5.4 example)', async () => {
    await configure();
    const res = await admin().POST('/admin/pricing/preview', {
      body: {
        scopes: ['service:tiling', 'default'],
        sacCode: '995411',
        lineAmountsPaise: ['6000000', '4000000'],
        gstClassification: 'registered',
        interstate: false,
        payee: { hasPan: true, individualOrHuf: false, grossThisYearPaise: '0' },
      },
    });
    expect(res.response.status).toBe(200);
    expect(res.data?.quote).toMatchObject({
      taxablePaise: '10000000',
      gstPaise: '1800000',
      totalPaise: '11800000',
      fee: { feePaise: '9900', feeGstPaise: '1782' },
    });
    expect(res.data?.release).toMatchObject({
      releasablePaise: '11811682',
      payeeNetPaise: '10560000',
      breakdown: { commissionPaise: '1000000', tdsPaise: '10000', tcsCgstPaise: '25000' },
    });
    expect(res.data?.rules).toHaveLength(2);
  });
});

describe('the local seed (marketplace-orders.md §6)', () => {
  it("adds freight's GST rate once, and never changes a rate that exists", async () => {
    const pricing = createPricingService({
      db: h.service.db,
      clock: h.clock,
      settings: h.deps.settings,
    });
    const seed = () =>
      seedTaxRates(
        pricing,
        [
          { code: '996812', rateBps: 1800 },
          { code: '995411', rateBps: 500 },
        ],
        { userId: 'system' },
        h.clock.now(),
      );
    await admin().POST('/admin/pricing/tax-rates', {
      body: { code: '995411', rateBps: 1800, effectiveFrom: now() },
    });
    expect(await seed()).toBe(1);
    expect(await seed()).toBe(0);
    expect((await pricing.taxRate('996812', h.clock.now())).rateBps).toBe(1800);
    expect((await pricing.taxRate('995411', h.clock.now())).rateBps).toBe(1800);
  });
});
