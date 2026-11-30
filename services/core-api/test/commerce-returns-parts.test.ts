// Returns in parts, shortfall credits, the supplier's answer, inspection and refund recovery
// (docs/design/returns.md; plan TD-11): a line returned in two parts that add up to it
// exactly, each with its credit note, and no more than is left; a supplier who authorises its
// returns (accepted, refused to Ops and rejected, or authorised by its silence); goods inspected
// before the refund (resaleable units restocked only when asked, an objection held for Ops); a
// refund the aggregator failed held again and asked again under new keys, then Ops'; and units a
// supplier closed unsent credited by themselves once, the shortage closing with it. Other buyers
// and sellers are refused throughout.
import { newId } from '@platform/kernel';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  commerceOrderDispatches,
  commerceOrderExceptions,
  commercePriceItems,
  commerceReturns,
  configValues,
} from './schema';
import { returnedUnitsOf } from '../src/modules/commerce';
import { SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { fakeRefundId } from './marketplace-fakes';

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

type Client = ReturnType<Harness['client']>;
interface Returnable {
  lineNo: number;
  returnable: number;
  creditable: number;
  refunded: number;
}
interface View {
  orderId: string;
  returnable: Returnable[];
  returns: { id: string; kind: string; status: string }[];
}
type Res<T = View> = { response: Response; error?: unknown; data?: T };

const db = () => h.service.db;
const seller = () => h.client('seller-owner');
const sellerTwo = () => h.client('seller-two-owner');
const outsider = () => h.client('outsider');
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;

/** Any route by its template, path parameters and body. */
const call = <T = View>(
  who: Client,
  method: 'GET' | 'POST',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  header?: Record<string, string>,
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(header ? { header } : {}) },
    ...(body !== undefined ? { body } : {}),
  });

/** The two-seller checkout, accepted and delivered by the carrier on Friday 16 October. */
async function delivered() {
  const set = await m.paidCheckout();
  await m.accept(set.tileOrder);
  await m.accept(set.adhesiveOrder);
  await m.carry('2026-10-16T10:30:00.000Z');
  return set;
}

async function askReturn(
  checkoutId: string,
  orderId: string,
  lines: { lineNo: number; quantity: number }[],
  who: Client = m.customer(),
) {
  return call(
    who,
    'POST',
    '/v1/checkouts/{id}/orders/{orderId}/return',
    { id: checkoutId, orderId },
    {
      reason: 'wrong_item',
      description: 'These boxes are the wrong shade of grey.',
      photoIds: [await m.sitePhoto()],
      lines,
      outcome: 'refund',
    },
  );
}

const returnsOf = (checkoutId: string, orderId: string, who: Client = m.customer()) =>
  call(who, 'GET', '/v1/checkouts/{id}/orders/{orderId}/returns', { id: checkoutId, orderId });

const rows = (orderId: string) =>
  db()
    .select()
    .from(commerceReturns)
    .where(eq(commerceReturns.orderId, orderId))
    .orderBy(asc(commerceReturns.createdAt), asc(commerceReturns.id));

const refundsFor = (holdId: string) =>
  [...h.milestonePayments.refunds.values()].filter((r) => r.holdId === holdId);

const openKinds = async (orderId: string) =>
  (
    await db()
      .select()
      .from(commerceOrderExceptions)
      .where(eq(commerceOrderExceptions.orderId, orderId))
  )
    .filter((e) => e.status === 'open')
    .map((e) => e.kind);

const stockOf = async (offerId: string) =>
  (await db().select().from(commercePriceItems).where(eq(commercePriceItems.id, offerId)))[0]!
    .stockOnHand;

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

const refunded = (holdId: string, orderId: string, amountPaise: bigint, holdStatus = 'held') =>
  m.paymentEvent('payments.hold.refunded.v1', {
    holdId,
    purposeRef: orderId,
    amountPaise: String(amountPaise),
    holdStatus,
  });

