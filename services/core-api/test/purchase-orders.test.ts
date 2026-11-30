// A business's purchase orders (docs/design/purchasing.md §9; plan TD-06): each seller
// order of a business's checkout gets the buyer's numbered record when it is paid, a personal
// order none; a number is the business's own, never twice and never taken by a checkout that
// lapsed; a revision is kept as written; the supplier acknowledges one revision, by accepting or
// by itself, and a later revision asks again; only an order not yet dispatched is amended or
// cancelled, and the cancellation is the order's own; nothing crosses businesses or sellers.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCartBuyers,
  commerceCheckouts,
  commercePriceItems,
  commercePurchaseOrderAcknowledgments,
  commercePurchaseOrderRevisions,
  commercePurchaseOrders,
  commercePurchaseOrderSeries,
  configValues,
} from './schema';
import { SELLER, SELLER_GSTIN, SITE } from './commerce-fixtures';
import { ORG_A, ORG_T, PRINCIPALS, STALE_SESSIONS, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { DESIGN_FIRM, DESIGN_FIRM_ADDRESS } from './trade-fixtures';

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
  // The harness keeps whom a cart is bought for across tests: each starts buying for themselves.
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
  STALE_SESSIONS.clear();
});

type Client = ReturnType<Harness['client']>;
const owner = () => h.client('trade-owner');
const partner = () => h.client('trade-partner');
const purchaser = () => h.client('trade-purchaser');
const member = () => h.client('trade-member');
const stranger = () => h.client('org-owner');
const seller = () => h.client('seller-owner');
const otherSeller = () => h.client('seller-two-owner');
const idOf = (name: keyof typeof PRINCIPALS) => (PRINCIPALS[name] as { userId: string }).userId;
const OWNER_ID = idOf('trade-owner');
const SELLER_USER = idOf('seller-owner');
const at = { params: { path: { orgId: ORG_T } } };
const one = (purchaseOrderId: string) => ({
  params: { path: { orgId: ORG_T, purchaseOrderId } },
});
const sold = (orgId: string, id: string) => ({ params: { path: { orgId, id } } });
const keyed = () => ({ header: { 'idempotency-key': randomUUID() } });
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const db = () => h.service.db;

/** The firm verified by Network with a trade tier, so its members may buy for it (T1). */
async function verifiedFirm() {
  const tier = await m.admin().POST('/admin/pricing/trade-tiers', {
    body: {
      tier: 'gold',
      scope: 'default',
      discountBps: 1000,
      effectiveFrom: h.clock.now().toISOString(),
    },
  });
  expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
  await owner().PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
  await owner().POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

async function addLine(who: Client, variantId: string, quantity: number, offerId?: string) {
  const res = await who.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity, ...(offerId ? { offerId } : { city: 'Bengaluru' }) },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}
