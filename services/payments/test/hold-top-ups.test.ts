// A later payment into a held hold, and refunds that go back to the payment with room
// (docs/design/partial-payments.md D4, D5, D9; plan TD-16): an order's deposit and its balance
// rest in one hold; a second, late or stray balance payment funds nothing and is returned; a
// refund larger than either payment is split in two and told to its owner once.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  holds,
  outboxEvents,
  paymentIntents,
  payouts,
  reconciliationBreaks,
  refunds,
} from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { assertReleasable } from '../src/releases/releases';
import { balance, fundedHold, kyc, refundHold, releaseHold } from './fixtures';
import { CUSTOMER, startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});
afterEach(async () => {
  expect(await trialBalance(h.service.db)).toBe(0n);
});

const DEPOSIT = 300_000n;
const BALANCE = 700_000n;

const commerce = () => h.client('svc-commerce');
const topUp = (holdId: string, amountPaise: bigint = BALANCE, key: string = randomUUID()) =>
  commerce().POST('/v1/holds/{holdId}/top-ups', {
    params: { path: { holdId }, header: { 'idempotency-key': key } },
    body: { amountPaise: String(amountPaise) },
  });

let payments = 0;
async function capture(providerOrderRef: string, amountPaise: bigint) {
  payments += 1;
  const providerPaymentRef = `pay_topup_${payments}`;
  const sent = await h.webhook({
    type: 'payment.captured',
    providerOrderRef,
    providerPaymentRef,
    amountPaise: String(amountPaise),
    method: 'upi',
  });
  expect(sent.outcome).toBe('processed');
  return providerPaymentRef;
}

/** A hold funded by a deposit and topped up by its balance; both payments' references. */
async function toppedUp(deposit = DEPOSIT, rest = BALANCE) {
  const { hold, providerPaymentRef: depositRef } = await fundedHold(h, deposit);
  const opened = await topUp(hold.id, rest);
  expect(opened.response.status, JSON.stringify(opened.error)).toBe(201);
  const balanceRef = await capture(opened.data!.intent.providerOrderRef, rest);
  return { holdId: hold.id, depositRef, balanceRef, intentId: opened.data!.intent.id };
}

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;
const intentRow = async (id: string) =>
  (await h.service.db.select().from(paymentIntents).where(eq(paymentIntents.id, id)))[0]!;
const refundRows = (holdId: string) =>
  h.service.db
    .select()
    .from(refunds)
    .where(eq(refunds.holdId, holdId))
    .orderBy(asc(refunds.createdAt), asc(refunds.id));
const breakKinds = async () =>
  (await h.service.db.select().from(reconciliationBreaks)).map((b) => b.kind);
const openBreakKinds = async () =>
  (await h.service.db.select().from(reconciliationBreaks))
    .filter((b) => b.status === 'open')
    .map((b) => b.kind);
const eventsOf = async (type: string) =>
  (await h.service.db.select().from(outboxEvents).where(eq(outboxEvents.type, type))).map(
    (e) => (e.envelope as { data: Record<string, string> }).data,
  );
const processed = (row: { id: string; providerRefundRef: string | null }) =>
  h.webhook({
    type: 'refund.processed',
    refundId: row.id,
    providerRefundRef: row.providerRefundRef as string,
  });
const failed = (row: { id: string; providerRefundRef: string | null }) =>
  h.webhook({
    type: 'refund.failed',
    refundId: row.id,
    providerRefundRef: row.providerRefundRef as string,
    failureCode: 'account_closed',
  });
const viewOf = async (holdId: string) =>
  (await commerce().GET('/v1/holds/{holdId}', { params: { path: { holdId } } })).data!;

