// Goods receiving (docs/design/goods-receiving.md; plan TD-10): an order of 100 sent as 60
// then 40 and received part by part, never counted whole from one part; corrections as versions
// that never count twice; what was not sent closed into a shortage Ops own; goods held for
// inspection, decided by one who approves, the supplier's money held meanwhile; weighbridge
// tickets checked and never reused; a business's sample/specification approval holding back the
// bulk and the wrong batch. Other sellers, buyers and businesses are refused throughout.
import { randomUUID } from 'node:crypto';
import { AppError, newId } from '@platform/kernel';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceCartBuyers,
  commerceGoodsReceipts,
  commerceOrderExceptions,
  commerceOrderReceiving,
  commerceSpecApprovals,
  configValues,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_A, ORG_T, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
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
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
});

type Client = ReturnType<Harness['client']>;
type Res<T = Receiving> = { response: Response; error?: unknown; data?: T };
interface Line {
  lineNo: number;
  ordered: number;
  dispatched: number;
  notShipped: number;
  counted: number;
  accepted: number;
  damaged: number;
  rejected: number;
  held: number;
  short: number;
  open: number;
  spec: { state: string; approvalId: string | null; batch: string | null };
}
interface Receiving {
  orderId: string;
  status: string;
  inParts: boolean;
  lines: Line[];
  parts: { id: string; seq: number; kind: string; deliveredAt: string | null }[];
  receipts: {
    id: string;
    rootId: string;
    version: number;
    current: boolean;
    dispatchId: string | null;
    lines: { lineNo: number; accepted: number; held: number; short: number }[];
    inspections: { decision: string; quantity: number }[];
  }[];
  moneyHeld: boolean;
}

const buyer = () => m.customer();
const outsider = () => h.client('outsider');
const seller = () => h.client('seller-owner');
const sellerTwo = () => h.client('seller-two-owner');
const owner = () => h.client('trade-owner');
const partner = () => h.client('trade-partner');
const receiver = () => h.client('trade-receiver');
const purchaser = () => h.client('trade-purchaser');
const member = () => h.client('trade-member');
const stranger = () => h.client('org-owner');
const support = () => h.client('staff-support');
const manager = () => h.client('staff-commerce-manager');
const db = () => h.service.db;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const keyed = (key: string = randomUUID()) => ({ 'idempotency-key': key });

/** Any route by its template, path parameters, body and headers. */
const call = <T = Receiving>(
  who: Client,
  method: 'GET' | 'POST',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  header?: Record<string, string>,
  query?: Record<string, string>,
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(header ? { header } : {}), ...(query ? { query } : {}) },
    ...(body !== undefined ? { body } : {}),
  });

// ---- The seller ----
const sold = (id: string, orgId: string = SELLER) => ({ orgId, id });
const part = (id: string, lines: unknown[], key?: string, who: Client = seller(), orgId = SELLER) =>
  call(
    who,
    'POST',
    '/v1/orgs/{orgId}/seller-orders/{id}/parts',
    sold(id, orgId),
    { lines, vehicleNumber: 'KA01AB1234' },
    keyed(key),
  );
const partDelivered = async (id: string, dispatchId: string) =>
  call(
    seller(),
    'POST',
    '/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/delivered',
    {
      ...sold(id),
      dispatchId,
    },
    { proofPhotoIds: [await m.proof()], receivedBy: 'Ravi, site store' },
  );
const closeRest = (id: string) =>
  call(seller(), 'POST', '/v1/orgs/{orgId}/seller-orders/{id}/parts/close', sold(id), {
    reason: 'The kiln batch ran out.',
  });
const sellerReceiving = (id: string, who: Client = seller(), orgId = SELLER) =>
  call(who, 'GET', '/v1/orgs/{orgId}/seller-orders/{id}/receiving', sold(id, orgId));

// ---- A person's own order ----
const mine = (checkoutId: string, orderId: string) => ({ id: checkoutId, orderId });
const myReceiving = (checkoutId: string, orderId: string, who: Client = buyer()) =>
  call(who, 'GET', '/v1/checkouts/{id}/orders/{orderId}/receiving', mine(checkoutId, orderId));
const receive = (
  checkoutId: string,
  orderId: string,
  body: Record<string, unknown>,
  key?: string,
  who: Client = buyer(),
) =>
  call(
    who,
    'POST',
    '/v1/checkouts/{id}/orders/{orderId}/receipts',
    mine(checkoutId, orderId),
    body,
    keyed(key),
  );
const correct = (
  checkoutId: string,
  orderId: string,
  receiptId: string,
  body: Record<string, unknown>,
) =>
  call(
    buyer(),
    'POST',
    '/v1/checkouts/{id}/orders/{orderId}/receipts/{receiptId}/corrections',
    { ...mine(checkoutId, orderId), receiptId },
    body,
    keyed(),
  );