describe('a line returned in parts (R1, R4)', () => {
  it('adds up to the line exactly, each part credited, and refuses more than is left', async () => {
    const { placed, tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    const first = await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 3 }]);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    // Collected and back with the seller by Sunday: the refund is asked for.
    await m.carry('2026-10-18T10:00:00.000Z');
    let [one] = await rows(tileOrder);
    expect(one).toMatchObject({ status: 'refunding', authorisedAs: 'policy' });
    await refunded(tile.holdId, tileOrder, one!.refundPaise);
    await m.commerce().sweep();
    [one] = await rows(tileOrder);
    expect(one!.status).toBe('settled');
    expect((await m.order(tileOrder)).status).toBe('delivered');

    // Seven are left; another buyer sees nothing of it.
    const view = await returnsOf(placed.checkout.id, tileOrder);
    expect(view.data!.returnable[0]).toMatchObject({ returnable: 7, refunded: 3 });
    expect((await returnsOf(placed.checkout.id, tileOrder, outsider())).response.status).toBe(404);
    expect(code(await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 8 }]))).toBe(
      'RETURN_QUANTITY_INVALID',
    );
    expect(
      (await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 1 }], outsider()))
        .response.status,
    ).toBe(404);
    const second = await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 7 }]);
    expect(second.response.status, JSON.stringify(second.error)).toBe(200);
    await m.carry('2026-10-20T10:00:00.000Z');
    const [, two] = await rows(tileOrder);
    expect(two!.status).toBe('refunding');

    // Together exactly the line; the last part, after which nothing is kept, has the freight.
    const line = tile.lines[0]!;
    expect(BigInt(one!.refundLines[0]!.totalPaise) + BigInt(two!.refundLines[0]!.totalPaise)).toBe(
      BigInt(line.totalPaise),
    );
    expect(two!.refundPaise - BigInt(two!.refundLines[0]!.totalPaise)).toBe(
      tile.freightPaise + tile.freightGstPaise,
    );
    await refunded(tile.holdId, tileOrder, two!.refundPaise, 'refunded');
    expect((await m.order(tileOrder)).status).toBe('refunded');
    await m.commerce().sweep();
    const notes = h.orderInvoices.issued.filter((i) => i.kind === 'credit_note');
    expect(notes).toHaveLength(2);
    expect((await rows(tileOrder)).map((r) => r.status)).toEqual(['settled', 'settled']);
    // Budgets read what came back once (R8).
    expect(await returnedUnitsOf(db(), [tileOrder])).toEqual(
      new Map([[`${tileOrder}:1`, { returned: 10, credited: 0, closedRestCredited: 0 }]]),
    );
  });
});

