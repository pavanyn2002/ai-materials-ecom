// Checkout recovery (docs/design/marketplace-orders.md §11; plan TD-07): two buyers after the
// last 20 units never oversell them; a duplicate submit, a failed payment and an abandoned
// checkout hold stock once and let it go cleanly; a payment whose event comes after the stock
// hold lapsed is fulfilled only from stock taken again, else refunded while the rest of the
// checkout stands; Payments' events arriving twice or out of order have one effect; a crash
// between the payment and the order's update is recovered by redelivery or by the sweep; and a
// seller rejecting one part of a paid two-supplier checkout leaves the other standing.
import { randomUUID } from 'node:crypto';
import type { KnownEvent } from '@platform/contracts';
import { auditLog } from '@platform/db-kit';
import { eq } from 'drizzle-orm';
import { AppError } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  commerceCheckoutRecoveries,
  commerceCheckouts,
  commercePriceItems,
  commerceStockMovements,
  commerceStockReservations,
} from './schema';
import { reservationRef } from '../src/modules/commerce';
import { CUSTOMER, SELLER, SITE } from './commerce-fixtures';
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
  h.checkoutPayments.processing.clear();
});

const OUTSIDER = 'usr_01M4T0000000000000OUTSIDER';
const OUTSIDER_SITE = 'adr_01M4T000000000000000ADDR02';
const MINUTE = 60_000;
/** The fake's payment windows end on 1 January 2100: eleven minutes later a checkout is silent. */
const SILENT = new Date('2100-01-01T00:11:00.000Z');

const stockOf = async (offerId: string) => {
  const [row] = await h.service.db
    .select()
    .from(commercePriceItems)
    .where(eq(commercePriceItems.id, offerId));
  return { onHand: row!.stockOnHand, reserved: row!.stockReserved };
};
const checkoutRow = async (id: string) =>
  (await h.service.db.select().from(commerceCheckouts).where(eq(commerceCheckouts.id, id)))[0]!;
const audits = (action: string) =>
  h.service.db.select().from(auditLog).where(eq(auditLog.action, action));
const recoveries = () => h.service.db.select().from(commerceCheckoutRecoveries);
const heldReservations = () =>
  h.service.db
    .select()
    .from(commerceStockReservations)
    .where(eq(commerceStockReservations.status, 'held'));
const refundOf = (holdId: string) =>
  [...h.milestonePayments.refunds.values()].find((r) => r.holdId === holdId);
const holdOf = (row: { amountPaise: bigint; freightPaise: bigint; freightGstPaise: bigint }) =>
  row.amountPaise + row.freightPaise + row.freightGstPaise;

/** A second buyer with a site of their own and the same offer in their cart. */
async function outsiderWants(variantId: string, quantity: number, offerId: string) {
  await m.commerce().cart.set(OUTSIDER, { variantId, quantity, offerId }, null);
  h.addresses.set(OUTSIDER_SITE, {
    id: OUTSIDER_SITE,
    ownerId: OUTSIDER,
    line1: '9 MG Road',
    line2: null,
    landmark: null,
    city: 'Bengaluru',
    stateCode: 'KA',
    pincode: '560001',
    contactName: null,
  });
}
const checkOutAs = (token: 'customer' | 'outsider', key = randomUUID()) =>
  (token === 'customer' ? m.customer() : h.client('outsider')).POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': key } },
    body: { addressId: token === 'customer' ? SITE : OUTSIDER_SITE, contact: CONTACT },
  });
const giveUp = (id: string, client = m.customer()) =>
  client.POST('/v1/checkouts/{id}/cancel', { params: { path: { id } } });
const held = (order: { id: string; holdId: string }) =>
  m.paymentEvent('payments.hold.held.v1', { holdId: order.holdId, purposeRef: order.id });
const expired = (order: { id: string; holdId: string; intentId: string }) =>
  m.paymentEvent('payments.intent.expired.v1', {
    intentId: order.intentId,
    holdId: order.holdId,
    purposeRef: order.id,
  });

/** The two-seller checkout, placed and not yet paid. */
async function openCheckout() {
  const set = await m.market();
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  const { checkout } = await m.checkOut();
  const rows = await Promise.all(checkout.orders.map((o) => m.order(o.id)));
  const tile = rows.find((o) => o.sellerOrgId === SELLER)!;
  const glue = rows.find((o) => o.sellerOrgId === SELLER_TWO)!;
  return { ...set, checkout, tile, glue };
}

/** Another buyer's checkout holds 55 of the 60 boxes of tiles: 5 are left for anyone else. */
async function takeMeanwhile(tiles: string, tileOffer: string) {
  await outsiderWants(tiles, 55, tileOffer);
  const placed = await checkOutAs('outsider');
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 55 });
}

/** The stock holds lapse (35 minutes) before Payments' event about the capture arrives. */
async function lapseHolds() {
  h.clock.advance(36 * MINUTE);
  await m.commerce().stock.releaseExpired();
}