// ---- A business's order ----
const atFirm = (orderId: string, orgId = ORG_T) => ({ orgId, orderId });
const firmReceiving = (orderId: string, who: Client = member(), orgId = ORG_T) =>
  call(who, 'GET', '/v1/orgs/{orgId}/receiving/{orderId}', atFirm(orderId, orgId));
const firmReceive = (
  orderId: string,
  body: Record<string, unknown>,
  who: Client = receiver(),
  orgId = ORG_T,
) =>
  call(
    who,
    'POST',
    '/v1/orgs/{orgId}/receiving/{orderId}/receipts',
    atFirm(orderId, orgId),
    body,
    keyed(),
  );
const inspect = (
  orderId: string,
  receiptId: string,
  body: Record<string, unknown>,
  who: Client = owner(),
  key?: string,
) =>
  call(
    who,
    'POST',
    '/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/inspections',
    {
      ...atFirm(orderId),
      receiptId,
    },
    body,
    keyed(key),
  );

const lineOf = (
  lineNo: number,
  counted: number,
  over: Partial<Record<'accepted' | 'damaged' | 'rejected' | 'held', number>> &
    Record<string, unknown> = {},
) => ({
  lineNo,
  counted,
  accepted:
    over.accepted ?? counted - (over.damaged ?? 0) - (over.rejected ?? 0) - (over.held ?? 0),
  damaged: 0,
  rejected: 0,
  held: 0,
  ...over,
});
const receipt = (lines: unknown[], dispatchId?: string, photos: string[] = []) => ({
  ...(dispatchId ? { dispatchId } : {}),
  receivedAt: h.clock.now().toISOString(),
  lines,
  photoIds: photos,
});

const exceptionsOf = (orderId: string) =>
  db().select().from(commerceOrderExceptions).where(eq(commerceOrderExceptions.orderId, orderId));
const openKinds = async (orderId: string) =>
  (await exceptionsOf(orderId))
    .filter((e) => e.status === 'open')
    .map((e) => e.kind)
    .sort();
const disputedFor = async (orderId: string) => {
  const order = await m.order(orderId);
  return h.milestonePayments.disputeRefs.get(order.holdId)?.has(`receiving:${orderId}`) ?? false;
};
/** Ops close an open exception of the order with evidence (supplier-fulfilment.md F8, F9). */
async function opsClose(orderId: string, kind: string) {
  const row = (await exceptionsOf(orderId)).find((e) => e.kind === kind && e.status === 'open')!;
  const take = (path: string, body: unknown) =>
    call(manager(), 'POST', `/admin/order-exceptions/{id}/${path}`, { id: row.id }, body);
  expect((await take('take', {})).response.status).toBe(200);
  const closed = await take('resolve', {
    resolution: 'other',
    evidence: 'The seller credited the shortfall; agreed with the buyer.',
  });
  expect(closed.response.status, JSON.stringify(closed.error)).toBe(200);
}

/** A value of the register from a minute ago, as an activation leaves it; `scope` as given. */
async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope,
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

/** The seller's own delivery of `quantity` boxes of tiles to the household, paid and accepted. */
async function ownDelivery(quantity: number) {
  const set = await m.market();
  await m.addToCart(set.tiles, quantity);
  const { checkout } = await m.checkOut();
  await m.pay(checkout);
  const id = checkout.orders[0]!.id;
  expect((await m.order(id)).deliveryMode).toBe('seller');
  const accepted = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    params: { path: sold(id) },
    body: { promisedDate: '2026-10-20' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  return { ...set, checkout, id };
}

/** The firm verified for trade buying (trade-accounts.md T1). */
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
  const at = { params: { path: { orgId: ORG_T } } };
  await owner().PUT('/v1/orgs/{orgId}/network', { ...at, body: DESIGN_FIRM as never });
  await owner().POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

/** The firm's own-delivery order of `quantity` boxes of tiles, paid and accepted. */
async function firmOrder(quantity: number) {
  const set = await m.market();
  await verifiedFirm();
  const chosen = await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
  const line = await owner().PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId: set.tiles } },
    body: { quantity, city: 'Bengaluru' },
  });
  expect(line.response.status, JSON.stringify(line.error)).toBe(200);
  const placed = await owner().POST('/v1/checkouts', {
    params: { header: keyed() },
    body: { addressId: SITE, contact: CONTACT } as never,
  });
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  const checkout = placed.data!.checkout;
  await m.pay(checkout);
  const id = checkout.orders[0]!.id;
  expect((await m.order(id)).deliveryMode).toBe('seller');
  const accepted = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    params: { path: sold(id) },
    body: { promisedDate: '2026-10-20' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  return { ...set, checkout, id };
}
const dispatchWhole = async (id: string) => {
  const sent = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
    params: { path: sold(id) },
    body: { vehicleNumber: 'KA01AB1234' },
  });
  expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
};

