// Returns, replacements and claims of marketplace orders (docs/design/marketplace-orders.md §3,
// M7, M8, Q8, Q9, Q12): a replacement from the same offer released 7 days after it arrives; a
// return withdrawn before pickup; the window and the one-return-or-claim rule; R1-11's claims
// with the two-person reject on a seller order; and a seller that delivers its own goods.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { commercePriceItems, commerceReturns, materialsOrders } from './schema';
import { eq } from 'drizzle-orm';
import { SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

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

/** The two-seller checkout, accepted and delivered by the carrier on Friday 16 October. */
async function delivered() {
  const set = await m.paidCheckout();
  await m.accept(set.tileOrder);
  await m.accept(set.adhesiveOrder);
  await m.carry('2026-10-16T10:30:00.000Z');
  return set;
}

const at = (checkoutId: string, orderId: string) => ({
  params: { path: { id: checkoutId, orderId } },
});

async function askReturn(checkoutId: string, orderId: string, extra: Record<string, unknown> = {}) {
  return m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
    ...at(checkoutId, orderId),
    body: {
      reason: 'wrong_item',
      description: 'Two boxes are the wrong shade of grey.',
      photoIds: [await m.sitePhoto()],
      lines: [{ lineNo: 1, quantity: 2 }],
      outcome: 'refund',
      ...extra,
    } as never,
  });
}

describe('replacements (Q9)', () => {
  it('sends the same goods again from the offer and pays the seller 7 days after they arrive', async () => {
    const { placed, tileOrder, tileOffer } = await delivered();
    const res = await askReturn(placed.checkout.id, tileOrder, { outcome: 'replace' });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const tile = await m.order(tileOrder);
    // The pickup collects Saturday and reaches the seller Sunday; the replacement is sent.
    await m.carry('2026-10-18T10:00:00.000Z');
    const [offer] = await h.service.db
      .select()
      .from(commercePriceItems)
      .where(eq(commercePriceItems.id, tileOffer));
    expect(offer?.stockOnHand).toBe(48);
    let view = await m.customer().GET('/v1/checkouts/{id}', {
      params: { path: { id: placed.checkout.id } },
    });
    expect(view.data!.orders.find((o) => o.id === tileOrder)?.return?.status).toBe('replacing');
    expect(h.milestonePayments.disputed.get(tile.holdId)).toBe(tileOrder);
    // No money moves: nothing was refunded.
    expect(
      [...h.milestonePayments.refunds.values()].filter((r) => r.holdId === tile.holdId),
    ).toEqual([]);
    // The replacement arrives Wednesday: the dispute is cleared, the release 7 days on.
    await m.carry('2026-10-21T10:00:00.000Z');
    const row = await m.order(tileOrder);
    expect(row.status).toBe('delivered');
    expect(row.releaseAt?.getTime()).toBe(Date.parse('2026-10-21T10:00:00.000Z') + 7 * DAY_MS);
    expect(h.milestonePayments.disputed.has(tile.holdId)).toBe(false);
    expect(h.milestonePayments.schedules.get(tile.holdId)?.at).toEqual(row.releaseAt);
    view = await m.customer().GET('/v1/checkouts/{id}', {
      params: { path: { id: placed.checkout.id } },
    });
    expect(view.data!.orders.find((o) => o.id === tileOrder)?.return).toMatchObject({
      status: 'settled',
      outcome: 'replace',
    });
  });
});

