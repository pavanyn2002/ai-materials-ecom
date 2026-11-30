// Buyer payment and supplier payout visibility, and the check against Payments
// (docs/design/payment-visibility.md; plan TD-12): a paid order's money as its buyer and its
// supplier see it, a refund requested then settled, the reason the supplier's money waits (hidden
// by the business's setting), payouts failed and paid; the check opening Ops' exception once
// after its grace, rechecked with its history and cleared when Payments agrees; a stuck return
// refund handed back once and its late event changing nothing; a paid-out return's recovery
// recorded once and decided once; a receipt of other goods never freeing held goods' money. Other
// buyers, sellers, members without the money permission and other cities are refused throughout.
import { randomUUID } from 'node:crypto';
import { AppError, newId } from '@platform/kernel';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceOrderExceptionActions,
  commerceOrderExceptions,
  commercePaymentChecks,
  commercePayoutRecoveries,
  commerceReturns,
  configValues,
} from './schema';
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
  h.milestonePayments.viewsOn = true;
});

type Client = ReturnType<Harness['client']>;
type Res<T> = { response: Response; error?: unknown; data?: T };
interface BuyerView {
  state: string;
  paymentRef: string;
  orderPaise: string;
  paidPaise: string;
  refundPendingPaise: string;
  refundedPaise: string;
  outstandingPaise: string;
  refunds: { ref: string; status: string; amountPaise: string; source: string }[];
  timeline: { event: string }[];
  documents: { kind: string }[];
}
interface SupplierView {
  state: string;
  heldPaise: string;
  paidPaise: string;
  payoutPendingPaise: string;
  owedBackPaise: string;
  reasons: { reason: string }[];
  reasonsShown: boolean;
  disputedLines: { lineNo: number; held: number }[];
  payouts: { id: string; status: string; bankRef: string | null }[];
  recoveries: { id: string; status: string; amountPaise: string }[];
  documents: { kind: string }[];
}
interface OpsView {
  buyer: BuyerView;
  supplier: SupplierView;
  check: { findings: { code: string; ref: string | null }[]; recovered: number } | null;
  exceptionId: string | null;
  recoveries: { id: string; status: string; reference: string | null }[];
}

const db = () => h.service.db;
const books = () => h.client('seller-books');
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;