describe('an order sent in parts and received part by part (R1 to R5, R8)', () => {
  it('sends 100 as 60 then 40, and never counts the 60 as all 100', async () => {
    const { id, checkout } = await ownDelivery(100);
    const first = await part(id, [{ lineNo: 1, quantity: 60 }], 'part-one-key');
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data).toMatchObject({ status: 'dispatched', inParts: true });
    expect(first.data!.lines[0]).toMatchObject({ ordered: 100, dispatched: 60, open: 100 });
    // The same key replays; with another body it is refused; another seller sees nothing.
    expect(
      (await part(id, [{ lineNo: 1, quantity: 60 }], 'part-one-key')).data!.parts,
    ).toHaveLength(1);
    expect(code(await part(id, [{ lineNo: 1, quantity: 30 }], 'part-one-key'))).toBe(
      'IDEMPOTENCY_MISMATCH',
    );
    expect((await sellerReceiving(id, sellerTwo(), SELLER_TWO)).response.status).toBe(404);
    expect(
      (await part(id, [{ lineNo: 1, quantity: 1 }], undefined, sellerTwo(), SELLER_TWO)).response
        .status,
    ).toBe(404);

    // The site counts 58 of the 60: 55 good, 3 damaged, 2 short.
    const photo = await m.sitePhoto();
    const p1 = first.data!.parts[0]!.id;
    const got = await receive(
      checkout.id,
      id,
      receipt([lineOf(1, 58, { damaged: 3 })], p1, [photo]),
    );
    expect(got.response.status, JSON.stringify(got.error)).toBe(200);
    expect(got.data!.lines[0]).toMatchObject({ accepted: 55, damaged: 3, short: 2, open: 45 });
    expect(got.data!.status).toBe('dispatched');
    expect(await openKinds(id)).toEqual(['shortage']);
    expect(await disputedFor(id)).toBe(true);
    expect(got.data!.moneyHeld).toBe(true);
    // A second first receipt of the part is refused: it is corrected instead.
    expect(code(await receive(checkout.id, id, receipt([lineOf(1, 60)], p1)))).toBe(
      'RECEIPT_EXISTS',
    );
    // Another person, and the seller, cannot receive it.
    expect(
      (await receive(checkout.id, id, receipt([lineOf(1, 1)], p1), undefined, outsider())).response
        .status,
    ).toBe(404);

    // The other 40; then nothing more is left to send.
    const second = await part(id, [{ lineNo: 1, quantity: 40 }]);
    expect(second.data!.lines[0]!.dispatched).toBe(100);
    expect(code(await part(id, [{ lineNo: 1, quantity: 1 }]))).toBe('PART_INVALID');
    const p2 = second.data!.parts[1]!.id;

    // Delivered part by part: the order is delivered with its last part, never by the whole step.
    const whole = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
      params: { path: sold(id) },
      body: { proofPhotoIds: [await m.proof()], receivedBy: 'Ravi' },
    });
    expect(code(whole)).toBe('DISPATCHED_IN_PARTS');
    expect((await partDelivered(id, p1)).data!.status).toBe('dispatched');
    expect((await partDelivered(id, p2)).data!.status).toBe('delivered');

    const all = await receive(checkout.id, id, receipt([lineOf(1, 40)], p2));
    expect(all.data!.lines[0]).toMatchObject({ accepted: 95, open: 5 });

    // A correction is a new version: 60 good after all. Nothing counts twice.
    const firstReceipt = all.data!.receipts.find((x) => x.dispatchId === p1)!;
    const fixed = await correct(checkout.id, id, firstReceipt.id, {
      ...receipt([lineOf(1, 60)], p1),
      reason: 'Two bags were behind the truck’s tailboard.',
    });
    expect(fixed.response.status, JSON.stringify(fixed.error)).toBe(200);
    expect(fixed.data!.lines[0]).toMatchObject({ accepted: 100, short: 0, damaged: 0, open: 0 });
    const chain = fixed.data!.receipts.filter((x) => x.rootId === firstReceipt.rootId);
    expect(chain.map((x) => [x.version, x.current])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(
      code(
        await correct(checkout.id, id, firstReceipt.id, {
          ...receipt([lineOf(1, 59)], p1),
          reason: 'Again.',
        }),
      ),
    ).toBe('RECEIPT_SUPERSEDED');
    expect(
      await db().select().from(commerceGoodsReceipts).where(eq(commerceGoodsReceipts.orderId, id)),
    ).toHaveLength(3);
    expect((await m.commerce().receiving.lineTotals([id])).get(id)![0]).toMatchObject({
      accepted: 100,
      open: 0,
    });

    // The shortage stays Ops' until closed; then the sweep frees the money.
    expect(await disputedFor(id)).toBe(true);
    await opsClose(id, 'shortage');
    await m.commerce().receiving.sweep();
    expect(await disputedFor(id)).toBe(false);
    expect((await myReceiving(checkout.id, id)).data!.moneyHeld).toBe(false);
  });

  it('closes what will not be sent into a shortage, and delivers once the parts are', async () => {
    const { id } = await ownDelivery(10);
    const first = await part(id, [{ lineNo: 1, quantity: 6 }]);
    await partDelivered(id, first.data!.parts[0]!.id);
    expect((await m.order(id)).status).toBe('dispatched');
    const closed = await closeRest(id);
    expect(closed.response.status, JSON.stringify(closed.error)).toBe(200);
    expect(closed.data).toMatchObject({ status: 'delivered' });
    expect(closed.data!.lines[0]).toMatchObject({ dispatched: 6, notShipped: 4, open: 6 });
    expect(await openKinds(id)).toEqual(['shortage']);
    expect(await disputedFor(id)).toBe(true);
    expect(code(await part(id, [{ lineNo: 1, quantity: 1 }]))).toBe('ORDER_INVALID_STATE');
  });

  it('counts goods released from inspection on one part against the next part', async () => {
    const { id, checkout } = await ownDelivery(10);
    const p1 = (await part(id, [{ lineNo: 1, quantity: 5 }])).data!.parts[0]!.id;
    const sent = await part(id, [{ lineNo: 1, quantity: 5 }]);
    const p2 = sent.data!.parts[1]!.id;
    const held = await receive(checkout.id, id, receipt([lineOf(1, 5, { held: 5 })], p1));
    const receiptId = held.data!.receipts[0]!.id;
    const released = await call(
      buyer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/receipts/{receiptId}/inspections',
      { ...mine(checkout.id, id), receiptId },
      { lineNo: 1, decision: 'accept', quantity: 5, note: 'Shade matches the board.' },
      keyed(),
    );
    expect(released.data!.lines[0]).toMatchObject({ accepted: 5, held: 0 });
    // Six counted on the second part: five released plus six would pass the ten ordered.
    expect(code(await receive(checkout.id, id, receipt([lineOf(1, 6)], p2)))).toBe('OVER_ORDERED');
    const rest = await receive(checkout.id, id, receipt([lineOf(1, 6, { rejected: 1 })], p2));
    expect(rest.data!.lines[0]).toMatchObject({ accepted: 10, rejected: 1, excess: 1, open: 0 });
  });

  it('receives an order sent whole against its whole quantity', async () => {
    const { id, checkout } = await ownDelivery(4);
    expect(code(await receive(checkout.id, id, receipt([lineOf(1, 4)])))).toBe(
      'ORDER_INVALID_STATE',
    );
    await dispatchWhole(id);
    // Parts are for orders not yet sent whole.
    expect(code(await part(id, [{ lineNo: 1, quantity: 1 }]))).toBe('DISPATCHED_WHOLE');
    const got = await receive(checkout.id, id, receipt([lineOf(1, 4)]));
    expect(got.response.status, JSON.stringify(got.error)).toBe(200);
    expect(got.data!.lines[0]).toMatchObject({ dispatched: 4, accepted: 4, open: 0 });
    expect(got.data!.moneyHeld).toBe(false);
    expect(await openKinds(id)).toEqual([]);
    // A person's order is no business's.
    expect((await firmReceiving(id, member())).response.status).toBe(404);
  });
});