describe('the return window and its rules (M7, Q8)', () => {
  it('withdraws a return before pickup: the pickup cancelled, the dispute cleared', async () => {
    const { placed, tileOrder } = await delivered();
    await askReturn(placed.checkout.id, tileOrder);
    const tile = await m.order(tileOrder);
    expect(tile.status).toBe('returning');
    const withdrawn = await m
      .customer()
      .POST(
        '/v1/checkouts/{id}/orders/{orderId}/return/withdraw',
        at(placed.checkout.id, tileOrder),
      );
    expect(withdrawn.response.status, JSON.stringify(withdrawn.error)).toBe(200);
    expect(withdrawn.data!.orders.find((o) => o.id === tileOrder)).toMatchObject({
      status: 'delivered',
      return: { status: 'withdrawn' },
    });
    expect(h.logistics.cancelled.size).toBe(1);
    expect(h.milestonePayments.disputed.has(tile.holdId)).toBe(false);
  });

  it('refuses a return after the window, with someone else’s photos, or beside a claim', async () => {
    const { placed, tileOrder, adhesiveOrder } = await delivered();
    const other = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
      ...at(placed.checkout.id, tileOrder),
      body: {
        reason: 'damaged',
        description: 'Cracked on arrival, see the photo.',
        photoIds: [await m.sitePhoto('usr_01M4T0000000000000OUTSIDER')],
        lines: [{ lineNo: 1, quantity: 1 }],
        outcome: 'refund',
      },
    });
    expect(other.error?.error.code).toBe('RETURN_PHOTOS_INVALID');
    // A claim on the adhesive first: then no return of it.
    const claimed = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/claim', {
      ...at(placed.checkout.id, adhesiveOrder),
      body: {
        description: 'Two bags were split open at the door.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: 1, quantity: 2 }],
      },
    });
    expect(claimed.response.status, JSON.stringify(claimed.error)).toBe(200);
    expect((await askReturn(placed.checkout.id, adhesiveOrder)).error?.error.code).toBe(
      'ORDER_INVALID_STATE',
    );
    // A return of the tiles: then no claim of them.
    await askReturn(placed.checkout.id, tileOrder);
    const claimAfter = await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/claim', {
      ...at(placed.checkout.id, tileOrder),
      body: {
        description: 'And one more box is short.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: 1, quantity: 1 }],
      },
    });
    expect(claimAfter.error?.error.code).toBe('ORDER_INVALID_STATE');
  });

  it('closes the return window at the release', async () => {
    const { placed, adhesiveOrder } = await delivered();
    h.clock.set(new Date('2026-10-23T10:31:00.000Z'));
    expect((await askReturn(placed.checkout.id, adhesiveOrder)).error?.error.code).toBe(
      'RETURN_WINDOW_CLOSED',
    );
  });
});

describe('the returns sweep', () => {
  const returnOf = async (orderId: string) =>
    (
      await h.service.db.select().from(commerceReturns).where(eq(commerceReturns.orderId, orderId))
    )[0]!;

  it('settles a newer return when a whole batch of older ones cannot be settled', async () => {
    const { placed, tileOrder } = await delivered();
    await askReturn(placed.checkout.id, tileOrder);
    // The goods reach the seller Sunday and the refund is asked for; Payments makes it.
    await m.carry('2026-10-18T10:00:00.000Z');
    const tile = await m.order(tileOrder);
    expect((await returnOf(tileOrder)).status).toBe('refunding');
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      purposeRef: tileOrder,
      amountPaise: String((await returnOf(tileOrder)).refundPaise),
      holdStatus: 'held',
    });
    const refunded = await returnOf(tileOrder);
    expect(refunded.status).toBe('refunded');
    // 50 older refunded returns whose credit notes Payments refuses (invoices it does not know): a
    // whole sweep's batch ahead of this one, which oldest-first alone would never reach.
    const stuck = Array.from({ length: 50 }, (_, i) => `stuck_${i}`);
    await h.service.db
      .insert(materialsOrders)
      .values(
        stuck.map((s) => ({ ...tile, id: `mto_${s}`, holdId: `hold_${s}`, invoiceId: `inv_${s}` })),
      );
    await h.service.db.insert(commerceReturns).values(
      stuck.map((s) => ({
        ...refunded,
        id: `ret_${s}`,
        orderId: `mto_${s}`,
        shipmentId: null,
        updatedAt: new Date(refunded.updatedAt.getTime() - 60 * 60_000),
      })),
    );
    const notes = vi.spyOn(h.orderInvoices, 'creditNote');
    await m.commerce().sweep();
    expect(notes).toHaveBeenCalledTimes(50);
    expect((await returnOf(tileOrder)).status).toBe('refunded');
    // Each that failed goes after those not tried yet, and waits 15 minutes.
    await m.commerce().sweep();
    expect((await returnOf(tileOrder)).status).toBe('settled');
    expect(notes).toHaveBeenCalledTimes(51);
    await m.commerce().sweep();
    expect(notes).toHaveBeenCalledTimes(51);
    h.clock.advance(15 * 60_000);
    await m.commerce().sweep();
    expect(notes).toHaveBeenCalledTimes(101);
    notes.mockRestore();
  });
});

