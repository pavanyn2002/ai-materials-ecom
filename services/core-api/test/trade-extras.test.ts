// Trade buying extras (docs/design/trade-extras.md §8): the plan's verify (a statement's totals
// equal Payments' invoices of the month, with a credit note; a scheduled reorder priced again on
// its day and never paid without the buyer; a pickup order with no freight or shipment, delivered
// only with its code), labels set and filtered, and the daily tier move, up only.
import { randomUUID } from 'node:crypto';
import { and, asc, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import {
  auditLog,
  commerceCheckouts,
  commercePriceItems,
  commerceReorders,
  logisticsShipments,
  materialsOrderClaims,
  materialsOrders,
  mediaObjects,
  networkParties,
} from './schema';
import { createNetworkService } from '../src/modules/network';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, PRINCIPALS, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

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

const at = (orgId: string) => ({ params: { path: { orgId } } });
/** The designer buying as a member of its firm. */
const designer = () => h.client('trade-owner');
const DESIGNER_ID = (PRINCIPALS['trade-owner'] as { userId: string }).userId;
/** Identity's members of the firm, as the sweeps ask for them (samples.md S9's port). */
const firmMembers = (memberIds: string[]) =>
  h.subjects.set(ORG_T, { createdAt: h.clock.now(), orgKind: 'trade_buyer', memberIds });
const NO_SUCH_LOCATION = 'slo_01M4T000000000000000000X01';

/** Pricing's tiers (default discounts silver 3%, gold 10%, platinum 15%) and the firm verified. */
async function tradeAccount(tier: string | null = 'gold') {
  for (const [name, discountBps] of [
    ['silver', 300],
    ['gold', 1000],
    ['platinum', 1500],
  ] as const) {
    const res = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: {
        tier: name,
        scope: 'default',
        discountBps,
        effectiveFrom: h.clock.now().toISOString(),
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  }
  await designer().PUT('/v1/orgs/{orgId}/network', { ...at(ORG_T), body: DESIGN_FIRM as never });
  await designer().POST('/v1/orgs/{orgId}/network/submit', at(ORG_T));
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at(ORG_T),
    body: {
      decision: 'approve',
      note: 'GST and PAN checked.',
      ...(tier ? { tradeTier: tier } : {}),
    },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  expect((await designer().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } })).response.status).toBe(
    200,
  );
}

/** The market and the firm, with 10 boxes of tiles (BLR-1) and 5 bags of adhesive in the cart. */
async function firmCart(tier: string | null = 'gold') {
  const set = await m.market();
  await tradeAccount(tier);
  await m.addToCart(set.tiles, 10, set.tileOffer);
  await m.addToCart(set.adhesive, 5, set.adhesiveOffer);
  return set;
}

const checkOut = (body: Record<string, unknown> = {}) =>
  designer().POST('/v1/checkouts', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { addressId: SITE, contact: CONTACT, ...body } as never,
  });

const sellerStep = (path: string, id: string, body?: Record<string, unknown>) =>
  m.seller().POST(
    `/v1/orgs/{orgId}/seller-orders/{id}/${path}` as never,
    {
      params: { path: { orgId: SELLER, id } },
      ...(body ? { body } : {}),
    } as never,
  ) as Promise<{ response: Response; data?: Record<string, unknown>; error?: unknown }>;

/** The firm's paid checkout collecting the tiles at BLR-1; the tile order accepted by its seller. */
async function pickupOrder(labels: Record<string, unknown> = {}) {
  const set = await firmCart();
  const placed = await checkOut({ pickupLocationIds: [set.blr1], ...labels });
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  const { checkout } = placed.data!;
  await m.pay(checkout);
  const tileOrder = checkout.orders.find((o) => o.seller.orgId === SELLER)!.id;
  const glueOrder = checkout.orders.find((o) => o.seller.orgId !== SELLER)!.id;
  await m.accept(tileOrder);
  return { set, checkout, tileOrder, glueOrder };
}