describe('held goods, inspection and the supplier’s money (R7, R10)', () => {
  it('holds goods until one who approves decides, and pays the supplier only after', async () => {
    const { id } = await firmOrder(10);
    await dispatchWhole(id);
    // The receiver records: 6 good, 4 held. A member only reads; another business sees nothing.
    expect(
      (await firmReceive(id, receipt([lineOf(1, 10, { held: 4 })]), member())).response.status,
    ).toBe(403);
    expect((await firmReceiving(id, stranger(), ORG_A)).response.status).toBe(403);
    expect(
      (await firmReceive(id, receipt([lineOf(1, 10)]), stranger(), ORG_A)).response.status,
    ).toBe(403);
    // The firm's member asking under another business is refused too.
    expect((await firmReceiving(id, member(), ORG_A)).response.status).toBe(403);
    const got = await firmReceive(id, receipt([lineOf(1, 10, { held: 4 })]));
    expect(got.response.status, JSON.stringify(got.error)).toBe(200);
    expect(got.data!.lines[0]).toMatchObject({ accepted: 6, held: 4, open: 0 });
    expect(await openKinds(id)).toEqual(['quality_hold']);
    expect(await disputedFor(id)).toBe(true);
    const receiptId = got.data!.receipts[0]!.id;
    // The person's own route refuses a business's order.
    const checkoutId = (await m.order(id)).checkoutId!;
    expect(code(await myReceiving(checkoutId, id, owner()))).toBe('BUSINESS_ORDER');

    // The receiver cannot decide; one who approves does, no more than is held.
    const decide = (decision: string, quantity: number, who: Client = owner()) =>
      inspect(
        id,
        receiptId,
        { lineNo: 1, decision, quantity, note: 'Shade checked against the sample.' },
        who,
      );
    expect((await decide('accept', 1, receiver())).response.status).toBe(403);
    expect(code(await decide('accept', 5))).toBe('NOT_HELD');
    expect((await decide('accept', 3)).data!.lines[0]).toMatchObject({ accepted: 9, held: 1 });
    expect(await disputedFor(id)).toBe(true);
    const rejected = await decide('reject', 1, partner());
    expect(rejected.data!.lines[0]).toMatchObject({ accepted: 9, held: 0, rejected: 1, open: 1 });
    expect(await openKinds(id)).toEqual(['shortage']);
    expect(await disputedFor(id)).toBe(true);

    // Delivered; the release falls due but the money waits while the shortage is open.
    const done = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
      params: { path: sold(id) },
      body: { proofPhotoIds: [await m.proof()], receivedBy: 'Site store' },
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    const order = await m.order(id);
    h.clock.set(new Date(order.releaseAt!.getTime() + 3_600_000));
    await m.commerce().work.releaseOverdue();
    expect(h.milestonePayments.released.has(order.holdId)).toBe(false);
    await opsClose(id, 'shortage');
    await m.commerce().receiving.sweep();
    expect(await disputedFor(id)).toBe(false);
    h.clock.advance(20 * 60_000);
    await m.commerce().work.releaseOverdue();
    expect(h.milestonePayments.released.has(order.holdId)).toBe(true);
    const audits = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.goods_receipt.inspected'));
    expect(audits).toHaveLength(2);
  });

  it('records nothing while Payments cannot hold the money', async () => {
    const { id } = await firmOrder(4);
    await dispatchWhole(id);
    h.milestonePayments.down = true;
    expect(code(await firmReceive(id, receipt([lineOf(1, 4, { held: 1 })])))).toBe(
      'PAYMENTS_UNAVAILABLE',
    );
    h.milestonePayments.down = false;
    expect(
      await db().select().from(commerceGoodsReceipts).where(eq(commerceGoodsReceipts.orderId, id)),
    ).toEqual([]);
    // All accepted needs no hold on the money.
    h.milestonePayments.down = true;
    const fine = await firmReceive(id, receipt([lineOf(1, 4)]));
    h.milestonePayments.down = false;
    expect(fine.response.status, JSON.stringify(fine.error)).toBe(200);
  });
});