describe('top-ups (partial-payments.md D4, D5)', () => {
  it('opens a top-up on a held hold, replays it by key and refuses a second while it is open', async () => {
    const { hold } = await fundedHold(h, DEPOSIT);
    const key = randomUUID();
    const first = await topUp(hold.id, BALANCE, key);
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    expect(first.data).toMatchObject({
      intent: {
        holdId: hold.id,
        topUpHoldId: hold.id,
        status: 'created',
        amount: { amountPaise: String(BALANCE) },
        methodRequested: 'checkout',
      },
      hold: { id: hold.id, status: 'held', amount: { amountPaise: String(DEPOSIT) } },
    });
    // It opens no hold of its own, and one more order at the aggregator.
    expect(await h.service.db.select().from(holds)).toHaveLength(1);
    expect(h.provider.orders.size).toBe(2);

    const again = await topUp(hold.id, BALANCE, key);
    expect(again.data?.intent.id).toBe(first.data?.intent.id);
    expect(h.provider.orders.size).toBe(2);
    expect((await topUp(hold.id, BALANCE + 1n, key)).error?.error.code).toBe(
      'IDEMPOTENCY_MISMATCH',
    );

    const second = await topUp(hold.id, BALANCE);
    expect(second.response.status).toBe(409);
    expect(second.error?.error.code).toBe('TOP_UP_OPEN');
    expect(h.provider.orders.size).toBe(2);

    // Its time passing does not make room for another: it is open until it expires here.
    h.clock.advance(31 * 60_000);
    const early = await topUp(hold.id, BALANCE);
    expect(early.response.status).toBe(409);
    expect(early.error?.error.code).toBe('TOP_UP_OPEN');
    expect(h.provider.orders.size).toBe(2);
    expect(await h.services.intents.expireDue()).toBe(1);
    expect((await topUp(hold.id, BALANCE)).response.status).toBe(201);
  });

  it('refuses a hold that is not held, and one that is not an order’s', async () => {
    const unpaid = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'order',
        purposeRef: 'ord_unpaid',
        amountPaise: String(DEPOSIT),
      },
    });
    const notHeld = await topUp(unpaid.data!.hold.id);
    expect(notHeld.response.status).toBe(409);
    expect(notHeld.error?.error.code).toBe('HOLD_INVALID_TRANSITION');

    const job = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'quick_job',
        purposeRef: 'qj_1',
        amountPaise: String(DEPOSIT),
      },
    });
    expect(job.response.status, JSON.stringify(job.error)).toBe(201);
    await capture(job.data!.intent.providerOrderRef, DEPOSIT);
    const other = await topUp(job.data!.hold.id);
    expect(other.response.status).toBe(422);
    expect(other.error?.error.code).toBe('TOP_UP_PURPOSE');
    expect((await topUp('hold_01M4T000000000000000000N01')).response.status).toBe(404);
  });

  it('adds a captured top-up to the hold, tells its owner once and keeps the books', async () => {
    const { hold } = await fundedHold(h, DEPOSIT);
    const opened = await topUp(hold.id);
    const orderRef = opened.data!.intent.providerOrderRef;
    const sent = {
      type: 'payment.captured' as const,
      providerOrderRef: orderRef,
      providerPaymentRef: 'pay_balance_once',
      amountPaise: String(BALANCE),
      method: 'upi',
    };
    expect((await h.webhook(sent)).outcome).toBe('processed');
    // The aggregator says it again: nothing moves twice.
    await h.webhook(sent, { eventId: randomUUID() });

    expect(await holdRow(hold.id)).toMatchObject({
      status: 'held',
      amountPaise: DEPOSIT + BALANCE,
      refundedPaise: 0n,
    });
    expect(await intentRow(opened.data!.intent.id)).toMatchObject({
      status: 'captured',
      capturedPaise: BALANCE,
      providerPaymentRef: 'pay_balance_once',
    });
    expect(await balance(h, 'funds_at_pa')).toBe(DEPOSIT + BALANCE);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(DEPOSIT + BALANCE);
    expect(await eventsOf('payments.hold.topped_up.v1')).toEqual([
      {
        holdId: hold.id,
        purpose: 'order',
        purposeRef: 'ord_1',
        intentId: opened.data!.intent.id,
        amountPaise: String(BALANCE),
        heldPaise: String(DEPOSIT + BALANCE),
      },
    ]);
    // No hold was opened or held anew for it.
    expect(await eventsOf('payments.hold.held.v1')).toHaveLength(1);
    expect(await breakKinds()).toEqual([]);

    const view = await viewOf(hold.id);
    expect(
      view.payments.map((p) => [p.kind, p.amount.amountPaise, p.refunded.amountPaise]),
    ).toEqual([
      ['first', String(DEPOSIT), '0'],
      ['top_up', String(BALANCE), '0'],
    ]);
  });

  it('returns a top-up paid after its time in full, and adds nothing', async () => {
    const { hold } = await fundedHold(h, DEPOSIT);
    const opened = await topUp(hold.id);
    h.clock.advance(31 * 60_000);
    expect(await h.services.intents.expireDue()).toBe(1);
    // The topped-up hold is not the expired intent's to void.
    expect((await holdRow(hold.id)).status).toBe('held');

    await capture(opened.data!.intent.providerOrderRef, BALANCE);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', amountPaise: DEPOSIT });
    expect(await breakKinds()).toEqual(['LATE_PAYMENT']);
    const [back] = await refundRows(hold.id);
    expect(back).toMatchObject({
      kind: 'excess_payment',
      amountPaise: BALANCE,
      reason: 'late_payment',
      status: 'instructed',
    });
    expect(await eventsOf('payments.hold.topped_up.v1')).toEqual([]);
    await processed(back!);
    expect(await balance(h, 'funds_at_pa')).toBe(DEPOSIT);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(DEPOSIT);
  });

  it('returns a top-up paid after it was given up', async () => {
    const { hold } = await fundedHold(h, DEPOSIT);
    const opened = await topUp(hold.id);
    const cancelled = await commerce().POST('/v1/payment-intents/{intentId}/cancel', {
      params: { path: { intentId: opened.data!.intent.id } },
    });
    expect(cancelled.data?.status).toBe('expired');
    expect((await holdRow(hold.id)).status).toBe('held');
    // Given up, another may be opened at once.
    const next = await topUp(hold.id);
    expect(next.response.status, JSON.stringify(next.error)).toBe(201);

    await capture(opened.data!.intent.providerOrderRef, BALANCE);
    expect((await holdRow(hold.id)).amountPaise).toBe(DEPOSIT);
    expect(await breakKinds()).toEqual(['LATE_PAYMENT']);
    // The one still open is paid and funds the hold.
    await capture(next.data!.intent.providerOrderRef, BALANCE);
    expect((await holdRow(hold.id)).amountPaise).toBe(DEPOSIT + BALANCE);
  });

  it('returns a top-up paid into a hold refunded meanwhile, and closes it', async () => {
    const { hold } = await fundedHold(h, DEPOSIT);
    const opened = await topUp(hold.id);
    const refund = await refundHold(h, 'svc-commerce', hold.id, DEPOSIT);
    expect(refund.response.status, JSON.stringify(refund.error)).toBe(201);
    expect((await holdRow(hold.id)).status).toBe('refunding');

    await capture(opened.data!.intent.providerOrderRef, BALANCE);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'refunding', amountPaise: DEPOSIT });
    expect((await intentRow(opened.data!.intent.id)).status).toBe('expired');
    expect(await breakKinds()).toEqual(['LATE_PAYMENT']);
    const back = (await refundRows(hold.id)).find((r) => r.kind === 'excess_payment');
    expect(back).toMatchObject({ amountPaise: BALANCE, reason: 'late_payment' });
  });

  it('returns a second payment of a paid top-up, and one beside a top-up that landed first', async () => {
    const { hold } = await fundedHold(h, DEPOSIT);
    const first = await topUp(hold.id);
    // The service opens no second top-up beside an open one (TOP_UP_OPEN); the hold's amount at
    // opening guards the capture all the same, so a second is planted beside the first.
    const secondRef = 'order_planted_top_up';
    await h.service.db.insert(paymentIntents).values({
      ...(await intentRow(first.data!.intent.id)),
      id: newId('pi'),
      providerOrderRef: secondRef,
      idempotencyKey: `planted:${randomUUID()}`,
    });
    await capture(secondRef, BALANCE);
    await capture(first.data!.intent.providerOrderRef, BALANCE);
    expect((await holdRow(hold.id)).amountPaise).toBe(DEPOSIT + BALANCE);
    expect((await intentRow(first.data!.intent.id)).status).toBe('expired');
    // And the paid one is paid again.
    await capture(secondRef, BALANCE);
    expect((await holdRow(hold.id)).amountPaise).toBe(DEPOSIT + BALANCE);
    expect(await breakKinds()).toEqual(['DUPLICATE_PAYMENT', 'DUPLICATE_PAYMENT']);
    expect((await refundRows(hold.id)).map((r) => [r.kind, r.amountPaise, r.reason])).toEqual([
      ['excess_payment', BALANCE, 'duplicate_payment'],
      ['excess_payment', BALANCE, 'duplicate_payment'],
    ]);
    expect(await eventsOf('payments.hold.topped_up.v1')).toHaveLength(1);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(DEPOSIT + BALANCE);
  });

  it('applies a capture of another amount as captured, with a break', async () => {
    const { hold } = await fundedHold(h, DEPOSIT);
    const opened = await topUp(hold.id);
    await capture(opened.data!.intent.providerOrderRef, BALANCE - 100n);
    expect((await holdRow(hold.id)).amountPaise).toBe(DEPOSIT + BALANCE - 100n);
    expect(await breakKinds()).toEqual(['AMOUNT_MISMATCH']);
    expect((await eventsOf('payments.hold.topped_up.v1'))[0]).toMatchObject({
      amountPaise: String(BALANCE - 100n),
      heldPaise: String(DEPOSIT + BALANCE - 100n),
    });
  });

  it('clears a scheduled release when the hold grows', async () => {
    const { hold } = await fundedHold(h, DEPOSIT);
    await h.service.db
      .update(holds)
      .set({ autoReleaseAt: new Date(h.clock.now().getTime() + 86_400_000) })
      .where(eq(holds.id, hold.id));
    const opened = await topUp(hold.id);
    await capture(opened.data!.intent.providerOrderRef, BALANCE);
    expect(await holdRow(hold.id)).toMatchObject({ autoReleaseAt: null, scheduledBreakdown: null });
  });
});