/** The buyer's code from the ready message to Comms (E4). */
const codeOf = async (orderId: string) =>
  (await m.events('commerce.seller_order.ready_for_pickup.v1'))
    .filter((e) => e['orderId'] === orderId)
    .at(-1)!['code'] as string;
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('the plan’s verify: store pickup (E4)', () => {
  it('has no freight and no shipment, and is delivered only with the buyer’s code', async () => {
    const set = await firmCart();
    const cart = (await designer().GET('/v1/cart', { params: { query: { addressId: SITE } } }))
      .data!;
    const tiles = cart.consignments.find((c) => c.locationId === set.blr1)!;
    expect(tiles).toMatchObject({ deliveryMode: 'platform', pickupOffered: true });
    expect(BigInt(tiles.freightPaise)).toBeGreaterThan(0n);
    const collect = (
      await designer().GET('/v1/cart', {
        params: { query: { addressId: SITE, pickup: set.blr1 } },
      })
    ).data!;
    expect(collect.consignments.find((c) => c.locationId === set.blr1)).toMatchObject({
      deliveryMode: 'pickup',
      freightPaise: '0',
      freightGstPaise: '0',
    });
    const refused = await checkOut({ pickupLocationIds: [NO_SUCH_LOCATION] });
    expect(refused.response.status).toBe(422);
    expect(refused.error).toMatchObject({ error: { code: 'PICKUP_NOT_OFFERED' } });

    const placed = await checkOut({
      pickupLocationIds: [set.blr1],
      expectedPayPaise: collect.payPaise,
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const { checkout } = placed.data!;
    expect(checkout.pickupLocationIds).toEqual([set.blr1]);
    const tileView = checkout.orders.find((o) => o.seller.orgId === SELLER)!;
    expect(tileView).toMatchObject({
      deliveryMode: 'pickup',
      money: { freightPaise: '0', freightGstPaise: '0' },
      counterPickup: { state: 'not_issued' },
    });
    expect(checkout.orders.find((o) => o.seller.orgId !== SELLER)!.deliveryMode).toBe('platform');
    await m.pay(checkout);
    await m.accept(tileView.id);

    // Too early for the counter; the seller's own delivery steps are not a pickup's.
    expect((await sellerStep('picked-up', tileView.id, { code: '123456' })).response.status).toBe(
      409,
    );
    const ready = await sellerStep('ready-for-pickup', tileView.id);
    expect(ready.response.status, JSON.stringify(ready.error)).toBe(200);
    expect(ready.data).toMatchObject({ status: 'dispatched', counterPickup: { state: 'active' } });
    const row = await m.order(tileView.id);
    expect(row.invoiceId).not.toBeNull();
    expect(row.shipmentId).toBeNull();
    expect(row.pickupCodeHmac).toMatch(/^[0-9a-f]{64}$/);
    const code = await codeOf(tileView.id);
    expect(code).toMatch(/^\d{6}$/);
    const deliver = await sellerStep('deliver', tileView.id, {
      proofPhotoIds: ['med_01M4T000000000000000000X01'],
      receivedBy: 'Asha Rao',
    });
    expect(deliver.error).toMatchObject({ error: { code: 'PLATFORM_DELIVERY' } });

    const miss = await sellerStep('picked-up', tileView.id, { code: wrong(code) });
    expect(miss.response.status).toBe(422);
    expect(miss.error).toMatchObject({
      error: { code: 'PICKUP_CODE_INVALID', details: { attemptsLeft: 4 } },
    });
    expect((await m.order(tileView.id)).status).toBe('dispatched');
    const taken = await sellerStep('picked-up', tileView.id, { code });
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
    expect(taken.data).toMatchObject({
      status: 'delivered',
      counterPickup: { state: 'picked_up' },
    });
    const delivered = await m.order(tileView.id);
    expect(delivered).toMatchObject({ proofOtpVerified: true, pickupCodeAttempts: 1 });
    expect(delivered.pickedUpAt).not.toBeNull();
    // A repeat with the same code replays.
    expect((await sellerStep('picked-up', tileView.id, { code })).response.status).toBe(200);
    const shipments = await h.service.db
      .select()
      .from(logisticsShipments)
      .where(eq(logisticsShipments.referenceId, tileView.id));
    expect(shipments).toEqual([]);
    // The code is only in its event to Comms: never in the audit log.
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'commerce.seller_order.pickup%'));
    expect(audits.length).toBeGreaterThan(0);
    expect(JSON.stringify(audits)).not.toContain(code);
  });

  it('locks after five wrong codes; the buyer asks a new one, at most five in all', async () => {
    const { checkout, tileOrder } = await pickupOrder();
    await sellerStep('ready-for-pickup', tileOrder);
    const first = await codeOf(tileOrder);
    for (let i = 1; i <= 4; i += 1) {
      expect(
        (await sellerStep('picked-up', tileOrder, { code: wrong(first) })).response.status,
      ).toBe(422);
    }
    const fifth = await sellerStep('picked-up', tileOrder, { code: wrong(first) });
    expect(fifth.error).toMatchObject({ error: { code: 'PICKUP_CODE_LOCKED' } });
    const lockedOut = await sellerStep('picked-up', tileOrder, { code: first });
    expect(lockedOut.error).toMatchObject({ error: { code: 'PICKUP_CODE_LOCKED' } });

    const ask = () =>
      designer().POST('/v1/checkouts/{id}/orders/{orderId}/pickup-code', {
        params: { path: { id: checkout.id, orderId: tileOrder } },
      });
    const codes: string[] = [];
    for (const issuesLeft of [3, 2, 1, 0]) {
      const res = await ask();
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
      expect(res.data!.issuesLeft).toBe(issuesLeft);
      codes.push(res.data!.code);
    }
    expect((await ask()).error).toMatchObject({ error: { code: 'PICKUP_CODE_LIMIT' } });
    // Only the latest code works: earlier ones are refused (and counted).
    expect((await sellerStep('picked-up', tileOrder, { code: first })).response.status).toBe(422);
    const taken = await sellerStep('picked-up', tileOrder, { code: codes.at(-1)! });
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
    expect(taken.data).toMatchObject({ status: 'delivered' });
    // Another customer cannot ask for it.
    const other = await h
      .client('seller-owner')
      .POST('/v1/checkouts/{id}/orders/{orderId}/pickup-code', {
        params: { path: { id: checkout.id, orderId: tileOrder } },
      });
    expect(other.response.status).toBe(404);
  });
});