describe('measured receipts (R6)', () => {
  const ticket = (ref: string, net = '200') => ({
    method: 'weighbridge',
    unit: 'kg',
    gross: String(1000 + Number(net)),
    tare: '1000',
    net,
    ticketRef: ref,
    ticketAt: h.clock.now().toISOString(),
    source: 'Peenya weighbridge',
  });

  it('asks a weighed category for a ticket that adds up, and never takes one ticket twice', async () => {
    const first = await firmOrder(4);
    await setting('commerce.receiving.profile', 'weight', `category:${first.tilesId}`);
    await dispatchWhole(first.id);
    h.clock.advance(60_000);
    expect(code(await firmReceive(first.id, receipt([lineOf(1, 4)])))).toBe('MEASURE_REQUIRED');
    expect(
      code(
        await firmReceive(
          first.id,
          receipt([lineOf(1, 4, { measurement: { ...ticket('WB-1'), net: '150' } })]),
        ),
      ),
    ).toBe('MEASURE_ARITHMETIC');
    const ok = await firmReceive(
      first.id,
      receipt([lineOf(1, 4, { measurement: ticket('wb-1') })]),
    );
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(200);

    // The firm's next order: the same ticket cannot prove its goods; held, it is recorded.
    const line = await owner().PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: first.tiles } },
      body: { quantity: 4, city: 'Bengaluru' },
    });
    expect(line.response.status, JSON.stringify(line.error)).toBe(200);
    const placed = await owner().POST('/v1/checkouts', {
      params: { header: keyed() },
      body: { addressId: SITE, contact: CONTACT } as never,
    });
    await m.pay(placed.data!.checkout);
    const next = placed.data!.checkout.orders[0]!.id;
    await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: sold(next) },
      body: { promisedDate: '2026-10-20' },
    });
    await dispatchWhole(next);
    h.clock.advance(60_000);
    expect(
      code(await firmReceive(next, receipt([lineOf(1, 4, { measurement: ticket('WB-1') })]))),
    ).toBe('TICKET_REUSED');
    const held = await firmReceive(
      next,
      receipt([lineOf(1, 4, { held: 4, measurement: ticket('WB-1') })]),
    );
    expect(held.response.status, JSON.stringify(held.error)).toBe(200);
  });
});

