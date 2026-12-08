// Marketplace orders (docs/design/marketplace-orders.md): the plan's verify (a two-seller order
// paid once → both delivered by the mock carrier → one return refunded to source → the other
// seller paid after its own window, never the returned one while its return is open), the cart
// priced on the server, stock never oversold, the payment window's lapse, the acceptance SLA,
// cancellation before dispatch, and Logistics' events driving dispatch and delivery.
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { commerceCheckouts, commercePriceItems, commerceStockReservations } from './schema';
import { CHECKOUTS_PER_HOUR, reservationRef } from '../src/modules/commerce';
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
});

/** The harness starts on Tuesday 13 October 2026, 11:30 IST; the mock carrier delivers Friday. */
const FRIDAY_AFTER_DELIVERY = '2026-10-16T10:30:00.000Z';
const DAY_MS = 86_400_000;
const stockOf = async (offerId: string) => {
  const [row] = await h.service.db
    .select()
    .from(commercePriceItems)
    .where(eq(commercePriceItems.id, offerId));
  return { onHand: row!.stockOnHand, reserved: row!.stockReserved };
};
const sellerView = (id: string) =>
  m.seller().GET('/v1/orgs/{orgId}/seller-orders/{id}', {
    params: { path: { orgId: SELLER, id } },
  });