describe('two buyers and the last 20 units', () => {
  it('sells them once: one checkout holds them, the other is refused and keeps nothing', async () => {
    const set = await m.market();
    await m.addToCart(set.adhesive, 20, set.adhesiveOffer);
    await outsiderWants(set.adhesive, 20, set.adhesiveOffer);
    const results = await Promise.all([checkOutAs('customer'), checkOutAs('outsider')]);
    expect(results.map((r) => r.response.status).sort()).toEqual([201, 409]);
    const lost = results.find((r) => r.response.status === 409)!;
    expect(lost.error?.error.code).toBe('OUT_OF_STOCK');
    expect(await stockOf(set.adhesiveOffer)).toEqual({ onHand: 20, reserved: 20 });
    // The winner pays: the 20 are sold, none is left and none is still held.
    await m.pay(results.find((r) => r.response.status === 201)!.data!.checkout);
    expect(await stockOf(set.adhesiveOffer)).toEqual({ onHand: 0, reserved: 0 });
    // The loser cannot have them now either.
    const again = await (lost === results[0] ? checkOutAs('customer') : checkOutAs('outsider'));
    expect(again.response.status).toBe(422);
    expect(await stockOf(set.adhesiveOffer)).toEqual({ onHand: 0, reserved: 0 });
  });

  it('never holds more than there is, however many reserve at once', async () => {
    const set = await m.market();
    const actor = { type: 'user' as const, id: CUSTOMER };
    const tries = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        m
          .commerce()
          .stock.reserve({ offerId: set.adhesiveOffer, quantity: 5, ref: `race:${i}` }, actor),
      ),
    );
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(4);
    for (const t of tries) {
      if (t.status === 'rejected') expect(t.reason).toMatchObject({ code: 'OUT_OF_STOCK' });
    }
    expect(await stockOf(set.adhesiveOffer)).toEqual({ onHand: 20, reserved: 20 });
  });

  it('lets go at once of what a refused checkout had already held', async () => {
    const set = await m.market();
    await m.addToCart(set.adhesive, 20, set.adhesiveOffer);
    // The other buyer's cart: tiles there are plenty of, and the same last 20 bags.
    await outsiderWants(set.tiles, 5, set.tileOffer);
    await m
      .commerce()
      .cart.set(
        OUTSIDER,
        { variantId: set.adhesive, quantity: 20, offerId: set.adhesiveOffer },
        null,
      );
    const [mine, theirs] = await Promise.all([checkOutAs('customer'), checkOutAs('outsider')]);
    const statuses = [mine.response.status, theirs.response.status];
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    // Refused where it was found out: when the stock was held (409) or already at pricing (422).
    expect(statuses.filter((s) => s === 409 || s === 422)).toHaveLength(1);
    // The tiles are held only if their buyer's whole checkout went through.
    expect(await stockOf(set.tileOffer)).toEqual({
      onHand: 60,
      reserved: theirs.response.status === 201 ? 5 : 0,
    });
    expect(await stockOf(set.adhesiveOffer)).toEqual({ onHand: 20, reserved: 20 });
    expect(await heldReservations()).toHaveLength(theirs.response.status === 201 ? 2 : 1);
  });
});

describe('a checkout submitted twice, paid late or given up', () => {
  it('holds stock once for a duplicate submit, at the same moment or later', async () => {
    const set = await m.market();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const key = randomUUID();
    const both = await Promise.all([checkOutAs('customer', key), checkOutAs('customer', key)]);
    // The second waits on the key and replays the first: both answer 201 with one checkout.
    expect(both.map((r) => r.response.status)).toEqual([201, 201]);
    const id = both[0]!.data!.checkout.id;
    expect(both[1]!.data!.checkout.id).toBe(id);
    const later = await checkOutAs('customer', key);
    expect(later.response.status).toBe(201);
    expect(later.data!.checkout.id).toBe(id);
    const mine = await h.service.db
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.customerId, CUSTOMER));
    expect(mine).toHaveLength(1);
    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 60, reserved: 10 });
    expect(await heldReservations()).toHaveLength(1);
  });

  it('keeps the checkout and its stock when a payment fails: the same intent is paid again', async () => {
    const { checkout, tileOffer } = await openCheckout();
    const pay = () =>
      m.customer().POST('/v1/checkouts/{id}/pay', { params: { path: { id: checkout.id } } });
    const first = await pay();
    const second = await pay();
    expect(first.response.status).toBe(200);
    expect(second.data?.intentId).toBe(first.data?.intentId);
    expect(h.checkoutPayments.opened.size).toBe(1);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 10 });
    await m.pay(checkout);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
  });

  it('releases an abandoned checkout at once: the intent closed, the stock free, the cart kept', async () => {
    const { checkout, tile, glue, tileOffer, adhesiveOffer } = await openCheckout();
    const done = await giveUp(checkout.id);
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(done.data).toMatchObject({ id: checkout.id, status: 'lapsed' });
    expect(await h.checkoutPayments.intentState(tile.intentId)).toBe('expired');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await stockOf(adhesiveOffer)).toEqual({ onHand: 20, reserved: 0 });
    for (const id of [tile.id, glue.id]) {
      expect(await m.order(id)).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'customer',
        cancelReason: 'checkout_abandoned',
      });
    }
    expect((await m.customer().GET('/v1/cart', {})).data?.lines).toHaveLength(2);
    expect(await m.events('commerce.checkout.lapsed.v1')).toHaveLength(1);
    // Payments' own events about the closed intent, and a repeat, change nothing.
    await expired(tile);
    await expired(glue);
    expect((await giveUp(checkout.id)).response.status).toBe(200);
    expect(await m.events('commerce.checkout.lapsed.v1')).toHaveLength(1);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    const pay = await m
      .customer()
      .POST('/v1/checkouts/{id}/pay', { params: { path: { id: checkout.id } } });
    expect(pay.error?.error.code).toBe('ORDER_NOT_PAYABLE');
  });

  it('refuses to give up another’s checkout, a paid one, and one being paid', async () => {
    const { checkout, tile, tileOffer } = await openCheckout();
    const theirs = await giveUp(checkout.id, h.client('outsider'));
    expect(theirs.response.status).toBe(404);
    // A payment has arrived and waits to be processed: nothing is released under it.
    h.checkoutPayments.processing.add(tile.intentId);
    expect((await giveUp(checkout.id)).error?.error.code).toBe('PAYMENT_PROCESSING');
    h.checkoutPayments.processing.clear();
    h.checkoutPayments.settle(tile.intentId, 'captured');
    expect((await giveUp(checkout.id)).error?.error.code).toBe('INTENT_PAID');
    expect((await checkoutRow(checkout.id)).status).toBe('pending_payment');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 10 });
    await m.pay(checkout);
    expect((await giveUp(checkout.id)).error?.error.code).toBe('CHECKOUT_PAID');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
  });
});

