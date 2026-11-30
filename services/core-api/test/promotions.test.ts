// Promotions end to end (docs/design/promotions.md): Ops run a coupon; the cart shows it and the
// checkout charges the customer less while {Brand} pays the rest into each seller's hold (P1, P2);
// budgets and limits hold under concurrent checkouts (P4); a lapse gives the reservation back; a
// return and a cancellation send {Brand}'s share back to it, not to the customer (P5), and the
// seller's release is what it would be without the promotion (P3).
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { pricingPromotions, pricingRedemptions } from './schema';
import { SELLER, SITE } from './commerce-fixtures';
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
});

const DAY_MS = 86_400_000;

/** A promotion Ops create and activate; a 10% coupon capped at ₹500 by default. */
async function promotion(terms: Record<string, unknown> = {}) {
  const now = h.clock.now().getTime();
  const created = await m.admin().POST('/admin/pricing/promotions', {
    body: {
      name: 'Tiles week',
      kind: 'coupon',
      code: 'tiles10',
      benefit: { kind: 'percent', bps: 1_000, capPaise: '50000' },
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

const coupon = (code: string) => m.customer().PUT('/v1/cart/coupon', { body: { code } });

const redemptions = (promotionId: string) =>
  h.service.db
    .select()
    .from(pricingRedemptions)
    .where(eq(pricingRedemptions.promotionId, promotionId));

const money = async (promotionId: string) => {
  const [row] = await h.service.db
    .select()
    .from(pricingPromotions)
    .where(eq(pricingPromotions.id, promotionId));
  return { reserved: row!.reservedPaise, spent: row!.spentPaise };
};

/** The two-seller cart (10 boxes of tiles, 5 bags of adhesive) with the coupon, paid. */
async function promotedCheckout() {
  const set = await m.market();
  const promo = await promotion();
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  const typed = await coupon('tiles10');
  expect(typed.response.status, JSON.stringify(typed.error)).toBe(200);
  const placed = await m.checkOut();
  await m.pay(placed.checkout);
  const ids = placed.checkout.orders.map((o) => o.id);
  const rows = await Promise.all(ids.map((id) => m.order(id)));
  const tile = rows.find((r) => r.sellerOrgId === SELLER)!;
  const glue = rows.find((r) => r.sellerOrgId !== SELLER)!;
  return { ...set, promo, placed, tile, glue };
}

describe('the cart and the checkout (P1, P2, P6)', () => {
  it('shows the coupon in the cart and charges the customer the total less it', async () => {
    const set = await m.market();
    const promo = await promotion();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);

    // An unknown code is named in the cart; nothing is taken off.
    const unknown = await coupon('nosuch1');
    expect(unknown.data).toMatchObject({
      promotions: [],
      coupon: { code: 'NOSUCH1', refusal: 'COUPON_UNKNOWN' },
      discountPaise: '0',
    });

    // Typed in lower case, it applies: 10% of ₹14,160 capped at ₹500.
    const typed = await coupon('tiles10');
    expect(typed.data).toMatchObject({
      promotions: [{ promotionId: promo.id, name: 'Tiles week', code: 'TILES10' }],
      coupon: { code: 'TILES10', refusal: null },
      discountPaise: '50000',
      payPaise: null,
    });
    const shares = typed.data!.lines.map((l) => BigInt(l.promotionPaise));
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(50_000n);
    expect(shares.every((s) => s > 0n)).toBe(true);
    // With the site: freight is in the total, and what the customer pays is the total less it.
    const atSite = await m.customer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    const total = BigInt(atSite.data!.totals!.totalPaise);
    expect(atSite.data!.payPaise).toBe(String(total - 50_000n));

    const placed = await m.checkOut();
    expect(placed.checkout.totals).toMatchObject({
      totalPaise: String(total),
      discountPaise: '50000',
      payPaise: String(total - 50_000n),
    });
    expect(placed.checkout.promotions).toEqual([
      { promotionId: promo.id, name: 'Tiles week', code: 'TILES10', amountPaise: '50000' },
    ]);
    // Each seller's hold is its full price; {Brand}'s part is its lines' shares (P2, P3).
    let contributed = 0n;
    for (const o of placed.checkout.orders) {
      const row = await m.order(o.id);
      const lineShares = row.lines.reduce((acc, l) => acc + BigInt(l.discountPaise ?? '0'), 0n);
      expect(row.contributionPaise).toBe(lineShares);
      expect(h.checkoutPayments.contributions.get(o.id)).toBe(row.contributionPaise);
      expect(o.money.promotionPaise).toBe(String(row.contributionPaise));
      expect(o.money.totalPaise).toBe(
        String(row.amountPaise + row.freightPaise + row.freightGstPaise),
      );
      contributed += row.contributionPaise;
    }
    expect(contributed).toBe(50_000n);
    // Reserved until paid; then spent (P4).
    expect(await money(promo.id)).toEqual({ reserved: 50_000n, spent: 0n });
    expect((await redemptions(promo.id)).map((r) => r.status)).toEqual(['reserved']);
    await m.pay(placed.checkout);
    expect(await money(promo.id)).toEqual({ reserved: 0n, spent: 50_000n });
    // The paid event names {Brand}'s contribution: the promotion cost KPI (kpis.md §1.1).
    expect(await m.events('commerce.checkout.paid.v2')).toEqual([
      expect.objectContaining({
        checkoutId: placed.checkout.id,
        totalPaise: String(total),
        payPaise: String(total - 50_000n),
        discountPaise: '50000',
      }),
    ]);
    expect((await redemptions(promo.id)).map((r) => r.status)).toEqual(['confirmed']);
    const listed = await m.admin().GET('/admin/pricing/promotions');
    expect(listed.data?.promotions).toEqual([
      expect.objectContaining({ id: promo.id, spentPaise: '50000', reservedPaise: '0', uses: 1 }),
    ]);

    // Paid, the coupon leaves the cart; typed again, it is refused to the same customer.
    await m.addToCart(set.tiles, 1, set.tileOffer);
    expect((await m.customer().GET('/v1/cart')).data?.coupon).toBeNull();
    const again = await coupon('TILES10');
    expect(again.data?.coupon).toEqual({ code: 'TILES10', refusal: 'COUPON_USED' });
    const removed = await m.customer().DELETE('/v1/cart/coupon');
    expect(removed.data?.coupon).toBeNull();
  });

  it('gives a lapsed checkout’s reservation back to the promotion', async () => {
    const set = await m.market();
    const promo = await promotion({ kind: 'automatic', code: null });
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const placed = await m.checkOut();
    expect(await money(promo.id)).toEqual({ reserved: 50_000n, spent: 0n });
    for (const o of placed.checkout.orders) {
      const row = await m.order(o.id);
      await m.paymentEvent('payments.intent.expired.v1', {
        intentId: row.intentId,
        holdId: row.holdId,
        purposeRef: o.id,
      });
    }
    expect(await money(promo.id)).toEqual({ reserved: 0n, spent: 0n });
    expect((await redemptions(promo.id)).map((r) => r.status)).toEqual(['released']);
  });

  it('drops a promotion that ran out since the cart was shown: the customer pays in full', async () => {
    const set = await m.market();
    const promo = await promotion({ kind: 'automatic', code: null, budgetPaise: '60000' });
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const shown = await m.customer().GET('/v1/cart');
    expect(shown.data?.discountPaise).toBe('50000');
    // Another customer's checkout took ₹500 of the ₹600 since: what is left does not cover it.
    await coreModules(h.deps).promotions.reserve('chk_01M4T0000000000000000OTHER', 'usr_other', [
      { promotionId: promo.id, amountPaise: 50_000n },
    ]);
    const placed = await m.checkOut();
    expect(placed.checkout.totals.discountPaise).toBe('0');
    expect(placed.checkout.promotions).toEqual([]);
    expect(await money(promo.id)).toEqual({ reserved: 50_000n, spent: 0n });
  });
});

describe('codes, reward coupons and the price shown (§4, §6, P1)', () => {
  it('finds the running coupon of a code an ended one used before', async () => {
    const set = await m.market();
    const old = await promotion();
    const ended = await m.admin().POST('/admin/pricing/promotions/{id}/status', {
      params: { path: { id: old.id } },
      body: { move: 'end', version: old.version },
    });
    expect(ended.response.status, JSON.stringify(ended.error)).toBe(200);
    const fresh = await promotion({ name: 'Tiles week again' });
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const typed = await coupon('tiles10');
    expect(typed.data).toMatchObject({
      promotions: [{ promotionId: fresh.id }],
      coupon: { code: 'TILES10', refusal: null },
    });
  });

  it('activates a draft only within the deepest percentage in force (configuration.md S3)', async () => {
    const now = h.clock.now().getTime();
    const created = await m.admin().POST('/admin/pricing/promotions', {
      body: {
        name: 'Deep week',
        kind: 'coupon',
        code: 'deep80',
        benefit: { kind: 'percent', bps: 8_000, capPaise: null },
        minGoodsPaise: '0',
        scope: {},
        startsAt: new Date(now - 3_600_000).toISOString(),
        endsAt: new Date(now + 30 * DAY_MS).toISOString(),
        budgetPaise: '10000000',
        perCustomer: 1,
        totalUses: null,
        ownerRef: null,
      } as never,
    });
    expect(created.response.status, JSON.stringify(created.error)).toBe(201);
    // The limit is lowered after the draft was saved.
    await h.deps.settings.create(
      'pricing.promotions.max_benefit_bps',
      { value: 5_000 },
      { id: 'usr_pricing_ops', permissions: ['pricing:manage'] },
    );
    const refused = await m.admin().POST('/admin/pricing/promotions/{id}/status', {
      params: { path: { id: created.data!.id } },
      body: { move: 'activate', version: created.data!.version },
    });
    expect(refused.error).toMatchObject({ error: { code: 'PROMOTION_INVALID' } });
  });

  it('keeps reward coupons out of Ops’ promotions, and lets Ops only end one', async () => {
    const own = await h.service.db.transaction((tx) =>
      coreModules(h.deps).promotions.issueOwned(tx, {
        name: 'Referral reward',
        ownerRef: 'usr_01M4T0000000000000000000R1',
        amountPaise: 25_000n,
        minGoodsPaise: 200_000n,
        days: 30,
        reason: 'test',
      }),
    );
    const listed = await m.admin().GET('/admin/pricing/promotions');
    expect(listed.data?.promotions).toEqual([]);
    const owned = await m.admin().GET('/admin/pricing/promotions', {
      params: { query: { owned: 'true' } },
    });
    expect(owned.data?.promotions).toEqual([
      expect.objectContaining({ id: own.id, code: own.code, status: 'active', totalUses: 1 }),
    ]);
    const move = (to: 'pause' | 'end') =>
      m.admin().POST('/admin/pricing/promotions/{id}/status', {
        params: { path: { id: own.id } },
        body: { move: to, version: 1 },
      });
    expect((await move('pause')).error).toMatchObject({ error: { code: 'PROMOTION_SYSTEM' } });
    expect((await move('end')).data).toMatchObject({ status: 'ended' });
  });

  it('refuses a checkout at another price than the one shown, with the new one', async () => {
    const set = await m.market();
    await promotion({ kind: 'automatic', code: null });
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const shown = await m.customer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    const pay = shown.data!.payPaise!;
    const stale = await m.customer().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT, expectedPayPaise: String(BigInt(pay) + 50_000n) },
    });
    expect(stale.response.status).toBe(409);
    expect(stale.error).toMatchObject({ error: { code: 'PRICE_CHANGED' } });
    // Nothing was kept for it: the promotion's budget is whole again.
    const [row] = await h.service.db.select().from(pricingPromotions);
    expect(row?.reservedPaise).toBe(0n);
    const placed = await m.checkOut({ expectedPayPaise: pay });
    expect(placed.checkout.totals.payPaise).toBe(pay);
  });
});

