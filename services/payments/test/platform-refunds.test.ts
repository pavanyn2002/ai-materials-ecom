// Refunds {Brand} funds (docs/design/samples.md S6, R2-10): a sample's fee goes back to the source
// of the hold's payment from {Brand}'s own money, so the hold (and the seller's money in it) is
// untouched; what the customer gets back from the hold and from {Brand} never exceeds what they
// paid; a failed refund gives {Brand} its money back; the books balance throughout.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { holds, outboxEvents, refunds } from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { balance } from './fixtures';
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

/** A sample box of ₹354 (₹300 and 18% GST), delivered free. */
const SAMPLE = 35_400n;
const GOODS = 1_180_000n;
const ORDER_SAMPLE = 'mto_01M4T000000000000000000S01';
const ORDER_GOODS = 'mto_01M4T000000000000000000G01';
const CHECKOUT = 'chk_01M4T000000000000000000C01';

const commerce = () => h.client('svc-commerce');

let payments = 0;
async function held() {
  const { data, response, error } = await commerce().POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'order',
      purposeRef: CHECKOUT,
      amountPaise: String(SAMPLE + GOODS),
      shares: [
        { purposeRef: ORDER_SAMPLE, amountPaise: String(SAMPLE) },
        { purposeRef: ORDER_GOODS, amountPaise: String(GOODS) },
      ],
    },
  });
  expect(response.status, JSON.stringify(error)).toBe(201);
  payments += 1;
  const sent = await h.webhook({
    type: 'payment.captured',
    providerOrderRef: data!.intent.providerOrderRef,
    providerPaymentRef: `pay_sample_${payments}`,
    amountPaise: String(SAMPLE + GOODS),
    method: 'upi',
  });
  expect(sent.outcome).toBe('processed');
  const of = (ref: string) => data!.holds.find((x) => x.purposeRef === ref)!.id;
  return { sample: of(ORDER_SAMPLE), goods: of(ORDER_GOODS), payment: `pay_sample_${payments}` };
}

const platformRefund = (holdId: string, amount: bigint, key = randomUUID()) =>
  commerce().POST('/v1/holds/{holdId}/platform-refund', {
    params: { path: { holdId }, header: { 'idempotency-key': key } },
    body: { amountPaise: String(amount), reason: 'Sample fee: the product was ordered' },
  });

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;
const eventsOf = async (type: string) =>
  h.service.db.select().from(outboxEvents).where(eq(outboxEvents.type, type));