describe('a payment whose event comes after the stock hold lapsed', () => {
  it('takes the stock again when it is still there, and asks the seller as usual', async () => {
    const { checkout, tile, glue, tileOffer, adhesiveOffer } = await openCheckout();
    await lapseHolds();
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    await m.pay(checkout);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
    expect(await stockOf(adhesiveOffer)).toEqual({ onHand: 15, reserved: 0 });
    for (const id of [tile.id, glue.id]) expect((await m.order(id)).status).toBe('paid');
    expect(await m.events('commerce.seller_order.paid.v1')).toHaveLength(2);
    expect(await audits('commerce.seller_order.stock_retaken')).toHaveLength(2);
    expect(await recoveries()).toEqual([]);
    // The offer's history reads as any checkout's: held, released, held again, sold.
    const [reservation] = await h.service.db
      .select()
      .from(commerceStockReservations)
      .where(eq(commerceStockReservations.ref, reservationRef(tile.id, 1)));
    expect(reservation).toMatchObject({ status: 'sold', counted: true });
    const moves = await h.service.db
      .select()
      .from(commerceStockMovements)
      .where(eq(commerceStockMovements.reservationId, reservation!.id));
    expect(moves.map((x) => x.kind).sort()).toEqual(['released', 'reserved', 'reserved', 'sold']);
    // A cancellation puts the retaken units back like any sold ones.
    const cancelled = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/cancel', {
      params: { path: { id: checkout.id, orderId: tile.id } },
      body: { reason: 'Ordered the wrong size' },
    });
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect((await m.accept(glue.id)).status).toBe('confirmed');
  });

  it('never sells what another checkout holds: the part is refunded, the rest stands', async () => {
    const { checkout, tile, glue, tileOffer, adhesiveOffer, tiles } = await openCheckout();
    await lapseHolds();
    // Meanwhile another buyer's checkout holds 55 of the 60 boxes: 5 are left, 10 were paid for.
    await takeMeanwhile(tiles, tileOffer);
    await m.pay(checkout);
    // Nothing of the other buyer's was sold or released.
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 55 });
    expect(await stockOf(adhesiveOffer)).toEqual({ onHand: 15, reserved: 0 });
    // The short part is paid (its hold is held) but its seller is not asked, and cannot accept.
    expect((await m.order(tile.id)).status).toBe('paid');
    expect((await m.events('commerce.seller_order.paid.v1')).map((e) => e.orderId)).toEqual([
      glue.id,
    ]);
    expect(await recoveries()).toEqual([
      expect.objectContaining({
        orderId: tile.id,
        checkoutId: checkout.id,
        kind: 'stock_short',
        status: 'open',
        detail: { lines: [{ lineNo: 1, quantity: 10 }] },
      }),
    ]);
    const accept = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: SELLER, id: tile.id } },
      body: {},
    });
    expect(accept.error?.error.code).toBe('STOCK_SHORT');
    expect(h.logistics.bookings.size).toBe(0);
    // A repeat of the event opens no second case.
    await held(tile);
    expect(await recoveries()).toHaveLength(1);

    // The sweep cancels it for the system and refunds exactly what its hold holds.
    await m.commerce().sweep();
    const row = await m.order(tile.id);
    expect(row).toMatchObject({
      status: 'refunding',
      cancelledBy: 'system',
      cancelReason: 'stock_unavailable',
    });
    expect(refundOf(row.holdId)?.amountPaise).toBe(holdOf(row));
    expect(refundOf(glue.holdId)).toBeUndefined();
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 55 });
    expect(await recoveries()).toEqual([
      expect.objectContaining({ orderId: tile.id, status: 'recovered', attempts: 0 }),
    ]);
    // The customer sees the refund and when to expect it; the rest of the order stands.
    const view = await m
      .customer()
      .GET('/v1/checkouts/{id}', { params: { path: { id: checkout.id } } });
    expect(view.data?.status).toBe('paid');
    const part = view.data!.orders.find((o) => o.id === tile.id)!;
    expect(part).toMatchObject({ status: 'refunding', cancelReason: 'stock_unavailable' });
    expect(part.refunds).toEqual([
      expect.objectContaining({ cause: 'cancelled', amountPaise: String(holdOf(row)) }),
    ]);
    expect((await m.accept(glue.id)).status).toBe('confirmed');
    // Another run does nothing more.
    await m.commerce().sweep();
    expect(h.milestonePayments.refunds.size).toBe(1);
  });

  it('waits out a Payments outage without using up its tries, then hands a refusal to Ops', async () => {
    const { checkout, tile, tileOffer, tiles } = await openCheckout();
    await lapseHolds();
    await takeMeanwhile(tiles, tileOffer);
    await m.pay(checkout);
    // Payments down: asked again after each wait, however long the outage, and never to Ops.
    h.milestonePayments.down = true;
    for (let run = 1; run <= 7; run += 1) {
      await m.commerce().checkoutRecovery.sweep();
      expect((await recoveries())[0]).toMatchObject({
        attempts: 0,
        lastError: 'PAYMENTS_UNAVAILABLE',
        status: 'open',
      });
      h.clock.advance(15 * MINUTE);
    }
    h.milestonePayments.down = false;
    // Payments refuses outright: each try counts, and the fifth hands it to Ops.
    const heldPaise = h.milestonePayments.heldPaise;
    h.milestonePayments.heldPaise = async () => {
      throw new AppError('HOLD_NOT_FOUND', 404, 'No such hold.');
    };
    try {
      for (let run = 1; run <= 5; run += 1) {
        await m.commerce().checkoutRecovery.sweep();
        expect((await recoveries())[0]).toMatchObject({
          attempts: run,
          lastError: 'HOLD_NOT_FOUND',
          status: run < 5 ? 'open' : 'review',
        });
        // A run before the wait is over tries nothing.
        await m.commerce().checkoutRecovery.sweep();
        expect((await recoveries())[0]!.attempts).toBe(run);
        h.clock.advance(15 * MINUTE);
      }
    } finally {
      h.milestonePayments.heldPaise = heldPaise;
    }
    expect((await m.order(tile.id)).status).toBe('paid');

    const listed = await m.admin().GET('/admin/seller-orders/recoveries', {
      params: { query: { status: 'review' } },
    });
    expect(listed.response.status, JSON.stringify(listed.error)).toBe(200);
    expect(listed.data?.recoveries).toEqual([
      expect.objectContaining({
        orderId: tile.id,
        checkoutId: checkout.id,
        kind: 'stock_short',
        status: 'review',
        sellerOrgId: SELLER,
        orderStatus: 'paid',
        shortLines: [{ lineNo: 1, quantity: 10 }],
        attempts: 5,
        lastError: 'HOLD_NOT_FOUND',
      }),
    ]);
    // Staff of another city see none of it, and cannot close it (cities.md C7).
    const elsewhere = await h.client('staff-hyderabad').GET('/admin/seller-orders/recoveries', {});
    expect(elsewhere.response.status).toBe(200);
    expect(elsewhere.data?.recoveries).toEqual([]);
    const closeIt = (client = m.admin()) =>
      client.POST('/admin/seller-orders/{id}/recovery/close', {
        params: { path: { id: tile.id } },
        body: { kind: 'stock_short', note: 'Refunded by hand' },
      });
    expect((await closeIt(h.client('staff-hyderabad'))).response.status).toBe(404);
    // A short order still paid is never closed by hand: its seller could then accept stock that
    // is not there. It stays refused to the seller whatever its case's state.
    expect((await closeIt()).error?.error.code).toBe('RECOVERY_ORDER_NOT_REFUNDED');
    expect((await recoveries())[0]!.status).toBe('review');
    const accept = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: SELLER, id: tile.id } },
      body: {},
    });
    expect(accept.error?.error.code).toBe('STOCK_SHORT');
    // Not for a seller, a customer or staff without Commerce's permission.
    for (const client of [m.seller(), m.customer(), h.client('staff-privacy-reader')]) {
      const refused = await client.GET('/admin/seller-orders/recoveries', {});
      expect(refused.response.status).toBe(403);
    }
    // Ops cancel it for the seller: the next run finds its refund under way.
    const cancelled = await m.admin().POST('/admin/seller-orders/{id}/cancel', {
      params: { path: { id: tile.id } },
      body: { reason: 'Stock had gone when the payment arrived' },
    });
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);
    await m.commerce().checkoutRecovery.sweep();
    expect((await recoveries())[0]).toMatchObject({ status: 'recovered' });
    expect((await closeIt()).error?.error.code).toBe('RECOVERY_NOT_IN_REVIEW');
  });

  it('refunds a two-line order with one line short, the retaken line back on the shelf', async () => {
    const set = await m.market();
    // One seller, one origin, two lines: tiles and a second product of the same seller.
    const groutOffer = await m.offer(SELLER, set.adhesive, set.blr1, {
      pricePaise: '30000',
      unit: 'BAG',
      stock: 8,
    });
    await m.addToCart(set.tiles, 10, set.tileOffer);
    await m.addToCart(set.adhesive, 6, groutOffer);
    const { checkout } = await m.checkOut();
    expect(checkout.orders).toHaveLength(1);
    const order = await m.order(checkout.orders[0]!.id);
    expect(order.lines).toHaveLength(2);
    const tileLine = order.lines.find((l) => l.priceItemId === set.tileOffer)!;
    const groutLine = order.lines.find((l) => l.priceItemId === groutOffer)!;
    await lapseHolds();
    // The seller's count of the second product came down meanwhile: 4 left, 6 were paid for.
    await h.service.db
      .update(commercePriceItems)
      .set({ stockOnHand: 4 })
      .where(eq(commercePriceItems.id, groutOffer));
    await m.pay(checkout);
    // The tiles were taken again and sold; the second line is short, and nothing of it moved.
    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 50, reserved: 0 });
    expect(await stockOf(groutOffer)).toEqual({ onHand: 4, reserved: 0 });
    expect(await recoveries()).toEqual([
      expect.objectContaining({
        orderId: order.id,
        kind: 'stock_short',
        status: 'open',
        detail: { lines: [{ lineNo: groutLine.lineNo, quantity: 6 }] },
      }),
    ]);
    expect(await m.events('commerce.seller_order.paid.v1')).toEqual([]);
    await m.commerce().sweep();
    const row = await m.order(order.id);
    expect(row).toMatchObject({ status: 'refunding', cancelReason: 'stock_unavailable' });
    // The whole order's hold goes back, and the retaken tiles are on the shelf again.
    expect(refundOf(row.holdId)?.amountPaise).toBe(holdOf(row));
    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await stockOf(groutOffer)).toEqual({ onHand: 4, reserved: 0 });
    const [retaken] = await h.service.db
      .select()
      .from(commerceStockReservations)
      .where(eq(commerceStockReservations.ref, reservationRef(order.id, tileLine.lineNo)));
    expect(retaken).toMatchObject({ status: 'sold' });
    expect((await recoveries())[0]).toMatchObject({ status: 'recovered' });
  });
});

