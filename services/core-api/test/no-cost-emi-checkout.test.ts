// EMI options and no-cost EMI at checkout (docs/design/financing.md §4, §5, R2-18): the cart's
// options from the aggregator's plans; a no-cost EMI checkout reserves the subvention as a
// {Brand}-funded promotion and pays it into the holds as its contribution, so the contribution
// equals the interest subvention (the Verify); the order is restricted to the plan (F3); refusals;
// the product page's indicative options.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pricingRedemptions } from './schema';
import { subventionPaise } from '../src/modules/pricing';
import { SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
  h.checkoutPayments.emiOf.clear();
});

const DAY_MS = 86_400_000;
const HDFC_6 = { tenureMonths: 6, annualRateBps: 1500 };

/** Ops' no-cost EMI promotion on 6-month plans, active. */
async function noCostPromotion(terms: Record<string, unknown> = {}) {
  const now = h.clock.now().getTime();
  const created = await m.admin().POST('/admin/pricing/promotions', {
    body: {
      name: 'No-cost EMI on 6 months',
      kind: 'no_cost_emi',
      code: null,
      benefit: { kind: 'subvention', tenures: [6] },
      minGoodsPaise: '0',
      scope: {},
      startsAt: new Date(now - 3_600_000).toISOString(),
      endsAt: new Date(now + 30 * DAY_MS).toISOString(),
      budgetPaise: '10000000',
      perCustomer: 1,
      totalUses: null,
      ownerRef: null,
      ...terms,
    } as never,
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  const active = await m.admin().POST('/admin/pricing/promotions/{id}/status', {
    params: { path: { id: created.data!.id } },
    body: { move: 'activate', version: created.data!.version },
  });
  expect(active.response.status, JSON.stringify(active.error)).toBe(200);
  return active.data!;
}

/** The two-seller cart: 10 boxes of tiles and 5 bags of adhesive. */
async function cart() {
  const set = await m.market();
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  const priced = await m.customer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
  return { set, totals: priced.data!.totals!, payPaise: BigInt(priced.data!.payPaise!) };
}

const emiOptions = () =>
  m.customer().GET('/v1/cart/emi-options', { params: { query: { addressId: SITE } } });

const checkOutWith = (body: Record<string, unknown>) =>
  m.customer().POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, contact: CONTACT, ...body } as never,
  });

describe("the cart's EMI options (financing.md §5)", () => {
  it('shows each plan’s instalment, and the no-cost price where a promotion covers the plan', async () => {
    const promo = await noCostPromotion();
    const { totals, payPaise } = await cart();
    const res = await emiOptions();
    expect(res.data?.payPaise, JSON.stringify(res.error)).toBe(String(payPaise));
    const byPlan = new Map(res.data!.plans.map((p) => [`${p.issuer}|${p.tenureMonths}`, p]));
    // The subvention is on the goods the promotion covers (all here), not the freight.
    const subvention = subventionPaise(BigInt(totals.goodsPaise), HDFC_6);
    expect(byPlan.get('HDFC|6')?.noCost).toMatchObject({
      discountPaise: String(subvention),
      payPaise: String(payPaise - subvention),
    });
    // A length it does not cover, and a 0% plan, are standard EMI.
    expect(byPlan.get('HDFC|3')?.noCost).toBeNull();
    expect(byPlan.get('ZERO|6')).toMatchObject({ noCost: null, interestPaise: '0' });
    expect(res.data?.payLater).toEqual([{ provider: 'mock_paylater', name: 'Pay Later (mock)' }]);
    expect(res.data?.offers.map((o) => o.ref)).toEqual(['offer_mock_hdfc_card']);
    expect(promo.kind).toBe('no_cost_emi');
  });

  it('answers no options while Payments cannot be reached', async () => {
    await cart();
    h.checkoutPayments.down = true;
    expect((await emiOptions()).data).toEqual({
      payPaise: null,
      plans: [],
      payLater: [],
      offers: [],
    });
  });
});