describe('a pickup above ₹50,000 (E4, gst-services.md G2)', () => {
  it('is made ready only with the buyer’s vehicle, for its e-way bill', async () => {
    const set = await m.market();
    await tradeAccount();
    await m.addToCart(set.tiles, 50, set.tileOffer);
    const placed = await checkOut({ pickupLocationIds: [set.blr1] });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    await m.pay(placed.data!.checkout);
    const order = placed.data!.checkout.orders[0]!.id;
    await m.accept(order);
    expect((await m.order(order)).amountPaise).toBeGreaterThan(5_000_000n);

    const refused = await sellerStep('ready-for-pickup', order);
    expect(refused.response.status).toBe(422);
    expect(refused.error).toMatchObject({ error: { code: 'VEHICLE_REQUIRED' } });
    expect(await m.order(order)).toMatchObject({ status: 'confirmed', pickupCodeIssues: 0 });

    const ready = await sellerStep('ready-for-pickup', order, { vehicleNumber: 'ka 01 ab 1234' });
    expect(ready.response.status, JSON.stringify(ready.error)).toBe(200);
    const dispatched = await m.order(order);
    expect(dispatched).toMatchObject({
      status: 'dispatched',
      ewayBillGenerated: true,
      vehicleNumber: 'KA 01 AB 1234',
      pickupCodeIssues: 1,
    });
    expect(dispatched.ewayBillNumber).toMatch(/^[1-9]\d{11}$/);
    const picked = await sellerStep('picked-up', order, { code: await codeOf(order) });
    expect(picked.data).toMatchObject({ status: 'delivered' });
    // The database holds the rule too.
    await expect(
      h.service.db.execute(
        sql`update materials_orders set eway_bill_number = null where id = ${order}`,
      ),
    ).rejects.toThrow();
  });

  it('takes the seller’s own e-way bill number instead', async () => {
    const set = await m.market();
    await tradeAccount();
    await m.addToCart(set.tiles, 50, set.tileOffer);
    const placed = await checkOut({ pickupLocationIds: [set.blr1] });
    await m.pay(placed.data!.checkout);
    const order = placed.data!.checkout.orders[0]!.id;
    await m.accept(order);
    const ready = await sellerStep('ready-for-pickup', order, { ewayBillNumber: '341001234567' });
    expect(ready.response.status, JSON.stringify(ready.error)).toBe(200);
    expect(await m.order(order)).toMatchObject({
      status: 'dispatched',
      ewayBillNumber: '341001234567',
      ewayBillGenerated: false,
    });
  });
});

describe('labels (E1)', () => {
  it('are set at checkout and changed later by the buyer only, and filter the orders', async () => {
    const set = await firmCart();
    const placed = await checkOut({ clientLabel: '  Mehta villa ', projectLabel: 'Kitchen' });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const { checkout } = placed.data!;
    expect(checkout).toMatchObject({ clientLabel: 'Mehta villa', projectLabel: 'Kitchen' });
    await m.addToCart(set.tiles, 2, set.tileOffer);
    const second = await checkOut();
    expect(second.data!.checkout).toMatchObject({ clientLabel: null, projectLabel: null });

    const byClient = await designer().GET('/v1/checkouts', {
      params: { query: { client: 'Mehta villa' } },
    });
    expect(byClient.data!.checkouts.map((c) => c.id)).toEqual([checkout.id]);
    const changed = await designer().PUT('/v1/checkouts/{id}/labels', {
      params: { path: { id: second.data!.checkout.id } },
      body: { clientLabel: 'Arora flat', projectLabel: null },
    });
    expect(changed.response.status, JSON.stringify(changed.error)).toBe(200);
    expect(changed.data).toMatchObject({ clientLabel: 'Arora flat', projectLabel: null });
    // Labels never touch money or the frozen buyer.
    expect(changed.data!.totals).toEqual(second.data!.checkout.totals);
    expect(changed.data!.buyer).toEqual(second.data!.checkout.buyer);
    const tooLong = await designer().PUT('/v1/checkouts/{id}/labels', {
      params: { path: { id: checkout.id } },
      body: { clientLabel: 'x'.repeat(61), projectLabel: null },
    });
    expect(tooLong.response.status).toBe(400);
    const stranger = await h.client('seller-owner').PUT('/v1/checkouts/{id}/labels', {
      params: { path: { id: checkout.id } },
      body: { clientLabel: 'Mine', projectLabel: null },
    });
    expect(stranger.response.status).toBe(404);
    const byProject = await designer().GET('/v1/checkouts', {
      params: { query: { project: 'Kitchen' } },
    });
    expect(byProject.data!.checkouts.map((c) => c.id)).toEqual([checkout.id]);
    // Audit says whether each is set, never the words.
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.checkout.labels_changed'));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain('Arora');
  });
});