describe('refunds of a topped-up hold (partial-payments.md D9)', () => {
  it('sends a refund the balance payment can take to it, as one row', async () => {
    const { holdId, balanceRef } = await toppedUp();
    const res = await refundHold(h, 'svc-commerce', holdId, 200_000n);
    expect(res.data).toMatchObject({ status: 'instructed', amount: { amountPaise: '200000' } });
    const [row] = await refundRows(holdId);
    expect(row).toMatchObject({
      providerPaymentRef: balanceRef,
      amountPaise: 200_000n,
      requestId: null,
    });
    await processed(row!);
    expect(await eventsOf('payments.hold.refunded.v1')).toEqual([
      expect.objectContaining({ refundId: row!.id, amountPaise: '200000', holdStatus: 'held' }),
    ]);
  });

  it('sends one that fits only the deposit to the deposit', async () => {
    const { holdId, depositRef, balanceRef } = await toppedUp(800_000n, 200_000n);
    await refundHold(h, 'svc-commerce', holdId, 500_000n);
    const rows = await refundRows(holdId);
    expect(rows.map((r) => [r.providerPaymentRef, r.amountPaise, r.requestId])).toEqual([
      [depositRef, 500_000n, null],
    ]);
    // The balance payment still takes what it has room for.
    await refundHold(h, 'svc-commerce', holdId, 200_000n);
    expect((await refundRows(holdId)).at(-1)).toMatchObject({ providerPaymentRef: balanceRef });
    const view = await viewOf(holdId);
    expect(view.payments.map((p) => [p.kind, p.refunded.amountPaise])).toEqual([
      ['first', '500000'],
      ['top_up', '200000'],
    ]);
  });

  it('splits one larger than either payment, and tells its owner once, when both are back', async () => {
    const { holdId, depositRef, balanceRef } = await toppedUp();
    const key = randomUUID();
    const res = await refundHold(h, 'svc-commerce', holdId, 900_000n, key);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const rows = await refundRows(holdId);
    const first = rows.find((r) => r.id === r.requestId)!;
    const second = rows.find((r) => r.id !== r.requestId)!;
    expect(rows).toHaveLength(2);
    expect(first).toMatchObject({ providerPaymentRef: balanceRef, amountPaise: BALANCE });
    expect(second).toMatchObject({
      providerPaymentRef: depositRef,
      amountPaise: 200_000n,
      requestId: first.id,
      status: 'instructed',
    });
    // The caller is answered, and reads, one refund: the request.
    expect(res.data).toMatchObject({
      id: first.id,
      amount: { amountPaise: '900000' },
      status: 'instructed',
    });
    expect((await refundHold(h, 'svc-commerce', holdId, 900_000n, key)).data).toMatchObject({
      id: first.id,
      amount: { amountPaise: '900000' },
    });
    expect(await refundRows(holdId)).toHaveLength(2);
    expect(await holdRow(holdId)).toMatchObject({ status: 'held', refundedPaise: 900_000n });
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(900_000n);

    await processed(first);
    expect(await eventsOf('payments.hold.refunded.v1')).toEqual([]);
    const midway = await viewOf(holdId);
    expect(midway.refunds).toHaveLength(1);
    expect(midway.refunds[0]).toMatchObject({
      id: first.id,
      status: 'instructed',
      amount: { amountPaise: '900000' },
      completedAt: null,
    });

    await processed(second);
    expect(await eventsOf('payments.hold.refunded.v1')).toEqual([
      expect.objectContaining({
        holdId,
        refundId: first.id,
        amountPaise: '900000',
        holdStatus: 'held',
      }),
    ]);
    const read = await commerce().GET('/v1/refunds/{refundId}', {
      params: { path: { refundId: first.id } },
    });
    expect(read.data).toMatchObject({
      id: first.id,
      status: 'completed',
      amount: { amountPaise: '900000' },
    });
    expect(read.data?.completedAt).not.toBeNull();
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'funds_at_pa')).toBe(100_000n);
    expect(await eventsOf('payments.refund.failed.v1')).toEqual([]);
  });

  it('refunds a topped-up hold whole: both payments, then refunded', async () => {
    const { holdId } = await toppedUp();
    const res = await refundHold(h, 'svc-commerce', holdId, DEPOSIT + BALANCE);
    expect(res.data).toMatchObject({ amount: { amountPaise: String(DEPOSIT + BALANCE) } });
    expect((await holdRow(holdId)).status).toBe('refunding');
    for (const row of await refundRows(holdId)) await processed(row);
    expect((await holdRow(holdId)).status).toBe('refunded');
    expect(await eventsOf('payments.hold.refunded.v1')).toEqual([
      expect.objectContaining({
        amountPaise: String(DEPOSIT + BALANCE),
        holdStatus: 'refunded',
      }),
    ]);
    expect(await balance(h, 'funds_at_pa')).toBe(0n);
  });

  it('says nothing when one part fails and another does not: the part is held again, Finance gets a break', async () => {
    const { holdId } = await toppedUp();
    await refundHold(h, 'svc-commerce', holdId, 900_000n);
    const rows = await refundRows(holdId);
    const first = rows.find((r) => r.id === r.requestId)!;
    const second = rows.find((r) => r.id !== r.requestId)!;

    await failed(second);
    expect(await eventsOf('payments.refund.failed.v1')).toEqual([]);
    expect(await breakKinds()).toEqual(['REFUND_PART_FAILED']);
    expect(await holdRow(holdId)).toMatchObject({ status: 'held', refundedPaise: BALANCE });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(DEPOSIT);

    await processed(first);
    // Neither refunded nor failed: one part went back, one did not.
    expect(await eventsOf('payments.hold.refunded.v1')).toEqual([]);
    expect(await eventsOf('payments.refund.failed.v1')).toEqual([]);
    const view = await viewOf(holdId);
    expect(view.refunds).toHaveLength(1);
    expect(view.refunds[0]).toMatchObject({
      id: first.id,
      status: 'instructed',
      amount: { amountPaise: '900000' },
      failureCode: null,
      completedAt: null,
    });
    expect(view.payments.map((p) => [p.kind, p.refunded.amountPaise])).toEqual([
      ['first', '0'],
      ['top_up', String(BALANCE)],
    ]);
    // The failed part is the customer's, back in the hold: no release until Finance settles it.
    await expect(assertReleasable(h.service.db, await holdRow(holdId))).rejects.toMatchObject({
      code: 'REFUND_IN_PROGRESS',
    });
    await h.service.db
      .update(reconciliationBreaks)
      .set({ status: 'explained' })
      .where(eq(reconciliationBreaks.holdId, holdId));
    await expect(assertReleasable(h.service.db, await holdRow(holdId))).resolves.toBeUndefined();
  });

  it('says the request failed, once, when every part failed', async () => {
    const { holdId } = await toppedUp();
    await refundHold(h, 'svc-commerce', holdId, 900_000n);
    const rows = await refundRows(holdId);
    const first = rows.find((r) => r.id === r.requestId)!;
    const second = rows.find((r) => r.id !== r.requestId)!;
    await failed(first);
    expect(await eventsOf('payments.refund.failed.v1')).toEqual([]);
    expect(await openBreakKinds()).toEqual(['REFUND_PART_FAILED']);
    await failed(second);
    // Nothing went back at all: the first part's break has nothing left for Finance.
    expect(await openBreakKinds()).toEqual([]);
    expect(await eventsOf('payments.refund.failed.v1')).toEqual([
      expect.objectContaining({
        refundId: first.id,
        holdId,
        amountPaise: '900000',
        failureCode: 'account_closed',
      }),
    ]);
    expect(await holdRow(holdId)).toMatchObject({ status: 'held', refundedPaise: 0n });
    expect((await viewOf(holdId)).refunds[0]).toMatchObject({
      id: first.id,
      status: 'failed',
      failureCode: 'account_closed',
    });
    // Nothing went back, so the whole amount may be asked again.
    const again = await refundHold(h, 'svc-commerce', holdId, 900_000n);
    expect(again.response.status, JSON.stringify(again.error)).toBe(201);
  });

  it('sends {Brand}’s own refund to one payment with room, or the most one can take', async () => {
    const { holdId, balanceRef } = await toppedUp();
    const platform = (amount: bigint, upToPaid?: boolean) =>
      commerce().POST('/v1/holds/{holdId}/platform-refund', {
        params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
        body: {
          amountPaise: String(amount),
          reason: 'Sample fee: the product was ordered',
          ...(upToPaid ? { upToPaid } : {}),
        },
      });
    expect((await platform(900_000n)).error?.error.code).toBe('REFUND_EXCEEDS_PAID');
    const clipped = await platform(900_000n, true);
    expect(clipped.data).toMatchObject({ kind: 'platform', amount: { amountPaise: '700000' } });
    const row = (await refundRows(holdId)).find((r) => r.kind === 'platform')!;
    expect(row.providerPaymentRef).toBe(balanceRef);
    expect(row.requestId).toBeNull();
  });

  it('leaves a hold never topped up as it was: one payment, one row', async () => {
    const { hold, providerPaymentRef } = await fundedHold(h, DEPOSIT);
    await refundHold(h, 'svc-commerce', hold.id, 100_000n);
    const [row] = await refundRows(hold.id);
    expect(row).toMatchObject({ providerPaymentRef, requestId: null, amountPaise: 100_000n });
    const view = await viewOf(hold.id);
    expect(
      view.payments.map((p) => [p.kind, p.amount.amountPaise, p.refunded.amountPaise]),
    ).toEqual([['first', String(DEPOSIT), '100000']]);
  });
});

