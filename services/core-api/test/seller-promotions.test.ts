// Seller-funded promotions end to end (docs/design/seller-promotions.md): a seller runs its own
// discount and coupon from Seller Hub's routes, scoped to its organisation and its own offers
// (S6); the cart and the checkout take it off the seller's lines before GST, before {Brand}'s
// coupon (S4); the order, its hold and its goods invoice carry the discounted price and record the
// discount (S5), while {Brand}'s contribution is only its own promotion's.
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { pricingPromotions, pricingRedemptions } from './schema';
import { MAX_SELLER_COUPONS, sellerCodePrefix, subventionPaise } from '../src/modules/pricing';
import { SELLER, SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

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

/** S8: each seller's codes start with its own prefix. */
const P1 = () => sellerCodePrefix(SELLER);
const P2 = () => sellerCodePrefix(SELLER_TWO);

const DAY_MS = 86_400_000;
const FRIDAY_AFTER_DELIVERY = '2026-10-16T10:30:00.000Z';

const terms = (over: Record<string, unknown> = {}) => {
  const now = h.clock.now().getTime();
  return {
    name: 'Kaveri tile week',
    kind: 'automatic',
    code: null,
    benefit: { kind: 'percent', bps: 1_000, capPaise: null },
    minGoodsPaise: '0',
    offerIds: [],
    startsAt: new Date(now - 3_600_000).toISOString(),
    endsAt: new Date(now + 30 * DAY_MS).toISOString(),
    budgetPaise: '5000000',
    perCustomer: 5,
    totalUses: null,
    ...over,
  };
};

const sellerClient = (who = 'seller-owner') => h.client(who);
const path = (orgId: string) => ({ params: { path: { orgId } } });
const one = (orgId: string, id: string) => ({ params: { path: { orgId, id } } });

/** The anchor seller's promotion, created and activated through its own routes. */
async function sellerPromotion(over: Record<string, unknown> = {}, orgId = SELLER) {
  const client = sellerClient(orgId === SELLER ? 'seller-owner' : 'seller-two-owner');
  const created = await client.POST('/v1/orgs/{orgId}/promotions', {
    ...path(orgId),
    body: terms(over) as never,
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  const active = await client.POST('/v1/orgs/{orgId}/promotions/{id}/status', {
    ...one(orgId, created.data!.id),
    body: { move: 'activate', version: created.data!.version },
  });
  expect(active.response.status, JSON.stringify(active.error)).toBe(200);
  return active.data!;
}

/** {Brand}'s 10% coupon capped at ₹500, as Ops run it (promotions.md); or other terms. */
async function brandCoupon(over: Record<string, unknown> = {}) {
  const now = h.clock.now().getTime();
  const created = await m.admin().POST('/admin/pricing/promotions', {
    body: {
      name: 'Tiles week',
      kind: 'coupon',
      code: 'TILES10',
      benefit: { kind: 'percent', bps: 1_000, capPaise: '50000' },
      minGoodsPaise: '0',
      scope: {},
      startsAt: new Date(now - 3_600_000).toISOString(),
      endsAt: new Date(now + 30 * DAY_MS).toISOString(),
      budgetPaise: '10000000',
      perCustomer: 1,
      totalUses: null,
      ownerRef: null,
      ...over,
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

const coupon = (code: string) => m.customer().PUT('/v1/cart/coupon', { body: { code } });

const money = async (promotionId: string) => {
  const [row] = await h.service.db
    .select()
    .from(pricingPromotions)
    .where(eq(pricingPromotions.id, promotionId));
  return { reserved: row!.reservedPaise, spent: row!.spentPaise };
};
const redemptions = (promotionId: string) =>
  h.service.db
    .select()
    .from(pricingRedemptions)
    .where(eq(pricingRedemptions.promotionId, promotionId));

describe('a seller’s own promotions (S6)', () => {
  it('lets a seller run promotions on its own offers only, and nobody else’s', async () => {
    const set = await m.market();
    const promo = await sellerPromotion({ offerIds: [set.tileOffer] });
    expect(promo).toMatchObject({
      sellerOrgId: SELLER,
      status: 'active',
      offerIds: [set.tileOffer],
      benefit: { kind: 'percent', bps: 1_000, capPaise: null },
    });

    // The seller lists its own; a member reads them but cannot write.
    const listed = await sellerClient().GET('/v1/orgs/{orgId}/promotions', path(SELLER));
    expect(listed.data?.promotions.map((p) => p.id)).toEqual([promo.id]);
    const member = sellerClient('seller-member');
    expect((await member.GET('/v1/orgs/{orgId}/promotions', path(SELLER))).response.status).toBe(
      200,
    );
    const refused = await member.POST('/v1/orgs/{orgId}/promotions', {
      ...path(SELLER),
      body: terms() as never,
    });
    expect(refused.response.status).toBe(403);

    // Another seller cannot reach the anchor seller's organisation…
    const other = sellerClient('seller-two-owner');
    expect((await other.GET('/v1/orgs/{orgId}/promotions', path(SELLER))).response.status).toBe(
      403,
    );
    const moved = await other.POST('/v1/orgs/{orgId}/promotions/{id}/status', {
      ...one(SELLER, promo.id),
      body: { move: 'end', version: promo.version },
    });
    expect(moved.response.status).toBe(403);
    // …nor the promotion through its own: it looks absent.
    const absent = await other.POST('/v1/orgs/{orgId}/promotions/{id}/status', {
      ...one(SELLER_TWO, promo.id),
      body: { move: 'end', version: promo.version },
    });
    expect(absent.response.status).toBe(404);
    expect(
      (await other.GET('/v1/orgs/{orgId}/promotions/{id}', one(SELLER_TWO, promo.id))).response
        .status,
    ).toBe(404);
    // …nor name the anchor seller's offer in its own promotion.
    const theirs = await other.POST('/v1/orgs/{orgId}/promotions', {
      ...path(SELLER_TWO),
      body: terms({ offerIds: [set.tileOffer] }) as never,
    });
    expect(theirs.response.status).toBe(422);
    expect(theirs.error).toMatchObject({
      error: { code: 'PROMOTION_INVALID', details: { offerIds: [set.tileOffer] } },
    });
    // A seller's terms: no first-order offers, no customer's own coupon.
    const firstOrder = await sellerClient().POST('/v1/orgs/{orgId}/promotions', {
      ...path(SELLER),
      body: terms({ kind: 'first_order' }) as never,
    });
    expect(firstOrder.response.status).toBe(400);

    // Ops' screens are {Brand}'s: a seller's promotion is not theirs to see or change.
    const ops = await m.admin().GET('/admin/pricing/promotions');
    expect(ops.data?.promotions.map((p) => p.id)).not.toContain(promo.id);
    const opsGet = await m.admin().GET('/admin/pricing/promotions/{id}', {
      params: { path: { id: promo.id } },
    });
    expect(opsGet.response.status).toBe(404);
    const opsPut = await m.admin().PUT('/admin/pricing/promotions/{id}', {
      params: { path: { id: promo.id } },
      body: {
        name: 'Taken over',
        kind: 'automatic',
        code: null,
        benefit: { kind: 'percent', bps: 1_000, capPaise: null },
        minGoodsPaise: '0',
        scope: {},
        startsAt: promo.startsAt,
        endsAt: promo.endsAt,
        budgetPaise: '5000000',
        perCustomer: 5,
        totalUses: null,
        ownerRef: null,
        version: promo.version,
      } as never,
    });
    expect(opsPut.response.status).toBe(404);
    const opsPause = await m.admin().POST('/admin/pricing/promotions/{id}/status', {
      params: { path: { id: promo.id } },
      body: { move: 'pause', version: promo.version },
    });
    expect(opsPause.response.status).toBe(404);

    // A running promotion is frozen as {Brand}'s are (P7): only its end, budget and name move.
    const frozen = await sellerClient().PUT('/v1/orgs/{orgId}/promotions/{id}', {
      ...one(SELLER, promo.id),
      body: {
        ...terms({ benefit: { kind: 'percent', bps: 2_000, capPaise: null } }),
        version: promo.version,
      } as never,
    });
    expect(frozen.error).toMatchObject({ error: { code: 'PROMOTION_FROZEN' } });
    const ended = await sellerClient().POST('/v1/orgs/{orgId}/promotions/{id}/status', {
      ...one(SELLER, promo.id),
      body: { move: 'end', version: promo.version },
    });
    expect(ended.data?.status).toBe('ended');
  });

  it('lets Ops end a seller’s promotion, with the reason in the audit, and nothing else (S8)', async () => {
    const set = await m.market();
    const promo = await sellerPromotion({ offerIds: [set.tileOffer] });
    const brand = await brandCoupon();
    // The end route is for sellers' promotions only.
    const notSellers = await m.admin().POST('/admin/pricing/seller-promotions/{id}/end', {
      params: { path: { id: brand.id } },
      body: { reason: 'Not a seller promotion' },
    });
    expect(notSellers.response.status).toBe(404);
    const ended = await m.admin().POST('/admin/pricing/seller-promotions/{id}/end', {
      params: { path: { id: promo.id } },
      body: { reason: 'Misleading strike-through price' },
    });
    expect(ended.data, JSON.stringify(ended.error)).toMatchObject({
      id: promo.id,
      status: 'ended',
    });
    const again = await m.admin().POST('/admin/pricing/seller-promotions/{id}/end', {
      params: { path: { id: promo.id } },
      body: { reason: 'Again' },
    });
    expect(again.error).toMatchObject({ error: { code: 'INVALID_TRANSITION' } });
    const [entry] = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'pricing.promotion.ended_by_ops'));
    expect(entry).toMatchObject({
      aggregateId: promo.id,
      after: { status: 'ended', reason: 'Misleading strike-through price' },
    });
    // A seller cannot reach Ops' route.
    const bySeller = await sellerClient().POST('/admin/pricing/seller-promotions/{id}/end', {
      params: { path: { id: promo.id } },
      body: { reason: 'Mine anyway' },
    });
    expect(bySeller.response.status).toBe(403);
  });
});

describe('codes in their own spaces (S8)', () => {
  it('keeps sellers off {Brand}’s codes and each other’s, both ways, without saying who holds one', async () => {
    await m.market();
    await brandCoupon();
    // A seller cannot take {Brand}'s code, nor one outside its own prefix.
    const brandsCode = await sellerClient().POST('/v1/orgs/{orgId}/promotions', {
      ...path(SELLER),
      body: terms({ kind: 'coupon', code: 'TILES10' }) as never,
    });
    expect(brandsCode.error).toMatchObject({ error: { code: 'PROMOTION_INVALID' } });
    const mine = `${P1()}TILE`;
    await sellerPromotion({ kind: 'coupon', code: mine });
    const othersPrefix = await sellerClient('seller-two-owner').POST(
      '/v1/orgs/{orgId}/promotions',
      { ...path(SELLER_TWO), body: terms({ kind: 'coupon', code: mine }) as never },
    );
    expect(othersPrefix.error).toMatchObject({ error: { code: 'PROMOTION_INVALID' } });
    // {Brand} cannot take a seller's code: its codes start with a letter.
    const opsTakes = await m.admin().POST('/admin/pricing/promotions', {
      body: {
        name: 'Squat',
        kind: 'coupon',
        code: mine,
        benefit: { kind: 'amount', paise: '100' },
        minGoodsPaise: '0',
        scope: {},
        startsAt: new Date(h.clock.now().getTime() - 3_600_000).toISOString(),
        endsAt: new Date(h.clock.now().getTime() + DAY_MS).toISOString(),
        budgetPaise: '100000',
        perCustomer: 1,
        totalUses: null,
        ownerRef: null,
      } as never,
    });
    expect(opsTakes.error).toMatchObject({ error: { code: 'PROMOTION_INVALID' } });
    // Its own code again: taken, said without naming the holder.
    const twice = await sellerClient().POST('/v1/orgs/{orgId}/promotions', {
      ...path(SELLER),
      body: terms({ kind: 'coupon', code: mine }) as never,
    });
    expect(twice.error).toMatchObject({
      error: { code: 'COUPON_CODE_TAKEN', message: 'That code cannot be used; choose another.' },
    });
  });

  it('caps a seller’s coupons not ended', async () => {
    await m.market();
    for (let i = 1; i < MAX_SELLER_COUPONS; i += 1) {
      const res = await sellerClient().POST('/v1/orgs/{orgId}/promotions', {
        ...path(SELLER),
        body: terms({ kind: 'coupon', code: `${P1()}C${i}` }) as never,
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    }
    const last = await sellerPromotion({ kind: 'coupon', code: `${P1()}LAST` });
    const over = await sellerClient().POST('/v1/orgs/{orgId}/promotions', {
      ...path(SELLER),
      body: terms({ kind: 'coupon', code: `${P1()}OVER` }) as never,
    });
    expect(over.error).toMatchObject({ error: { code: 'PROMOTION_LIMIT' } });
    // Automatic discounts are not coupons; an ended coupon frees a place.
    const auto = await sellerClient().POST('/v1/orgs/{orgId}/promotions', {
      ...path(SELLER),
      body: terms() as never,
    });
    expect(auto.response.status).toBe(201);
    await sellerClient().POST('/v1/orgs/{orgId}/promotions/{id}/status', {
      ...one(SELLER, last.id),
      body: { move: 'end', version: last.version },
    });
    const freed = await sellerClient().POST('/v1/orgs/{orgId}/promotions', {
      ...path(SELLER),
      body: terms({ kind: 'coupon', code: `${P1()}OVER` }) as never,
    });
    expect(freed.response.status, JSON.stringify(freed.error)).toBe(201);
  });
});

describe('a seller’s budget under concurrent checkouts (P4, S7)', () => {
  it('lets no more checkouts through than its budget allows', async () => {
    await m.market();
    const promo = await sellerPromotion({ budgetPaise: '150000' });
    const promotions = coreModules(h.deps).promotions;
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        promotions.reserve(`chk_${String(i).padStart(26, '0')}`, `usr_${i}`, [
          { promotionId: promo.id, amountPaise: 100_000n },
        ]),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      results
        .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        .every((r) => (r.reason as { code?: string }).code === 'PROMOTION_EXHAUSTED'),
    ).toBe(true);
    expect(await money(promo.id)).toEqual({ reserved: 100_000n, spent: 0n });
  });
});

describe('the cart, the checkout and the invoice (S4, S5)', () => {
  it('takes the seller’s discount off its invoice first, then {Brand}’s coupon off the rest', async () => {
    const set = await m.market();
    const seller = await sellerPromotion({ offerIds: [set.tileOffer] });
    const brand = await brandCoupon();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);

    // Ten boxes at ₹1,000: the seller takes ₹1,000 off before GST; GST is on ₹9,000.
    const typed = await coupon('tiles10');
    expect(typed.response.status, JSON.stringify(typed.error)).toBe(200);
    const cart = typed.data!;
    expect(cart.sellerPromotions).toEqual([
      {
        promotionId: seller.id,
        name: 'Kaveri tile week',
        code: null,
        amountPaise: '100000',
        sellerOrgId: SELLER,
      },
    ]);
    const tiles = cart.lines.find((l) => l.offerId === set.tileOffer)!;
    const glue = cart.lines.find((l) => l.offerId === set.adhesiveOffer)!;
    expect(tiles).toMatchObject({
      sellerDiscountPaise: '100000',
      // The trade tier's discount stays its own (none here).
      discountPaise: '0',
      taxablePaise: '900000',
      gstPaise: '162000',
      totalPaise: '1062000',
    });
    expect(glue.sellerDiscountPaise).toBeUndefined();
    // {Brand}'s 10% is on the discounted goods (₹10,620 + ₹2,360), capped at ₹500.
    expect(cart.promotions).toEqual([
      { promotionId: brand.id, name: 'Tiles week', code: 'TILES10', amountPaise: '50000' },
    ]);
    expect(cart.coupon).toEqual({ code: 'TILES10', refusal: null });

    const placed = await m.checkOut();
    const orders = await Promise.all(placed.checkout.orders.map((o) => m.order(o.id)));
    const tileOrder = orders.find((o) => o.sellerOrgId === SELLER)!;
    const glueOrder = orders.find((o) => o.sellerOrgId === SELLER_TWO)!;
    // S5: the seller's order is at the discounted price; the line records the discount.
    expect(tileOrder.taxablePaise).toBe(900_000n);
    expect(tileOrder.amountPaise).toBe(1_062_000n);
    expect(tileOrder.lines[0]).toMatchObject({
      sellerDiscountPaise: '100000',
      sellerShares: { [seller.id]: '100000' },
      taxablePaise: '900000',
    });
    expect(glueOrder.lines[0]!.sellerDiscountPaise).toBeUndefined();
    // The hold (the seller's share) is its discounted goods and freight; {Brand}'s contribution is
    // its own coupon's only.
    const tileDto = placed.checkout.orders.find((o) => o.id === tileOrder.id)!;
    expect(tileDto.money.totalPaise).toBe(
      String(tileOrder.amountPaise + tileOrder.freightPaise + tileOrder.freightGstPaise),
    );
    expect(tileDto.lines[0]!.sellerDiscountPaise).toBe('100000');
    expect(tileOrder.contributionPaise + glueOrder.contributionPaise).toBe(50_000n);
    expect(h.checkoutPayments.contributions.get(tileOrder.id)).toBe(tileOrder.contributionPaise);
    expect(placed.checkout.totals.discountPaise).toBe('50000');
    expect(placed.checkout.promotions.map((p) => p.promotionId)).toEqual([brand.id]);

    // Both are reserved with the checkout, and spent when it is paid (P4).
    expect(await money(seller.id)).toEqual({ reserved: 100_000n, spent: 0n });
    await m.pay(placed.checkout);
    expect(await money(seller.id)).toEqual({ reserved: 0n, spent: 100_000n });
    expect(await money(brand.id)).toEqual({ reserved: 0n, spent: 50_000n });
    expect((await redemptions(seller.id)).map((r) => r.status)).toEqual(['confirmed']);

    // The goods invoice at dispatch: the discounted taxable value, the discount recorded.
    for (const o of placed.checkout.orders) await m.accept(o.id);
    await m.carry(FRIDAY_AFTER_DELIVERY);
    const invoice = h.orderInvoices.issued.find(
      (i) => i.kind === 'supply' && i.holdId === tileOrder.holdId,
    )!;
    expect((invoice.input as { lines: unknown[] }).lines).toEqual([
      expect.objectContaining({
        taxablePaise: 900_000n,
        gstPaise: 162_000n,
        discountPaise: 100_000n,
      }),
    ]);
    const glueInvoice = h.orderInvoices.issued.find(
      (i) => i.kind === 'supply' && i.holdId === glueOrder.holdId,
    )!;
    expect(
      (glueInvoice.input as { lines: { discountPaise?: bigint }[] }).lines[0]!.discountPaise,
    ).toBeUndefined();
  });

  it('applies a seller’s coupon typed in the cart and leaves {Brand}’s evaluation alone', async () => {
    const set = await m.market();
    const code = `${P1()}KAV5`;
    const promo = await sellerPromotion({
      kind: 'coupon',
      code,
      benefit: { kind: 'amount', paise: '50000' },
    });
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const typed = await coupon(code.toLowerCase());
    expect(typed.data).toMatchObject({
      coupon: { code, refusal: null },
      promotions: [],
      sellerPromotions: [{ promotionId: promo.id, code, amountPaise: '50000' }],
    });
    // Paid, the seller's coupon leaves the cart as {Brand}'s does (L1).
    const placed = await m.checkOut();
    await m.pay(placed.checkout);
    await m.addToCart(set.tiles, 1, set.tileOffer);
    expect((await m.customer().GET('/v1/cart')).data?.coupon).toBeNull();
    // The second seller's coupon, in a cart without its goods, is named as not for these.
    const glue = `${P2()}GLUE`;
    await sellerPromotion({ kind: 'coupon', code: glue, offerIds: [] }, SELLER_TWO);
    const notFor = await coupon(glue);
    expect(notFor.data?.coupon).toEqual({ code: glue, refusal: 'COUPON_NOT_FOR_THESE' });
    expect(notFor.data?.sellerPromotions).toEqual([]);
  });

  it('gives a lapsed checkout’s seller discount back to its budget', async () => {
    const set = await m.market();
    const promo = await sellerPromotion();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const placed = await m.checkOut();
    expect(await money(promo.id)).toEqual({ reserved: 100_000n, spent: 0n });
    for (const o of placed.checkout.orders) {
      const row = await m.order(o.id);
      await m.paymentEvent('payments.intent.expired.v1', {
        intentId: row.intentId,
        holdId: row.holdId,
        purposeRef: o.id,
      });
    }
    expect(await money(promo.id)).toEqual({ reserved: 0n, spent: 0n });
  });
});

describe('every kind at once (S4)', () => {
  it('stacks the seller’s automatic discount and coupon, {Brand}’s automatic discount and no-cost EMI', async () => {
    const set = await m.market();
    const auto = await sellerPromotion({
      name: 'Kaveri 5%',
      benefit: { kind: 'percent', bps: 500, capPaise: null },
      offerIds: [set.tileOffer],
    });
    const code = `${P1()}EXTRA`;
    const sellerCoupon = await sellerPromotion({
      name: 'Kaveri extra',
      kind: 'coupon',
      code,
      benefit: { kind: 'amount', paise: '20000' },
    });
    const brandAuto = await brandCoupon({
      name: 'Brand ₹300 off',
      kind: 'automatic',
      code: null,
      benefit: { kind: 'amount', paise: '30000' },
    });
    const now = h.clock.now().getTime();
    const noCost = await brandCoupon({
      name: 'No-cost EMI on 6 months',
      kind: 'no_cost_emi',
      code: null,
      benefit: { kind: 'subvention', tenures: [6] },
      startsAt: new Date(now - 3_600_000).toISOString(),
    });
    await m.addToCart(set.tiles, 10, set.tileOffer);
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
    expect((await coupon(code)).data?.coupon).toEqual({ code, refusal: null });

    // The seller's two come off the tiles before GST: 5% of ₹10,000, then ₹200.
    const atSite = await m.customer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    const tiles = atSite.data!.lines.find((l) => l.offerId === set.tileOffer)!;
    expect(tiles.sellerDiscountPaise).toBe('70000');
    expect(tiles.taxablePaise).toBe('930000');
    // The no-cost price the EMI options show is what the checkout charges.
    const options = await m.customer().GET('/v1/cart/emi-options', {
      params: { query: { addressId: SITE } },
    });
    const plan = options.data!.plans.find((p) => p.issuer === 'HDFC' && p.tenureMonths === 6)!;
    expect(plan.noCost, JSON.stringify(options.data)).not.toBeNull();
    const placed = await m.customer().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        addressId: SITE,
        contact: CONTACT,
        emiPlan: { issuer: 'HDFC', tenureMonths: 6 },
        expectedPayPaise: plan.noCost!.payPaise,
      } as never,
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const checkout = placed.data!.checkout;
    // {Brand}'s: its automatic ₹300 on the discounted goods, then the subvention on what is left.
    expect(checkout.promotions.map((p) => p.promotionId)).toEqual([brandAuto.id, noCost.id]);
    const subvention = BigInt(
      checkout.promotions.find((p) => p.promotionId === noCost.id)!.amountPaise,
    );
    const goods = BigInt(atSite.data!.totals!.goodsPaise);
    expect(subvention).toBe(
      subventionPaise(goods - 30_000n, { tenureMonths: 6, annualRateBps: 1500 }),
    );
    expect(checkout.totals.discountPaise).toBe(String(30_000n + subvention));
    // {Brand}'s contribution is its two only; the sellers' are in the tile line.
    let contributed = 0n;
    for (const o of checkout.orders)
      contributed += h.checkoutPayments.contributions.get(o.id) ?? 0n;
    expect(contributed).toBe(30_000n + subvention);
    const tileOrder = (await Promise.all(checkout.orders.map((o) => m.order(o.id)))).find(
      (o) => o.sellerOrgId === SELLER,
    )!;
    expect(tileOrder.lines[0]).toMatchObject({
      sellerDiscountPaise: '70000',
      sellerShares: { [auto.id]: '50000', [sellerCoupon.id]: '20000' },
    });
    // All four are reserved with the checkout.
    for (const id of [auto.id, sellerCoupon.id, brandAuto.id, noCost.id]) {
      expect((await money(id)).reserved, id).toBeGreaterThan(0n);
    }
  });
});