describe('sample and specification approval (R9)', () => {
  const request = (body: Record<string, unknown>, who: Client = purchaser(), orgId = ORG_T) =>
    call<{ id: string; status: string }>(
      who,
      'POST',
      '/v1/orgs/{orgId}/spec-approvals',
      { orgId },
      body,
    );
  const decideSpec = (approvalId: string, decision: string, who: Client = owner()) =>
    call<{ status: string }>(
      who,
      'POST',
      '/v1/orgs/{orgId}/spec-approvals/{approvalId}/decision',
      {
        orgId: ORG_T,
        approvalId,
      },
      { decision, note: 'Shade SH-21 matches the sample board.' },
    );

  it('holds the bulk until approved, and then only the approved batch goes and is accepted', async () => {
    const { id, tiles } = await firmOrder(10);
    const asked = await request({
      variantId: tiles,
      specRevision: 'Rev B',
      specification: 'Grey 600x600 vitrified, shade SH-21, calibre 3.',
      batch: 'SH-21',
    });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    expect(asked.data!.status).toBe('pending');
    const approvalId = asked.data!.id;
    // Nothing leaves while it waits, whole or in parts.
    expect(code(await part(id, [{ lineNo: 1, quantity: 5, batch: 'SH-21' }]))).toBe(
      'SPEC_NOT_APPROVED',
    );
    const whole = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
      params: { path: sold(id) },
      body: { vehicleNumber: 'KA01AB1234' },
    });
    expect(code(whole)).toBe('SPEC_NOT_APPROVED');
    // Another business cannot see or decide it; a purchaser cannot decide; the owner does.
    expect(
      (
        await call(stranger(), 'GET', '/v1/orgs/{orgId}/spec-approvals/{approvalId}', {
          orgId: ORG_A,
          approvalId,
        })
      ).response.status,
    ).toBe(403);
    expect((await decideSpec(approvalId, 'approved', purchaser())).response.status).toBe(403);
    const approved = await decideSpec(approvalId, 'approved');
    expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
    expect(code(await decideSpec(approvalId, 'rejected'))).toBe('SPEC_DECIDED');

    // The approved batch only.
    expect(code(await part(id, [{ lineNo: 1, quantity: 5, batch: 'SH-22' }]))).toBe(
      'SPEC_NOT_APPROVED',
    );
    const sent = await part(id, [{ lineNo: 1, quantity: 5, batch: ' sh-21 ' }]);
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    expect(sent.data!.lines[0]!.spec).toMatchObject({
      state: 'approved',
      approvalId,
      batch: 'SH-21',
    });

    // Goods of another batch are not accepted at the site; held, they are recorded.
    const p1 = sent.data!.parts[0]!.id;
    expect(code(await firmReceive(id, receipt([lineOf(1, 5, { batch: 'SH-22' })], p1)))).toBe(
      'SPEC_MISMATCH',
    );
    const held = await firmReceive(id, receipt([lineOf(1, 5, { held: 5, batch: 'SH-22' })], p1));
    expect(held.response.status, JSON.stringify(held.error)).toBe(200);
    // Traced by batch.
    const traced = await call<{ receipts: { orderId: string }[] }>(
      member(),
      'GET',
      '/v1/orgs/{orgId}/receipts',
      { orgId: ORG_T },
      undefined,
      undefined,
      { batch: 'sh-22' },
    );
    expect(traced.data!.receipts).toEqual([expect.objectContaining({ orderId: id })]);
  });

  it('lets nobody decide their own request unless the business allows it', async () => {
    const { tiles } = await firmOrder(2);
    const asked = await request(
      { variantId: tiles, specRevision: 'R1', specification: 'As the sample sent on the 12th.' },
      owner(),
    );
    expect(code(await decideSpec(asked.data!.id, 'approved'))).toBe('SELF_DECISION');
    await setting('commerce.specs.self_decide', true, `party:${ORG_T}`);
    expect((await decideSpec(asked.data!.id, 'approved')).data!.status).toBe('approved');
    const audits = await db()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'commerce.spec_approval.approved')));
    expect(audits).toHaveLength(1);
  });
});