describe('the plan’s verify', () => {
  it('two sellers paid once → delivered → one return refunded to source → the other paid after its window', async () => {
    const { placed, tileOrder, adhesiveOrder, tileOffer, adhesiveOffer, ...set } =
      await m.paidCheckout();
    // M1, M2: one intent, a hold per seller order of its goods and freight.
    const { checkout } = placed;
    expect(checkout.orders).toHaveLength(2);
    const total = checkout.orders.reduce((acc, o) => acc + BigInt(o.money.totalPaise), 0n);
    expect(BigInt(checkout.totals.totalPaise)).toBe(total);
    for (const o of checkout.orders) {
      expect(BigInt(o.money.totalPaise)).toBe(
        BigInt(o.money.goodsPaise) + BigInt(o.money.freightPaise) + BigInt(o.money.freightGstPaise),
      );
      expect(BigInt(o.money.freightPaise)).toBeGreaterThan(0n);
    }
    const opened = [...h.checkoutPayments.opened.values()][0]!;
    expect(opened.holds.map((x) => x.purposeRef).sort()).toEqual([tileOrder, adhesiveOrder].sort());
    // M3: the stock was held, then sold when paid; the cart is empty.
    expect(await stockOf(tileOffer)).toEqual({ onHand: 50, reserved: 0 });
    expect(await stockOf(adhesiveOffer)).toEqual({ onHand: 15, reserved: 0 });
    expect((await m.customer().GET('/v1/cart', {})).data?.lines).toEqual([]);
    const [paid] = await m.events('commerce.checkout.paid.v2');
    // No promotion: {Brand} contributes nothing (kpis.md §1.1).
    expect(paid).toMatchObject({
      checkoutId: checkout.id,
      customerId: CUSTOMER,
      discountPaise: '0',
    });
    expect(await m.events('commerce.checkout.paid.v1')).toEqual([]);
    expect((await m.events('commerce.seller_order.paid.v1')).map((e) => e.orderId).sort()).toEqual(
      [tileOrder, adhesiveOrder].sort(),
    );

    // M4, M5: each seller accepts; the pickups are booked on the mock carrier.
    const tileAccepted = await m.accept(tileOrder);
    await m.accept(adhesiveOrder);
    expect(tileAccepted).toMatchObject({ status: 'confirmed', promisedDate: '2026-10-16' });
    expect(h.logistics.bookings.size).toBe(2);
    // The carrier's day: picked up Thursday, delivered Friday, through the poll.
    await m.carry(FRIDAY_AFTER_DELIVERY);
    for (const id of [tileOrder, adhesiveOrder]) {
      const row = await m.order(id);
      expect(row).toMatchObject({ status: 'delivered' });
      expect(row.invoiceId).not.toBeNull();
      expect(row.proofPhotoIds).toHaveLength(1);
      expect(row.releaseAt?.getTime()).toBe(row.deliveredAt!.getTime() + 7 * DAY_MS);
    }
    const tile = await m.order(tileOrder);
    const glue = await m.order(adhesiveOrder);
    // D14: each seller's release is scheduled for its own window, the freight to the platform.
    const scheduled = h.milestonePayments.schedules.get(glue.holdId)!;
    expect(scheduled.at).toEqual(glue.releaseAt);
    expect(scheduled.breakdown).toMatchObject({
      payeeRef: SELLER_TWO,
      platformFeePaise: glue.freightPaise,
      platformFeeGstPaise: glue.freightGstPaise,
      platformFeeSacCode: '996812',
    });

    // Day 6: the customer returns 2 of the 10 boxes with a photo; the hold is disputed first.
    h.clock.set(new Date('2026-10-22T06:00:00.000Z'));
    const photo = await m.sitePhoto();
    const returned = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
      params: { path: { id: checkout.id, orderId: tileOrder } },
      body: {
        reason: 'damaged',
        description: 'Two boxes arrived with cracked tiles.',
        photoIds: [photo],
        lines: [{ lineNo: 1, quantity: 2 }],
        outcome: 'refund',
      },
    });
    expect(returned.response.status, JSON.stringify(returned.error)).toBe(200);
    const view = returned.data!.orders.find((o) => o.id === tileOrder)!;
    expect(view).toMatchObject({ status: 'returning', return: { status: 'requested' } });
    expect(view.return?.refundPaise).toBe('236000');
    expect(view.return?.pickup).toMatchObject({ status: 'booked' });
    expect(h.milestonePayments.disputed.get(tile.holdId)).toBe(tileOrder);
    expect(await m.events('commerce.seller_order.return_requested.v1')).toHaveLength(1);
    // The seller sees what the customer sent, and finds the order among its returns.
    const troubled = await sellerView(tileOrder);
    expect(troubled.data?.evidence).toMatchObject({
      kind: 'return',
      description: 'Two boxes arrived with cracked tiles.',
      photos: [{ id: photo }],
    });
    const returns = await m.seller().GET('/v1/orgs/{orgId}/seller-orders', {
      params: { path: { orgId: SELLER }, query: { issue: 'return' } },
    });
    expect(returns.data?.orders.map((o) => o.id)).toEqual([tileOrder]);
    const claims = await m.seller().GET('/v1/orgs/{orgId}/seller-orders', {
      params: { path: { orgId: SELLER }, query: { issue: 'claim' } },
    });
    expect(claims.data?.orders).toEqual([]);

    // Friday, after both windows closed: the pickup has left the site; only the other is paid.
    await m.carry('2026-10-23T11:00:00.000Z');
    expect((await m.order(tileOrder)).status).toBe('returning');
    await m.commerce().sweep();
    expect(h.milestonePayments.released.has(glue.holdId)).toBe(true);
    expect(h.milestonePayments.released.has(tile.holdId)).toBe(false);
    await m.paymentEvent('payments.hold.released.v1', {
      holdId: glue.holdId,
      purposeRef: adhesiveOrder,
      payoutIds: ['pay_01M4T00000000000000000PAY1'],
    });
    expect((await m.order(adhesiveOrder)).status).toBe('released');
    expect(await m.events('commerce.seller_order.released.v1')).toEqual([
      expect.objectContaining({ orderId: adhesiveOrder, sellerOrgId: SELLER_TWO }),
    ]);

    // Saturday: the goods are back with the seller: refunded to source, the dispute cleared.
    await m.carry('2026-10-24T10:00:00.000Z');
    const refunds = [...h.milestonePayments.refunds.values()].filter(
      (r) => r.holdId === tile.holdId,
    );
    expect(refunds).toEqual([
      { holdId: tile.holdId, amountPaise: 236_000n, reason: 'Returned goods' },
    ]);
    expect(h.milestonePayments.disputed.has(tile.holdId)).toBe(false);
    const [started] = await m.events('commerce.seller_order.refund_started.v1');
    expect(started).toMatchObject({ orderId: tileOrder, amountPaise: '236000', cause: 'returned' });
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      purposeRef: tileOrder,
      amountPaise: '236000',
      holdStatus: 'held',
    });
    // The sweep: the seller's credit note for the two boxes, and the rest released now.
    await m.commerce().sweep();
    const note = h.orderInvoices.issued.find((i) => i.kind === 'credit_note')!;
    expect(note.totalPaise).toBe(236_000n);
    const settled = await m.order(tileOrder);
    expect(settled.status).toBe('delivered');
    h.clock.advance(16 * 60_000);
    await m.commerce().sweep();
    const released = h.milestonePayments.released.get(tile.holdId)!;
    // What the hold still holds: 8 boxes and the freight.
    expect(released).toMatchObject({
      supplyTaxablePaise: 800_000n,
      supplyPaise: 944_000n,
      platformFeePaise: tile.freightPaise,
    });
    // Paid: the seller reads what Payments released, though the emptied hold could not be priced
    // again, with its invoice and the credit note for the returned boxes.
    await m.paymentEvent('payments.hold.released.v1', {
      holdId: tile.holdId,
      purposeRef: tileOrder,
      payoutIds: ['pay_01M4T00000000000000000PAY2'],
    });
    const settledView = await sellerView(tileOrder);
    expect(settledView.data, JSON.stringify(settledView.error)).toMatchObject({
      status: 'released',
      releaseState: 'released',
      release: {
        supplyTaxablePaise: '800000',
        supplyPaise: '944000',
        platformFeePaise: String(tile.freightPaise),
      },
    });
    expect(settledView.data?.invoices.map((i) => i.kind).sort()).toEqual(['credit_note', 'supply']);
    const customerView = await m.customer().GET('/v1/checkouts/{id}', {
      params: { path: { id: checkout.id } },
    });
    const refund = customerView.data!.orders.find((o) => o.id === tileOrder)!.refunds[0];
    expect(refund).toMatchObject({
      cause: 'returned',
      amountPaise: '236000',
      expectedBy: '2026-11-03',
    });
    void set;
  });
});

