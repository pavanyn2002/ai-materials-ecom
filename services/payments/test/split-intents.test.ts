// One checkout, several sellers (docs/design/marketplace-orders.md §6; plan T4): one intent with a
// held share per seller order, refunds under the caller's own dispute (a marketplace return), the
// freight invoiced as the platform's fee with its own SAC, and a two-seller flow that reconciles
// with no breaks.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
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
import type { SettlementLine } from '../src/providers/types';
import { activePayee, balance, eventTypes, kyc, releaseHold, VENDOR } from './fixtures';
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

const SELLER_A = 'org_01M4T0000000000000000SEA01';
const SELLER_B = 'org_01M4T0000000000000000SEB01';
/** Seller A's goods ₹14,160 and freight ₹335.12; seller B's goods ₹11,800 and freight ₹335.12. */
const SHARE_A = 1_449_512n;
const SHARE_B = 1_213_512n;
const ORDER_A = 'mto_01M4T000000000000000000A01';
const ORDER_B = 'mto_01M4T000000000000000000B01';
const CHECKOUT = 'chk_01M4T000000000000000000C01';

const commerce = () => h.client('svc-commerce');
const split = (key = randomUUID(), shares = [SHARE_A, SHARE_B], total = SHARE_A + SHARE_B) =>
  commerce().POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': key } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'order',
      purposeRef: CHECKOUT,
      amountPaise: String(total),
      shares: shares.map((amount, i) => ({
        purposeRef: [ORDER_A, ORDER_B, 'mto_01M4T000000000000000000X01'][i]!,
        amountPaise: String(amount),
      })),
    },
  });

