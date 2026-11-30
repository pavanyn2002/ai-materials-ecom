// {Brand}-funded promotions in the ledger (docs/design/promotions.md §5, R2-03): a share carries
// {Brand}'s contribution; the capture funds each hold at its full price (P2) and books the
// contribution as promotion expense; refunds return what the customer paid to source and the
// contribution to {Brand}, never more of either (P5); a failed refund puts both back; a promoted
// hold's payout is a transfer from {Brand}'s balance; the books balance throughout.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { holds, outboxEvents, payouts, refunds } from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { balance, kyc, releaseHold } from './fixtures';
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
/** Seller A's goods ₹14,160 and freight ₹335.12; seller B's goods ₹11,800 and freight ₹335.12. */
const SHARE_A = 1_449_512n;
const SHARE_B = 1_213_512n;
/** {Brand} pays ₹1,000 of seller A's order and ₹500 of seller B's. */
const OFF_A = 100_000n;
const OFF_B = 50_000n;
const PAID = SHARE_A + SHARE_B - OFF_A - OFF_B;
const ORDER_A = 'mto_01M4T000000000000000000A01';
const ORDER_B = 'mto_01M4T000000000000000000B01';
const CHECKOUT = 'chk_01M4T000000000000000000C01';

const commerce = () => h.client('svc-commerce');
const intent = (
  shares: { ref: string; amount: bigint; off?: bigint }[],
  total: bigint,
  key = randomUUID(),
) =>
  commerce().POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': key } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'order',
      purposeRef: CHECKOUT,
      amountPaise: String(total),
      shares: shares.map((s) => ({
        purposeRef: s.ref,
        amountPaise: String(s.amount),
        ...(s.off !== undefined ? { contributionPaise: String(s.off) } : {}),
      })),
    },
  });
const promoted = () =>
  intent(
    [
      { ref: ORDER_A, amount: SHARE_A, off: OFF_A },
      { ref: ORDER_B, amount: SHARE_B, off: OFF_B },
    ],
    PAID,
  );