describe('a supplier who authorises its returns (R3)', () => {
  it('books the pickup when it accepts; a refusal goes to Ops; silence authorises', async () => {
    await setting('commerce.returns.supplier_authorises', true);
    const { placed, tileOrder, adhesiveOrder } = await delivered();
    const tile = await m.order(tileOrder);
    const asked = await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 2 }]);
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(200);
    let [row] = await rows(tileOrder);
    expect(row).toMatchObject({ status: 'requested', authorisedAt: null, shipmentId: null });
    expect(row!.respondBy).not.toBeNull();
    expect(h.milestonePayments.disputed.get(tile.holdId)).toBe(tileOrder);

    const at = (returnId: string, orgId = SELLER) => ({ orgId, id: tileOrder, returnId });
    const respond = (body: unknown, who: Client = seller(), orgId = SELLER) =>
      call(
        who,
        'POST',
        '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/response',
        at(row!.id, orgId),
        body,
      );
    expect(
      (
        await call(sellerTwo(), 'GET', '/v1/orgs/{orgId}/seller-orders/{id}/returns', {
          orgId: SELLER_TWO,
          id: tileOrder,
        })
      ).response.status,
    ).toBe(404);
    expect((await respond({ decision: 'accept' }, sellerTwo(), SELLER_TWO)).response.status).toBe(
      404,
    );
    expect(code(await respond({ decision: 'refuse' }))).toBe('NOTE_REQUIRED');
    const refusal = await respond({
      decision: 'refuse',
      note: 'These were cut to size at the site.',
    });
    expect(refusal.response.status, JSON.stringify(refusal.error)).toBe(200);
    expect(code(await respond({ decision: 'accept' }))).toBe('RETURN_ANSWERED');
    expect(await openKinds(tileOrder)).toContain('return_response');

    // Ops reject it: withdrawn, the order delivered again, its dispute cleared, Ops' work closed.
    const rejected = await call(
      m.admin(),
      'POST',
      '/admin/seller-orders/{id}/returns/{returnId}/decision',
      { id: tileOrder, returnId: row!.id },
      { decision: 'reject', note: 'Cut tiles are not returnable.' },
    );
    expect(rejected.response.status, JSON.stringify(rejected.error)).toBe(200);
    [row] = await rows(tileOrder);
    expect(row).toMatchObject({ status: 'withdrawn', opsDecision: 'reject' });
    expect((await m.order(tileOrder)).status).toBe('delivered');
    expect(h.milestonePayments.disputed.has(tile.holdId)).toBe(false);
    expect(await openKinds(tileOrder)).not.toContain('return_response');

    // Asked again, the supplier accepts: the pickup is booked on its word.
    await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 2 }]);
    const [, again] = await rows(tileOrder);
    const accepted = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/response',
      at(again!.id),
      { decision: 'accept' },
    );
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    const [, now] = await rows(tileOrder);
    expect(now).toMatchObject({ authorisedAs: 'supplier', supplierResponse: 'accept' });
    expect(now!.shipmentId).not.toBeNull();

    // The adhesive's seller does not answer: at its deadline the pickup goes ahead.
    await askReturn(placed.checkout.id, adhesiveOrder, [{ lineNo: 1, quantity: 1 }]);
    h.clock.advance(47 * 3_600_000);
    await m.commerce().sweep();
    expect((await rows(adhesiveOrder))[0]!.authorisedAt).toBeNull();
    h.clock.advance(2 * 3_600_000);
    await m.commerce().sweep();
    const [silent] = await rows(adhesiveOrder);
    expect(silent).toMatchObject({ authorisedAs: 'silence' });
    expect(silent!.shipmentId).not.toBeNull();
  });

  it('keeps a missed deadline or a refusal with Ops until the return ends (review H1, L4)', async () => {
    await setting('commerce.returns.supplier_authorises', true);
    await setting('commerce.returns.silence_authorises', false);
    const { placed, tileOrder, adhesiveOrder } = await delivered();
    await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 2 }]);
    h.clock.advance(49 * 3_600_000);
    await m.commerce().sweep();
    const [late] = await rows(tileOrder);
    expect(late!.authorisedAt).toBeNull();
    // Opened by the returns' sweep and left open by the exceptions' own, pass after pass.
    expect(await openKinds(tileOrder)).toContain('return_response');
    h.clock.advance(16 * 60_000);
    await m.commerce().sweep();
    expect(await openKinds(tileOrder)).toContain('return_response');
    // The supplier answers late and accepts: authorised, and Ops' exception closes with it.
    const accepted = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/response',
      { orgId: SELLER, id: tileOrder, returnId: late!.id },
      { decision: 'accept' },
    );
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    expect((await rows(tileOrder))[0]).toMatchObject({ authorisedAs: 'supplier' });
    expect(await openKinds(tileOrder)).not.toContain('return_response');

    // The adhesive's supplier refuses and the buyer withdraws: Ops' exception closes with it.
    await askReturn(placed.checkout.id, adhesiveOrder, [{ lineNo: 1, quantity: 1 }]);
    const [paste] = await rows(adhesiveOrder);
    const refusal = await call(
      sellerTwo(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/response',
      { orgId: SELLER_TWO, id: adhesiveOrder, returnId: paste!.id },
      { decision: 'refuse', note: 'The bags were opened at the site.' },
    );
    expect(refusal.response.status, JSON.stringify(refusal.error)).toBe(200);
    await m.commerce().sweep();
    expect(await openKinds(adhesiveOrder)).toContain('return_response');
    const withdrawn = await call(
      m.customer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/return/withdraw',
      { id: placed.checkout.id, orderId: adhesiveOrder },
    );
    expect(withdrawn.response.status, JSON.stringify(withdrawn.error)).toBe(200);
    expect((await rows(adhesiveOrder))[0]!.status).toBe('withdrawn');
    expect(await openKinds(adhesiveOrder)).not.toContain('return_response');
  });

  it('refuses a withdrawal raced by the deadline’s authorisation, leaving no pickup (review M3)', async () => {
    await setting('commerce.returns.supplier_authorises', true);
    const { placed, tileOrder } = await delivered();
    await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 2 }]);
    h.clock.advance(49 * 3_600_000);
    const [waiting] = await rows(tileOrder);
    const commerce = m.commerce();
    const order = await commerce.orders.get(tileOrder);
    const buyer = { type: 'user' as const, id: order.customerId };
    // The silence's authorisation lands between the withdrawal's read and its lock.
    const real = h.deps.db.transaction.bind(h.deps.db);
    const spy = vi.spyOn(h.deps.db, 'transaction').mockImplementationOnce((async (
      ...args: Parameters<typeof real>
    ) => {
      await commerce.returns.authorise(waiting!, 'silence', null);
      return real(...args);
    }) as never);
    try {
      await expect(commerce.returns.withdraw(order, buyer)).rejects.toMatchObject({
        code: 'RETURN_CHANGED',
      });
    } finally {
      spy.mockRestore();
    }
    const [authorised] = await rows(tileOrder);
    expect(authorised).toMatchObject({ status: 'requested', authorisedAs: 'silence' });
    expect(authorised!.shipmentId).not.toBeNull();
    expect(h.logistics.cancelled.size).toBe(0);
    // Asked again, the withdrawal cancels the pickup it now sees.
    await commerce.returns.withdraw(order, buyer);
    expect((await rows(tileOrder))[0]!.status).toBe('withdrawn');
    expect(h.logistics.cancelled.size).toBe(1);
    expect((await m.order(tileOrder)).status).toBe('delivered');
  });
});