let payments = 0;
async function capture(providerOrderRef: string, amountPaise: bigint) {
  payments += 1;
  const providerPaymentRef = `pay_split_${payments}`;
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

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;
const shareOf = (data: { holds: { id: string; purposeRef: string }[] }, orderId: string) =>
  data.holds.find((hold) => hold.purposeRef === orderId)!;

/** A registered seller's linked account, activated by the aggregator. */
async function activeSeller(partyRef: string, gstin: string) {
  const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
    body: { ...kyc(partyRef, 'registered'), partyKind: 'seller', gstin, pan: gstin.slice(2, 12) },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  const account = h.provider.accounts.get(partyRef)!;
  await h.webhook({
    type: 'submerchant.updated',
    providerAccountRef: account.providerAccountRef,
    status: 'activated',
  });
}

/** Seller B's release: ₹10,000 of tiles with 18% GST, 5% commission, and the freight. */
const RELEASE_B = {
  payeeRef: SELLER_B,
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
} as const;

describe('split intents (T4)', () => {
  it('opens one aggregator order with a hold per share; a retry replays it', async () => {
    const key = randomUUID();
    const first = await split(key);
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    expect(first.data?.holds.map((x) => [x.purposeRef, x.amount.amountPaise, x.status])).toEqual([
      [ORDER_A, String(SHARE_A), 'requested'],
      [ORDER_B, String(SHARE_B), 'requested'],
    ]);
    expect(first.data?.intent.amount.amountPaise).toBe(String(SHARE_A + SHARE_B));
    expect(first.data?.hold.id).toBe(first.data?.holds[0]?.id);
    expect(h.provider.orders.size).toBe(1);

    const again = await split(key);
    expect(again.data?.intent.id).toBe(first.data?.intent.id);
    expect(again.data?.holds.map((x) => x.id)).toEqual(first.data?.holds.map((x) => x.id));
    expect(await h.service.db.select().from(holds)).toHaveLength(2);
    // The same key with other shares is another request.
    const changed = await split(key, [SHARE_A + 1n, SHARE_B - 1n]);
    expect(changed.error?.error.code).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('refuses shares that do not add up to the intent, or name one order twice', async () => {
    const short = await split(randomUUID(), [SHARE_A, SHARE_B], SHARE_A + SHARE_B + 1n);
    expect(short.response.status).toBe(422);
    expect(short.error?.error.code).toBe('SHARES_MISMATCH');
    const twice = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'order',
        purposeRef: CHECKOUT,
        amountPaise: '2',
        shares: [
          { purposeRef: ORDER_A, amountPaise: '1' },
          { purposeRef: ORDER_A, amountPaise: '1' },
        ],
      },
    });
    expect(twice.error?.error.code).toBe('SHARES_INVALID');
    expect(await h.service.db.select().from(holds)).toHaveLength(0);
  });

  it('funds every share from one capture, each with its own held event', async () => {
    const { data } = await split();
    await capture(data!.intent.providerOrderRef, SHARE_A + SHARE_B);
    const a = await holdRow(shareOf(data!, ORDER_A).id);
    const b = await holdRow(shareOf(data!, ORDER_B).id);
    expect([a.status, a.amountPaise, b.status, b.amountPaise]).toEqual([
      'held',
      SHARE_A,
      'held',
      SHARE_B,
    ]);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(SHARE_A + SHARE_B);
    const types = await eventTypes(h);
    expect(types.filter((t) => t === 'payments.hold.held.v1')).toHaveLength(2);
    expect(types.filter((t) => t === 'payments.payment.captured.v1')).toHaveLength(1);
  });

  it('gives a share its own purpose, on its hold and its held event (installation.md §6)', async () => {
    const JOB = 'qjb_01M4T000000000000000000J01';
    const key = randomUUID();
    const withJob = () =>
      commerce().POST('/v1/payment-intents', {
        params: { header: { 'idempotency-key': key } },
        body: {
          customerRef: CUSTOMER,
          purpose: 'order',
          purposeRef: CHECKOUT,
          amountPaise: String(SHARE_A + SHARE_B),
          shares: [
            { purposeRef: ORDER_A, amountPaise: String(SHARE_A) },
            { purposeRef: JOB, amountPaise: String(SHARE_B), purpose: 'quick_job' },
          ],
        },
      });
    const { data, error } = await withJob();
    expect(error).toBeUndefined();
    expect(data!.holds.map((x) => [x.purposeRef, x.purpose])).toEqual([
      [ORDER_A, 'order'],
      [JOB, 'quick_job'],
    ]);
    expect((await withJob()).data?.intent.id).toBe(data!.intent.id);

    await capture(data!.intent.providerOrderRef, SHARE_A + SHARE_B);
    const held = await h.service.db
      .select({ envelope: outboxEvents.envelope })
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'payments.hold.held.v1'));
    expect(held.map((e) => (e.envelope as { data: Record<string, string> }).data)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ purpose: 'order', purposeRef: ORDER_A }),
        expect.objectContaining({ purpose: 'quick_job', purposeRef: JOB }),
      ]),
    );
  });

  it('voids every share when the window lapses, one expiry event each', async () => {
    const { data } = await split();
    h.clock.advance(31 * 60_000);
    expect(await h.services.intents.expireDue()).toBe(1);
    for (const share of data!.holds) expect((await holdRow(share.id)).status).toBe('void');
    expect((await eventTypes(h)).filter((t) => t === 'payments.intent.expired.v1')).toHaveLength(2);
  });

  it('opens a mismatch break on every share when the aggregator captured another amount', async () => {
    const { data } = await split();
    await capture(data!.intent.providerOrderRef, SHARE_A + SHARE_B - 100n);
    const found = await h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.kind, 'AMOUNT_MISMATCH'));
    expect(found.map((b) => [b.holdId, b.amountPaise]).sort()).toEqual(
      data!.holds.map((x) => [x.id, 100n]).sort(),
    );
    // Each share keeps what it was for; nothing is released until Finance explains it.
    expect((await holdRow(shareOf(data!, ORDER_A).id)).amountPaise).toBe(SHARE_A);
  });
});