describe('Payments’ events twice and out of order', () => {
  it('applies a capture once, and ignores an expiry that follows it', async () => {
    const { checkout, tile, glue, tileOffer } = await openCheckout();
    await held(tile);
    await held(tile);
    await expired(tile);
    await held(glue);
    await held(glue);
    await expired(glue);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
    for (const id of [tile.id, glue.id]) expect((await m.order(id)).status).toBe('paid');
    expect((await checkoutRow(checkout.id)).status).toBe('paid');
    expect(await m.events('commerce.seller_order.paid.v1')).toHaveLength(2);
    expect(await m.events('commerce.checkout.paid.v2')).toHaveLength(1);
    expect(await m.events('commerce.checkout.lapsed.v1')).toEqual([]);
    // Sold stock is never released: not by its reference, not by the expiry sweep.
    await expect(
      m.commerce().stock.release(reservationRef(tile.id, 1), null),
    ).rejects.toMatchObject({ code: 'RESERVATION_SOLD' });
    h.clock.advance(36 * MINUTE);
    await m.commerce().stock.releaseExpired();
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
    expect(await recoveries()).toEqual([]);
  });

  it('sells nothing for a capture after the lapse, and shows it to Ops, who close it', async () => {
    const { checkout, tile, glue, tileOffer } = await openCheckout();
    await expired(tile);
    await expired(glue);
    await expired(tile);
    expect((await checkoutRow(checkout.id)).status).toBe('lapsed');
    await held(tile);
    await held(tile);
    expect(await m.order(tile.id)).toMatchObject({ status: 'cancelled', cancelledBy: 'system' });
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await m.events('commerce.seller_order.paid.v1')).toEqual([]);
    expect(await m.events('commerce.checkout.lapsed.v1')).toHaveLength(1);
    expect(await recoveries()).toEqual([
      expect.objectContaining({
        orderId: tile.id,
        kind: 'payment_unmatched',
        status: 'review',
        detail: { holdId: tile.holdId, why: 'order_cancelled' },
      }),
    ]);
    // The sweep leaves a review to Ops.
    await m.commerce().checkoutRecovery.sweep();
    expect((await recoveries())[0]!.status).toBe('review');
    const close = (client = m.admin()) =>
      client.POST('/admin/seller-orders/{id}/recovery/close', {
        params: { path: { id: tile.id } },
        body: { kind: 'payment_unmatched', note: 'Payments refunded it as a late payment' },
      });
    expect((await close(m.seller())).response.status).toBe(403);
    expect((await close(m.customer())).response.status).toBe(403);
    const closed = await close();
    expect(closed.response.status, JSON.stringify(closed.error)).toBe(200);
    expect(closed.data).toEqual({ status: 'closed' });
    expect((await close()).data).toEqual({ status: 'closed' });
    const [row] = await recoveries();
    expect(row).toMatchObject({ status: 'closed', note: 'Payments refunded it as a late payment' });
    expect(row!.resolvedBy).not.toBeNull();
    // The note stays on the case: the audit row carries none of its text.
    const [audited] = await audits('commerce.checkout_recovery.closed');
    expect(JSON.stringify(audited)).not.toContain('late payment');
  });

  it('sells nothing for a hold the order never asked for', async () => {
    const { tile, tileOffer } = await openCheckout();
    await m.paymentEvent('payments.hold.held.v1', {
      holdId: 'hold_S0000000000000000000000999',
      purposeRef: tile.id,
    });
    expect((await m.order(tile.id)).status).toBe('pending_payment');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 10 });
    expect(await recoveries()).toEqual([
      expect.objectContaining({
        kind: 'payment_unmatched',
        status: 'review',
        detail: { holdId: 'hold_S0000000000000000000000999', why: 'other_hold' },
      }),
    ]);
    // Its own hold still pays it.
    await held(tile);
    expect((await m.order(tile.id)).status).toBe('paid');
  });

  it('brings a second unmatched hold of the same order to Ops, reopening a closed case', async () => {
    const { tile } = await openCheckout();
    const stray = (n: number) => `hold_S000000000000000000000099${n}`;
    const arrives = (holdId: string) =>
      m.paymentEvent('payments.hold.held.v1', { holdId, purposeRef: tile.id });
    await arrives(stray(1));
    const close = () =>
      m.admin().POST('/admin/seller-orders/{id}/recovery/close', {
        params: { path: { id: tile.id } },
        body: { kind: 'payment_unmatched', note: 'Finance refunded the first hold' },
      });
    expect((await close()).data).toEqual({ status: 'closed' });
    // The same hold again changes nothing; another one reopens the case with both named.
    await arrives(stray(1));
    expect((await recoveries())[0]!.status).toBe('closed');
    await arrives(stray(2));
    await arrives(stray(2));
    const [row] = await recoveries();
    expect(row).toMatchObject({
      status: 'review',
      resolvedAt: null,
      resolvedBy: null,
      detail: {
        holdId: stray(1),
        why: 'other_hold',
        otherHolds: [{ holdId: stray(2), why: 'other_hold' }],
      },
    });
    const listed = await m.admin().GET('/admin/seller-orders/recoveries', {});
    expect(listed.data?.recoveries[0]).toMatchObject({
      holdId: stray(1),
      otherHolds: [{ holdId: stray(2), why: 'other_hold' }],
    });
    expect((await close()).data).toEqual({ status: 'closed' });
  });

  it('counts a note in characters, as the database does', async () => {
    const { tile } = await openCheckout();
    await m.paymentEvent('payments.hold.held.v1', {
      holdId: 'hold_S0000000000000000000000999',
      purposeRef: tile.id,
    });
    const close = (note: string) =>
      m.admin().POST('/admin/seller-orders/{id}/recovery/close', {
        params: { path: { id: tile.id } },
        body: { kind: 'payment_unmatched', note },
      });
    // Two characters, though three UTF-16 units: refused as too short, not a server error.
    expect((await close('a\u{1F600}')).response.status).toBe(400);
    expect((await close('ab')).response.status).toBe(400);
    expect((await close('x'.repeat(501))).response.status).toBe(400);
    expect((await close('ok\u{1F600}')).response.status).toBe(200);
  });
});