describe('the cart (M1, Q3)', () => {
  it('is priced on the server: the buy box by default, problems per line, freight with an address', async () => {
    const set = await m.market();
    // No offer named: the buy box's winner for the city (the anchor seller's city-wide row).
    const cart = await m.addToCart(set.tiles, 4);
    expect(cart.lines[0]).toMatchObject({
      variantId: set.tiles,
      sellerOrgId: SELLER,
      locationId: null,
      unitPricePaise: '100000',
      unitWithGstPaise: '118000',
      totalPaise: '472000',
      problems: [],
    });
    expect(cart.totals).toBeNull();
    // Another seller's offer, and a quantity above its stock: refused at checkout, shown here.
    await m.addToCart(set.adhesive, 25, set.adhesiveOffer);
    const withSite = await m.customer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    expect(withSite.data?.lines.find((l) => l.variantId === set.adhesive)?.problems).toEqual([
      'out_of_stock',
    ]);
    const refused = await m.customer().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT },
    });
    expect(refused.error?.error.code).toBe('CART_INVALID');
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
    const ready = await m.customer().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    expect(ready.data?.consignments.map((c) => [c.sellerOrgId, c.deliveryMode]).sort()).toEqual([
      [SELLER, 'seller'],
      [SELLER_TWO, 'platform'],
    ]);
    const platform = ready.data!.consignments.find((c) => c.deliveryMode === 'platform')!;
    expect(BigInt(platform.freightPaise)).toBeGreaterThan(0n);
    expect(platform.promisedDate).toBe('2026-10-16');
    expect(ready.data?.totals?.totalPaise).toBe(
      String(
        472_000n + 236_000n + BigInt(platform.freightPaise) + BigInt(platform.freightGstPaise),
      ),
    );
  });

  it('merges a guest’s cart after sign-in, adding quantities and skipping what is not offered', async () => {
    const set = await m.market();
    await m.addToCart(set.tiles, 2, set.tileOffer);
    const key = randomUUID();
    const merge = () =>
      m.customer().POST('/v1/cart/merge', {
        params: { header: { 'idempotency-key': key } },
        body: {
          city: 'Bengaluru',
          lines: [
            { variantId: set.tiles, quantity: 3 },
            { variantId: 'var_01M4T000000000000000000000', quantity: 1 },
          ],
        },
      });
    const merged = await merge();
    expect(merged.response.status, JSON.stringify(merged.error)).toBe(200);
    expect(merged.data?.cart.lines).toEqual([
      expect.objectContaining({ variantId: set.tiles, quantity: 5, offerId: set.tileOffer }),
    ]);
    expect(merged.data?.skipped).toEqual([
      { variantId: 'var_01M4T000000000000000000000', code: 'NOT_OFFERED' },
    ]);
    // The answer was lost and the storefront asks again with the same key: added once only.
    const again = await merge();
    expect(again.data?.cart.lines).toEqual([
      expect.objectContaining({ variantId: set.tiles, quantity: 5 }),
    ]);
    expect(again.data?.skipped).toEqual(merged.data?.skipped);
    // Signed-in users only.
    expect((await h.client().GET('/v1/cart', {})).response.status).toBe(401);
  });
});