describe('claims on a seller order (R1-11, SVC-8)', () => {
  it('takes two Ops members to reject; then the dispute is cleared and the release goes ahead', async () => {
    const { placed, adhesiveOrder } = await delivered();
    await m.customer().POST('/v1/checkouts/{id}/orders/{orderId}/claim', {
      ...at(placed.checkout.id, adhesiveOrder),
      body: {
        description: 'Two bags were split open at the door.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: 1, quantity: 2 }],
      },
    });
    const glue = await m.order(adhesiveOrder);
    expect(glue.status).toBe('claimed');
    expect(h.milestonePayments.disputed.get(glue.holdId)).toBe(adhesiveOrder);
    const asked = await m.admin().POST('/admin/seller-orders/{id}/claim/resolve', {
      params: { path: { id: adhesiveOrder } },
      body: { outcome: 'reject', note: 'The carrier’s photo shows the bags whole.' },
    });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    expect(asked.data?.claimRejectRequest).not.toBeNull();
    const requestedAt = asked.data!.claimRejectRequest!.requestedAt;
    const own = await m.admin().POST('/admin/seller-orders/{id}/claim/reject/approve', {
      params: { path: { id: adhesiveOrder } },
      body: { requestedAt },
    });
    expect(own.error?.error.code).toBe('OWN_REJECT_REQUEST');
    const approved = await h
      .client('staff-claims-second')
      .POST('/admin/seller-orders/{id}/claim/reject/approve', {
        params: { path: { id: adhesiveOrder } },
        body: { requestedAt },
      });
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
    expect((await m.order(adhesiveOrder)).status).toBe('delivered');
    expect(h.milestonePayments.disputed.has(glue.holdId)).toBe(false);
    expect(await m.events('commerce.seller_order.claim_resolved.v1')).toEqual([
      expect.objectContaining({ orderId: adhesiveOrder, outcome: 'reject' }),
    ]);
    expect(await m.events('commerce.materials_order.claim_resolved.v1')).toEqual([]);
  });
});

describe('a seller’s own delivery (Q12)', () => {
  it('is accepted with a date, dispatched and delivered by the seller, and its return collected by it', async () => {
    const set = await m.market();
    // No offer named: the anchor seller's city-wide price, delivery included.
    await m.addToCart(set.tiles, 4);
    const { checkout } = await m.checkOut();
    expect(checkout.orders[0]).toMatchObject({
      deliveryMode: 'seller',
      money: { freightPaise: '0', totalPaise: '472000' },
    });
    await m.pay(checkout);
    const id = checkout.orders[0]!.id;
    const path = { params: { path: { orgId: SELLER, id } } };
    const noDate = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      ...path,
      body: {},
    });
    expect(noDate.error?.error.code).toBe('DATE_INVALID');
    const accepted = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      ...path,
      body: { promisedDate: '2026-10-14' },
    });
    expect(accepted.data).toMatchObject({ status: 'confirmed', promisedDate: '2026-10-14' });
    // The seller sees the site and its contact to deliver to.
    expect(accepted.data?.site).toMatchObject({
      contactPhone: '9123456780',
      floor: '3rd floor, no lift',
    });
    const sent = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
      ...path,
      body: { vehicleNumber: 'KA01AB1234' },
    });
    expect(sent.data?.status).toBe('dispatched');
    const done = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
      ...path,
      body: { proofPhotoIds: [await m.proof()], receivedBy: 'Asha (site supervisor)' },
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(done.data?.release).not.toBeNull();
    // Its return: no carrier; the seller collects the goods and says so.
    const res = await askReturn(checkout.id, id, { lines: [{ lineNo: 1, quantity: 4 }] });
    expect(res.data!.orders[0]?.return).toMatchObject({ status: 'requested', pickup: null });
    // Everything comes back, so the refund is the whole hold.
    expect(res.data!.orders[0]?.return?.refundPaise).toBe('472000');
    const got = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/return/received', path);
    expect(got.data?.return?.status).toBe('refunding');
    const row = await m.order(id);
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: row.holdId,
      purposeRef: id,
      amountPaise: '472000',
      holdStatus: 'refunded',
    });
    expect((await m.order(id)).status).toBe('refunded');
    await m.commerce().sweep();
    expect(h.orderInvoices.issued.filter((i) => i.kind === 'credit_note')).toHaveLength(1);
    // The platform's steps are refused for it; and its own steps for a platform order.
    const platformStep = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
      params: { path: { orgId: SELLER, id: 'mto_01M4T000000000000000000000' } },
      body: {},
    });
    expect(platformStep.response.status).toBe(404);
  });
});