describe('a crash between the payment and the order’s update', () => {
  it('leaves nothing half-done: the event is applied whole when it is delivered again', async () => {
    const { checkout, tile, tileOffer } = await openCheckout();
    const event = {
      type: 'payments.hold.held.v1',
      data: { purpose: 'order', holdId: tile.holdId, purposeRef: tile.id },
    } as unknown as KnownEvent;
    await expect(
      h.service.db.transaction(async (tx) => {
        await m.commerce().handleEvent(event, tx);
        throw new Error('the consumer died before it committed');
      }),
    ).rejects.toThrow('the consumer died');
    expect((await m.order(tile.id)).status).toBe('pending_payment');
    expect((await checkoutRow(checkout.id)).status).toBe('pending_payment');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 10 });
    expect(await m.events('commerce.seller_order.paid.v1')).toEqual([]);
    await m.commerce().handleEvent(event);
    expect((await m.order(tile.id)).status).toBe('paid');
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
  });

  it('asks Payments about a checkout that heard nothing, and applies a capture', async () => {
    const { checkout, tile, glue, tileOffer, adhesiveOffer } = await openCheckout();
    h.checkoutPayments.settle(tile.intentId, 'captured');
    // Not before the time to pay ended and ten minutes more.
    h.clock.set(new Date(SILENT.getTime() - 2 * MINUTE));
    await m.commerce().sweep();
    expect((await checkoutRow(checkout.id)).status).toBe('pending_payment');
    // Payments down: asked again on the next run.
    h.clock.set(SILENT);
    h.checkoutPayments.down = true;
    await m.commerce().checkoutRecovery.sweep();
    expect((await checkoutRow(checkout.id)).status).toBe('pending_payment');
    h.checkoutPayments.down = false;
    // The failed ask is on record, and the checkout is not asked about again before the wait.
    expect(await audits('commerce.checkout.reconcile_failed')).toEqual([
      expect.objectContaining({ after: { code: 'PAYMENTS_UNAVAILABLE' } }),
    ]);
    await m.commerce().sweep();
    expect((await checkoutRow(checkout.id)).status).toBe('pending_payment');
    h.clock.advance(15 * MINUTE);
    await m.commerce().sweep();
    expect((await checkoutRow(checkout.id)).status).toBe('paid');
    for (const id of [tile.id, glue.id]) expect((await m.order(id)).status).toBe('paid');
    // The holds had lapsed long before: the stock was there, so it was taken again and sold.
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
    expect(await stockOf(adhesiveOffer)).toEqual({ onHand: 15, reserved: 0 });
    expect(await m.events('commerce.checkout.paid.v2')).toHaveLength(1);
    expect(await audits('commerce.checkout.reconciled')).toHaveLength(1);
    // The events, when they do arrive, change nothing.
    await held(tile);
    await held(glue);
    expect(await m.events('commerce.seller_order.paid.v1')).toHaveLength(2);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
  });

  it('lapses a silent checkout Payments says expired, and leaves an open intent alone', async () => {
    const { checkout, tile, glue, tileOffer } = await openCheckout();
    h.clock.set(SILENT);
    // Still `created` at Payments (its own expiry has not run): nothing is decided here.
    await m.commerce().checkoutRecovery.sweep();
    expect((await checkoutRow(checkout.id)).status).toBe('pending_payment');
    // Nor on a state Commerce does not know: only an explicit answer is acted on.
    h.clock.advance(15 * MINUTE);
    h.checkoutPayments.settle(tile.intentId, 'refunded' as never);
    await m.commerce().checkoutRecovery.sweep();
    expect((await checkoutRow(checkout.id)).status).toBe('pending_payment');
    for (const id of [tile.id, glue.id]) {
      expect((await m.order(id)).status).toBe('pending_payment');
    }
    h.clock.advance(15 * MINUTE);
    h.checkoutPayments.settle(tile.intentId, 'expired');
    await m.commerce().checkoutRecovery.sweep();
    expect((await checkoutRow(checkout.id)).status).toBe('lapsed');
    for (const id of [tile.id, glue.id]) {
      expect(await m.order(id)).toMatchObject({
        status: 'cancelled',
        cancelReason: 'payment_lapsed',
      });
    }
    expect(await heldReservations()).toEqual([]);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await m.events('commerce.checkout.lapsed.v1')).toHaveLength(1);
  });
});