describe('the plan’s verify: the trade statement (E2)', () => {
  it('totals the month’s goods invoices and credit notes from Payments, by client', async () => {
    // Tiles collected at BLR-1 and adhesive delivered: both invoiced in October.
    const first = await pickupOrder({ clientLabel: 'Mehta villa', projectLabel: 'Kitchen' });
    await sellerStep('ready-for-pickup', first.tileOrder);
    await sellerStep('picked-up', first.tileOrder, { code: await codeOf(first.tileOrder) });
    await m.accept(first.glueOrder);
    await m.carry('2026-10-16T10:30:00.000Z');
    // A second order the buyer never collects: the seller cancels it, its credit note follows.
    await m.addToCart(first.set.tiles, 3, first.set.tileOffer);
    const again = await checkOut({
      pickupLocationIds: [first.set.blr1],
      clientLabel: 'Arora flat',
    });
    expect(again.response.status, JSON.stringify(again.error)).toBe(201);
    await m.pay(again.data!.checkout);
    const uncollected = again.data!.checkout.orders[0]!.id;
    await m.accept(uncollected);
    await sellerStep('ready-for-pickup', uncollected);
    const cancelled = await sellerStep('cancel', uncollected, { reason: 'Never collected' });
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);
    expect(cancelled.data).toMatchObject({ status: 'refunding' });

    const issued = h.orderInvoices.issued;
    expect(issued.map((i) => i.kind).sort()).toEqual(['credit_note', 'supply', 'supply', 'supply']);
    const sum = (kind: string, pick: (i: (typeof issued)[number]) => bigint) =>
      issued.filter((i) => i.kind === kind).reduce((acc, i) => acc + pick(i), 0n);
    const expectTotal =
      sum('supply', (i) => i.totalPaise) - sum('credit_note', (i) => i.totalPaise);
    const expectTaxable =
      sum('supply', (i) => i.taxablePaise) - sum('credit_note', (i) => i.taxablePaise);

    const statement = await designer().GET('/v1/orgs/{orgId}/trade-statement', {
      params: { path: { orgId: ORG_T }, query: { month: '2026-10' } },
    });
    expect(statement.response.status, JSON.stringify(statement.error)).toBe(200);
    const s = statement.data!;
    expect(s).toMatchObject({ orgId: ORG_T, month: '2026-10', legalName: DESIGN_FIRM.legalName });
    expect(s.documents).toHaveLength(4);
    expect(s.totals.totalPaise).toBe(String(expectTotal));
    expect(s.totals.taxablePaise).toBe(String(expectTaxable));
    expect(
      BigInt(s.totals.taxablePaise) +
        BigInt(s.totals.cgstPaise) +
        BigInt(s.totals.sgstPaise) +
        BigInt(s.totals.igstPaise),
    ).toBe(expectTotal);
    const note = s.documents.find((d) => d.kind === 'credit_note')!;
    expect(note).toMatchObject({ orderId: uncollected, clientLabel: 'Arora flat' });
    expect(s.byClient.map((c) => [c.client, c.documents])).toEqual([
      ['Arora flat', 2],
      ['Mehta villa', 2],
    ]);
    // The Arora order was invoiced and credited in full: it nets to nothing.
    expect(s.byClient[0]!.totals.totalPaise).toBe('0');

    // An empty month; someone outside the firm; Payments down (nothing kept as money).
    const november = await designer().GET('/v1/orgs/{orgId}/trade-statement', {
      params: { path: { orgId: ORG_T }, query: { month: '2026-11' } },
    });
    expect(november.data).toMatchObject({ documents: [], totals: { totalPaise: '0' } });
    const outsider = await h.client('household-owner').GET('/v1/orgs/{orgId}/trade-statement', {
      params: { path: { orgId: ORG_T }, query: { month: '2026-10' } },
    });
    expect(outsider.response.status).toBe(403);

    const pdf = await designer().POST('/v1/orgs/{orgId}/trade-statement/document', {
      params: { path: { orgId: ORG_T } },
      body: { month: '2026-10' },
    });
    expect(pdf.response.status, JSON.stringify(pdf.error)).toBe(201);
    const [media] = await h.service.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, pdf.data!.mediaId));
    expect(media).toMatchObject({ purpose: 'generated_pdf', ownerKind: 'org', ownerId: ORG_T });
    const html = new TextDecoder().decode(
      h.mediaStore.objects.get(`${media!.storageKey}.html`)!.body,
    );
    expect(html).toContain('Trade statement');
    expect(html).toContain(DESIGN_FIRM.legalName);
    expect(html).toContain('Mehta villa');

    // Asked again soon: the same document, one request; one that failed is asked again.
    const ask = (month = '2026-10') =>
      designer().POST('/v1/orgs/{orgId}/trade-statement/document', {
        params: { path: { orgId: ORG_T } },
        body: { month },
      });
    expect((await ask()).data!.mediaId).toBe(pdf.data!.mediaId);
    await h.service.db
      .update(mediaObjects)
      .set({ status: 'failed' })
      .where(eq(mediaObjects.id, pdf.data!.mediaId));
    const retried = (await ask()).data!.mediaId;
    expect(retried).not.toBe(pdf.data!.mediaId);
    expect((await ask()).data!.mediaId).toBe(retried);
    // Another month is its own; after the short window, a new one (the month may have grown).
    expect((await ask('2026-11')).data!.mediaId).not.toBe(retried);
    h.clock.advance(11 * 60_000);
    expect((await ask()).data!.mediaId).not.toBe(retried);
    const requested = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.trade_statement.requested'));
    expect(requested).toHaveLength(4);

    // The statement is the owners' (org:money:read): a member reads neither.
    const member = h.client('trade-member');
    const memberRead = await member.GET('/v1/orgs/{orgId}/trade-statement', {
      params: { path: { orgId: ORG_T }, query: { month: '2026-10' } },
    });
    expect(memberRead.response.status).toBe(403);
    const memberPdf = await member.POST('/v1/orgs/{orgId}/trade-statement/document', {
      params: { path: { orgId: ORG_T } },
      body: { month: '2026-10' },
    });
    expect(memberPdf.response.status).toBe(403);

    h.orderInvoices.down = true;
    const down = await designer().GET('/v1/orgs/{orgId}/trade-statement', {
      params: { path: { orgId: ORG_T }, query: { month: '2026-10' } },
    });
    expect(down.response.status).toBe(503);
  });
});