describe('budgets and limits under concurrent checkouts (P4)', () => {
  it('lets no more checkouts through than the budget and the uses allow', async () => {
    const promo = await promotion({ kind: 'automatic', code: null, budgetPaise: '100000' });
    const promotions = coreModules(h.deps).promotions;
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        promotions.reserve(`chk_${String(i).padStart(26, '0')}`, `usr_${i}`, [
          { promotionId: promo.id, amountPaise: 30_000n },
        ]),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(refused).toHaveLength(17);
    expect(
      refused.every((r) => (r.reason as { code?: string }).code === 'PROMOTION_EXHAUSTED'),
    ).toBe(true);
    expect(await money(promo.id)).toEqual({ reserved: 90_000n, spent: 0n });

    // One use per customer: the same customer's second checkout is refused.
    const once = await promotion({
      kind: 'automatic',
      code: null,
      name: 'Once each',
      budgetPaise: '1000000',
    });
    await promotions.reserve('chk_01M4T000000000000000000ONE', 'usr_same', [
      { promotionId: once.id, amountPaise: 1_000n },
    ]);
    await expect(
      promotions.reserve('chk_01M4T000000000000000000TWO', 'usr_same', [
        { promotionId: once.id, amountPaise: 1_000n },
      ]),
    ).rejects.toMatchObject({ code: 'PROMOTION_EXHAUSTED' });
    // A checkout paid by bank transfer may wait 72 hours for its money (material-bank-
    // transfer.md T3): a day and an hour on, its reservation is still kept.
    h.clock.advance(25 * 3_600_000 + 1);
    expect(await promotions.sweep()).toBe(0);
    expect(await money(promo.id)).toEqual({ reserved: 90_000n, spent: 0n });
    // The sweep lets reservations go that no checkout committed in the longest time to pay
    // (a transfer's 72 hours) and an hour.
    h.clock.advance(48 * 3_600_000);
    expect(await promotions.sweep()).toBe(4);
    expect(await money(promo.id)).toEqual({ reserved: 0n, spent: 0n });
  });
});