describe('what came back, inspected (R6)', () => {
  it('waits for the supplier; restocks resaleable units only; an objection waits for Ops', async () => {
    await setting('commerce.returns.inspection_hours', 24);
    const { placed, tileOrder, adhesiveOrder, tileOffer } = await delivered();
    const tile = await m.order(tileOrder);
    const glue = await m.order(adhesiveOrder);
    await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 3 }]);
    await askReturn(placed.checkout.id, adhesiveOrder, [{ lineNo: 1, quantity: 2 }]);
    await m.carry('2026-10-18T10:00:00.000Z');
    let [row] = await rows(tileOrder);
    expect(row!.status).toBe('received');
    expect(row!.inspectBy).not.toBeNull();
    expect(refundsFor(tile.holdId)).toHaveLength(0);

    const inspect = (
      orderId: string,
      returnId: string,
      body: unknown,
      who = seller(),
      orgId = SELLER,
    ) =>
      call(
        who,
        'POST',
        '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/inspection',
        { orgId, id: orderId, returnId },
        body,
      );
    const before = await stockOf(tileOffer);
    expect(
      code(
        await inspect(tileOrder, row!.id, {
          lines: [{ lineNo: 1, resaleable: 3, damaged: 1 }],
          restock: true,
          objection: false,
        }),
      ),
    ).toBe('INSPECTION_INVALID');
    expect(
      (
        await inspect(
          tileOrder,
          row!.id,
          { lines: [{ lineNo: 1, resaleable: 3, damaged: 0 }], restock: true, objection: false },
          sellerTwo(),
          SELLER_TWO,
        )
      ).response.status,
    ).toBe(404);
    const done = await inspect(tileOrder, row!.id, {
      lines: [{ lineNo: 1, resaleable: 2, damaged: 1 }],
      restock: true,
      objection: false,
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    [row] = await rows(tileOrder);
    expect(row).toMatchObject({ status: 'refunding', restocked: true });
    // The two resaleable boxes are on sale again; the damaged one is not.
    expect(await stockOf(tileOffer)).toBe(before + 2);
    expect(refundsFor(tile.holdId)).toHaveLength(1);

    // The adhesive's seller objects: the refund waits for Ops, past the inspection's hours.
    const [paste] = await rows(adhesiveOrder);
    const objection = {
      lines: [{ lineNo: 1, resaleable: 0, damaged: 2 }],
      restock: false,
      objection: true,
    };
    expect(code(await inspect(adhesiveOrder, paste!.id, objection, sellerTwo(), SELLER_TWO))).toBe(
      'NOTE_REQUIRED',
    );
    const objected = await inspect(
      adhesiveOrder,
      paste!.id,
      { ...objection, note: 'The bags that came back are another brand.' },
      sellerTwo(),
      SELLER_TWO,
    );
    expect(objected.response.status, JSON.stringify(objected.error)).toBe(200);
    expect(await openKinds(adhesiveOrder)).toContain('return_response');
    h.clock.advance(25 * 3_600_000);
    await m.commerce().sweep();
    expect((await rows(adhesiveOrder))[0]!.status).toBe('received');
    expect(refundsFor(glue.holdId)).toHaveLength(0);
    const decided = await call(
      m.admin(),
      'POST',
      '/admin/seller-orders/{id}/returns/{returnId}/decision',
      { id: adhesiveOrder, returnId: paste!.id },
      { decision: 'authorise', note: 'The carrier’s photos show the same bags.' },
    );
    expect(decided.response.status, JSON.stringify(decided.error)).toBe(200);
    expect((await rows(adhesiveOrder))[0]).toMatchObject({
      status: 'refunding',
      opsDecision: 'authorise',
    });
    expect(await openKinds(adhesiveOrder)).not.toContain('return_response');
  });

  it('holds an objection for Ops even when Ops authorised the pickup (review H2)', async () => {
    await setting('commerce.returns.supplier_authorises', true);
    await setting('commerce.returns.inspection_hours', 24);
    const { placed, tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 2 }]);
    const [asked] = await rows(tileOrder);
    const refusal = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/response',
      { orgId: SELLER, id: tileOrder, returnId: asked!.id },
      { decision: 'refuse', note: 'These were cut to size at the site.' },
    );
    expect(refusal.response.status, JSON.stringify(refusal.error)).toBe(200);
    const decide = (note: string) =>
      call(
        m.admin(),
        'POST',
        '/admin/seller-orders/{id}/returns/{returnId}/decision',
        { id: tileOrder, returnId: asked!.id },
        { decision: 'authorise', note },
      );
    const pickup = await decide('The buyer’s photos show uncut boxes.');
    expect(pickup.response.status, JSON.stringify(pickup.error)).toBe(200);
    expect((await rows(tileOrder))[0]).toMatchObject({ authorisedAs: 'ops' });

    // Back with the seller, who objects to what came back: the refund waits for Ops' own word.
    await m.carry('2026-10-18T10:00:00.000Z');
    expect((await rows(tileOrder))[0]!.status).toBe('received');
    const objected = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/inspection',
      { orgId: SELLER, id: tileOrder, returnId: asked!.id },
      {
        lines: [{ lineNo: 1, resaleable: 0, damaged: 2 }],
        restock: false,
        objection: true,
        note: 'The boxes that came back were cut.',
      },
    );
    expect(objected.response.status, JSON.stringify(objected.error)).toBe(200);
    h.clock.advance(25 * 3_600_000);
    await m.commerce().sweep();
    expect((await rows(tileOrder))[0]!.status).toBe('received');
    expect(refundsFor(tile.holdId)).toHaveLength(0);
    expect(await openKinds(tileOrder)).toContain('return_response');

    // Ops decide the objection: the refund goes now.
    const decided = await decide('The carrier’s photos show the boxes uncut.');
    expect(decided.response.status, JSON.stringify(decided.error)).toBe(200);
    const [row] = await rows(tileOrder);
    expect(row).toMatchObject({ status: 'refunding', authorisedAs: 'ops' });
    expect(row!.objectionDecidedAt).toBeInstanceOf(Date);
    // FS-01: Ops' screen reads when the objection was decided, so it is not offered again.
    const shown = (
      decided.data as unknown as { returns: { id: string; objectionDecidedAt: string | null }[] }
    ).returns;
    expect(shown.find((r) => r.id === asked!.id)?.objectionDecidedAt).toBe(
      row!.objectionDecidedAt!.toISOString(),
    );
    expect(refundsFor(tile.holdId)).toHaveLength(1);
    expect(await openKinds(tileOrder)).not.toContain('return_response');
  });
});