describe('releasing a topped-up hold', () => {
  const SELLER = 'org_01M4T0000000000000000SEB01';

  it('pays the payee the whole, from the platform’s balance', async () => {
    const onboarded = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
      body: {
        ...kyc(SELLER, 'registered'),
        partyKind: 'seller',
        gstin: '29ABCDE1234F1Z5',
        pan: 'ABCDE1234F',
      },
    });
    expect(onboarded.response.status, JSON.stringify(onboarded.error)).toBe(201);
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: h.provider.accounts.get(SELLER)!.providerAccountRef,
      status: 'activated',
    });
    // ₹11,800 of goods with the freight: ₹2,135.12 as the deposit, ₹10,000 as the balance.
    const { holdId } = await toppedUp(213_512n, 1_000_000n);
    const released = await releaseHold(h, 'svc-projects', holdId, {
      payeeRef: SELLER,
      payeeKind: 'seller',
      gstClassification: 'registered',
      supplyPaise: '1180000',
      supplyTaxablePaise: '1000000',
      platformFeePaise: '28400',
      platformFeeGstPaise: '5112',
      platformFeeSacCode: '996812',
      platformFeeDescription: 'Freight: delivery of the goods to the site',
      commissionPaise: '50000',
      commissionGstPaise: '9000',
      tdsPaise: '1000',
      tcsCgstPaise: '2500',
      tcsSgstPaise: '2500',
      customerStateCode: '29',
      payeeStateCode: '29',
    } as never);
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, holdId));
    // More than the deposit's payment alone could carry.
    expect(payout?.amountPaise).toBe(1_180_000n - 1_000n - 5_000n - 59_000n);
    const transfer = [...h.provider.transfers.values()].find((t) => t.payoutId === payout!.id);
    expect(transfer).toMatchObject({ amountPaise: payout!.amountPaise, fromBalance: true });
    await h.webhook({
      type: 'transfer.settled',
      payoutId: payout!.id,
      providerTransferRef: payout!.providerTransferRef!,
    });
    expect((await holdRow(holdId)).status).toBe('released');
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
  });
});