describe('the plan’s verify: scheduled reorders (E3)', () => {
  const OFF_SALE = 'var_01M4T000000000000000000X99';
  const reorders = () => coreModules(h.deps).commerce.reorders;

  it('is priced again on its day at 08:00 IST and never paid without the buyer', async () => {
    const set = await firmCart();
    const made = await designer().POST('/v1/reorders', {
      body: {
        name: 'Weekly site stock',
        fromCart: true,
        schedule: { cadence: 'weeks', everyWeeks: 1 },
        city: 'Bengaluru',
        pincode: '560001',
      },
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const reorder = made.data!;
    expect(reorder).toMatchObject({ buyerOrgId: ORG_T, nextOn: '2026-10-20', status: 'active' });
    expect(reorder.lines).toHaveLength(2);
    const priced = await designer().GET('/v1/reorders/{id}/priced', {
      params: { path: { id: reorder.id } },
    });
    expect(priced.response.status, JSON.stringify(priced.error)).toBe(200);
    expect(priced.data!.lines.every((l) => l.problem === null && l.tierDiscountBps === 1000)).toBe(
      true,
    );
    const before = BigInt(priced.data!.totals.goodsPaise);
    // The cart is bought and emptied meanwhile; the tiles' price rises.
    for (const variantId of [set.tiles, set.adhesive]) {
      await designer().DELETE('/v1/cart/lines/{variantId}', { params: { path: { variantId } } });
    }
    const winner = priced.data!.lines.find((l) => l.variantId === set.tiles)!.offerId!;
    await h.service.db
      .update(commercePriceItems)
      .set({ pricePaise: 120_000n })
      .where(eq(commercePriceItems.id, winner));

    firmMembers([DESIGNER_ID]);
    h.clock.set(new Date('2026-10-20T02:00:00.000Z')); // 07:30 IST: not yet.
    expect(await reorders().sweepDue()).toBe(0);
    h.clock.set(new Date('2026-10-20T03:00:00.000Z')); // 08:30 IST
    expect(await reorders().sweepDue()).toBe(1);
    expect(await reorders().sweepDue()).toBe(0);
    const [due] = await m.events('commerce.reorder.due.v1');
    expect(due).toMatchObject({
      reorderId: reorder.id,
      dueOn: '2026-10-20',
      available: 2,
      unavailable: 0,
    });
    // Ten boxes at ₹1,200 less 10%, with GST, is ₹2,124 more than at ₹1,000.
    expect(BigInt(due!['pricedPaise'] as string) - before).toBe(212_400n);
    const after = (
      await designer().GET('/v1/reorders/{id}', { params: { path: { id: reorder.id } } })
    ).data!;
    expect(after).toMatchObject({ lastOfferedOn: '2026-10-20', nextOn: '2026-10-27' });
    // Nothing was bought or put in the cart for the buyer.
    expect(await h.service.db.select().from(commerceCheckouts)).toEqual([]);
    expect((await designer().GET('/v1/cart', {})).data!.lines).toEqual([]);

    // The buyer puts it in the cart; an item gone off sale is skipped with the cart's code.
    const changed = await designer().PUT('/v1/reorders/{id}', {
      params: { path: { id: reorder.id } },
      body: { lines: [...reorder.lines, { variantId: OFF_SALE, quantity: 1 }] },
    });
    expect(changed.response.status, JSON.stringify(changed.error)).toBe(200);
    const view = await designer().GET('/v1/reorders/{id}/priced', {
      params: { path: { id: reorder.id } },
    });
    expect(view.data).toMatchObject({ available: 2, unavailable: 1 });
    expect(view.data!.lines.find((l) => l.variantId === OFF_SALE)?.problem).toBe('not_offered');
    const carted = await designer().POST('/v1/reorders/{id}/cart', {
      params: { path: { id: reorder.id } },
    });
    expect(carted.response.status, JSON.stringify(carted.error)).toBe(200);
    expect(carted.data!.added).toHaveLength(2);
    expect(carted.data!.skipped).toEqual([{ variantId: OFF_SALE, code: 'NOT_OFFERED' }]);
    const cart = (await designer().GET('/v1/cart', {})).data!;
    expect(cart.lines.map((l) => l.variantId).sort()).toEqual([set.adhesive, set.tiles].sort());
    expect(cart.buyer).toMatchObject({ orgId: ORG_T });
    expect(await h.service.db.select().from(commerceCheckouts)).toEqual([]);
  });

  it('keeps its day when only renamed', async () => {
    const set = await firmCart();
    const made = await designer().POST('/v1/reorders', {
      body: {
        name: 'Weekly',
        lines: [{ variantId: set.tiles, quantity: 2 }],
        schedule: { cadence: 'weeks', everyWeeks: 1 },
        city: 'Bengaluru',
        buyerOrgId: null,
      },
    });
    expect(made.data).toMatchObject({ nextOn: '2026-10-20' });
    h.clock.set(new Date('2026-10-20T02:00:00.000Z')); // 07:30 IST: due, not yet offered.
    const renamed = await designer().PUT('/v1/reorders/{id}', {
      params: { path: { id: made.data!.id } },
      body: { name: 'Weekly site stock' },
    });
    expect(renamed.data).toMatchObject({ name: 'Weekly site stock', nextOn: '2026-10-20' });
    h.clock.set(new Date('2026-10-20T03:00:00.000Z'));
    expect(await reorders().sweepDue()).toBe(1);
  });

  it('lets reorders that could not be offered fall behind the rest of the batch', async () => {
    const set = await firmCart();
    const own = await designer().POST('/v1/reorders', {
      body: {
        name: 'Home stock',
        lines: [{ variantId: set.tiles, quantity: 2 }],
        schedule: { cadence: 'weeks', everyWeeks: 1 },
        city: 'Bengaluru',
        buyerOrgId: null,
      },
    });
    expect(own.data).toMatchObject({ nextOn: '2026-10-20' });
    // A full batch of the firm's reorders due a day earlier, while Identity cannot say who is in it.
    const now = h.clock.now();
    await h.service.db.insert(commerceReorders).values(
      Array.from({ length: 50 }, (_, i) => ({
        id: `rod_01M4T${String(i).padStart(21, '0')}`,
        customerId: DESIGNER_ID,
        buyerOrgId: ORG_T,
        name: `Firm stock ${i}`,
        lines: [{ variantId: set.tiles, quantity: 1 }],
        cadence: 'weeks' as const,
        everyWeeks: 1,
        city: 'Bengaluru',
        nextOn: '2026-10-19',
        status: 'active' as const,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })),
    );
    const blind = () =>
      coreModules({
        ...h.deps,
        subjects: async () => {
          throw new Error('Identity is down');
        },
      }).commerce.reorders;
    h.clock.set(new Date('2026-10-20T03:00:00.000Z'));
    expect(await blind().sweepDue()).toBe(0);
    expect(await blind().sweepDue()).toBe(1);
    expect((await m.events('commerce.reorder.due.v1')).map((e) => e['reorderId'])).toEqual([
      own.data!.id,
    ]);
  });

  it('pauses, ends, stays someone’s own, and holds at most 20 live', async () => {
    const set = await firmCart();
    const make = (name: string) =>
      designer().POST('/v1/reorders', {
        body: {
          name,
          lines: [{ variantId: set.tiles, quantity: 4 }],
          schedule: { cadence: 'monthly', dayOfMonth: 28 },
          city: 'Bengaluru',
          buyerOrgId: null,
        },
      });
    const first = (await make('Tiles monthly')).data!;
    expect(first).toMatchObject({ nextOn: '2026-10-28', buyerOrgId: null });
    const paused = await designer().PUT('/v1/reorders/{id}', {
      params: { path: { id: first.id } },
      body: { status: 'paused' },
    });
    expect(paused.data).toMatchObject({ status: 'paused' });
    h.clock.set(new Date('2026-10-28T04:00:00.000Z'));
    expect(await reorders().sweepDue()).toBe(0);
    // Taken up after its day passed: it starts again from today.
    const resumed = await designer().PUT('/v1/reorders/{id}', {
      params: { path: { id: first.id } },
      body: { status: 'active' },
    });
    expect(resumed.data).toMatchObject({ status: 'active', nextOn: '2026-11-28' });
    const other = await h.client('seller-owner').GET('/v1/reorders/{id}', {
      params: { path: { id: first.id } },
    });
    expect(other.response.status).toBe(404);
    const forFirm = await designer().POST('/v1/reorders', {
      body: {
        name: 'For a firm not mine',
        lines: [{ variantId: set.tiles, quantity: 1 }],
        schedule: { cadence: 'weeks', everyWeeks: 2 },
        city: 'Bengaluru',
        buyerOrgId: 'org_01M4T00000000000000000000B',
      },
    });
    expect(forFirm.error).toMatchObject({ error: { code: 'NOT_A_MEMBER' } });

    for (let i = 2; i <= 20; i += 1) {
      expect((await make(`Reorder ${i}`)).response.status).toBe(201);
    }
    const over = await make('One too many');
    expect(over.error).toMatchObject({ error: { code: 'REORDER_LIMIT' } });
    const ended = await designer().DELETE('/v1/reorders/{id}', {
      params: { path: { id: first.id } },
    });
    expect(ended.data).toMatchObject({ status: 'ended' });
    expect((await make('Room again')).response.status).toBe(201);
    const change = await designer().PUT('/v1/reorders/{id}', {
      params: { path: { id: first.id } },
      body: { name: 'Back' },
    });
    expect(change.error).toMatchObject({ error: { code: 'REORDER_ENDED' } });
    const list = await designer().GET('/v1/reorders', {});
    expect(list.data!.reorders).toHaveLength(21);
  });

  it('is never priced for a business its customer has left, and pauses on its day', async () => {
    const set = await firmCart();
    const make = (buyerOrgId: string | null) =>
      designer().POST('/v1/reorders', {
        body: {
          name: buyerOrgId ? 'Firm stock' : 'Home stock',
          lines: [{ variantId: set.tiles, quantity: 2 }],
          schedule: { cadence: 'weeks', everyWeeks: 1 },
          city: 'Bengaluru',
          buyerOrgId,
        },
      });
    const firm = (await make(ORG_T)).data!;
    const own = (await make(null)).data!;
    expect(firm).toMatchObject({ buyerOrgId: ORG_T, nextOn: '2026-10-20' });
    // The same person, signed in after leaving the firm.
    const left = h.client('household-owner');
    const byId = { params: { path: { id: firm.id } } };
    const priced = await left.GET('/v1/reorders/{id}/priced', byId);
    expect(priced.response.status).toBe(403);
    expect(priced.error).toMatchObject({ error: { code: 'NOT_A_MEMBER' } });
    const carted = await left.POST('/v1/reorders/{id}/cart', byId);
    expect(carted.response.status).toBe(403);
    expect(carted.error).toMatchObject({ error: { code: 'NOT_A_MEMBER' } });
    expect((await left.GET('/v1/reorders/{id}', byId)).response.status).toBe(200);

    // Identity no longer lists them in the firm: its reorder is paused, their own still offered.
    firmMembers([]);
    h.clock.set(new Date('2026-10-20T03:00:00.000Z'));
    expect(await reorders().sweepDue()).toBe(1);
    expect((await m.events('commerce.reorder.due.v1')).map((e) => e['reorderId'])).toEqual([
      own.id,
    ]);
    const after = (await left.GET('/v1/reorders/{id}', byId)).data!;
    expect(after).toMatchObject({ status: 'paused', nextOn: '2026-10-20', lastOfferedOn: null });
    const [paused] = await h.service.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.action, 'commerce.reorder.paused'), eq(auditLog.aggregateId, firm.id)),
      );
    expect(paused).toMatchObject({ actorType: 'system' });
    expect(paused!.after).toMatchObject({ from: 'active', reason: 'not_a_member' });
    expect(await reorders().sweepDue()).toBe(0);
  });
});