describe('silent checkouts in turn', () => {
  it('pays the held part first and cancels a part whose hold holds nothing, for Ops to see', async () => {
    const { checkout, tile, glue, tileOffer, adhesiveOffer } = await openCheckout();
    h.checkoutPayments.settle(tile.intentId, 'captured');
    // Captured, yet the tiles' hold holds nothing now (given back at Payments since).
    h.milestonePayments.refunds.set('given-back', {
      holdId: tile.holdId,
      amountPaise: holdOf(tile),
      reason: 'finance',
    });
    h.clock.set(SILENT);
    await m.commerce().sweep();
    expect((await checkoutRow(checkout.id)).status).toBe('paid');
    expect((await m.order(glue.id)).status).toBe('paid');
    expect(await m.order(tile.id)).toMatchObject({ status: 'cancelled', cancelledBy: 'system' });
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await stockOf(adhesiveOffer)).toEqual({ onHand: 15, reserved: 0 });
    expect(await m.events('commerce.checkout.lapsed.v1')).toEqual([]);
    expect(await m.events('commerce.checkout.paid.v2')).toHaveLength(1);
    expect(await recoveries()).toEqual([
      expect.objectContaining({
        orderId: tile.id,
        kind: 'payment_unmatched',
        status: 'review',
        detail: { holdId: tile.holdId, why: 'not_held' },
      }),
    ]);
  });

  it('asks about the least recently asked first, so stuck checkouts do not starve newer ones', async () => {
    const set = await m.market();
    const place = async () => {
      await m.addToCart(set.tiles, 1, set.tileOffer);
      const { checkout } = await m.checkOut();
      return { checkout, order: await m.order(checkout.orders[0]!.id) };
    };
    const first = await place();
    const second = await place();
    const third = await place();
    const all = [first, second, third].map((c) => c.order.intentId);
    h.clock.set(SILENT);
    const asked: string[] = [];
    const intentState = h.checkoutPayments.intentState;
    h.checkoutPayments.intentState = async (intentId: string) => {
      asked.push(intentId);
      return intentState(intentId);
    };
    try {
      // A batch of two: the two oldest are asked (still `created`), the third waits its turn.
      await m.commerce().checkoutRecovery.sweep(2);
      expect(asked).toHaveLength(2);
      expect(new Set(asked).size).toBe(2);
      // The next run asks the one not asked yet, not the same two again.
      await m.commerce().checkoutRecovery.sweep(2);
      expect([...asked].sort()).toEqual([...all].sort());
      // Within the wait nobody is asked again.
      await m.commerce().checkoutRecovery.sweep(2);
      expect(asked).toHaveLength(3);
      // After it, those asked first come first again.
      h.clock.advance(15 * MINUTE);
      await m.commerce().checkoutRecovery.sweep(2);
      expect(asked.slice(3).sort()).toEqual(asked.slice(0, 2).sort());
    } finally {
      h.checkoutPayments.intentState = intentState;
    }
  });
});