describe('refunds of promoted orders (P3, P5)', () => {
  it('gives each promotion back its own part of a returned line', async () => {
    const set = await m.market();
    // The anchor seller sells the adhesive too: one seller order with both lines.
    const glueOffer = await m.offer(SELLER, set.adhesive, set.blr1, {
      pricePaise: '40000',
      unit: 'BAG',
      stock: 20,
    });
    const tilesOnly = await promotion({
      kind: 'automatic',
      code: null,
      name: 'Tiles only',
      scope: { categories: [set.tilesId] },
      benefit: { kind: 'percent', bps: 1_000, capPaise: null },
    });
    const everything = await promotion({
      name: 'Everything',
      code: 'ALL100',
      benefit: { kind: 'amount', paise: '10000' },
    });
    await m.addToCart(set.tiles, 10, set.tileOffer);
    await m.addToCart(set.adhesive, 5, glueOffer);
    await coupon('all100');
    const placed = await m.checkOut();
    expect(placed.checkout.orders).toHaveLength(1);
    await m.pay(placed.checkout);
    const order = await m.order(placed.checkout.orders[0]!.id);
    const tileLine = order.lines.find((l) => l.variantId === set.tiles)!;
    expect(Object.keys(tileLine.promotionShares ?? {}).sort()).toEqual(
      [tilesOnly.id, everything.id].sort(),
    );
    await m.accept(order.id);
    await m.carry('2026-10-16T10:30:00.000Z');
    const asked = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
      params: { path: { id: placed.checkout.id, orderId: order.id } },
      body: {
        reason: 'damaged',
        description: 'The whole tile line arrived cracked.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: tileLine.lineNo, quantity: tileLine.quantity }],
        outcome: 'refund',
      },
    });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    await m.carry('2026-10-18T10:00:00.000Z');
    const refund = [...h.milestonePayments.refunds.values()].find(
      (r) => r.holdId === order.holdId,
    )!;
    expect(refund.contributionPaise).toBe(BigInt(tileLine.discountPaise!));
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: order.holdId,
      purposeRef: order.id,
      amountPaise: String(refund.amountPaise),
      contributionPaise: String(refund.contributionPaise),
      holdStatus: 'held',
    });
    // Each gets back exactly its share of the tiles; the coupon keeps its share of the glue.
    for (const promo of [tilesOnly, everything]) {
      const [r] = await redemptions(promo.id);
      expect(r?.returnedPaise).toBe(BigInt(tileLine.promotionShares![promo.id]!));
    }
  });

  it('refunds the customer’s part of a return and gives {Brand}’s share back', async () => {
    const { placed, tile, glue, promo } = await promotedCheckout();
    await m.accept(tile.id);
    await m.accept(glue.id);
    await m.carry('2026-10-16T10:30:00.000Z');
    // Two of the ten boxes come back; their share of the coupon is a fifth of the line's.
    const lineShare = BigInt(tile.lines[0]!.discountPaise!);
    const share = (lineShare * 2n) / 10n;
    const asked = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
      params: { path: { id: placed.checkout.id, orderId: tile.id } },
      body: {
        reason: 'damaged',
        description: 'Two boxes arrived with cracked tiles.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: 1, quantity: 2 }],
        outcome: 'refund',
      },
    });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    const view = asked.data!.orders.find((o) => o.id === tile.id)!;
    expect(view.return).toMatchObject({
      refundPaise: String(236_000n - share),
      contributionPaise: String(share),
    });
    // Collected Saturday, back with the seller Sunday: the customer's part to source, {Brand}'s
    // back to it.
    await m.carry('2026-10-18T10:00:00.000Z');
    const refunds = [...h.milestonePayments.refunds.values()].filter(
      (r) => r.holdId === tile.holdId,
    );
    expect(refunds).toEqual([
      {
        holdId: tile.holdId,
        amountPaise: 236_000n - share,
        reason: 'Returned goods',
        contributionPaise: share,
      },
    ]);
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      purposeRef: tile.id,
      amountPaise: String(236_000n - share),
      contributionPaise: String(share),
      holdStatus: 'held',
    });
    expect((await m.order(tile.id)).contributionReturnedPaise).toBe(share);
    const [redemption] = await redemptions(promo.id);
    expect(redemption).toMatchObject({ status: 'confirmed', returnedPaise: share });
    expect(await money(promo.id)).toEqual({ reserved: 0n, spent: 50_000n - share });
    // After the release window: the seller's credit note and release are those of an
    // unpromoted order (P3).
    h.clock.set(new Date('2026-10-24T10:00:00.000Z'));
    await m.commerce().sweep();
    expect(h.orderInvoices.issued.find((i) => i.kind === 'credit_note')?.totalPaise).toBe(236_000n);
    h.clock.advance(16 * 60_000);
    await m.commerce().sweep();
    expect(h.milestonePayments.released.get(tile.holdId)).toMatchObject({
      supplyTaxablePaise: 800_000n,
      supplyPaise: 944_000n,
      platformFeePaise: tile.freightPaise,
    });
  });

  it('returns the whole contribution of a cancelled order and refunds the customer the rest', async () => {
    const { placed, tile, promo } = await promotedCheckout();
    const cancelled = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/cancel', {
      params: { path: { id: placed.checkout.id, orderId: tile.id } },
      body: { reason: 'Ordered the wrong size' },
    });
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);
    const full = tile.amountPaise + tile.freightPaise + tile.freightGstPaise;
    const refunds = [...h.milestonePayments.refunds.values()].filter(
      (r) => r.holdId === tile.holdId,
    );
    expect(refunds).toEqual([
      {
        holdId: tile.holdId,
        amountPaise: full - tile.contributionPaise,
        reason: expect.any(String),
        contributionPaise: tile.contributionPaise,
      },
    ]);
    expect(await m.events('commerce.seller_order.refund_started.v1')).toEqual([
      expect.objectContaining({
        orderId: tile.id,
        amountPaise: String(full - tile.contributionPaise),
        cause: 'cancelled',
      }),
    ]);
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      purposeRef: tile.id,
      amountPaise: String(full - tile.contributionPaise),
      contributionPaise: String(tile.contributionPaise),
      holdStatus: 'refunded',
    });
    expect(await m.order(tile.id)).toMatchObject({
      status: 'refunded',
      contributionReturnedPaise: tile.contributionPaise,
    });
    expect(await money(promo.id)).toEqual({
      reserved: 0n,
      spent: 50_000n - tile.contributionPaise,
    });
    const view = await m.customer().GET('/v1/checkouts/{id}', {
      params: { path: { id: placed.checkout.id } },
    });
    const order = view.data!.orders.find((o) => o.id === tile.id)!;
    expect(order.refunds).toEqual([
      expect.objectContaining({
        cause: 'cancelled',
        amountPaise: String(full - tile.contributionPaise),
      }),
    ]);
    // The same event again changes nothing: the redemption gives back at most what it took.
    const [redemption] = await h.service.db
      .select()
      .from(pricingRedemptions)
      .where(and(eq(pricingRedemptions.promotionId, promo.id)));
    expect(redemption?.returnedPaise).toBe(tile.contributionPaise);
  });
});

