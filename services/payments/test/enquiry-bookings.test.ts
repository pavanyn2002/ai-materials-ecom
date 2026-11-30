// Enquiry bookings at Payments (docs/design/adaptability.md §5.2, D-ADAPT-8; R3-22): a hold with the
// purpose `enquiry_booking` runs on the existing engines. An events line's booking is held, then
// released after the event with the usual breakdown; another is refunded by the line's
// cancellation rule (half, as core-api asks) and the rest released to the partner. The ledger
// reconciles: the trial balance is zero and nothing stays in the customer's holds.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { holds, refunds } from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { activePayee, balance, eventTypes, releaseHold, VENDOR, WORKED } from './fixtures';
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

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0];

let payments = 0;

/** core-api's booking hold for an enquiry booking (`ebk_…`), paid by the customer in full. */
async function bookingHold(amountPaise: bigint, purposeRef: string) {
  const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': randomUUID() } },
    // The purpose is new in this release: the generated client learns it when regenerated.
    body: {
      customerRef: CUSTOMER,
      purpose: 'enquiry_booking' as never,
      purposeRef,
      amountPaise: amountPaise.toString(),
    },
  });
  if (!res.data) throw new Error(`intent failed: ${JSON.stringify(res.error)}`);
  expect(res.data.hold).toMatchObject({ purpose: 'enquiry_booking', purposeRef });
  payments += 1;
  const sent = await h.webhook({
    type: 'payment.captured',
    providerOrderRef: res.data.intent.providerOrderRef,
    providerPaymentRef: `pay_enquiry_${payments}`,
    amountPaise: amountPaise.toString(),
    method: 'upi',
  });
  expect(sent.outcome).toBe('processed');
  return res.data.hold;
}

/** WORKED halved: a ₹59,000 supply, ₹50,000 taxable, a 10% commission. */
const HALF = {
  ...WORKED,
  supplyPaise: '5900000',
  supplyTaxablePaise: '5000000',
  tdsPaise: '5000',
  tcsIgstPaise: '25000',
  commissionPaise: '500000',
  commissionGstPaise: '90000',
} as const;

describe('enquiry booking holds (D-ADAPT-8)', () => {
  it('holds an events booking and releases it after the event, as for a service', async () => {
    await activePayee(h);
    const hold = await bookingHold(11_800_000n, 'ebk_01M4T0000000000000000BKG1');
    expect(await holdRow(hold.id)).toMatchObject({ purpose: 'enquiry_booking', status: 'held' });
    expect(await eventTypes(h)).toContain('payments.hold.held.v1');
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(11_800_000n);

    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(res.data?.hold).toMatchObject({ status: 'releasing', purpose: 'enquiry_booking' });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'vendor_payable', VENDOR)).toBe(10_560_000n);
    expect(await balance(h, 'commission_revenue', VENDOR)).toBe(1_000_000n);
  });

  it('refunds by the cancellation rule and releases the rest, reconciling', async () => {
    await activePayee(h);
    const hold = await bookingHold(11_800_000n, 'ebk_01M4T0000000000000000BKG2');
    // Cancelled inside the line's window: half back to the customer (core-api's rule).
    const part = await h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '5900000', reason: 'Booking cancelled under its cancellation rule.' },
    });
    expect(part.data).toMatchObject({ status: 'instructed', kind: 'hold' });
    const [refund] = await h.service.db.select().from(refunds).where(eq(refunds.id, part.data!.id));
    await h.webhook({
      type: 'refund.processed',
      refundId: refund!.id,
      providerRefundRef: refund!.providerRefundRef as string,
    });
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', refundedPaise: 5_900_000n });
    expect(await eventTypes(h)).toContain('payments.hold.refunded.v1');

    const res = await releaseHold(h, 'svc-projects', hold.id, HALF);
    expect(res.data?.hold.status).toBe('releasing');
    // Every paisa is accounted for: refunded, or released to the partner and its deductions.
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'vendor_payable', VENDOR)).toBe(5_280_000n);
    expect(await balance(h, 'commission_revenue', VENDOR)).toBe(500_000n);
  });

  it('refunds in full when cancelled early, and releases nothing', async () => {
    await activePayee(h);
    const hold = await bookingHold(11_800_000n, 'ebk_01M4T0000000000000000BKG3');
    const all = await h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '11800000', reason: 'Booking cancelled under its cancellation rule.' },
    });
    const [refund] = await h.service.db.select().from(refunds).where(eq(refunds.id, all.data!.id));
    await h.webhook({
      type: 'refund.processed',
      refundId: refund!.id,
      providerRefundRef: refund!.providerRefundRef as string,
    });
    expect(await holdRow(hold.id)).toMatchObject({
      status: 'refunded',
      refundedPaise: 11_800_000n,
    });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'funds_at_pa')).toBe(0n);
  });
});