describe('stock (M3)', () => {
  it('is never oversold to concurrent checkouts', async () => {
    const set = await m.market();
    await h.service.db
      .update(commercePriceItems)
      .set({ stockOnHand: 6 })
      .where(eq(commercePriceItems.id, set.adhesiveOffer));
    await m.addToCart(set.adhesive, 4, set.adhesiveOffer);
    // A second customer's cart with the same offer, written as the route would.
    const other = 'usr_01M4T0000000000000OUTSIDER';
    await m
      .commerce()
      .cart.set(other, { variantId: set.adhesive, quantity: 4, offerId: set.adhesiveOffer }, null);
    h.addresses.set('adr_01M4T000000000000000ADDR02', {
      id: 'adr_01M4T000000000000000ADDR02',
      ownerId: other,
      line1: '9 MG Road',
      line2: null,
      landmark: null,
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560001',
      contactName: null,
    });
    const body = (addressId: string) => ({ addressId, contact: CONTACT });
    const results = await Promise.allSettled([
      m.customer().POST('/v1/checkouts', {
        params: { header: { 'idempotency-key': randomUUID() } },
        body: body(SITE),
      }),
      h.client('outsider').POST('/v1/checkouts', {
        params: { header: { 'idempotency-key': randomUUID() } },
        body: body('adr_01M4T000000000000000ADDR02'),
      }),
    ]);
    const statuses = results.map((r) => (r.status === 'fulfilled' ? r.value.response.status : 0));
    expect(statuses.sort()).toEqual([201, 409]);
    const refused = results.find(
      (r) => r.status === 'fulfilled' && r.value.response.status === 409,
    ) as PromiseFulfilledResult<{ error?: { error: { code: string } } }>;
    expect(refused.value.error?.error.code).toBe('OUT_OF_STOCK');
    expect(await stockOf(set.adhesiveOffer)).toEqual({ onHand: 6, reserved: 4 });
  });

  it('lapses with the payment window: stock released, every order cancelled, the checkout lapsed', async () => {
    const set = await m.market();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
    const { checkout } = await m.checkOut();
    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 60, reserved: 10 });
    for (const o of checkout.orders) {
      const row = await m.order(o.id);
      await m.paymentEvent('payments.intent.expired.v1', {
        intentId: row.intentId,
        holdId: row.holdId,
        purposeRef: o.id,
      });
    }
    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await stockOf(set.adhesiveOffer)).toEqual({ onHand: 20, reserved: 0 });
    for (const o of checkout.orders) {
      expect(await m.order(o.id)).toMatchObject({ status: 'cancelled', cancelledBy: 'system' });
    }
    const [row] = await h.service.db
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, checkout.id));
    expect(row?.status).toBe('lapsed');
    expect(await m.events('commerce.checkout.lapsed.v1')).toHaveLength(1);
    // The cart is kept, so the customer can check out again.
    expect((await m.customer().GET('/v1/cart', {})).data?.lines).toHaveLength(2);
    // Should the event be late, the stock sweep lets the holds go at 35 minutes.
    await m.checkOut();
    h.clock.advance(36 * 60_000);
    await m.commerce().sweep();
    expect(await stockOf(set.tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    const held = await h.service.db
      .select()
      .from(commerceStockReservations)
      .where(eq(commerceStockReservations.status, 'held'));
    expect(held).toEqual([]);
  });
});