describe('a refund {Brand} funds (samples.md S6)', () => {
  it("sends the fee to the payment's source from {Brand}'s money, leaving the hold as it was", async () => {
    const { sample, payment } = await held();
    const before = await holdRow(sample);
    const res = await platformRefund(sample, SAMPLE);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data).toMatchObject({ kind: 'platform', status: 'instructed', holdId: sample });
    // The aggregator refunds the same payment the customer made.
    const [row] = await h.service.db.select().from(refunds).where(eq(refunds.holdId, sample));
    expect(row?.providerPaymentRef).toBe(payment);
    const after = await holdRow(sample);
    expect([after.status, after.refundedPaise, after.amountPaise]).toEqual([
      before.status,
      before.refundedPaise,
      before.amountPaise,
    ]);
    // F6 from {Brand}: the customer's holds are untouched.
    expect(await balance(h, 'promotion_expense')).toBe(SAMPLE);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(SAMPLE);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(SAMPLE + GOODS);

    await h.webhook({
      type: 'refund.processed',
      refundId: row!.id,
      providerRefundRef: row!.providerRefundRef!,
    });
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'funds_at_pa')).toBe(GOODS);
    const [event] = await eventsOf('payments.hold.platform_refunded.v1');
    expect((event?.envelope as { data: unknown }).data).toMatchObject({
      holdId: sample,
      refundId: row!.id,
      purposeRef: ORDER_SAMPLE,
      amountPaise: String(SAMPLE),
    });
    // The hold's own refund event would tell its owner the hold was refunded: never sent.
    expect(await eventsOf('payments.hold.refunded.v1')).toEqual([]);
    expect((await holdRow(sample)).status).toBe('held');
  });

  it('replays by key and never refunds more than the customer paid, with the hold’s own refunds', async () => {
    const { sample } = await held();
    const key = randomUUID();
    const first = await platformRefund(sample, 20_000n, key);
    const again = await platformRefund(sample, 20_000n, key);
    expect(again.data?.id).toBe(first.data?.id);
    expect((await platformRefund(sample, SAMPLE - 20_000n + 1n)).error?.error.code).toBe(
      'REFUND_EXCEEDS_PAID',
    );
    // The hold's own refund counts what {Brand} already gave back.
    const own = await commerce().POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: sample }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: String(SAMPLE - 20_000n + 1n), reason: 'Cancelled' },
    });
    expect(own.error?.error.code).toBe('REFUND_EXCEEDS_PAID');
    const rest = await platformRefund(sample, SAMPLE - 20_000n);
    expect(rest.response.status, JSON.stringify(rest.error)).toBe(201);
  });

  it('gives {Brand} its money back when the aggregator fails the refund', async () => {
    const { sample } = await held();
    await platformRefund(sample, SAMPLE);
    const [row] = await h.service.db.select().from(refunds).where(eq(refunds.holdId, sample));
    await h.webhook({
      type: 'refund.failed',
      providerRefundRef: row!.providerRefundRef!,
      refundId: row!.id,
      failureCode: 'BANK_REJECTED',
    });
    expect(await balance(h, 'promotion_expense')).toBe(0n);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    expect((await holdRow(sample)).refundedPaise).toBe(0n);
    // A failed refund frees its amount for the next ask.
    const retry = await platformRefund(sample, SAMPLE);
    expect(retry.response.status, JSON.stringify(retry.error)).toBe(201);
  });

  it('with upToPaid, takes what is left after a claim, and refuses when nothing is', async () => {
    const { sample } = await held();
    // A damage claim refunded ₹254 of the ₹354 from the hold itself.
    const claim = await commerce().POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: sample }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: String(SAMPLE - 10_000n), reason: 'Damaged sample' },
    });
    expect(claim.response.status, JSON.stringify(claim.error)).toBe(201);
    // Without the flag the whole fee is refused, as before.
    expect((await platformRefund(sample, SAMPLE)).error?.error.code).toBe('REFUND_EXCEEDS_PAID');
    const upTo = (key = randomUUID()) =>
      commerce().POST('/v1/holds/{holdId}/platform-refund', {
        params: { path: { holdId: sample }, header: { 'idempotency-key': key } },
        body: { amountPaise: String(SAMPLE), reason: 'Sample fee', upToPaid: true },
      });
    const key = randomUUID();
    const rest = await upTo(key);
    expect(rest.response.status, JSON.stringify(rest.error)).toBe(201);
    expect(rest.data).toMatchObject({ status: 'instructed', amount: { amountPaise: '10000' } });
    // The same key replays the same refund and says what it became.
    expect((await upTo(key)).data).toMatchObject({ id: rest.data!.id, status: 'instructed' });
    // Nothing the customer paid is left.
    const none = await upTo();
    expect(none.response.status).toBe(422);
    expect(none.error?.error.code).toBe('REFUND_NOTHING_LEFT');
  });

  it('with upToPaid, refuses a hold refunded in full as nothing left', async () => {
    const { sample } = await held();
    const own = await commerce().POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: sample }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: String(SAMPLE), reason: 'Cancelled before dispatch' },
    });
    expect(own.response.status, JSON.stringify(own.error)).toBe(201);
    expect((await holdRow(sample)).status).toBe('refunding');
    const res = await commerce().POST('/v1/holds/{holdId}/platform-refund', {
      params: { path: { holdId: sample }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: String(SAMPLE), reason: 'Sample fee', upToPaid: true },
    });
    expect(res.error?.error.code).toBe('REFUND_NOTHING_LEFT');
  });

  it('lets the requesting service read a refund as it stands', async () => {
    const { sample } = await held();
    const res = await platformRefund(sample, SAMPLE);
    const id = res.data!.id;
    const read = () =>
      commerce().GET('/v1/refunds/{refundId}', { params: { path: { refundId: id } } });
    expect((await read()).data).toMatchObject({ id, kind: 'platform', status: 'instructed' });
    const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, id));
    await h.webhook({
      type: 'refund.processed',
      refundId: id,
      providerRefundRef: row!.providerRefundRef!,
    });
    expect((await read()).data).toMatchObject({ id, status: 'completed' });
    const missing = await commerce().GET('/v1/refunds/{refundId}', {
      params: { path: { refundId: 'rf_01M4T0000000000000000000ZZ' } },
    });
    expect(missing.response.status).toBe(404);
    // A customer cannot read it.
    const theirs = await h.client('customer').GET('/v1/refunds/{refundId}', {
      params: { path: { refundId: id } },
    });
    expect(theirs.response.status).toBe(403);
  });

  it('refuses a hold whose payment was never captured', async () => {
    const { data } = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'order',
        purposeRef: CHECKOUT,
        amountPaise: String(SAMPLE),
        shares: [{ purposeRef: ORDER_SAMPLE, amountPaise: String(SAMPLE) }],
      },
    });
    const res = await platformRefund(data!.holds[0]!.id, SAMPLE);
    expect(res.error?.error.code).toBe('HOLD_INVALID_TRANSITION');
  });
});