describe('tiers by volume (E5)', () => {
  const network = () => coreModules(h.deps).network;
  const tierOf = async () =>
    (
      await h.service.db
        .select({ tier: networkParties.tradeTier })
        .from(networkParties)
        .where(eq(networkParties.orgId, ORG_T))
    )[0]!.tier;

  it('moves a business up to the tier its 90-day spend earns, daily, never down', async () => {
    await firmCart('silver');
    const rule = (tier: string, minSpendPaise: string) =>
      m.admin().POST('/admin/pricing/trade-volume-rules', {
        body: { tier, minSpendPaise, effectiveFrom: h.clock.now().toISOString() },
      });
    expect((await rule('gold', '1000000')).response.status).toBe(201);
    expect((await rule('platinum', '500000000')).response.status).toBe(201);
    expect((await rule('diamond', '1000')).error).toMatchObject({
      error: { code: 'TIER_UNKNOWN' },
    });
    // A tier with a category discount only has no default discount to move a business to.
    const studio = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: {
        tier: 'studio',
        scope: 'category:tiles',
        discountBps: 2000,
        effectiveFrom: h.clock.now().toISOString(),
      },
    });
    expect(studio.response.status, JSON.stringify(studio.error)).toBe(201);
    expect((await rule('studio', '1000')).error).toMatchObject({
      error: { code: 'TIER_UNKNOWN' },
    });
    const listed = await m.admin().GET('/admin/pricing/trade-volume-rules', {});
    expect(listed.data!.rules.map((r) => [r.tier, r.minSpendPaise]).sort()).toEqual([
      ['gold', '1000000'],
      ['platinum', '500000000'],
    ]);
    // Nothing paid yet: no move.
    expect(await network().sweepVolumeTiers()).toBe(0);
    const placed = await checkOut();
    await m.pay(placed.data!.checkout);
    const { orders } = placed.data!.checkout;
    const tiles = await m.order(orders.find((o) => o.seller.orgId === SELLER)!.id);
    const glue = await m.order(orders.find((o) => o.seller.orgId !== SELLER)!.id);
    // Only goods that stuck count: the adhesive alone is short of gold, with the tiles it is not.
    expect(glue.amountPaise).toBeLessThan(1_000_000n);
    expect(tiles.amountPaise + glue.amountPaise - 100n).toBeGreaterThanOrEqual(1_000_000n);
    const now = h.clock.now();
    // A released order was confirmed, invoiced, dispatched and delivered first.
    const released = {
      promisedDate: '2026-10-16',
      confirmedAt: now,
      invoiceId: 'inv_01M4T000000000000000000E05',
      invoiceNumber: 'S1/26-27/0005',
      dispatchedAt: now,
      proofPhotoIds: ['med_01M4T000000000000000000E05'],
      receivedBy: 'Site supervisor',
      deliveredAt: now,
      releaseAt: now,
      releasedAt: now,
    };
    const setOrder = (id: string, status: 'released' | 'refunded') =>
      h.service.db
        .update(materialsOrders)
        .set(status === 'released' ? { status, ...released } : { status })
        .where(eq(materialsOrders.id, id));

    // Paid but not yet released: no move.
    h.clock.advance(24 * 3_600_000);
    expect(await network().sweepVolumeTiers()).toBe(0);
    // The tiles cancelled and refunded, the adhesive released: still no move.
    await setOrder(tiles.id, 'refunded');
    await setOrder(glue.id, 'released');
    h.clock.advance(24 * 3_600_000);
    expect(await network().sweepVolumeTiers()).toBe(0);
    expect(await tierOf()).toBe('silver');
    // The tiles released after a claim accepted ₹1 back on them: net of it, gold.
    await setOrder(tiles.id, 'released');
    await h.service.db.insert(materialsOrderClaims).values({
      id: 'moc_01M4T000000000000000000E05',
      orderId: tiles.id,
      customerId: tiles.customerId,
      description: 'Two boxes chipped.',
      photoIds: ['med_01M4T000000000000000000E05'],
      lines: [],
      status: 'accepted',
      refundLines: [],
      refundPaise: 100n,
      decidedAt: h.clock.now(),
      createdAt: h.clock.now(),
      updatedAt: h.clock.now(),
    });

    h.clock.advance(24 * 3_600_000);
    const sweeps = network();
    expect(await sweeps.sweepVolumeTiers()).toBe(1);
    expect(await tierOf()).toBe('gold');
    // Once a day; and Ops' own change stays: a higher tier is never lowered by a rule.
    expect(await sweeps.sweepVolumeTiers()).toBe(0);
    const audit = await h.service.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.action, 'network.party.tier_changed'), eq(auditLog.aggregateId, ORG_T)),
      )
      .orderBy(asc(auditLog.createdAt));
    expect(audit.at(-1)).toMatchObject({ actorType: 'system' });
    expect(audit.at(-1)!.after).toMatchObject({
      from: 'silver',
      to: 'gold',
      by: 'volume_rule',
      spendPaise: String(tiles.amountPaise + glue.amountPaise - 100n),
    });
    const ops = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/trade-tier', {
      ...at(ORG_T),
      body: { tier: 'platinum', note: 'Agreed with the firm for the year.' },
    });
    expect(ops.response.status, JSON.stringify(ops.error)).toBe(200);
    h.clock.advance(24 * 3_600_000);
    expect(await network().sweepVolumeTiers()).toBe(0);
    expect(await tierOf()).toBe('platinum');
  });

  it('tries every business, and again the same day until a sweep had no failure', async () => {
    await firmCart('silver');
    const rule = await m.admin().POST('/admin/pricing/trade-volume-rules', {
      body: { tier: 'gold', minSpendPaise: '1000', effectiveFrom: h.clock.now().toISOString() },
    });
    expect(rule.response.status, JSON.stringify(rule.error)).toBe(201);
    const { pricing } = coreModules(h.deps);
    const failed: [string, unknown][] = [];
    let down = true;
    const sweeps = createNetworkService({
      db: h.service.db,
      clock: h.clock,
      provider: h.deps.verification,
      payouts: h.deps.payouts,
      keys: { dataKey: h.deps.crm.dataKey, hmacKey: h.deps.crm.hmacKey },
      trade: {
        knownTiers: async () => ['silver', 'gold', 'platinum'],
        spendSince: async () => 0n,
        releasedSpendSince: async () => {
          if (down) throw new Error('Commerce is down');
          return 2_000n;
        },
        volumeRules: (at) => pricing.volumeRules(at),
        onError: (err, orgId) => failed.push([orgId, err]),
      },
    });
    expect(await sweeps.sweepVolumeTiers()).toBe(0);
    expect(failed).toEqual([[ORG_T, expect.any(Error)]]);
    expect(await tierOf()).toBe('silver');
    down = false;
    expect(await sweeps.sweepVolumeTiers()).toBe(1);
    expect(await tierOf()).toBe('gold');
    expect(await sweeps.sweepVolumeTiers()).toBe(0);
  });
});