async function buyForFirm(who: Client) {
  const chosen = await who.PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
}
async function checkOut(who: Client, body: Record<string, unknown> = {}) {
  const res = await who.POST('/v1/checkouts', {
    params: keyed(),
    body: { addressId: SITE, contact: CONTACT, ...body } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.checkout;
}

/** The market and the firm; its owner's cart of tiles and adhesive, from two sellers' locations. */
async function firmCart() {
  const set = await m.market();
  await verifiedFirm();
  await buyForFirm(owner());
  await addLine(owner(), set.tiles, 10, set.tileOffer);
  await addLine(owner(), set.adhesive, 5, set.adhesiveOffer);
  return set;
}
/** That cart placed and paid: one purchase order for each seller's order. */
async function paidForFirm() {
  const set = await firmCart();
  const checkout = await checkOut(owner());
  await m.pay(checkout);
  const rows = await Promise.all(checkout.orders.map((o) => m.order(o.id)));
  const tileOrder = rows.find((o) => o.sellerOrgId === SELLER)!;
  const adhesiveOrder = rows.find((o) => o.sellerOrgId === SELLER_TWO)!;
  const pos = await list();
  return {
    ...set,
    checkout,
    tileOrder,
    adhesiveOrder,
    tilePo: pos.find((p) => p.orderId === tileOrder.id)!,
    adhesivePo: pos.find((p) => p.orderId === adhesiveOrder.id)!,
  };
}

const list = async (who: Client = owner(), query: Record<string, string> = {}) => {
  const res = await who.GET('/v1/orgs/{orgId}/purchase-orders', {
    params: { ...at.params, query },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.purchaseOrders;
};
const read = (who: Client, id: string, revision?: number) =>
  who.GET('/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}', {
    params: { ...one(id).params, query: revision ? { revision } : {} },
  });
const amend = (who: Client, id: string, body: Record<string, unknown>) =>
  who.POST('/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}/amend', {
    ...one(id),
    body: body as never,
  });
const cancel = (who: Client, id: string, revision: number, reason = 'Bought elsewhere.') =>
  who.POST('/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}/cancel', {
    ...one(id),
    body: { revision, reason },
  });
const sellerPo = (who: Client, orgId: string, orderId: string) =>
  who.GET('/v1/orgs/{orgId}/seller-orders/{id}/purchase-order', sold(orgId, orderId));
const acknowledge = (who: Client, orgId: string, orderId: string, revision: number) =>
  who.POST('/v1/orgs/{orgId}/seller-orders/{id}/purchase-order/acknowledge', {
    ...sold(orgId, orderId),
    body: { revision },
  });
const heads = () => db().select().from(commercePurchaseOrders);

/** A value of the register from a minute ago, as an activation leaves it. */
async function setting(key: string, value: unknown) {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope: 'default',
      value,
      validFrom: from,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: from,
      activatedBy: 'system',
      activatedAt: from,
    });
  await h.deps.settings.reload();
}

describe('a purchase order for each supplier’s commitment (P14, P15)', () => {
  it('shows each supplier and origin with its own totals before the order is placed', async () => {
    await firmCart();
    const cart = await owner().GET('/v1/cart', { params: { query: { addressId: SITE } } });
    expect(cart.response.status, JSON.stringify(cart.error)).toBe(200);
    const parts = cart.data!.consignments;
    expect(parts.map((c) => c.sellerOrgId).sort()).toEqual([SELLER, SELLER_TWO].sort());
    for (const part of parts) {
      expect(part.origin).toEqual({ city: 'Bengaluru', pincode: expect.stringMatching(/^5600/) });
      const own = part.totals!;
      expect(BigInt(own.goodsPaise)).toBe(BigInt(own.taxablePaise) + BigInt(own.gstPaise));
      expect(BigInt(own.totalPaise)).toBe(
        BigInt(own.goodsPaise) + BigInt(own.freightPaise) + BigInt(own.freightGstPaise),
      );
      expect(own.freightPaise).toBe(part.freightPaise);
    }
    const sum = (pick: (t: NonNullable<(typeof parts)[number]['totals']>) => string) =>
      String(parts.reduce((acc, c) => acc + BigInt(pick(c.totals!)), 0n));
    expect(sum((t) => t.totalPaise)).toBe(cart.data!.totals!.totalPaise);
    expect(sum((t) => t.goodsPaise)).toBe(cart.data!.totals!.goodsPaise);
  });

  it('gives a personal order none, and a business’s orders one each once paid', async () => {
    // A person's two-seller checkout, paid: no purchase order, no series.
    await m.paidCheckout();
    expect(await heads()).toEqual([]);
    expect(await db().select().from(commercePurchaseOrderSeries)).toEqual([]);
    await h.reset();
    await db().delete(commerceCartBuyers);
    m.reset();

    const set = await firmCart();
    const checkout = await checkOut(owner());
    // Placed, not paid: a draft each, no number, shown to nobody.
    expect((await heads()).map((p) => [p.status, p.number, p.revision])).toEqual([
      ['draft', null, 0],
      ['draft', null, 0],
    ]);
    expect(await list()).toEqual([]);
    const draft = (await heads())[0]!;
    expect((await read(owner(), draft.id)).response.status).toBe(404);

    await m.pay(checkout);
    const pos = await list();
    expect(pos.map((p) => p.number).sort()).toEqual(['PO/2627/00001', 'PO/2627/00002']);
    expect(pos.every((p) => p.status === 'issued' && p.revision === 1)).toBe(true);
    expect(pos.every((p) => p.awaitsAcknowledgment && p.acknowledgedRevision === null)).toBe(true);
    expect(await list(owner(), { checkoutId: checkout.id })).toHaveLength(2);

    // The first revision: both parties as their documents name them, the order as it was paid.
    const adhesiveOrder = (await Promise.all(checkout.orders.map((o) => m.order(o.id)))).find(
      (o) => o.sellerOrgId === SELLER_TWO,
    )!;
    const po = pos.find((p) => p.orderId === adhesiveOrder.id)!;
    const seen = await read(member(), po.id);
    expect(seen.response.status, JSON.stringify(seen.error)).toBe(200);
    expect(seen.data).toMatchObject({
      id: po.id,
      checkoutId: checkout.id,
      orderId: adhesiveOrder.id,
      orderStatus: 'paid',
      approvalId: null,
      outstanding: true,
      fulfilment: { orderId: adhesiveOrder.id, status: 'paid', shipmentId: null, invoiceId: null },
      revisions: [{ revision: 1, kind: 'issued', createdBy: null, acknowledgment: null }],
    });
    const { terms } = seen.data!;
    expect(terms.buyer).toEqual({
      orgId: ORG_T,
      legalName: DESIGN_FIRM.legalName,
      gstin: DESIGN_FIRM.gstin,
      address: DESIGN_FIRM_ADDRESS,
    });
    expect(terms.supplier).toMatchObject({
      orgId: SELLER_TWO,
      legalName: 'Second Seller LLP',
      gstin: '29AABCS1234Q1Z5',
      stateCode: '29',
    });
    expect(terms.origin).toEqual({
      locationId: set.blr2,
      deliveryMode: 'platform',
      interstate: false,
    });
    expect(terms.site).toMatchObject({ city: adhesiveOrder.city, pincode: adhesiveOrder.pincode });
    expect(terms.lines).toHaveLength(1);
    expect(terms.lines[0]).toMatchObject({
      variantId: set.adhesive,
      unit: 'BAG',
      quantity: 5,
      taxablePaise: String(adhesiveOrder.taxablePaise),
      gstPaise: String(adhesiveOrder.gstPaise),
      sample: false,
    });
    expect(terms.lines[0]!.description).toBe(adhesiveOrder.lines[0]!.description);
    expect(terms.freight.paise).toBe(String(adhesiveOrder.freightPaise));
    expect(terms.totals).toMatchObject({
      goodsPaise: String(adhesiveOrder.amountPaise),
      totalPaise: String(
        adhesiveOrder.amountPaise + adhesiveOrder.freightPaise + adhesiveOrder.freightGstPaise,
      ),
    });
    expect(terms.payment).toMatchObject({ payWith: 'checkout', emi: false });
    expect(terms).toMatchObject({ revision: 1, termsNote: null, cancellation: null });

    // The payment's event again writes nothing more.
    await m.pay(checkout);
    expect(await db().select().from(commercePurchaseOrderRevisions)).toHaveLength(2);
    const issued = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.purchase_order.issued'));
    expect(issued).toHaveLength(2);
  });

  it('takes no number for a checkout that lapsed, and none when switched off', async () => {
    const set = await firmCart();
    const lapsed = await checkOut(owner());
    for (const o of lapsed.orders) {
      const row = await m.order(o.id);
      await m.paymentEvent('payments.intent.expired.v1', {
        intentId: row.intentId,
        holdId: row.holdId,
        purposeRef: o.id,
      });
    }
    expect(await heads()).toEqual([]);
    expect(await db().select().from(commercePurchaseOrderSeries)).toEqual([]);

    // The next one paid is the business's first.
    const checkout = await checkOut(owner());
    await m.pay(checkout);
    expect((await list()).map((p) => p.number).sort()).toEqual(['PO/2627/00001', 'PO/2627/00002']);

    // Another format, without the year: the business's one running series, from its start.
    await setting('commerce.purchase_orders.number_format', 'TPO-{seq}');
    await setting('commerce.purchase_orders.number_digits', 3);
    await addLine(owner(), set.tiles, 2, set.tileOffer);
    const third = await checkOut(owner());
    await m.pay(third);
    expect((await list(owner(), { checkoutId: third.id })).map((p) => p.number)).toEqual([
      'TPO-001',
    ]);

    // Switched off: an order placed from then on has none; those issued stay.
    await setting('commerce.purchase_orders.enabled', false);
    await addLine(owner(), set.tiles, 2, set.tileOffer);
    const fourth = await checkOut(owner());
    await m.pay(fourth);
    expect(await list(owner(), { checkoutId: fourth.id })).toEqual([]);
    expect(await list()).toHaveLength(3);
    const none = await sellerPo(seller(), SELLER, fourth.orders[0]!.id);
    expect(none.response.status, JSON.stringify(none.error)).toBe(200);
    expect(none.data).toEqual({ purchaseOrder: null });
  });
});

describe('the business’s own series (P16)', () => {
  it('numbers orders paid at once without a gap or a repeat, each business from its own start', async () => {
    const { tiles } = await firmCart();
    const checkout = await checkOut(owner());
    // Both holds' events at once: the series' row lock gives each its own number.
    await Promise.all(
      checkout.orders.map(async ({ id }) => {
        const row = await m.order(id);
        await m.paymentEvent('payments.hold.held.v1', { holdId: row.holdId, purposeRef: id });
      }),
    );
    expect((await list()).map((p) => p.number).sort()).toEqual(['PO/2627/00001', 'PO/2627/00002']);
    expect(await db().select().from(commercePurchaseOrderSeries)).toEqual([
      { buyerOrgId: ORG_T, period: '2026-27', nextNumber: 3 },
    ]);

    // Another business's order, drafted as its checkout would and paid: its own series, from 1.
    // (The harness has one business that buys; a person's order stands in for the other's, so
    // the cart is the person's own again.)
    await db().delete(commerceCartBuyers);
    await m.addToCart(tiles, 1);
    const personal = await m.checkOut();
    const order = await m.order(personal.checkout.orders[0]!.id);
    const [theirs] = await db()
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, personal.checkout.id));
    const now = h.clock.now();
    await db().transaction(async (tx) => {
      await tx.insert(commercePurchaseOrders).values({
        id: newId('cpo'),
        buyerOrgId: ORG_A,
        sellerOrgId: order.sellerOrgId,
        orderId: order.id,
        checkoutId: personal.checkout.id,
        status: 'draft',
        revision: 0,
        placement: {
          supplier: {
            orgId: order.sellerOrgId,
            legalName: 'A supplier',
            gstin: null,
            address: null,
            stateCode: order.sellerStateCode,
          },
          packs: {},
        },
        approvalId: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      await m.commerce().purchaseOrders.paid(tx, order, {
        ...theirs!,
        buyerOrgId: ORG_A,
        buyer: { legalName: 'Another Firm LLP', gstin: null, address: null, tier: null },
      });
    });
    const other = await db()
      .select()
      .from(commercePurchaseOrders)
      .where(eq(commercePurchaseOrders.buyerOrgId, ORG_A));
    expect(other.map((p) => p.number)).toEqual(['PO/2627/00001']);
    // The firm's own next number is untouched, and the other business's order is not its to see.
    expect(await list()).toHaveLength(2);
    expect((await read(owner(), other[0]!.id)).response.status).toBe(404);
    const series = await db().select().from(commercePurchaseOrderSeries);
    expect(series.map((s) => [s.buyerOrgId, s.nextNumber]).sort()).toEqual(
      [
        [ORG_A, 2],
        [ORG_T, 3],
      ].sort(),
    );
  });
});

describe('a revision is kept as written (P15)', () => {
  it('refuses any change to a revision or an acknowledgment in the database', async () => {
    const { tilePo, tileOrder } = await paidForFirm();
    const ack = await acknowledge(seller(), SELLER, tileOrder.id, 1);
    expect(ack.response.status, JSON.stringify(ack.error)).toBe(200);
    const r = commercePurchaseOrderRevisions;
    const k = commercePurchaseOrderAcknowledgments;
    await expect(
      db().update(r).set({ kind: 'amended' }).where(eq(r.purchaseOrderId, tilePo.id)),
    ).rejects.toThrow();
    await expect(db().delete(r).where(eq(r.purchaseOrderId, tilePo.id))).rejects.toThrow();
    await expect(
      db().update(k).set({ via: 'accept' }).where(eq(k.purchaseOrderId, tilePo.id)),
    ).rejects.toThrow();
    await expect(db().delete(k).where(eq(k.purchaseOrderId, tilePo.id))).rejects.toThrow();
    const [kept] = await db()
      .select()
      .from(r)
      .where(and(eq(r.purchaseOrderId, tilePo.id), eq(r.revision, 1)));
    expect(kept?.kind).toBe('issued');
  });
});

describe('the supplier acknowledges a revision’s terms (P17)', () => {
  it('by itself or by accepting; a later revision asks again; another seller sees nothing', async () => {
    const { tilePo, tileOrder, adhesivePo, adhesiveOrder } = await paidForFirm();

    // The supplier reads its own order's purchase order, without the buyer's approval or site.
    const seen = await sellerPo(seller(), SELLER, tileOrder.id);
    expect(seen.response.status, JSON.stringify(seen.error)).toBe(200);
    expect(seen.data!.purchaseOrder).toMatchObject({
      id: tilePo.id,
      number: tilePo.number,
      awaitsAcknowledgment: true,
      approvalId: null,
      terms: { buyer: { legalName: DESIGN_FIRM.legalName }, supplier: { gstin: SELLER_GSTIN } },
    });
    expect(seen.data!.purchaseOrder!.terms.site.address).toBeNull();
    // Another seller: not its order by its own organisation, and not its organisation to act in.
    expect((await sellerPo(otherSeller(), SELLER_TWO, tileOrder.id)).response.status).toBe(404);
    expect((await sellerPo(otherSeller(), SELLER, tileOrder.id)).response.status).toBe(403);
    expect((await acknowledge(otherSeller(), SELLER_TWO, tileOrder.id, 1)).response.status).toBe(
      404,
    );
    // The buyer's routes are not the supplier's, nor another business's.
    expect((await read(seller(), tilePo.id)).response.status).toBe(403);
    expect((await read(stranger(), tilePo.id)).response.status).toBe(403);
    expect((await stranger().GET('/v1/orgs/{orgId}/purchase-orders', at)).response.status).toBe(
      403,
    );

    // Acknowledged by itself: who and when; the order is still only paid. Again: the same.
    const ack = await acknowledge(seller(), SELLER, tileOrder.id, 1);
    expect(ack.response.status, JSON.stringify(ack.error)).toBe(200);
    expect(ack.data!.purchaseOrder).toMatchObject({
      acknowledgedRevision: 1,
      awaitsAcknowledgment: false,
      orderStatus: 'paid',
      revisions: [{ revision: 1, acknowledgment: { by: SELLER_USER, via: 'acknowledge' } }],
    });
    expect((await acknowledge(seller(), SELLER, tileOrder.id, 1)).response.status).toBe(200);
    expect(await db().select().from(commercePurchaseOrderAcknowledgments)).toHaveLength(1);
    expect((await read(owner(), tilePo.id)).data).toMatchObject({
      acknowledgedRevision: 1,
      awaitsAcknowledgment: false,
    });

    // The buyer amends: revision 2 is in force and not acknowledged; revision 1 no longer is.
    const amended = await amend(owner(), tilePo.id, {
      revision: 1,
      termsNote: 'Unload at gate 2.',
    });
    expect(amended.response.status, JSON.stringify(amended.error)).toBe(200);
    expect(amended.data).toMatchObject({
      revision: 2,
      acknowledgedRevision: 1,
      awaitsAcknowledgment: true,
    });
    const stale = await acknowledge(seller(), SELLER, tileOrder.id, 1);
    expect(stale.response.status).toBe(409);
    expect(code(stale)).toBe('PURCHASE_ORDER_CHANGED');

    // Accepting the order acknowledges the revision in force with it.
    const accepted = await m.accept(tileOrder.id);
    expect(accepted.status).toBe('confirmed');
    const after = await read(owner(), tilePo.id);
    expect(after.data).toMatchObject({
      acknowledgedRevision: 2,
      awaitsAcknowledgment: false,
      orderStatus: 'confirmed',
    });
    expect(after.data!.revisions.map((x) => x.acknowledgment?.via ?? null)).toEqual([
      'acknowledge',
      'accept',
    ]);

    // Ops accepting for a seller acknowledge nothing for it.
    const byOps = await m.accept(adhesiveOrder.id);
    expect(byOps.status).toBe('confirmed');
    expect((await read(owner(), adhesivePo.id)).data).toMatchObject({
      acknowledgedRevision: null,
      awaitsAcknowledgment: true,
      orderStatus: 'confirmed',
    });
  });
});

describe('amendment and cancellation (P19)', () => {
  it('amends the date wanted and the terms on the revision seen, by one who places', async () => {
    const { tilePo, tileOrder } = await paidForFirm();
    const change = { revision: 1, wantedBy: '2026-10-25', termsNote: 'Unload at gate 2.' };
    // One who prepares, or only reads, does not amend or cancel; another business neither.
    expect((await amend(purchaser(), tilePo.id, change)).response.status).toBe(403);
    expect((await amend(member(), tilePo.id, change)).response.status).toBe(403);
    expect((await amend(stranger(), tilePo.id, change)).response.status).toBe(403);
    expect((await cancel(purchaser(), tilePo.id, 1)).response.status).toBe(403);
    // Quantities and prices are not for an amendment.
    expect((await amend(owner(), tilePo.id, { revision: 1, quantity: 5 })).response.status).toBe(
      400,
    );

    const amended = await amend(owner(), tilePo.id, change);
    expect(amended.response.status, JSON.stringify(amended.error)).toBe(200);
    expect(amended.data).toMatchObject({
      revision: 2,
      wantedBy: '2026-10-25',
      terms: { revision: 2, wantedBy: '2026-10-25', termsNote: 'Unload at gate 2.' },
      revisions: [
        { revision: 1, kind: 'issued', changed: [] },
        { revision: 2, kind: 'amended', changed: ['wantedBy', 'termsNote'], createdBy: OWNER_ID },
      ],
    });
    // The money and the lines are the first revision's; the fulfilment order shows the date.
    const before = (await read(owner(), tilePo.id, 1)).data!;
    expect(before.terms).toMatchObject({ revision: 1, wantedBy: null, termsNote: null });
    expect(amended.data!.terms.totals).toEqual(before.terms.totals);
    expect(amended.data!.terms.lines).toEqual(before.terms.lines);
    expect((await m.order(tileOrder.id)).wantedBy).toBe('2026-10-25');
    expect((await read(owner(), tilePo.id, 9)).response.status).toBe(404);

    // The same again (a retry) is the same revision; on an old revision something else is refused.
    const again = await amend(owner(), tilePo.id, change);
    expect(again.response.status, JSON.stringify(again.error)).toBe(200);
    expect(again.data?.revision).toBe(2);
    const old = await amend(partner(), tilePo.id, { revision: 1, termsNote: 'Call first.' });
    expect(old.response.status).toBe(409);
    expect(code(old)).toBe('PURCHASE_ORDER_CHANGED');
    const same = await amend(partner(), tilePo.id, { revision: 2, termsNote: 'Unload at gate 2.' });
    expect(same.response.status).toBe(422);
    expect(code(same)).toBe('PURCHASE_ORDER_UNCHANGED');
    const past = await amend(partner(), tilePo.id, { revision: 2, wantedBy: '2026-10-01' });
    expect(past.response.status).toBe(422);
    expect(code(past)).toBe('DATE_INVALID');
    expect(await db().select().from(commercePurchaseOrderRevisions)).toHaveLength(3);

    // No more revisions than the setting allows; a cancellation is still written.
    await setting('commerce.purchase_orders.max_revisions', 2);
    const full = await amend(partner(), tilePo.id, { revision: 2, termsNote: 'Call first.' });
    expect(full.response.status).toBe(409);
    expect(code(full)).toBe('PURCHASE_ORDER_REVISIONS_FULL');
    const ended = await cancel(partner(), tilePo.id, 2);
    expect(ended.response.status, JSON.stringify(ended.error)).toBe(200);
    expect(ended.data).toMatchObject({ status: 'cancelled', revision: 3, outstanding: false });
  });

  it('cancels what is not dispatched through the order’s own cancellation, and nothing after', async () => {
    const { tilePo, tileOrder, adhesivePo, adhesiveOrder, tileOffer } = await paidForFirm();
    const stale = await cancel(owner(), tilePo.id, 4);
    expect(stale.response.status).toBe(409);
    expect(code(stale)).toBe('PURCHASE_ORDER_CHANGED');

    const ended = await cancel(owner(), tilePo.id, 1);
    expect(ended.response.status, JSON.stringify(ended.error)).toBe(200);
    expect(ended.data).toMatchObject({
      status: 'cancelled',
      revision: 2,
      outstanding: false,
      orderStatus: 'refunding',
      terms: { revision: 2, cancellation: { by: 'customer', reason: 'Bought elsewhere.' } },
      revisions: [
        { revision: 1, kind: 'issued' },
        { revision: 2, kind: 'cancelled', createdBy: OWNER_ID, acknowledgment: null },
      ],
    });
    expect(ended.data!.cancelledAt).not.toBeNull();
    // The order's own cancellation did the rest: the refund asked for, the stock back.
    expect(await m.order(tileOrder.id)).toMatchObject({
      status: 'refunding',
      cancelledBy: 'customer',
      cancelReason: 'Bought elsewhere.',
    });
    const [offer] = await db()
      .select()
      .from(commercePriceItems)
      .where(eq(commercePriceItems.id, tileOffer));
    expect(offer).toMatchObject({ stockOnHand: 60, stockReserved: 0 });
    // Again: the same purchase order, nothing more written. Cancelled, it is not amended.
    const again = await cancel(owner(), tilePo.id, 1);
    expect(again.response.status, JSON.stringify(again.error)).toBe(200);
    expect(again.data?.revision).toBe(2);
    const late = await amend(owner(), tilePo.id, { revision: 2, termsNote: 'Call first.' });
    expect(late.response.status).toBe(409);
    expect(code(late)).toBe('PURCHASE_ORDER_NOT_OPEN');
    // The other supplier's commitment is untouched.
    expect((await read(owner(), adhesivePo.id)).data).toMatchObject({
      status: 'issued',
      revision: 1,
    });

    // Dispatched (Thursday 12:00 IST, picked up): neither amended nor cancelled; it is returned.
    await m.accept(adhesiveOrder.id);
    await m.carry('2026-10-15T06:30:00.000Z');
    expect((await m.order(adhesiveOrder.id)).status).toBe('dispatched');
    const moved = await amend(owner(), adhesivePo.id, { revision: 1, termsNote: 'Call first.' });
    expect(moved.response.status).toBe(409);
    expect(code(moved)).toBe('PURCHASE_ORDER_DISPATCHED');
    const gone = await cancel(owner(), adhesivePo.id, 1);
    expect(gone.response.status).toBe(409);
    expect(code(gone)).toBe('ORDER_NOT_CANCELLABLE');
    expect((await read(owner(), adhesivePo.id)).data).toMatchObject({
      status: 'issued',
      revision: 1,
      outstanding: false,
      fulfilment: { status: 'dispatched' },
    });
  });

  it('ends with the order when the supplier declines it, acknowledged by its doing so', async () => {
    const { tilePo, tileOrder } = await paidForFirm();
    const declined = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/decline', {
      ...sold(SELLER, tileOrder.id),
      body: { reason: 'Out of this batch.' },
    });
    expect(declined.response.status, JSON.stringify(declined.error)).toBe(200);
    const seen = await read(owner(), tilePo.id);
    expect(seen.data).toMatchObject({
      status: 'cancelled',
      revision: 2,
      acknowledgedRevision: 2,
      terms: { cancellation: { by: 'seller', reason: 'Out of this batch.' } },
    });
    // The supplier's member is not named to the buyer; that it was acknowledged, and how, is.
    expect(seen.data!.revisions[1]).toMatchObject({
      kind: 'cancelled',
      createdBy: null,
      acknowledgment: { by: null, via: 'cancel' },
    });
    const forSeller = await sellerPo(seller(), SELLER, tileOrder.id);
    expect(forSeller.data!.purchaseOrder!.revisions[1]).toMatchObject({
      createdBy: SELLER_USER,
      acknowledgment: { by: SELLER_USER, via: 'cancel' },
    });
  });
});