describe('acceptance and cancellation (M4, M6)', () => {
  it('cancels what the seller does not accept within 24 hours, refunded with the stock back', async () => {
    const { tileOrder, tileOffer } = await m.paidCheckout();
    h.clock.advance(23 * 3_600_000);
    await m.commerce().sweep();
    expect((await m.order(tileOrder)).status).toBe('paid');
    h.clock.advance(2 * 3_600_000);
    await m.commerce().sweep();
    const row = await m.order(tileOrder);
    expect(row).toMatchObject({
      status: 'refunding',
      cancelledBy: 'system',
      cancelReason: 'not_accepted',
    });
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    const refunded = [...h.milestonePayments.refunds.values()].find((r) => r.holdId === row.holdId);
    expect(refunded?.amountPaise).toBe(row.amountPaise + row.freightPaise + row.freightGstPaise);
    const late = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: SELLER, id: tileOrder } },
      body: {},
    });
    expect(late.error?.error.code).toBe('ORDER_INVALID_STATE');
  });

  it('refunds and restocks a cancellation before dispatch, and refuses one after pickup', async () => {
    const { placed, tileOrder, adhesiveOrder, tileOffer } = await m.paidCheckout();
    await m.accept(tileOrder);
    await m.accept(adhesiveOrder);
    const cancel = (orderId: string) =>
      m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/cancel', {
        params: { path: { id: placed.checkout.id, orderId } },
        body: { reason: 'Ordered the wrong size' },
      });
    const done = await cancel(tileOrder);
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    const row = await m.order(tileOrder);
    expect(row).toMatchObject({ status: 'refunding', cancelledBy: 'customer' });
    expect(h.logistics.cancelled.size).toBe(1);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    expect(await m.events('commerce.seller_order.cancelled.v1')).toEqual([
      expect.objectContaining({ orderId: tileOrder, by: 'customer' }),
    ]);
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: row.holdId,
      purposeRef: tileOrder,
      amountPaise: String(row.amountPaise + row.freightPaise + row.freightGstPaise),
      holdStatus: 'refunded',
    });
    expect((await m.order(tileOrder)).status).toBe('refunded');
    // Thursday 12:00 IST: the other has been picked up; it is a return now.
    await m.carry('2026-10-15T06:30:00.000Z');
    expect((await m.order(adhesiveOrder)).status).toBe('dispatched');
    const late = await cancel(adhesiveOrder);
    expect(late.error?.error.code).toBe('ORDER_NOT_CANCELLABLE');
  });

  it('puts a sale’s units back once, however many callers restock it', async () => {
    const { placed, tileOrder, tileOffer } = await m.paidCheckout();
    const done = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/cancel', {
      params: { path: { id: placed.checkout.id, orderId: tileOrder } },
      body: { reason: 'Ordered the wrong size' },
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
    // A second caller (two warranty-undo runs racing) finds the first's movement.
    const { lines } = await m.order(tileOrder);
    await h.service.db.transaction(async (tx) => {
      for (const line of lines) {
        await m.commerce().stock.restock(tx, reservationRef(tileOrder, line.lineNo), null);
      }
    });
    expect(await stockOf(tileOffer)).toEqual({ onHand: 60, reserved: 0 });
  });

  it('cancels the pickup an acceptance booked for an order cancelled meanwhile', async () => {
    const { placed, tileOrder } = await m.paidCheckout();
    // The seller's accept read the order paid; the customer's cancellation lands before it writes.
    const read = await m.order(tileOrder);
    const done = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/cancel', {
      params: { path: { id: placed.checkout.id, orderId: tileOrder } },
      body: { reason: 'Ordered the wrong size' },
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(h.logistics.cancelled.size).toBe(0);

    await expect(
      m.commerce().sellerOrders.accept(read, {}, { type: 'user', id: 'usr_seller' }),
    ).rejects.toMatchObject({ code: 'ORDER_INVALID_STATE' });

    // No vehicle comes for the refunded order, and it never took the booking.
    expect(h.logistics.cancelled.size).toBe(1);
    expect(await m.order(tileOrder)).toMatchObject({ status: 'refunding', shipmentId: null });
  });
});