describe('the shortage on Ops’ board (TD-09’s workspace)', () => {
  it('lists a shortage with its first step', async () => {
    const { id, checkout } = await ownDelivery(6);
    await dispatchWhole(id);
    await receive(checkout.id, id, receipt([lineOf(1, 5)]));
    const board = await support().GET('/admin/order-exceptions', { params: { query: {} } });
    expect(board.data!.exceptions).toEqual([
      expect.objectContaining({ orderId: id, kind: 'shortage', nextStep: 'agree_shortfall' }),
    ]);
  });
});

// TD-10's independent review (H1 to H3, M1 to M6): each finding's own failure, fixed.
describe('the review’s findings (TD-10 review)', () => {
  const receiving = () => m.commerce().receiving;
  const moneyRow = async (orderId: string) =>
    (
      await db()
        .select()
        .from(commerceOrderReceiving)
        .where(eq(commerceOrderReceiving.orderId, orderId))
    )[0];
  /** The seller's own delivery of `quantity`, sent whole and received short by one. */
  async function shortByOne(quantity: number) {
    const set = await ownDelivery(quantity);
    await dispatchWhole(set.id);
    const got = await receive(set.checkout.id, set.id, receipt([lineOf(1, quantity - 1)]));
    expect(got.response.status, JSON.stringify(got.error)).toBe(200);
    return set;
  }

  it('H1: frees the money as soon as Ops close the shortage, and the sweep stamps what it read', async () => {
    const { id } = await shortByOne(4);
    expect(await disputedFor(id)).toBe(true);
    await receiving().sweep();
    const stamped = (await moneyRow(id))!.checkedAt;
    expect(stamped).not.toBeNull();
    // Read again only after the others: nothing changed, nothing re-read at once.
    await receiving().sweep();
    expect((await moneyRow(id))!.checkedAt).toEqual(stamped);
    await opsClose(id, 'shortage');
    expect(await disputedFor(id)).toBe(false);
  });

  it('H2: a correction after an inspection cannot accept the released goods again', async () => {
    const { id, checkout } = await ownDelivery(10);
    await dispatchWhole(id);
    const held = await receive(checkout.id, id, receipt([lineOf(1, 10, { held: 10 })]));
    const receiptId = held.data!.receipts[0]!.id;
    const released = await call(
      buyer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/receipts/{receiptId}/inspections',
      { ...mine(checkout.id, id), receiptId },
      { lineNo: 1, decision: 'accept', quantity: 10, note: 'All ten checked.' },
      keyed(),
    );
    expect(released.data!.lines[0]).toMatchObject({ accepted: 10, held: 0 });
    const again = await correct(checkout.id, id, receiptId, {
      ...receipt([lineOf(1, 20, { held: 10 })]),
      reason: 'Counted twice over.',
    });
    expect(code(again)).toBe('OVER_ORDERED');
    expect((await receiving().lineTotals([id])).get(id)![0]).toMatchObject({ accepted: 10 });
  });

  it('H3: never clears a dispute another writer is still taking, and does once its intent is old', async () => {
    const { id } = await ownDelivery(4);
    await dispatchWhole(id);
    const order = await m.order(id);
    await h.milestonePayments.dispute(order.holdId, `receiving:${id}`);
    await db().insert(commerceOrderReceiving).values({
      orderId: id,
      disputeOpen: true,
      disputedAt: h.clock.now(),
      pendingToken: 'another-writer',
      pendingAt: h.clock.now(),
      updatedAt: h.clock.now(),
    });
    await receiving().sync(id);
    expect(await disputedFor(id)).toBe(true);
    h.clock.advance(11 * 60_000);
    await receiving().sync(id);
    expect(await disputedFor(id)).toBe(false);
  });

  it('M1: a dispute whose record was lost is found by its intent and cleared', async () => {
    const { id } = await ownDelivery(4);
    await dispatchWhole(id);
    const order = await m.order(id);
    await h.milestonePayments.dispute(order.holdId, `receiving:${id}`);
    await db()
      .insert(commerceOrderReceiving)
      .values({
        orderId: id,
        disputeOpen: false,
        pendingToken: 'crashed-writer',
        pendingAt: new Date(h.clock.now().getTime() - 20 * 60_000),
        updatedAt: h.clock.now(),
      });
    await receiving().sweep();
    expect(await disputedFor(id)).toBe(false);
    expect(await moneyRow(id)).toMatchObject({ disputeOpen: false, pendingToken: null });
  });

  it('M2: a hold Payments cannot dispute while a refund is under way is tried again, not given up', async () => {
    const { id, checkout } = await ownDelivery(4);
    await dispatchWhole(id);
    const fake = h.milestonePayments;
    const dispute = fake.dispute;
    fake.dispute = async () => {
      throw new AppError('HOLD_INVALID_TRANSITION', 409, 'A refunding hold cannot be disputed.');
    };
    try {
      const got = await receive(checkout.id, id, receipt([lineOf(1, 3)]));
      expect(got.response.status, JSON.stringify(got.error)).toBe(200);
    } finally {
      fake.dispute = dispute;
    }
    expect(await moneyRow(id)).toMatchObject({ releasedBefore: false, disputeOpen: false });
    h.clock.advance(20 * 60_000);
    await receiving().sweep();
    expect(await disputedFor(id)).toBe(true);
  });

  it('M3: a return’s refund goes through while a shortage is open', async () => {
    const { id, checkout } = await shortByOne(4);
    const done = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
      params: { path: sold(id) },
      body: { proofPhotoIds: [await m.proof()], receivedBy: 'Asha' },
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(await disputedFor(id)).toBe(true);
    const asked = await buyer().POST('/v1/checkouts/{id}/orders/{orderId}/return', {
      params: { path: { id: checkout.id, orderId: id } },
      body: {
        reason: 'damaged',
        description: 'One box arrived cracked at the corner.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: 1, quantity: 1 }],
        outcome: 'refund',
      },
    });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    const back = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/return/received', {
      params: { path: sold(id) },
    });
    expect(back.response.status, JSON.stringify(back.error)).toBe(200);
    const order = await m.order(id);
    expect([...h.milestonePayments.refunds.values()].some((x) => x.holdId === order.holdId)).toBe(
      true,
    );
    expect(await disputedFor(id)).toBe(false);
  });

  it('M5: an inspection sent twice is made once; the key with another decision is refused', async () => {
    const { id } = await firmOrder(4);
    await dispatchWhole(id);
    const got = await firmReceive(id, receipt([lineOf(1, 4, { held: 2 })]));
    const receiptId = got.data!.receipts[0]!.id;
    const body = { lineNo: 1, decision: 'accept', quantity: 1, note: 'Shade checked.' };
    expect((await inspect(id, receiptId, body, owner(), 'inspection-key-1')).response.status).toBe(
      200,
    );
    const twice = await inspect(id, receiptId, body, owner(), 'inspection-key-1');
    expect(twice.data!.lines[0]).toMatchObject({ accepted: 3, held: 1 });
    expect(
      code(await inspect(id, receiptId, { ...body, quantity: 2 }, owner(), 'inspection-key-1')),
    ).toBe('IDEMPOTENCY_MISMATCH');
    expect(
      code(
        await call(
          owner(),
          'POST',
          '/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/inspections',
          { ...atFirm(id), receiptId },
          body,
        ),
      ),
    ).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('M6: the only request for a product still holds it back among many newer ones', async () => {
    const { id, tiles } = await firmOrder(4);
    const asked = await call<{ id: string }>(
      purchaser(),
      'POST',
      '/v1/orgs/{orgId}/spec-approvals',
      { orgId: ORG_T },
      {
        variantId: tiles,
        specRevision: 'R1',
        specification: 'Grey 600x600, as the board.',
      },
    );
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    const later = new Date(h.clock.now().getTime() + 60_000);
    await db()
      .insert(commerceSpecApprovals)
      .values(
        Array.from({ length: 210 }, () => ({
          id: newId('spe'),
          buyerOrgId: ORG_T,
          variantId: newId('var'),
          specRevision: 'R1',
          specification: 'Another product altogether.',
          status: 'approved' as const,
          requestedBy: 'usr_other',
          requestedAt: later,
          decidedBy: 'usr_other2',
          decidedAt: later,
          version: 2,
          updatedAt: later,
        })),
      );
    expect(code(await part(id, [{ lineNo: 1, quantity: 2 }]))).toBe('SPEC_NOT_APPROVED');
  });
});

describe('an order sent in parts is never cancelled whole (batch 10 review H1)', () => {
  it('refuses Ops’ cancellation once a part left, and points to closing the rest', async () => {
    const { id } = await ownDelivery(100);
    const first = await part(id, [{ lineNo: 1, quantity: 60 }]);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    const cancelled = await manager().POST('/admin/seller-orders/{id}/cancel', {
      params: { path: { id } },
      body: { reason: 'The buyer asked us to stop the rest.' },
    });
    expect([cancelled.response.status, code(cancelled)]).toEqual([409, 'ORDER_SENT_IN_PARTS']);
    // Nothing moved: still dispatched, the 60 sent stand; the rest is closed the TD-10 way.
    expect((await m.order(id)).status).toBe('dispatched');
    expect((await closeRest(id)).response.status).toBe(200);
  });
});