const call = <T>(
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

const buyerView = (checkoutId: string, orderId: string, who: Client = m.customer()) =>
  call<BuyerView>(who, 'GET', '/v1/checkouts/{id}/orders/{orderId}/payment', {
    id: checkoutId,
    orderId,
  });
const supplierView = (orderId: string, who: Client = books(), orgId = SELLER) =>
  call<SupplierView>(who, 'GET', '/v1/orgs/{orgId}/seller-orders/{id}/payout', {
    orgId,
    id: orderId,
  });
const opsView = (orderId: string, who: Client = m.admin()) =>
  call<OpsView>(who, 'GET', '/admin/seller-orders/{id}/payments', { id: orderId });
const recheck = (orderId: string, who: Client = m.admin()) =>
  call<OpsView>(who, 'POST', '/admin/seller-orders/{id}/payments/check', { id: orderId });

/** The two-seller checkout, accepted and delivered by the carrier on Friday 16 October. */
async function delivered() {
  const set = await m.paidCheckout();
  await m.accept(set.tileOrder);
  await m.accept(set.adhesiveOrder);
  await m.carry('2026-10-16T10:30:00.000Z');
  return set;
}

async function askReturn(checkoutId: string, orderId: string, quantity: number) {
  const res = await call(
    m.customer(),
    'POST',
    '/v1/checkouts/{id}/orders/{orderId}/return',
    {
      id: checkoutId,
      orderId,
    },
    {
      reason: 'wrong_item',
      description: 'These boxes are the wrong shade of grey.',
      photoIds: [await m.sitePhoto()],
      lines: [{ lineNo: 1, quantity }],
      outcome: 'refund',
    },
  );
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}

const returnsOf = (orderId: string) =>
  db()
    .select()
    .from(commerceReturns)
    .where(eq(commerceReturns.orderId, orderId))
    .orderBy(asc(commerceReturns.createdAt));

/** The fake's refund keys of a hold, in the order they were asked. */
const refundKeys = (holdId: string) =>
  [...h.milestonePayments.refunds.entries()].filter(([, r]) => r.holdId === holdId).map(([k]) => k);

const exceptionsOf = (orderId: string) =>
  db()
    .select()
    .from(commerceOrderExceptions)
    .where(
      and(
        eq(commerceOrderExceptions.orderId, orderId),
        eq(commerceOrderExceptions.kind, 'payment_mismatch'),
      ),
    );

const auditsOf = async (action: string) =>
  (await db().select().from(auditLog)).filter((a) => a.action === action);

/** A value of the register from a minute ago, as an activation leaves it. */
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

const minutes = (n: number) => h.clock.advance(n * 60_000);

describe('the buyer’s payment (Y1, Y3)', () => {
  it('is confirmed once paid, tells a refund asked from one settled, and shows only the buyer’s documents', async () => {
    const { placed, tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    const paid = await buyerView(placed.checkout.id, tileOrder);
    expect(paid.response.status, JSON.stringify(paid.error)).toBe(200);
    expect(paid.data).toMatchObject({
      state: 'confirmed',
      paymentRef: tile.intentId,
      outstandingPaise: '0',
      refundPendingPaise: '0',
    });
    expect(BigInt(paid.data!.paidPaise)).toBe(
      tile.amountPaise + tile.freightPaise + tile.freightGstPaise - tile.contributionPaise,
    );
    expect(paid.data!.timeline.map((e) => e.event)).toEqual(['initiated', 'confirmed']);
    expect(paid.data!.documents.map((d) => d.kind)).toContain('supply');
    expect(paid.data!.documents.map((d) => d.kind)).not.toContain('commission');
    // Another buyer sees nothing of it; nor does the seller through the buyer's route.
    expect(
      (await buyerView(placed.checkout.id, tileOrder, h.client('outsider'))).response.status,
    ).toBe(404);

    await askReturn(placed.checkout.id, tileOrder, 3);
    await m.carry('2026-10-18T10:00:00.000Z');
    const [ret] = await returnsOf(tileOrder);
    expect(ret!.status).toBe('refunding');
    const asked = await buyerView(placed.checkout.id, tileOrder);
    expect(asked.data).toMatchObject({
      state: 'refund_pending',
      refundPendingPaise: String(ret!.refundPaise),
      refundedPaise: '0',
    });
    expect(asked.data!.refunds).toMatchObject([{ status: 'requested', source: 'hold' }]);

    // The aggregator settles it, and Commerce hears so: settled, never before.
    const [key] = refundKeys(tile.holdId);
    h.milestonePayments.refundStatus.set(key!, 'completed');
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      purposeRef: tileOrder,
      amountPaise: String(ret!.refundPaise),
      holdStatus: 'held',
    });
    const settled = await buyerView(placed.checkout.id, tileOrder);
    expect(settled.data).toMatchObject({
      state: 'refunded',
      refundPendingPaise: '0',
      refundedPaise: String(ret!.refundPaise),
    });
    expect(settled.data!.timeline.map((e) => e.event)).toEqual([
      'initiated',
      'confirmed',
      'refund_requested',
      'refund_settled',
    ]);
  });

  it('owes the whole order while unpaid, without asking Payments', async () => {
    const set = await m.market();
    await m.addToCart(set.tiles, 2, set.tileOffer);
    const { checkout } = await m.checkOut();
    h.milestonePayments.viewsOn = false;
    const view = await buyerView(checkout.id, checkout.orders[0]!.id);
    expect(view.response.status, JSON.stringify(view.error)).toBe(200);
    expect(view.data).toMatchObject({ state: 'initiated', paidPaise: '0' });
    expect(view.data!.outstandingPaise).toBe(view.data!.orderPaise);
    // Once paid, Payments down answers 503.
    await m.pay(checkout);
    expect(code(await buyerView(checkout.id, checkout.orders[0]!.id))).toBe('PAYMENTS_UNAVAILABLE');
  });
});