describe('one supplier of two rejects its part of a paid checkout', () => {
  it('refunds that part to its source with the stock back, and the other part goes on', async () => {
    const { placed, tileOrder, adhesiveOrder, tileOffer, adhesiveOffer } = await m.paidCheckout();
    const declined = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/decline', {
      params: { path: { orgId: SELLER, id: tileOrder } },
      body: { reason: 'That batch is damaged' },
    });
    expect(declined.response.status, JSON.stringify(declined.error)).toBe(200);
    const tile = await m.order(tileOrder);
    expect(tile).toMatchObject({ status: 'refunding', cancelledBy: 'seller' });
    // Exactly its own hold goes back; the other seller's is untouched.
    const glue = await m.order(adhesiveOrder);
    expect(refundOf(tile.holdId)?.amountPaise).toBe(holdOf(tile));
    expect(refundOf(glue.holdId)).toBeUndefined();
    expect(h.milestonePayments.refunds.size).toBe(1);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await stockOf(adhesiveOffer)).toEqual({ onHand: 15, reserved: 0 });
    // The other seller cannot touch the rejected part, nor the first the other's.
    const foreign = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/decline', {
      params: { path: { orgId: SELLER, id: adhesiveOrder } },
      body: { reason: 'Not mine to decline' },
    });
    expect(foreign.response.status).toBe(404);
    // The customer: the checkout stays paid, one part refunding with its date, one going on.
    const view = await m
      .customer()
      .GET('/v1/checkouts/{id}', { params: { path: { id: placed.checkout.id } } });
    expect(view.data?.status).toBe('paid');
    const parts = Object.fromEntries(view.data!.orders.map((o) => [o.id, o]));
    expect(parts[tileOrder]).toMatchObject({ status: 'refunding', cancelledBy: 'seller' });
    expect(parts[tileOrder]!.refunds).toEqual([
      expect.objectContaining({ cause: 'cancelled', amountPaise: String(holdOf(tile)) }),
    ]);
    expect(parts[adhesiveOrder]).toMatchObject({ status: 'paid', refunds: [] });
    // A repeat of the rejection refunds nothing more.
    await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/decline', {
      params: { path: { orgId: SELLER, id: tileOrder } },
      body: { reason: 'That batch is damaged' },
    });
    expect(h.milestonePayments.refunds.size).toBe(1);
    // Payments' refund lands; the other part is accepted and delivered as if alone.
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      purposeRef: tileOrder,
      amountPaise: String(holdOf(tile)),
      holdStatus: 'refunded',
    });
    expect((await m.order(tileOrder)).status).toBe('refunded');
    await m.accept(adhesiveOrder);
    await m.carry('2026-10-16T10:30:00.000Z');
    expect((await m.order(adhesiveOrder)).status).toBe('delivered');
    expect(h.milestonePayments.schedules.has(glue.holdId)).toBe(true);
    expect(h.milestonePayments.schedules.has(tile.holdId)).toBe(false);
    // A seller's rejection is no recovery case: the order's own refund carries it.
    expect(await recoveries()).toEqual([]);
  });
});

describe('giving up, many times', () => {
  it('limits how often one customer asks Payments to close an intent', async () => {
    const { checkout, tile } = await openCheckout();
    h.checkoutPayments.processing.add(tile.intentId);
    // Thirty an hour (the earlier tests' few count too): refused by Payments each time, then
    // not asked at all.
    const statuses: number[] = [];
    for (let i = 0; i < 31; i += 1) statuses.push((await giveUp(checkout.id)).response.status);
    const limited = statuses.indexOf(429);
    expect(limited).toBeGreaterThan(0);
    expect(statuses.slice(0, limited).every((s) => s === 409)).toBe(true);
    expect(statuses.slice(limited).every((s) => s === 429)).toBe(true);
  });
});