describe('a refund under the caller’s own dispute (marketplace returns)', () => {
  async function heldShare() {
    const { data } = await split();
    await capture(data!.intent.providerOrderRef, SHARE_A + SHARE_B);
    return shareOf(data!, ORDER_A).id;
  }
  const refund = (holdId: string, disputeRef?: string, token = 'svc-commerce') =>
    h.client(token).POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
      body: {
        amountPaise: '472000',
        reason: 'Returned goods',
        ...(disputeRef ? { disputeRef } : {}),
      },
    });
  const dispute = (holdId: string, token = 'svc-commerce') =>
    h.client(token).POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId } },
      body: { disputeRef: ORDER_A },
    });

  it('clears its dispute and refunds in one transaction', async () => {
    const holdId = await heldShare();
    await dispute(holdId);
    // Without naming the dispute, a disputed hold is Finance's to refund.
    expect((await refund(holdId)).error?.error.code).toBe('HOLD_DISPUTED');
    const done = await refund(holdId, ORDER_A);
    expect(done.response.status, JSON.stringify(done.error)).toBe(201);
    expect(done.data).toMatchObject({ status: 'instructed', amount: { amountPaise: '472000' } });
    const hold = await holdRow(holdId);
    expect([hold.disputed, hold.refundedPaise]).toEqual([false, 472_000n]);
  });

  it('still refuses while another party holds the hold disputed', async () => {
    const holdId = await heldShare();
    await dispute(holdId);
    await dispute(holdId, 'support');
    const refused = await refund(holdId, ORDER_A);
    expect(refused.error?.error.code).toBe('HOLD_DISPUTED');
    // Nothing changed: the caller's own dispute is still open too.
    const hold = await holdRow(holdId);
    expect([hold.disputed, hold.refundedPaise]).toEqual([true, 0n]);
    const open = await h.client('finance-1').GET('/v1/holds/{holdId}', {
      params: { path: { holdId } },
    });
    expect(open.data?.disputes.map((d) => d.openedBy).sort()).toEqual(
      ['svc_commerce', 'usr_01M4T000000000000000SUPPRT'].sort(),
    );
  });
});

describe('two sellers through to the books (the plan’s verify)', () => {
  it('refunds one seller’s return, releases the other with its freight, and reconciles', async () => {
    await activeSeller(SELLER_A, '29AAECK1234M1Z2');
    await activeSeller(SELLER_B, '29AABCS1234Q1Z5');
    const { data } = await split();
    const paymentRef = await capture(data!.intent.providerOrderRef, SHARE_A + SHARE_B);
    const holdA = shareOf(data!, ORDER_A).id;
    const holdB = shareOf(data!, ORDER_B).id;

    // Seller A's return: disputed while it travels back, then refunded to source.
    await commerce().POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: holdA } },
      body: { disputeRef: ORDER_A },
    });
    const returned = await commerce().POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: holdA }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '472000', reason: 'Returned goods', disputeRef: ORDER_A },
    });
    expect(returned.response.status, JSON.stringify(returned.error)).toBe(201);
    const [refundRow] = await h.service.db.select().from(refunds).where(eq(refunds.holdId, holdA));
    await h.webhook({
      type: 'refund.processed',
      providerRefundRef: refundRow!.providerRefundRef!,
      refundId: refundRow!.id,
    });

    // Seller B, after its window: its goods to it, its freight to the platform.
    const before = await commerce().GET('/v1/holds/{holdId}/release', {
      params: { path: { holdId: holdB } },
    });
    expect(before.error?.error.code).toBe('RELEASE_NOT_FOUND');
    const released = await releaseHold(h, 'svc-projects', holdB, RELEASE_B as never);
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, holdB));
    // ₹11,800 less TDS ₹10, TCS ₹50 and commission ₹590 with GST.
    expect(payout?.amountPaise).toBe(1_180_000n - 1_000n - 5_000n - 59_000n);
    await h.webhook({
      type: 'transfer.settled',
      payoutId: payout!.id,
      providerTransferRef: payout!.providerTransferRef!,
    });
    // What the seller was paid, read back once the hold is empty (seller-hub.md §4).
    const stored = await commerce().GET('/v1/holds/{holdId}/release', {
      params: { path: { holdId: holdB } },
    });
    expect(stored.data, JSON.stringify(stored.error)).toMatchObject({
      breakdown: { ...RELEASE_B },
      payouts: [{ id: payout!.id, amount: { amountPaise: String(payout!.amountPaise) } }],
    });
    const month = new Date(h.clock.now().getTime() + 330 * 60_000).toISOString().slice(0, 7);
    const statement = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/statement', {
      params: { path: { partyRef: SELLER_B }, query: { month } },
    });
    expect(statement.data?.releases[0], JSON.stringify(statement.error)).toMatchObject({
      gross: { amountPaise: '1180000' },
      supplyTaxable: { amountPaise: '1000000' },
      tcsCgst: { amountPaise: '2500' },
      tcsSgst: { amountPaise: '2500' },
      tcsIgst: { amountPaise: '0' },
      platformFee: { amountPaise: '28400' },
      platformFeeGst: { amountPaise: '5112' },
      platformFeeDescription: 'Freight: delivery of the goods to the site',
      tdsExemptReason: null,
      net: { amountPaise: String(payout!.amountPaise) },
    });
    expect(statement.data?.totals.platformFee).toEqual({ amountPaise: '33512', currency: 'INR' });
    const invoices = await h.client('finance-1').GET('/v1/invoices', {
      params: { query: { holdId: holdB } },
    });
    expect(invoices.data?.invoices.find((i) => i.kind === 'platform_fee')).toMatchObject({
      sacCode: '996812',
      description: 'Freight: delivery of the goods to the site',
      taxable: { amountPaise: '28400' },
    });

    // The aggregator reports the day: the payment, the refund and the transfer.
    const day = '2026-10-13';
    const at = h.clock.now();
    const line = (type: SettlementLine['type'], providerRef: string, amountPaise: bigint) => ({
      type,
      providerRef,
      amountPaise,
      feePaise: 0n,
      taxPaise: 0n,
      occurredAt: at,
    });
    h.provider.reports.set(day, [
      line('payment', paymentRef, SHARE_A + SHARE_B),
      line('refund', refundRow!.providerRefundRef!, 472_000n),
      line('transfer', payout!.providerTransferRef!, payout!.amountPaise),
    ]);
    // What is left at the aggregator: the payment less the refund and the transfer.
    h.provider.escrowBalancePaise = SHARE_A + SHARE_B - 472_000n - payout!.amountPaise;
    h.clock.set(new Date('2026-10-14T02:00:00.000Z'));
    const finance = h.client('finance-1');
    const report = await finance.POST('/v1/settlement-reports/import', {
      body: { reportDate: day },
    });
    expect(report.data, JSON.stringify(report.error)).toMatchObject({ lineCount: 3 });
    const run = await finance.POST('/v1/reconciliation/run', { body: { runDate: day } });
    expect(run.data, JSON.stringify(run.error)).toMatchObject({
      breaksFound: 0,
      trialBalancePaise: '0',
    });
    expect(await h.service.db.select().from(reconciliationBreaks)).toEqual([]);
    expect(await balance(h, 'funds_at_pa')).toBe(h.provider.escrowBalancePaise);
    expect(await balance(h, 'platform_fee_revenue')).toBe(28_400n);
    // Seller A's share still holds the rest of its goods and its freight for its own release.
    const a = await holdRow(holdA);
    expect([a.status, a.amountPaise - a.refundedPaise]).toEqual(['held', SHARE_A - 472_000n]);
    const [intent] = await h.service.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, data!.intent.id));
    expect(intent?.capturedPaise).toBe(SHARE_A + SHARE_B);
  });
});