describe('the approval it was placed under (P15; purchasing.md P12)', () => {
  it('is recorded on the purchase order of the checkout it let through', async () => {
    const set = await m.market();
    await verifiedFirm();
    h.team.set(ORG_T, [
      { userId: OWNER_ID, role: 'owner' },
      { userId: idOf('trade-partner'), role: 'owner' },
      { userId: idOf('trade-purchaser'), role: 'purchaser' },
    ]);
    const saved = await owner().PUT('/v1/orgs/{orgId}/purchase-policy', {
      ...at,
      body: {
        version: 0,
        enabled: true,
        approvalFromPaise: '0',
        selfApproval: false,
        priceToleranceBps: 0,
        approvers: [],
      },
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
    await addLine(purchaser(), set.tiles, 12);
    const purchase = await purchaser().POST('/v1/orgs/{orgId}/saved-purchases', {
      params: { ...at.params, ...keyed() },
      body: { name: 'Villa C tiles', city: 'Bengaluru' } as never,
    });
    expect(purchase.response.status, JSON.stringify(purchase.error)).toBe(201);
    const of = { params: { path: { orgId: ORG_T, purchaseId: purchase.data!.id } } };
    await purchaser().POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/handoff', {
      ...of,
      body: { revision: 1 },
    });
    const asked = await purchaser().POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/approval', {
      ...of,
      body: { revision: 1 },
    });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    const approvalId = asked.data!.id;
    const given = await partner().POST(
      '/v1/orgs/{orgId}/purchase-approvals/{approvalId}/decision',
      { params: { path: { orgId: ORG_T, approvalId } }, body: { decision: 'approve' } },
    );
    expect(given.response.status, JSON.stringify(given.error)).toBe(200);
    const taken = await owner().POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/take', {
      params: { ...of.params, ...keyed() },
      body: { revision: 1 },
    });
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
    const checkout = await checkOut(owner());
    await m.pay(checkout);

    const [po] = await list();
    expect(po).toMatchObject({ number: 'PO/2627/00001', status: 'issued' });
    expect((await read(member(), po!.id)).data).toMatchObject({ approvalId });
    // The approval is the buyer's own matter: the supplier's copy does not carry it.
    const forSeller = await sellerPo(seller(), SELLER, checkout.orders[0]!.id);
    expect(forSeller.data!.purchaseOrder).toMatchObject({ id: po!.id, approvalId: null });

    // P20: an amendment changes nothing the approval covers, so it asks for none; the approval
    // stays the one the order was placed under.
    const amended = await amend(owner(), po!.id, { revision: 1, termsNote: 'Unload at gate 2.' });
    expect(amended.response.status, JSON.stringify(amended.error)).toBe(200);
    expect(amended.data).toMatchObject({ revision: 2, approvalId });
    const approval = () =>
      member().GET('/v1/orgs/{orgId}/purchase-approvals/{approvalId}', {
        params: { path: { orgId: ORG_T, approvalId } },
      });
    expect((await approval()).data).toMatchObject({ status: 'used' });

    // P20: cancelled, its approval is not freed: buying the same goods again is a new placement
    // and asks for approval again.
    const ended = await cancel(owner(), po!.id, 2);
    expect(ended.response.status, JSON.stringify(ended.error)).toBe(200);
    expect(ended.data).toMatchObject({ status: 'cancelled', approvalId });
    expect((await approval()).data).toMatchObject({ status: 'used' });
    await buyForFirm(owner());
    await addLine(owner(), set.tiles, 12);
    const again = await owner().POST('/v1/checkouts', {
      params: keyed(),
      body: { addressId: SITE, contact: CONTACT } as never,
    });
    expect(again.response.status).toBe(409);
    expect(code(again)).toBe('PURCHASE_APPROVAL_REQUIRED');
    expect(await heads()).toHaveLength(1);
  });
});