describe('the supplier’s payout (Y2, Y3, Y10)', () => {
  it('is payable, then disputed with its reason, then paid with its bank reference', async () => {
    const { placed, tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    const due = await supplierView(tileOrder);
    expect(due.response.status, JSON.stringify(due.error)).toBe(200);
    expect(due.data).toMatchObject({ state: 'payable', reasons: [], payouts: [] });
    expect(BigInt(due.data!.heldPaise)).toBe(
      tile.amountPaise + tile.freightPaise + tile.freightGstPaise,
    );
    expect(due.data!.documents.map((d) => d.kind)).toContain('supply');
    expect(due.data!.documents.map((d) => d.kind)).not.toContain('platform_fee');

    // Only the business's money people, and only its own order.
    expect((await supplierView(tileOrder, h.client('seller-owner'))).response.status).toBe(403);
    expect((await supplierView(tileOrder, h.client('seller-member'))).response.status).toBe(403);
    expect(
      (await supplierView(tileOrder, h.client('seller-two-books'), SELLER_TWO)).response.status,
    ).toBe(404);
    expect((await supplierView(tileOrder, h.client('seller-two-books'))).response.status).toBe(403);

    // A return holds the money: the supplier sees why.
    await askReturn(placed.checkout.id, tileOrder, 2);
    const disputed = await supplierView(tileOrder);
    expect(disputed.data).toMatchObject({
      state: 'disputed',
      reasonsShown: true,
      reasons: [{ reason: 'return' }],
    });
    // The buyer's business may keep the reason to itself.
    await setting('commerce.payments.supplier_sees_dispute_reason', false);
    const hidden = await supplierView(tileOrder);
    expect(hidden.data).toMatchObject({ state: 'disputed', reasonsShown: false, reasons: [] });
  });

  it('is payout pending while a payout fails, and paid once it settles', async () => {
    const { adhesiveOrder, tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    h.milestonePayments.released.set(tile.holdId, {} as never);
    await m.paymentEvent('payments.hold.released.v1', {
      holdId: tile.holdId,
      purposeRef: tileOrder,
      payeeRef: SELLER,
      payoutIds: ['pay_01M4T00000000000000000PAY1'],
    });
    expect((await m.order(tileOrder)).status).toBe('released');
    h.milestonePayments.payouts.set(tile.holdId, [
      {
        id: 'pay_01M4T00000000000000000PAY1',
        amountPaise: 900_000n,
        status: 'failed',
        settledAt: null,
        createdAt: h.clock.now(),
        instructedAt: h.clock.now(),
      },
    ]);
    const failing = await supplierView(tileOrder);
    expect(failing.data).toMatchObject({
      state: 'payout_pending',
      payoutPendingPaise: '900000',
      payouts: [{ status: 'failed' }],
    });
    h.milestonePayments.payouts.set(tile.holdId, [
      {
        id: 'pay_01M4T00000000000000000PAY1',
        amountPaise: 900_000n,
        status: 'settled',
        settledAt: h.clock.now(),
        transferRef: 'trf_HDFC0001',
      },
    ]);
    const paid = await supplierView(tileOrder);
    expect(paid.data).toMatchObject({
      state: 'paid',
      paidPaise: '900000',
      payouts: [{ status: 'paid', bankRef: 'trf_HDFC0001' }],
    });
    // The other seller's order is still its own business.
    expect((await supplierView(adhesiveOrder)).response.status).toBe(404);
  });
});

describe('the check (Y4 to Y6)', () => {
  it('opens one exception after its grace, keeps a recheck in its history, and clears when Payments agrees', async () => {
    const { tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    // Payments released the hold; Commerce never heard.
    h.milestonePayments.holdOverrides.set(tile.holdId, {
      status: 'released',
      releasedAt: h.clock.now(),
    });
    await m.commerce().orderMoney.sweep();
    const [first] = await db()
      .select()
      .from(commercePaymentChecks)
      .where(eq(commercePaymentChecks.orderId, tileOrder));
    expect(first!.findings.map((f) => f.code)).toEqual(['release_missed']);
    expect(await exceptionsOf(tileOrder)).toHaveLength(0);

    minutes(61);
    await m.commerce().orderMoney.sweep();
    minutes(16);
    await m.commerce().orderMoney.sweep();
    const opened = await exceptionsOf(tileOrder);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      status: 'open',
      source: 'reported',
      nextStep: 'reconcile_payment',
    });
    expect(opened[0]!.note).toContain('release_missed');
    expect(await auditsOf('commerce.payment_check.mismatch')).toHaveLength(1);

    // Ops see both sides and what was found; a seller or another city's staff cannot.
    const seen = await opsView(tileOrder);
    expect(seen.response.status, JSON.stringify(seen.error)).toBe(200);
    expect(seen.data!.exceptionId).toBe(opened[0]!.id);
    expect(seen.data!.check!.findings.map((f) => f.code)).toEqual(['release_missed']);
    expect((await opsView(tileOrder, h.client('seller-books'))).response.status).toBe(403);
    expect((await opsView(tileOrder, h.client('staff-hyderabad'))).response.status).toBe(404);
    expect((await recheck(tileOrder, h.client('staff-bengaluru'))).response.status).toBe(403);

    const again = await recheck(tileOrder);
    expect(again.response.status, JSON.stringify(again.error)).toBe(200);
    // Payments agrees now: the next recheck clears it, its history showing both.
    h.milestonePayments.holdOverrides.delete(tile.holdId);
    const cleared = await recheck(tileOrder);
    expect(cleared.data!.check!.findings).toEqual([]);
    expect(cleared.data!.exceptionId).toBeNull();
    const [closed] = await exceptionsOf(tileOrder);
    expect(closed).toMatchObject({ status: 'resolved', resolution: 'cleared' });
    const history = await db()
      .select()
      .from(commerceOrderExceptionActions)
      .where(eq(commerceOrderExceptionActions.exceptionId, closed!.id))
      .orderBy(asc(commerceOrderExceptionActions.seq));
    expect(history.map((a) => [a.action, a.actorType])).toEqual([
      ['opened', 'system'],
      ['retried', 'staff'],
      ['retried', 'staff'],
      ['resolved', 'system'],
    ]);
    expect(await auditsOf('commerce.payment_check.rechecked')).toHaveLength(2);
  });

  it('hands a stuck return refund back once after the grace, and a late event of it moves nothing (Y7, I5, review 1, 5)', async () => {
    const { placed, tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    await askReturn(placed.checkout.id, tileOrder, 2);
    await m.carry('2026-10-18T10:00:00.000Z');
    let [ret] = await returnsOf(tileOrder);
    expect(ret!.status).toBe('refunding');
    const [first] = refundKeys(tile.holdId);
    expect(ret!.refundId).toBe(fakeRefundId(first!));
    // The aggregator failed it; the event never arrived (or came before migration 0184).
    h.milestonePayments.refundStatus.set(first!, 'failed');
    await m.commerce().orderMoney.sweep();
    // Seen, not yet handed back: the failure waits the grace like any finding.
    [ret] = await returnsOf(tileOrder);
    expect(ret!.status).toBe('refunding');
    minutes(61);
    await m.commerce().orderMoney.sweep();
    [ret] = await returnsOf(tileOrder);
    expect(ret).toMatchObject({
      status: 'received',
      refundAttempt: 1,
      refundFailureCode: 'BANK_DECLINED',
    });
    // Held again at once, as the event would have; read again, nothing else disagrees (5).
    expect(h.milestonePayments.disputed.get(tile.holdId)).toBe(tileOrder);
    expect(await auditsOf('commerce.payment_check.refund_recovered')).toHaveLength(1);
    const [row] = await db()
      .select()
      .from(commercePaymentChecks)
      .where(eq(commercePaymentChecks.orderId, tileOrder));
    expect(row!.findings).toEqual([]);

    const lateFailure = () =>
      m.commerce().handleEvent({
        type: 'payments.refund.failed.v1',
        data: {
          refundId: fakeRefundId(first!),
          holdId: tile.holdId,
          customerRef: tile.customerId,
          amountPaise: String(ret!.refundPaise),
          failureCode: 'BANK_DECLINED',
        },
      } as never);
    await lateFailure();
    [ret] = await returnsOf(tileOrder);
    expect(ret).toMatchObject({ status: 'received', refundAttempt: 1 });
    // The returns' own recovery asks again under a new key after its wait.
    minutes(61);
    await m.commerce().sweep();
    expect(refundKeys(tile.holdId)).toHaveLength(2);
    const second = refundKeys(tile.holdId)[1]!;
    [ret] = await returnsOf(tileOrder);
    expect(ret).toMatchObject({ status: 'refunding', refundId: fakeRefundId(second) });

    // The first attempt's failure arrives again, late, and a success naming it: neither is the
    // current attempt's, so the return stays as it is and no third refund is asked (1).
    await lateFailure();
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      refundId: fakeRefundId(first!),
      purposeRef: tileOrder,
      amountPaise: String(ret!.refundPaise),
      holdStatus: 'held',
    });
    [ret] = await returnsOf(tileOrder);
    expect(ret).toMatchObject({ status: 'refunding', refundAttempt: 1 });
    expect(await auditsOf('commerce.return.refund_failed_stale')).toHaveLength(1);

    // The buyer sees the failed refund and the one asked again.
    const view = await buyerView(placed.checkout.id, tileOrder);
    expect(view.data!.state).toBe('refund_pending');
    expect(view.data!.refunds.map((r) => r.status)).toEqual(['failed', 'requested']);

    // The second attempt is made: refunded once, and nothing asks again.
    h.milestonePayments.refundStatus.set(second, 'completed');
    await m.paymentEvent('payments.hold.refunded.v1', {
      holdId: tile.holdId,
      refundId: fakeRefundId(second),
      purposeRef: tileOrder,
      amountPaise: String(ret!.refundPaise),
      holdStatus: 'held',
    });
    [ret] = await returnsOf(tileOrder);
    expect(ret!.status).toBe('refunded');
    minutes(61);
    await m.commerce().sweep();
    expect(refundKeys(tile.holdId)).toHaveLength(2);
  });

  it('opens a new occurrence when a disagreement cleared comes back, whenever it began (review 2)', async () => {
    const { tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    const long = new Date(h.clock.now().getTime() - 3 * 86_400_000);
    const released = () =>
      h.milestonePayments.holdOverrides.set(tile.holdId, { status: 'released', releasedAt: long });
    released();
    await m.commerce().orderMoney.sweep();
    // Begun three days ago, but first seen now: it waits the grace.
    expect(await exceptionsOf(tileOrder)).toHaveLength(0);
    minutes(61);
    await m.commerce().orderMoney.sweep();
    expect((await exceptionsOf(tileOrder)).map((e) => e.status)).toEqual(['open']);
    // Payments agrees: cleared. Then it disagrees again the same way.
    h.milestonePayments.holdOverrides.delete(tile.holdId);
    minutes(16);
    await m.commerce().orderMoney.sweep();
    expect((await exceptionsOf(tileOrder)).map((e) => e.status)).toEqual(['resolved']);
    released();
    minutes(16);
    await m.commerce().orderMoney.sweep();
    minutes(61);
    await m.commerce().orderMoney.sweep();
    const both = await exceptionsOf(tileOrder);
    expect(both.map((e) => [e.occurrence, e.status]).sort()).toEqual([
      [1, 'resolved'],
      [2, 'open'],
    ]);
  });

  it('waits the grace for a dispute left behind days ago (review 2)', async () => {
    const { tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    h.milestonePayments.holdOverrides.set(tile.holdId, {
      disputes: [{ ref: tileOrder, openedAt: new Date(h.clock.now().getTime() - 3 * 86_400_000) }],
    });
    await m.commerce().orderMoney.sweep();
    expect(await exceptionsOf(tileOrder)).toHaveLength(0);
    minutes(61);
    await m.commerce().orderMoney.sweep();
    const [opened] = await exceptionsOf(tileOrder);
    expect(opened!.note).toContain('dispute_stale');
  });

  it('records nothing and stops when Payments is down', async () => {
    const { tileOrder } = await delivered();
    h.milestonePayments.down = true;
    expect(await m.commerce().orderMoney.sweep()).toBe(0);
    expect(
      await db()
        .select()
        .from(commercePaymentChecks)
        .where(eq(commercePaymentChecks.orderId, tileOrder)),
    ).toEqual([]);
    expect(code(await recheck(tileOrder))).toBe('PAYMENTS_UNAVAILABLE');
  });
});

describe('what a supplier owes back (Y8)', () => {
  it('is recorded once for a return refused because the supplier was paid, shown to it, and decided once', async () => {
    // FG-12 (money-edges.md M2): with set-offs on, Payments recovers it; Ops decide it by hand
    // only for a supplier switched off, as here.
    await setting('commerce.returns.set_off_after_payout', false);
    const { placed, tileOrder } = await delivered();
    const tile = await m.order(tileOrder);
    await askReturn(placed.checkout.id, tileOrder, 2);
    await m.carry('2026-10-18T10:00:00.000Z');
    const [asked] = await returnsOf(tileOrder);
    expect(asked!.status).toBe('refunding');
    // The aggregator failed the refund; by the time it is asked again the hold was paid out, and
    // Payments refuses it.
    await m.commerce().handleEvent({
      type: 'payments.refund.failed.v1',
      data: {
        refundId: fakeRefundId(refundKeys(tile.holdId)[0]!),
        holdId: tile.holdId,
        customerRef: tile.customerId,
        amountPaise: String(asked!.refundPaise),
        failureCode: 'BANK_ACCOUNT_CLOSED',
      },
    } as never);
    h.milestonePayments.released.set(tile.holdId, {} as never);
    const refuse = h.checkoutPayments.refundOwnDispute;
    h.checkoutPayments.refundOwnDispute = async () => {
      throw new AppError('HOLD_INVALID_TRANSITION', 409, 'Released.');
    };
    try {
      minutes(61);
      await m.commerce().sweep();
    } finally {
      h.checkoutPayments.refundOwnDispute = refuse;
    }
    const [ret] = await returnsOf(tileOrder);
    expect(ret!.refundFailureCode).toBe('PAID_OUT');
    let owed = await db()
      .select()
      .from(commercePayoutRecoveries)
      .where(eq(commercePayoutRecoveries.orderId, tileOrder));
    expect(owed).toHaveLength(1);
    expect(owed[0]).toMatchObject({
      status: 'open',
      returnId: ret!.id,
      amountPaise: ret!.refundPaise,
    });
    // The check finds it recorded already: still one.
    minutes(16);
    await m.commerce().orderMoney.sweep();
    owed = await db()
      .select()
      .from(commercePayoutRecoveries)
      .where(eq(commercePayoutRecoveries.orderId, tileOrder));
    expect(owed).toHaveLength(1);

    const shown = await supplierView(tileOrder);
    expect(shown.data!.owedBackPaise).toBe(String(ret!.refundPaise));
    expect(shown.data!.recoveries).toMatchObject([{ status: 'open' }]);

    const decide = (body: Record<string, unknown>, who: Client = m.admin()) =>
      call<OpsView>(
        who,
        'POST',
        '/admin/seller-orders/{id}/recoveries/{recoveryId}/decision',
        {
          id: tileOrder,
          recoveryId: owed[0]!.id,
        },
        body,
      );
    expect(
      (await decide({ decision: 'waived', note: 'Goodwill.' }, h.client('staff-bengaluru')))
        .response.status,
    ).toBe(403);
    expect(code(await decide({ decision: 'recovered', note: 'Paid back by transfer.' }))).toBe(
      'REFERENCE_REQUIRED',
    );
    const done = await decide({
      decision: 'recovered',
      reference: 'NEFT HDFC000123',
      note: 'Paid back by transfer.',
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    expect(done.data!.recoveries).toMatchObject([
      { status: 'recovered', reference: 'NEFT HDFC000123' },
    ]);
    expect(code(await decide({ decision: 'waived', note: 'Goodwill.' }))).toBe('RECOVERY_DECIDED');
    expect((await supplierView(tileOrder)).data!.owedBackPaise).toBe('0');
    // The release is known: no payment exception for it, however long it lasts (review 3).
    h.clock.advance(3 * 86_400_000);
    await m.commerce().orderMoney.sweep();
    minutes(61);
    await m.commerce().orderMoney.sweep();
    expect(await exceptionsOf(tileOrder)).toEqual([]);
  });
});

describe('disputed quantities and an unrelated receipt (Y9, I6)', () => {
  it('keeps the money held while goods of one part are held, whatever another part’s receipt says', async () => {
    const set = await m.market();
    await m.addToCart(set.tiles, 10);
    const { checkout } = await m.checkOut();
    await m.pay(checkout);
    const id = checkout.orders[0]!.id;
    const accepted = await m.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: SELLER, id } },
      body: { promisedDate: '2026-10-20' },
    });
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    const part = (key: string) =>
      call<{ parts: { id: string }[] }>(
        m.seller(),
        'POST',
        '/v1/orgs/{orgId}/seller-orders/{id}/parts',
        { orgId: SELLER, id },
        { lines: [{ lineNo: 1, quantity: 5 }], vehicleNumber: 'KA01AB1234' },
        { 'idempotency-key': key },
      );
    const p1 = (await part('td12-part-1')).data!.parts[0]!.id;
    const p2 = (await part('td12-part-2')).data!.parts[1]!.id;
    const receive = (dispatchId: string, held: number) =>
      call(
        m.customer(),
        'POST',
        '/v1/checkouts/{id}/orders/{orderId}/receipts',
        { id: checkout.id, orderId: id },
        {
          dispatchId,
          receivedAt: h.clock.now().toISOString(),
          lines: [{ lineNo: 1, counted: 5, accepted: 5 - held, damaged: 0, rejected: 0, held }],
          photoIds: [],
        },
        { 'idempotency-key': randomUUID() },
      );
    const first = await receive(p1, 2);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    const order = await m.order(id);
    const disputed = () =>
      h.milestonePayments.disputeRefs.get(order.holdId)?.has(`receiving:${id}`) ?? false;
    expect(disputed()).toBe(true);
    // The other part arrives whole and is accepted: the held goods still hold the money.
    const second = await receive(p2, 0);
    expect(second.response.status, JSON.stringify(second.error)).toBe(200);
    await m.commerce().receiving.sweep();
    expect(disputed()).toBe(true);
    const view = await supplierView(id);
    expect(view.data).toMatchObject({
      state: 'disputed',
      reasons: [{ reason: 'receiving' }],
      disputedLines: [{ lineNo: 1, held: 2 }],
    });
  });
});