describe('a no-cost EMI checkout (the Verify: contribution = the interest subvention)', () => {
  it("reserves the subvention as {Brand}'s promotion and pays it into the holds", async () => {
    const promo = await noCostPromotion();
    const { totals, payPaise } = await cart();
    const subvention = subventionPaise(BigInt(totals.goodsPaise), HDFC_6);
    const placed = await checkOutWith({
      emiPlan: { issuer: 'HDFC', tenureMonths: 6 },
      expectedPayPaise: String(payPaise - subvention),
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const checkout = placed.data!.checkout;
    expect(checkout.emiPlan).toMatchObject({
      issuer: 'HDFC',
      tenureMonths: 6,
      annualRateBps: 1500,
    });
    expect(checkout.totals).toMatchObject({
      discountPaise: String(subvention),
      payPaise: String(payPaise - subvention),
    });
    expect(checkout.promotions).toEqual([
      {
        promotionId: promo.id,
        name: 'No-cost EMI on 6 months',
        code: null,
        amountPaise: String(subvention),
      },
    ]);
    // Each seller order's contribution is its lines' share; together they are the subvention.
    let contributed = 0n;
    for (const o of checkout.orders) {
      contributed += h.checkoutPayments.contributions.get(o.id) ?? 0n;
    }
    expect(contributed).toBe(subvention);
    // The aggregator's order is for that plan only (F3).
    expect([...h.checkoutPayments.emiOf.values()]).toEqual([{ tenureMonths: 6, issuer: 'HDFC' }]);
    // The budget holds the reservation until the payment lands (P4).
    const [reserved] = await h.service.db
      .select()
      .from(pricingRedemptions)
      .where(eq(pricingRedemptions.promotionId, promo.id));
    expect(reserved).toMatchObject({ amountPaise: subvention, status: 'reserved' });
  });

  it('pays again with the same intent, its plan and all (marketplace-orders.md §5)', async () => {
    await noCostPromotion();
    const { totals, payPaise } = await cart();
    const subvention = subventionPaise(BigInt(totals.goodsPaise), HDFC_6);
    const placed = await checkOutWith({
      emiPlan: { issuer: 'HDFC', tenureMonths: 6 },
      expectedPayPaise: String(payPaise - subvention),
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const again = await m.customer().POST('/v1/checkouts/{id}/pay', {
      params: { path: { id: placed.data!.checkout.id } },
    });
    expect(again.response.status, JSON.stringify(again.error)).toBe(200);
    expect(again.data!.intentId).toBe(placed.data!.intentId);
  });

  it('refuses a plan the aggregator does not offer, a 0% plan, and one no promotion covers', async () => {
    await noCostPromotion();
    await cart();
    expect(
      (await checkOutWith({ emiPlan: { issuer: 'SBI', tenureMonths: 6 } })).error?.error.code,
    ).toBe('EMI_PLAN_UNKNOWN');
    expect(
      (await checkOutWith({ emiPlan: { issuer: 'ZERO', tenureMonths: 6 } })).error?.error.code,
    ).toBe('EMI_PLAN_UNKNOWN');
    expect(
      (await checkOutWith({ emiPlan: { issuer: 'HDFC', tenureMonths: 3 } })).error?.error.code,
    ).toBe('NO_COST_EMI_UNAVAILABLE');
    // Without a plan the checkout is as before: no EMI restriction, no subvention.
    const plain = await checkOutWith({});
    expect(plain.data?.checkout, JSON.stringify(plain.error)).toMatchObject({
      emiPlan: null,
      totals: { discountPaise: '0' },
    });
    expect(h.checkoutPayments.emiOf.size).toBe(0);
  });

  it('shows the customer the price change when the rate moved since the cart', async () => {
    await noCostPromotion();
    const { totals, payPaise } = await cart();
    const shown = payPaise - subventionPaise(BigInt(totals.goodsPaise), HDFC_6);
    h.checkoutPayments.options = {
      ...h.checkoutPayments.options,
      emiPlans: h.checkoutPayments.options.emiPlans.map((p) =>
        p.issuer === 'HDFC' && p.tenureMonths === 6 ? { ...p, annualRateBps: 1600 } : p,
      ),
    };
    const res = await checkOutWith({
      emiPlan: { issuer: 'HDFC', tenureMonths: 6 },
      expectedPayPaise: String(shown),
    });
    expect(res.error?.error.code).toBe('PRICE_CHANGED');
  });
});

describe("a product page's EMI options (public, indicative)", () => {
  it('estimates each plan on the price and marks the lengths a live promotion covers', async () => {
    await noCostPromotion();
    const res = await h.client().GET('/v1/emi-options', {
      params: { query: { amountPaise: '1000000' } },
    });
    expect(res.data?.payPaise, JSON.stringify(res.error)).toBe('1000000');
    const hdfc6 = res.data!.plans.find((p) => p.issuer === 'HDFC' && p.tenureMonths === 6)!;
    expect(hdfc6.noCost).toMatchObject({
      discountPaise: String(subventionPaise(1_000_000n, HDFC_6)),
    });
    expect(res.data!.plans.find((p) => p.tenureMonths === 3)?.noCost).toBeNull();
    // Under the plans' least amount there is nothing to show.
    const small = await h.client().GET('/v1/emi-options', {
      params: { query: { amountPaise: '100000' } },
    });
    expect(small.data?.plans).toEqual([]);
  });
});

describe('review fixes (P4 under concurrency, M3)', () => {
  it('never lets concurrent no-cost EMI checkouts spend past the budget', async () => {
    // A budget for one subvention and a bit, so only one of two checkouts can take it.
    const { totals, payPaise } = await (async () => {
      const set = await m.market();
      await m.addToCart(set.tiles, 10, set.tileOffer);
      await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
      const priced = await m.customer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
      return { totals: priced.data!.totals!, payPaise: BigInt(priced.data!.payPaise!) };
    })();
    const subvention = subventionPaise(BigInt(totals.goodsPaise), HDFC_6);
    const promo = await noCostPromotion({
      budgetPaise: String(subvention + subvention / 2n),
      perCustomer: 5,
    });
    const body = {
      emiPlan: { issuer: 'HDFC', tenureMonths: 6 },
      expectedPayPaise: String(payPaise - subvention),
    };
    const results = await Promise.all([checkOutWith(body), checkOutWith(body)]);
    const placed = results.filter((r) => r.response.status === 201);
    expect(placed).toHaveLength(1);
    const refused = results.find((r) => r.response.status !== 201)!;
    expect(['PROMOTION_EXHAUSTED', 'NO_COST_EMI_UNAVAILABLE', 'PRICE_CHANGED']).toContain(
      refused.error?.error.code,
    );
    const rows = await h.service.db
      .select()
      .from(pricingRedemptions)
      .where(eq(pricingRedemptions.promotionId, promo.id));
    expect(rows.map((r) => r.amountPaise)).toEqual([subvention]);
  });

  it('limits the public EMI options per caller', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 125; i += 1) {
      const res = await h.app.inject({
        method: 'GET',
        url: '/v1/emi-options?amountPaise=1000000',
      });
      statuses.push(res.statusCode);
      if (res.statusCode === 429) break;
    }
    expect(statuses[0]).toBe(200);
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(120);
  });
});