describe('a BOQ’s rows and the order that bought them (P18; need-by.md §7)', () => {
  const TILE_ROW = { item: 'Grey floor tile TILE-600-GRY', quantity: '12', unit: 'boxes' };
  const boqOf = (who: Client, id: string) => who.GET('/v1/boqs/{id}', { params: { path: { id } } });
  async function firmBoq() {
    const made = await owner().POST('/v1/boqs', {
      params: keyed(),
      body: { name: 'Villa C', rows: [TILE_ROW], orgId: ORG_T } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    return made.data!.id;
  }
  async function needBy(boqId: string, date: string) {
    const dated = await owner().PUT('/v1/boqs/{id}/schedule', {
      params: { path: { id: boqId } },
      body: { city: 'Bengaluru', rows: [{ rowNo: 1, needBy: date }] } as never,
    });
    expect(dated.response.status, JSON.stringify(dated.error)).toBe(200);
  }
  async function toCart(boqId: string) {
    await buyForFirm(owner());
    const carted = await owner().POST('/v1/boqs/{id}/cart', {
      params: { path: { id: boqId } },
      body: { city: 'Bengaluru' },
    });
    expect(carted.response.status, JSON.stringify(carted.error)).toBe(200);
    expect(carted.data?.added.map((a) => a.rowNo)).toEqual([1]);
  }

  it('gives the order the rows’ need-by date and names the purchase order on each row', async () => {
    await m.market();
    await verifiedFirm();
    const boqId = await firmBoq();
    await needBy(boqId, '2026-11-30');
    await toCart(boqId);

    // Placed without a date wanted: the order takes the row's need-by date, and the row names
    // no purchase order until the order is paid.
    const checkout = await checkOut(owner());
    const orderId = checkout.orders[0]!.id;
    expect((await m.order(orderId)).wantedBy).toBe('2026-11-30');
    expect((await boqOf(member(), boqId)).data?.rows[0]).toMatchObject({ order: null });

    await m.pay(checkout);
    const [po] = await list();
    expect(po).toMatchObject({
      number: 'PO/2627/00001',
      wantedBy: '2026-11-30',
      progress: 'issued',
    });
    expect((await read(owner(), po!.id)).data?.terms).toMatchObject({ wantedBy: '2026-11-30' });
    expect((await boqOf(member(), boqId)).data?.rows[0]).toMatchObject({
      progress: 'ordered',
      order: {
        purchaseOrderId: po!.id,
        number: 'PO/2627/00001',
        progress: 'issued',
        promisedDate: (await m.order(orderId)).promisedDate,
      },
    });
    // Another business is told the BOQ does not exist: nothing of the order reaches it.
    expect((await boqOf(stranger(), boqId)).response.status).toBe(404);

    // Cancelled, the row is to be ordered again and names no order.
    const ended = await cancel(owner(), po!.id, 1);
    expect(ended.response.status, JSON.stringify(ended.error)).toBe(200);
    expect((await list())[0]).toMatchObject({ progress: 'cancelled' });
    expect((await boqOf(member(), boqId)).data?.rows[0]).toMatchObject({
      progress: null,
      order: null,
    });
  });

  it('takes no date from rows without one, and none already past', async () => {
    await m.market();
    await verifiedFirm();
    const boqId = await firmBoq();
    await needBy(boqId, '2026-10-14');
    await toCart(boqId);
    // The need-by date has passed by the time the order is placed.
    h.clock.advance(2 * 24 * 3_600_000);
    const checkout = await checkOut(owner());
    expect((await m.order(checkout.orders[0]!.id)).wantedBy).toBeNull();
  });
});