let payments = 0;
async function capture(providerOrderRef: string, amountPaise: bigint) {
  payments += 1;
  const providerPaymentRef = `pay_promo_${payments}`;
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

async function heldPromoted() {
  const { data, response, error } = await promoted();
  expect(response.status, JSON.stringify(error)).toBe(201);
  await capture(data!.intent.providerOrderRef, PAID);
  const of = (ref: string) => data!.holds.find((x) => x.purposeRef === ref)!.id;
  return { holdA: of(ORDER_A), holdB: of(ORDER_B), intent: data!.intent };
}

const refund = (holdId: string, amount: bigint, contribution?: bigint) =>
  commerce().POST('/v1/holds/{holdId}/refund', {
    params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
    body: {
      amountPaise: String(amount),
      reason: 'Returned goods',
      ...(contribution !== undefined ? { contributionPaise: String(contribution) } : {}),
    },
  });

describe("{Brand}'s contribution on an intent", () => {
  it('asks the aggregator for what the customer pays and holds each order at its full price', async () => {
    const { data } = await promoted();
    expect(data?.intent.amount.amountPaise).toBe(String(PAID));
    expect([...h.provider.orders.values()].map((o) => o.amountPaise)).toEqual([PAID]);
    expect(data?.holds.map((x) => [x.amount.amountPaise, x.contribution.amountPaise])).toEqual([
      [String(SHARE_A), String(OFF_A)],
      [String(SHARE_B), String(OFF_B)],
    ]);
  });

  it('books the contribution as promotion expense when the customer pays (P2)', async () => {
    const { holdA, holdB } = await heldPromoted();
    expect((await holdRow(holdA)).amountPaise).toBe(SHARE_A);
    expect((await holdRow(holdB)).amountPaise).toBe(SHARE_B);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(SHARE_A + SHARE_B);
    expect(await balance(h, 'promotion_expense')).toBe(OFF_A + OFF_B);
    expect(await balance(h, 'funds_at_pa')).toBe(PAID);
    // The customer's summary counts only their own money as held.
    const own = await h.client('customer').GET('/v1/customers/{customerRef}/summary', {
      params: { path: { customerRef: CUSTOMER } },
    });
    expect(own.data?.heldPaise).toBe(String(PAID));
  });

  it('funds a single promoted share at what was captured plus the contribution', async () => {
    const { data } = await intent([{ ref: ORDER_A, amount: SHARE_A, off: OFF_A }], SHARE_A - OFF_A);
    await capture(data!.intent.providerOrderRef, SHARE_A - OFF_A);
    expect((await holdRow(data!.holds[0]!.id)).amountPaise).toBe(SHARE_A);
  });

  it('refuses a contribution as large as its share, and shares that do not add up', async () => {
    const whole = await intent([{ ref: ORDER_A, amount: SHARE_A, off: SHARE_A }], 0n + 1n);
    expect(whole.error?.error.code).toBe('SHARES_INVALID');
    const off = await intent([{ ref: ORDER_A, amount: SHARE_A, off: OFF_A }], SHARE_A);
    expect(off.error?.error.code).toBe('SHARES_MISMATCH');
  });

  it('replays a promoted intent on its key, and treats other contributions as another request', async () => {
    const key = randomUUID();
    const shares = [{ ref: ORDER_A, amount: SHARE_A, off: OFF_A }];
    const first = await intent(shares, SHARE_A - OFF_A, key);
    expect((await intent(shares, SHARE_A - OFF_A, key)).data?.intent.id).toBe(
      first.data?.intent.id,
    );
    const other = await intent([{ ref: ORDER_A, amount: SHARE_A, off: 1n }], SHARE_A - 1n, key);
    expect(other.error?.error.code).toBe('IDEMPOTENCY_MISMATCH');
  });
});

describe('refunds of a promoted hold (P5)', () => {
  it('returns what the customer paid to source and the contribution to {Brand}', async () => {
    const { holdA } = await heldPromoted();
    const done = await refund(holdA, 400_000n, 30_000n);
    expect(done.response.status, JSON.stringify(done.error)).toBe(201);
    expect(done.data).toMatchObject({
      amount: { amountPaise: '400000' },
      contribution: { amountPaise: '30000' },
    });
    const hold = await holdRow(holdA);
    expect([hold.refundedPaise, hold.contributionReturnedPaise]).toEqual([430_000n, 30_000n]);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(400_000n);
    expect(await balance(h, 'promotion_expense')).toBe(OFF_A + OFF_B - 30_000n);
    // Only the customer's part goes to the aggregator.
    const [row] = await h.service.db.select().from(refunds).where(eq(refunds.holdId, holdA));
    expect([row?.amountPaise, row?.contributionPaise, row?.status]).toEqual([
      400_000n,
      30_000n,
      'instructed',
    ]);
  });

  it('tells core-api how much of the contribution came back once the customer is paid', async () => {
    const { holdA } = await heldPromoted();
    await refund(holdA, 400_000n, 30_000n);
    const [row] = await h.service.db.select().from(refunds).where(eq(refunds.holdId, holdA));
    await h.webhook({
      type: 'refund.processed',
      refundId: row!.id,
      providerRefundRef: row!.providerRefundRef!,
    });
    const [event] = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'payments.hold.refunded.v1'));
    expect((event?.envelope as { data: unknown }).data).toMatchObject({
      holdId: holdA,
      amountPaise: '400000',
      contributionPaise: '30000',
    });
  });

  it('never returns more of the contribution than is left, nor more to source than was paid', async () => {
    const { holdA } = await heldPromoted();
    expect((await refund(holdA, 1_000n, OFF_A + 1n)).error?.error.code).toBe(
      'CONTRIBUTION_EXCEEDS_HOLD',
    );
    // The customer paid ₹13,495.12 into A; the rest of A is {Brand}'s ₹1,000.
    expect((await refund(holdA, SHARE_A - OFF_A + 1n)).error?.error.code).toBe(
      'REFUND_EXCEEDS_PAID',
    );
    const all = await refund(holdA, SHARE_A - OFF_A, OFF_A);
    expect(all.response.status, JSON.stringify(all.error)).toBe(201);
    expect((await holdRow(holdA)).status).toBe('refunding');
  });

  it('puts both parts back when the aggregator fails the refund', async () => {
    const { holdA } = await heldPromoted();
    await refund(holdA, 400_000n, 30_000n);
    const [row] = await h.service.db.select().from(refunds).where(eq(refunds.holdId, holdA));
    await h.webhook({
      type: 'refund.failed',
      providerRefundRef: row!.providerRefundRef!,
      refundId: row!.id,
      failureCode: 'BANK_REJECTED',
    });
    const hold = await holdRow(holdA);
    expect([hold.refundedPaise, hold.contributionReturnedPaise]).toEqual([0n, 0n]);
    expect(await balance(h, 'promotion_expense')).toBe(OFF_A + OFF_B);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(SHARE_A + SHARE_B);
  });
});

describe("a promoted hold's payout", () => {
  it("is a transfer from {Brand}'s balance; the release is exactly as without the promotion (P3)", async () => {
    const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
      body: {
        ...kyc(SELLER_A, 'registered'),
        partyKind: 'seller',
        gstin: '29AAECK1234M1Z2',
        pan: 'AAECK1234M',
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: h.provider.accounts.get(SELLER_A)!.providerAccountRef,
      status: 'activated',
    });
    const { holdA } = await heldPromoted();
    const released = await releaseHold(h, 'svc-projects', holdA, {
      payeeRef: SELLER_A,
      payeeKind: 'seller',
      gstClassification: 'registered',
      supplyPaise: '1416000',
      supplyTaxablePaise: '1200000',
      platformFeePaise: '28400',
      platformFeeGstPaise: '5112',
      platformFeeSacCode: '996812',
      platformFeeDescription: 'Freight: delivery of the goods to the site',
      commissionPaise: '60000',
      commissionGstPaise: '10800',
      tdsPaise: '1200',
      tcsCgstPaise: '3000',
      tcsSgstPaise: '3000',
      customerStateCode: '29',
      payeeStateCode: '29',
    } as never);
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, holdA));
    expect(payout?.amountPaise).toBe(1_416_000n - 1_200n - 6_000n - 70_800n);
    const transfer = h.provider.transfers.get(payout!.providerTransferRef!);
    expect(transfer).toMatchObject({ fromBalance: true, amountPaise: payout!.amountPaise });
  });
});