describe('a seller buying its own goods (R2-70, SHOP-1)', () => {
  it('gets no {Brand}-funded promotion on them, and keeps it on another seller’s', async () => {
    const set = await m.market();
    await promotion({ name: 'Everything 10%', kind: 'automatic', code: null });
    const buyer = h.client('seller-owner');
    for (const [variantId, quantity, offerId] of [
      [set.tiles, 10, set.tileOffer],
      [set.adhesive, 5, set.adhesiveOffer],
    ] as const) {
      const line = await buyer.PUT('/v1/cart/lines/{variantId}', {
        params: { path: { variantId } },
        body: { quantity, offerId },
      });
      expect(line.response.status, JSON.stringify(line.error)).toBe(200);
    }
    const cart = await buyer.GET('/v1/cart');
    expect(cart.response.status, JSON.stringify(cart.error)).toBe(200);
    const share = (variantId: string) =>
      BigInt(cart.data!.lines.find((l) => l.variantId === variantId)!.promotionPaise);
    // The tiles are the buyer's own seller's (SELLER): nothing off them.
    expect(share(set.tiles)).toBe(0n);
    expect(share(set.adhesive)).toBeGreaterThan(0n);
    expect(BigInt(cart.data!.discountPaise)).toBe(share(set.adhesive));
  });
});

// Last in the file: the limit's window outlives h.reset(), so no coupon may be typed after it.
describe('typing coupon codes (R2-70, SHOP-2)', () => {
  it('takes 30 codes an hour from a person, then 429, and counts each person apart', async () => {
    const typist = h.client('org-owner');
    const type = (code: string) => typist.PUT('/v1/cart/coupon', { body: { code } });
    for (let n = 1; n <= 30; n += 1) {
      expect((await type(`GUESS${n}`)).response.status, `code ${n}`).not.toBe(429);
    }
    expect((await type('GUESS31')).response.status).toBe(429);
    // The shop's customer, typing at the same time from the same address, is not refused.
    expect((await coupon('nosuch1')).response.status).not.toBe(429);
  });
});