describe('an AMC plan through to the books (amc-plans.md A2, A4)', () => {
  /** ₹2,999.99 a year over four visits at 18%: three shares of ₹884.99 and one of ₹885.02. */
  const VISITS = [88_499n, 88_499n, 88_499n, 88_502n];
  const PLAN = 'amc_01M4T000000000000000000P01';
  const job = (n: number) => `qjb_01M4T000000000000000000V0${n}`;
  /** A visit's release: its share to the vendor, less TDS, TCS and the commission with GST. */
  const visitRelease = (taxable: bigint, share: bigint) =>
    ({
      payeeRef: VENDOR,
      payeeKind: 'vendor',
      gstClassification: 'registered',
      supplyPaise: String(share),
      supplyTaxablePaise: String(taxable),
      tdsPaise: '75',
      tcsIgstPaise: '375',
      commissionPaise: '7500',
      commissionGstPaise: '1350',
    }) as const;

  it('releases two visits, refunds the other two to source, and reconciles the day', async () => {
    await activePayee(h);
    const paid = VISITS.reduce((sum, v) => sum + v, 0n);
    const opened = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'quick_job',
        purposeRef: PLAN,
        amountPaise: String(paid),
        shares: VISITS.map((amount, i) => ({
          purposeRef: job(i + 1),
          amountPaise: String(amount),
        })),
      },
    });
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(201);
    const data = opened.data!;
    expect(data.holds.map((hold) => [hold.purposeRef, hold.purpose])).toEqual(
      VISITS.map((_, i) => [job(i + 1), 'quick_job']),
    );
    const paymentRef = await capture(data.intent.providerOrderRef, paid);
    const holdOf = (n: number) => shareOf(data, job(n)).id;

    // Visits 1 and 2 done: each releases its whole share.
    const transfers: { ref: string; amount: bigint }[] = [];
    for (const n of [1, 2]) {
      const released = await releaseHold(
        h,
        'svc-projects',
        holdOf(n),
        visitRelease(74_999n, VISITS[n - 1]!) as never,
      );
      expect(released.response.status, JSON.stringify(released.error)).toBe(200);
      const [payout] = await h.service.db
        .select()
        .from(payouts)
        .where(eq(payouts.holdId, holdOf(n)));
      expect(payout?.amountPaise).toBe(VISITS[n - 1]! - 75n - 375n - 7_500n - 1_350n);
      await h.webhook({
        type: 'transfer.settled',
        payoutId: payout!.id,
        providerTransferRef: payout!.providerTransferRef!,
      });
      transfers.push({ ref: payout!.providerTransferRef!, amount: payout!.amountPaise });
    }
    // Cancelled: visits 3 and 4 go back to source, each its whole share, by a key per job.
    const refundRefs: { ref: string; amount: bigint }[] = [];
    for (const n of [3, 4]) {
      const asked = await commerce().POST('/v1/holds/{holdId}/refund', {
        params: { path: { holdId: holdOf(n) }, header: { 'idempotency-key': randomUUID() } },
        body: { amountPaise: String(VISITS[n - 1]), reason: 'Quick job cancelled' },
      });
      expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
      const [row] = await h.service.db
        .select()
        .from(refunds)
        .where(eq(refunds.holdId, holdOf(n)));
      await h.webhook({
        type: 'refund.processed',
        providerRefundRef: row!.providerRefundRef!,
        refundId: row!.id,
      });
      refundRefs.push({ ref: row!.providerRefundRef!, amount: VISITS[n - 1]! });
    }

    // A4 at Payments: released + refunded = paid, over the plan's holds.
    const rows = await Promise.all([1, 2, 3, 4].map((n) => holdRow(holdOf(n))));
    const released = rows
      .filter((r) => r.status === 'released' || r.status === 'releasing')
      .reduce((sum, r) => sum + r.amountPaise - r.refundedPaise, 0n);
    const refunded = rows.reduce((sum, r) => sum + r.refundedPaise, 0n);
    expect(released).toBe(VISITS[0]! + VISITS[1]!);
    expect(released + refunded).toBe(paid);

    // The AMC day at the aggregator: the payment, two refunds, two transfers; no breaks.
    const day = '2026-10-13';
    const at = h.clock.now();
    const line = (type: SettlementLine['type'], providerRef: string, amountPaise: bigint) => ({
      type,
      providerRef,
      amountPaise,
      feePaise: 0n,
      taxPaise: 0n,
      occurredAt: at,
    });
    h.provider.reports.set(day, [
      line('payment', paymentRef, paid),
      ...refundRefs.map((r) => line('refund', r.ref, r.amount)),
      ...transfers.map((t) => line('transfer', t.ref, t.amount)),
    ]);
    h.provider.escrowBalancePaise =
      paid -
      refundRefs.reduce((sum, r) => sum + r.amount, 0n) -
      transfers.reduce((sum, t) => sum + t.amount, 0n);
    h.clock.set(new Date('2026-10-14T02:00:00.000Z'));
    const finance = h.client('finance-1');
    const report = await finance.POST('/v1/settlement-reports/import', {
      body: { reportDate: day },
    });
    expect(report.data, JSON.stringify(report.error)).toMatchObject({ lineCount: 5 });
    const run = await finance.POST('/v1/reconciliation/run', { body: { runDate: day } });
    expect(run.data, JSON.stringify(run.error)).toMatchObject({
      breaksFound: 0,
      trialBalancePaise: '0',
    });
    expect(await h.service.db.select().from(reconciliationBreaks)).toEqual([]);
    expect(await balance(h, 'funds_at_pa')).toBe(h.provider.escrowBalancePaise);
  });
});