describe('a refund that failed (R7)', () => {
  it('is held again, asked again under a new key, and after its tries is Ops’', async () => {
    await setting('commerce.returns.refund_attempts', 2);
    await setting('commerce.returns.refund_retry_minutes', 5);
    const { placed, tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    await askReturn(placed.checkout.id, tileOrder, [{ lineNo: 1, quantity: 2 }]);
    await m.carry('2026-10-18T10:00:00.000Z');
    let [row] = await rows(tileOrder);
    expect(row!.status).toBe('refunding');
    expect(refundsFor(tile.holdId)).toHaveLength(1);
    const fail = () =>
      m.commerce().handleEvent({
        type: 'payments.refund.failed.v1',
        data: {
          // The current attempt's refund (TD-12 review: only its failure moves the return).
          refundId: fakeRefundId(
            [...h.milestonePayments.refunds.entries()]
              .filter(([, r]) => r.holdId === tile.holdId)
              .at(-1)![0],
          ),
          holdId: tile.holdId,
          customerRef: tile.customerId,
          amountPaise: String(row!.refundPaise),
          failureCode: 'BANK_ACCOUNT_CLOSED',
        },
      } as never);
    await fail();
    [row] = await rows(tileOrder);
    expect(row).toMatchObject({
      status: 'received',
      refundAttempt: 1,
      refundFailureCode: 'BANK_ACCOUNT_CLOSED',
    });
    // Held again at once: no release pays the supplier meanwhile.
    expect(h.milestonePayments.disputed.get(tile.holdId)).toBe(tileOrder);
    await m.commerce().sweep();
    expect(refundsFor(tile.holdId)).toHaveLength(1);
    h.clock.advance(16 * 60_000);
    await m.commerce().sweep();
    [row] = await rows(tileOrder);
    expect(row!.status).toBe('refunding');
    expect(refundsFor(tile.holdId)).toHaveLength(2);

    await fail();
    expect(await openKinds(tileOrder)).toContain('refund_failed');
    h.clock.advance(60 * 60_000);
    await m.commerce().sweep();
    expect((await rows(tileOrder))[0]!.status).toBe('received');
    expect(refundsFor(tile.holdId)).toHaveLength(2);
    expect(h.milestonePayments.disputed.get(tile.holdId)).toBe(tileOrder);
    // Review H1: the exceptions' own sweep (in the same pass) leaves Ops' exception open.
    expect(await openKinds(tileOrder)).toContain('refund_failed');

    const retry = (who: Client) =>
      call(who, 'POST', '/admin/seller-orders/{id}/returns/{returnId}/refund/retry', {
        id: tileOrder,
        returnId: row!.id,
      });
    expect((await retry(seller())).response.status).toBe(403);
    const retried = await retry(m.admin());
    expect(retried.response.status, JSON.stringify(retried.error)).toBe(200);
    expect((await rows(tileOrder))[0]!.status).toBe('refunding');
    expect(refundsFor(tile.holdId)).toHaveLength(3);
    // Refunded at last: Ops' exception closes with it.
    await refunded(tile.holdId, tileOrder, row!.refundPaise);
    expect((await rows(tileOrder))[0]!.status).toBe('refunded');
    expect(await openKinds(tileOrder)).not.toContain('refund_failed');
  });
});

describe('a shortfall credited (R2)', () => {
  /** The seller's own delivery of `quantity` boxes of tiles to the household, paid and accepted. */
  async function ownDelivery(quantity: number) {
    const set = await m.market();
    await m.addToCart(set.tiles, quantity);
    const { checkout } = await m.checkOut();
    await m.pay(checkout);
    const id = checkout.orders[0]!.id;
    const accepted = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: SELLER, id } },
      body: { promisedDate: '2026-10-20' },
    });
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    return { checkout, id };
  }

  /** Ten boxes ordered, six sent and proved delivered, the other four closed unsent. */
  async function closedRest() {
    const { checkout, id } = await ownDelivery(10);
    const at = { orgId: SELLER, id };
    const sent = await call<{ parts: { id: string }[] }>(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/parts',
      at,
      { lines: [{ lineNo: 1, quantity: 6 }], vehicleNumber: 'KA01AB1234' },
      { 'idempotency-key': 'td11-part-one' },
    );
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    const proved = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/delivered',
      { ...at, dispatchId: sent.data!.parts[0]!.id },
      { proofPhotoIds: [await m.proof()], receivedBy: 'Ravi, site store' },
    );
    expect(proved.response.status, JSON.stringify(proved.error)).toBe(200);
    const closed = await call(
      seller(),
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/parts/close',
      at,
      {
        reason: 'The kiln batch ran out.',
      },
    );
    expect(closed.response.status, JSON.stringify(closed.error)).toBe(200);
    return { checkout, id, at };
  }

  const closureOf = async (orderId: string) =>
    (
      await db()
        .select()
        .from(commerceOrderDispatches)
        .where(
          and(
            eq(commerceOrderDispatches.orderId, orderId),
            eq(commerceOrderDispatches.kind, 'closure'),
          ),
        )
    )[0]!;

  it('credits what the supplier closed unsent, once, and closes the shortage with it', async () => {
    const { checkout, id, at } = await closedRest();
    const order = await m.order(id);
    expect(order.status).toBe('delivered');
    expect(await openKinds(id)).toContain('shortage');

    // The sweep credits the four closed boxes by itself and asks their refund.
    await m.commerce().sweep();
    let [credit] = await rows(id);
    expect(credit).toMatchObject({
      kind: 'shortfall',
      reason: 'not_delivered',
      status: 'refunding',
      authorisedAs: 'policy',
      authorisedBy: 'system:closed_rest',
      lines: [{ lineNo: 1, quantity: 4 }],
      shipmentId: null,
    });
    await refunded(order.holdId, id, credit!.refundPaise);
    await m.commerce().sweep();
    [credit] = await rows(id);
    expect(credit!.status).toBe('settled');
    expect(credit!.creditNoteId).not.toBeNull();
    expect(await openKinds(id)).not.toContain('shortage');
    expect(await returnedUnitsOf(db(), [id])).toEqual(
      new Map([[`${id}:1`, { returned: 0, credited: 4, closedRestCredited: 4 }]]),
    );

    // Nothing more never arrived: a buyer's credit is refused, and the sweep credits nothing again.
    const more = await call(
      m.customer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/shortfall',
      { id: checkout.id, orderId: id },
      { lines: [{ lineNo: 1, quantity: 1 }], description: 'One more box never came to the site.' },
    );
    expect(code(more)).toBe('RETURN_QUANTITY_INVALID');
    expect(
      (
        await call(
          outsider(),
          'POST',
          '/v1/checkouts/{id}/orders/{orderId}/shortfall',
          { id: checkout.id, orderId: id },
          {
            lines: [{ lineNo: 1, quantity: 1 }],
            description: 'One more box never came to the site.',
          },
        )
      ).response.status,
    ).toBe(404);
    await m.commerce().sweep();
    expect(await rows(id)).toHaveLength(1);
    // A shortfall has nothing for the seller to collect.
    expect(
      code(
        await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/return/received', {
          params: { path: at },
        }),
      ),
    ).toBe('NOTHING_TO_COLLECT');
  });

  it('looks again at a closure with nothing to credit, behind the rest (review M1, L1, L3)', async () => {
    await setting('commerce.returns.credit_closed_rest', false);
    await setting('commerce.returns.supplier_authorises', true);
    await setting('commerce.returns.credit_supplier_authorises', false);
    const { checkout, id } = await closedRest();
    await m.commerce().sweep();
    expect(await rows(id)).toHaveLength(0);
    // Looked at, needing nothing: stamped, so newer closures cannot keep it out of the batch.
    expect((await closureOf(id)).creditCheckedAt).toBeInstanceOf(Date);

    // L1: the buyer credits one box; only credit_supplier_authorises governs, so it goes at once.
    const credit = await call(
      m.customer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/shortfall',
      { id: checkout.id, orderId: id },
      { lines: [{ lineNo: 1, quantity: 1 }], description: 'One box never came to the site.' },
    );
    expect(credit.response.status, JSON.stringify(credit.error)).toBe(200);
    const [own] = await rows(id);
    expect(own).toMatchObject({ kind: 'shortfall', status: 'refunding', authorisedAs: 'policy' });
    // L3: a return beside the open credit is refused, not answered with the order unchanged.
    expect(code(await askReturn(checkout.id, id, [{ lineNo: 1, quantity: 1 }]))).toBe(
      'RETURN_OPEN',
    );
    const order = await m.order(id);
    await refunded(order.holdId, id, own!.refundPaise);
    await m.commerce().sweep();
    expect((await rows(id))[0]!.status).toBe('settled');

    // The buyer's business turns the closed rest's credit on: looked at again 15 minutes on.
    await setting('commerce.returns.credit_closed_rest', true);
    await m.commerce().sweep();
    expect(await rows(id)).toHaveLength(1);
    h.clock.advance(16 * 60_000);
    await m.commerce().sweep();
    const [, system] = await rows(id);
    expect(system).toMatchObject({
      authorisedBy: 'system:closed_rest',
      lines: [{ lineNo: 1, quantity: 3 }],
    });
  });
});