describe('Logistics drives dispatch and delivery (M5)', () => {
  it('books above ₹50,000 with the invoice first and the carrier’s e-way bill, and takes an OTP proof', async () => {
    const set = await m.market();
    // 50 boxes: ₹59,000 with GST.
    await m.addToCart(set.tiles, 50, set.tileOffer);
    const { checkout } = await m.checkOut();
    await m.pay(checkout);
    const id = checkout.orders[0]!.id;
    const accepted = await m.accept(id);
    expect(accepted.invoiceId).not.toBeNull();
    const booking = [...h.logistics.bookings.values()][0]!;
    expect(booking).toMatchObject({ invoiceNumber: accepted.invoiceNumber });
    expect(booking.ewayBillNumber).toMatch(/^\d{12}$/);
    h.logistics.proofMethod = 'otp';
    await m.carry(FRIDAY_AFTER_DELIVERY);
    const row = await m.order(id);
    expect(row).toMatchObject({
      status: 'delivered',
      ewayBillNumber: booking.ewayBillNumber,
      proofOtpVerified: true,
      proofPhotoIds: [],
    });
    expect(await m.events('commerce.seller_order.dispatched.v1')).toHaveLength(1);
    expect((await m.events('commerce.seller_order.delivered.v1'))[0]).toMatchObject({
      orderId: id,
      returnBy: row.releaseAt!.toISOString(),
    });
    // R1-11's events are left to project orders (§5).
    expect(await m.events('commerce.materials_order.delivered.v1')).toEqual([]);
    const seen = await sellerView(id);
    expect(seen.data).toMatchObject({ status: 'delivered', deliveryMode: 'platform', site: null });
  });

  it('shows the seller its own orders once paid, and Ops every one', async () => {
    const { placed, tileOrder, adhesiveOrder } = await m.paidCheckout();
    const mine = await m.seller().GET('/v1/orgs/{orgId}/seller-orders', {
      params: { path: { orgId: SELLER } },
    });
    expect(mine.data?.orders.map((o) => o.id)).toEqual([tileOrder]);
    expect(mine.data?.orders[0]?.acceptBy).toBe('2026-10-14T06:00:00.000Z');
    expect((await sellerView(adhesiveOrder)).response.status).toBe(404);
    const ops = await m.admin().GET('/admin/checkouts/{id}', {
      params: { path: { id: placed.checkout.id } },
    });
    expect(ops.data?.orders.map((o) => o.holdId)).toHaveLength(2);
    // Another customer's checkout looks absent; R1-11's routes do not show marketplace orders.
    expect(
      (
        await h
          .client('outsider')
          .GET('/v1/checkouts/{id}', { params: { path: { id: placed.checkout.id } } })
      ).response.status,
    ).toBe(404);
    expect(
      (await m.customer().GET('/v1/materials-orders/{id}', { params: { path: { id: tileOrder } } }))
        .response.status,
    ).toBe(404);
    const audited = await h.service.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'commerce.checkout.placed')));
    expect(audited).toHaveLength(1);
  });
});

describe('how many checkouts a buyer may start (R1-62 SHOP-4)', () => {
  it('takes thirty an hour from a buyer, then 429; another buyer is not held back', async () => {
    // The route's real limit, on an app of its own: the harness raises it for every other test.
    const limited = await buildApp({ ...h.deps, checkoutsPerHour: undefined });
    try {
      // Refused by validation (no address), after the limit has counted them.
      const start = (token: string) =>
        limited.inject({
          method: 'POST',
          url: '/v1/checkouts',
          headers: { authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() },
          payload: {},
        });
      const statuses: number[] = [];
      for (let i = 0; i < CHECKOUTS_PER_HOUR; i += 1) {
        statuses.push((await start('household-owner')).statusCode);
      }
      expect(statuses.filter((status) => status === 429)).toEqual([]);
      const over = await start('household-owner');
      expect(over.statusCode).toBe(429);
      expect((over.json() as { error: { code: string } }).error.code).toBe('RATE_LIMITED');
      expect((await start('org-owner')).statusCode).not.toBe(429);
    } finally {
      await limited.close();
    }
  });
});
