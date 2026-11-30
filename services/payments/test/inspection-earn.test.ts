// Paid inspections at Payments (docs/design/inspection-fees.md §1 IF2, IF3, IF5, §4; TF-13): an
// `inspection` hold is the customer's until core-api earns it; earning releases it to {Brand}
// (F-earn: no payout), issues {Brand}'s `platform_service` invoice to the customer and publishes
// the release, once. Only an inspection hold, undisputed, settled and matching the fee exactly is
// earned. The fee's credit against a project is {Brand}'s contribution into a milestone's single
// share (promotions.md P2, P5), never refunded to the customer, or a platform-funded refund (S6).
// The books balance throughout.
import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { holds, invoices, journalEntries, outboxEvents, refunds } from '../src/db/schema';
import { checkEarn, type EarnInput } from '../src/holds/earn';
import { invoiceHtml } from '../src/invoices/invoices';
import { trialBalance } from '../src/ledger/journal';
import { balance, fundedHold, WORKED } from './fixtures';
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

/** A ₹590 fee: ₹500 and 18% GST, as core-api's `inclusiveSplit` pins it. */
const FEE = 59_000n;
const FEE_BODY = {
  description: 'Site inspection and report',
  sacCode: '998346',
  taxablePaise: '50000',
  gstPaise: '9000',
  gstRateBps: 1800,
  customerStateCode: '29',
};
type EarnBody = typeof FEE_BODY;

let payments = 0;
async function capture(providerOrderRef: string, amountPaise: bigint) {
  payments += 1;
  const sent = await h.webhook({
    type: 'payment.captured',
    providerOrderRef,
    providerPaymentRef: `pay_inspection_${payments}`,
    amountPaise: String(amountPaise),
    method: 'upi',
  });
  expect(sent.outcome).toBe('processed');
}

/** core-api's intent for a project's inspection fee (`pif_…`), paid in full. */
async function inspectionHold(amountPaise = FEE, purposeRef = 'pif_01M4T0000000000000000PIF1') {
  const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'inspection',
      purposeRef,
      amountPaise: String(amountPaise),
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  expect(res.data?.hold).toMatchObject({ purpose: 'inspection', purposeRef });
  await capture(res.data!.intent.providerOrderRef, amountPaise);
  return res.data!.hold.id;
}

const earn = (holdId: string, body: EarnBody = FEE_BODY, key: string = randomUUID()) =>
  h.client('svc-projects').POST('/v1/holds/{holdId}/earn', {
    params: { path: { holdId }, header: { 'idempotency-key': key } },
    body,
  });

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;
const invoicesOf = (holdId: string) =>
  h.service.db.select().from(invoices).where(eq(invoices.holdId, holdId));
const eventsOf = async (type: string) =>
  (
    await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, type))
      .orderBy(asc(outboxEvents.createdAt))
  ).map((e) => (e.envelope as { data: Record<string, unknown> }).data);

async function completeRefund(refundId: string) {
  const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, refundId));
  const sent = await h.webhook({
    type: 'refund.processed',
    refundId: row!.id,
    providerRefundRef: row!.providerRefundRef as string,
  });
  expect(sent.outcome).toBe('processed');
}

describe('the fee check (IF2)', () => {
  it("takes every split core-api's inclusiveSplit makes, at 18% and at 5%", () => {
    for (const rateBps of [1800, 500]) {
      const denominator = 10_000n + BigInt(rateBps);
      for (let amount = 100n; amount <= 1_000_000n; amount += 997n) {
        const taxable = (amount * 20_000n + denominator) / (2n * denominator);
        const input: EarnInput = {
          description: 'Site inspection and report',
          sacCode: '998346',
          taxablePaise: taxable,
          gstPaise: amount - taxable,
          gstRateBps: rateBps,
          customerStateCode: '29',
        };
        expect(() => checkEarn(input)).not.toThrow();
      }
    }
  });

  it('refuses a GST that is not the rate on the taxable value, and a rate out of range', () => {
    const base: EarnInput = {
      description: 'Site inspection and report',
      sacCode: '998346',
      taxablePaise: 50_000n,
      gstPaise: 9_000n,
      gstRateBps: 1800,
      customerStateCode: '29',
    };
    expect(() => checkEarn({ ...base, gstPaise: 9_002n })).toThrow(/basis points/);
    expect(() => checkEarn({ ...base, gstRateBps: 10_001 })).toThrow(/0 to 10,000/);
    expect(() => checkEarn({ ...base, gstPaise: 0n, gstRateBps: 0 })).not.toThrow();
  });
});

describe('earning an inspection hold (IF3)', () => {
  it("releases the hold to {Brand}'s revenue with its invoice to the customer, once", async () => {
    const holdId = await inspectionHold();
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(FEE);

    const res = await earn(holdId);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.hold).toMatchObject({ id: holdId, status: 'released', purpose: 'inspection' });
    expect(res.data?.hold.releasedAt).not.toBeNull();

    // F-earn: the hold is {Brand}'s now; nothing is paid out, so the money stays at the aggregator
    // as the platform's share until it settles to {Brand}'s bank (F5).
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'platform_service_revenue')).toBe(50_000n);
    expect(await balance(h, 'gst_output_fees_payable')).toBe(9_000n);
    expect(await balance(h, 'funds_at_pa')).toBe(FEE);
    expect(await balance(h, 'vendor_payable')).toBe(0n);

    const [invoice, ...others] = await invoicesOf(holdId);
    expect(others).toEqual([]);
    expect(invoice).toMatchObject({
      kind: 'platform_service',
      // {Brand}'s platform-fee series, the first of the financial year.
      number: 'PF/2627/000001',
      issuerGstin: '29AAAAA0000A1Z5',
      issuerRef: null,
      recipientKind: 'customer',
      recipientRef: CUSTOMER,
      recipientGstin: null,
      placeOfSupply: '29',
      sacCode: '998346',
      description: 'Site inspection and report',
      taxablePaise: 50_000n,
      cgstPaise: 4_500n,
      sgstPaise: 4_500n,
      igstPaise: 0n,
      totalPaise: FEE,
      // A consumer's invoice needs no IRN (§4.4).
      einvoiceStatus: null,
    });
    expect(invoice?.platformIssuer?.entityName).toBe('Brand Technologies Private Limited');
    expect(res.data?.invoice).toMatchObject({ id: invoice?.id, kind: 'platform_service' });

    const [released] = await eventsOf('payments.hold.released.v1');
    expect(released).toEqual({
      holdId,
      customerRef: CUSTOMER,
      purpose: 'inspection',
      purposeRef: 'pif_01M4T0000000000000000PIF1',
      payeeRef: 'platform',
      releasedPaise: '59000',
      payoutIds: [],
    });
  });

  it('lists the invoice among the customer’s and prints it as {Brand}’s service invoice', async () => {
    const holdId = await inspectionHold();
    await earn(holdId);
    const listed = await h.client('finance-1').GET('/v1/invoices', {
      params: { query: { recipientRef: CUSTOMER } },
    });
    expect(listed.data?.invoices.map((i) => [i.kind, i.holdId])).toEqual([
      ['platform_service', holdId],
    ]);
    const [invoice] = await invoicesOf(holdId);
    const html = invoiceHtml(invoice!);
    expect(html).toContain('PF/2627/000001');
    expect(html).toContain('998346');
    expect(html).toContain('Site inspection and report');
  });

  it('charges IGST when the customer is in another state', async () => {
    const holdId = await inspectionHold();
    const res = await earn(holdId, { ...FEE_BODY, customerStateCode: '27' });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const [invoice] = await invoicesOf(holdId);
    expect(invoice).toMatchObject({
      placeOfSupply: '27',
      cgstPaise: 0n,
      sgstPaise: 0n,
      igstPaise: 9_000n,
    });
  });

  it('replays the same key and body, refuses another body on it, and never earns twice', async () => {
    const holdId = await inspectionHold();
    const key = randomUUID();
    const first = await earn(holdId, FEE_BODY, key);
    const again = await earn(holdId, FEE_BODY, key);
    expect(again.response.status).toBe(200);
    expect(again.data?.invoice.id).toBe(first.data?.invoice.id);
    expect(again.data?.hold.status).toBe('released');

    const other = await earn(holdId, { ...FEE_BODY, description: 'Another text' }, key);
    expect(other.response.status).toBe(409);
    expect(other.error?.error.code).toBe('IDEMPOTENCY_MISMATCH');

    const second = await earn(holdId);
    expect(second.response.status).toBe(409);
    expect(second.error?.error.code).toBe('HOLD_ALREADY_EARNED');

    expect(await invoicesOf(holdId)).toHaveLength(1);
    const entries = await h.service.db
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.kind, 'earn'));
    expect(entries).toHaveLength(1);
    expect(await eventsOf('payments.hold.released.v1')).toHaveLength(1);
  });

  it('earns what is left after a partial refund, and waits while the refund is on its way', async () => {
    const holdId = await inspectionHold();
    const part = await h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '29500', reason: 'Cancelled late: half refunded by the rule' },
    });
    expect(part.response.status, JSON.stringify(part.error)).toBe(201);
    const half = {
      ...FEE_BODY,
      taxablePaise: '25000',
      gstPaise: '4500',
    };
    const early = await earn(holdId, half);
    expect(early.error?.error.code).toBe('REFUND_IN_PROGRESS');

    await completeRefund(part.data!.id);
    expect(await holdRow(holdId)).toMatchObject({ status: 'held', refundedPaise: 29_500n });
    // The whole fee no longer matches what is left.
    expect((await earn(holdId)).error?.error.code).toBe('EARN_AMOUNT_MISMATCH');

    const res = await earn(holdId, half);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'platform_service_revenue')).toBe(25_000n);
    expect(await balance(h, 'gst_output_fees_payable')).toBe(4_500n);
    const [released] = await eventsOf('payments.hold.released.v1');
    expect(released?.releasedPaise).toBe('29500');
  });
});

describe('what is not earned', () => {
  it('refuses a hold of another purpose', async () => {
    const { hold } = await fundedHold(h, FEE);
    const res = await earn(hold.id);
    expect(res.response.status).toBe(422);
    expect(res.error?.error.code).toBe('HOLD_PURPOSE_INVALID');
    expect(await invoicesOf(hold.id)).toEqual([]);
  });

  it('refuses a disputed hold', async () => {
    const holdId = await inspectionHold();
    const disputed = await h.client('svc-projects').POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId } },
      body: { disputeRef: 'pif_01M4T0000000000000000PIF1' },
    });
    expect(disputed.response.status, JSON.stringify(disputed.error)).toBe(200);
    const res = await earn(holdId);
    expect(res.response.status).toBe(409);
    expect(res.error?.error.code).toBe('HOLD_DISPUTED');
    expect((await holdRow(holdId)).status).toBe('held');
  });

  it('refuses amounts that do not add up to the hold, or GST that is not the rate', async () => {
    const holdId = await inspectionHold();
    const less = await earn(holdId, { ...FEE_BODY, taxablePaise: '40000', gstPaise: '7200' });
    expect(less.response.status).toBe(422);
    expect(less.error?.error.code).toBe('EARN_AMOUNT_MISMATCH');
    const wrongGst = await earn(holdId, { ...FEE_BODY, gstPaise: '5000' });
    expect(wrongGst.error?.error.code).toBe('EARN_INVALID');
    expect((await holdRow(holdId)).status).toBe('held');
    expect(await invoicesOf(holdId)).toEqual([]);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(FEE);
  });

  it('never releases or schedules an inspection hold to a payee: it is earned', async () => {
    const holdId = await inspectionHold();
    const released = await h.client('svc-projects').POST('/v1/holds/{holdId}/release', {
      params: { path: { holdId } },
      body: WORKED,
    });
    expect(released.error?.error.code).toBe('HOLD_PURPOSE_INVALID');
    const scheduled = await h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId } },
      body: { autoReleaseAt: '2100-01-01T00:00:00.000Z', breakdown: WORKED },
    });
    expect(scheduled.error?.error.code).toBe('HOLD_PURPOSE_INVALID');
    expect((await holdRow(holdId)).status).toBe('held');
  });

  it('is asked by a service with the release permission only', async () => {
    const holdId = await inspectionHold();
    const res = await h.client('finance-1').POST('/v1/holds/{holdId}/earn', {
      params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
      body: FEE_BODY,
    });
    expect(res.response.status).toBe(403);
  });
});

describe('the fee credited against a milestone (IF5)', () => {
  /** A ₹11,800 milestone; the earned fee of ₹590 credited as {Brand}'s contribution. */
  const MILESTONE = 1_180_000n;
  const CREDIT = FEE;
  const MILESTONE_REF = 'mst_01M4T0000000000000000MST1';

  async function creditedMilestone() {
    const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'milestone',
        purposeRef: MILESTONE_REF,
        amountPaise: String(MILESTONE - CREDIT),
        shares: [
          {
            purposeRef: MILESTONE_REF,
            amountPaise: String(MILESTONE),
            contributionPaise: String(CREDIT),
          },
        ],
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data?.intent.amount.amountPaise).toBe(String(MILESTONE - CREDIT));
    await capture(res.data!.intent.providerOrderRef, MILESTONE - CREDIT);
    return res.data!.holds[0]!.id;
  }

  it('holds the whole milestone, the customer paying it less the credit (P2)', async () => {
    const holdId = await creditedMilestone();
    expect(await holdRow(holdId)).toMatchObject({
      purpose: 'milestone',
      purposeRef: MILESTONE_REF,
      status: 'held',
      amountPaise: MILESTONE,
      contributionPaise: CREDIT,
    });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(MILESTONE);
    expect(await balance(h, 'promotion_expense')).toBe(CREDIT);
    expect(await balance(h, 'funds_at_pa')).toBe(MILESTONE - CREDIT);
    // core-api records the credit from the hold's own word (inspection-fees.md IF-D13).
    const [held] = await eventsOf('payments.hold.held.v1');
    expect(held).toMatchObject({ holdId, contributionPaise: String(CREDIT) });
  });

  it('returns the credit to {Brand} on a refund, never to the customer (P5)', async () => {
    const holdId = await creditedMilestone();
    const refund = (amountPaise: bigint, contributionPaise?: bigint) =>
      h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
        params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
        body: {
          amountPaise: String(amountPaise),
          reason: 'Project cancelled before the milestone',
          ...(contributionPaise !== undefined
            ? { contributionPaise: String(contributionPaise) }
            : {}),
        },
      });
    // The whole milestone to the customer would hand them {Brand}'s credit.
    expect((await refund(MILESTONE)).error?.error.code).toBe('REFUND_EXCEEDS_PAID');
    const all = await refund(MILESTONE - CREDIT, CREDIT);
    expect(all.response.status, JSON.stringify(all.error)).toBe(201);
    await completeRefund(all.data!.id);
    expect((await holdRow(holdId)).status).toBe('refunded');
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'promotion_expense')).toBe(0n);
    expect(await balance(h, 'funds_at_pa')).toBe(0n);
    const [refunded] = await eventsOf('payments.hold.refunded.v1');
    expect(refunded).toMatchObject({
      holdId,
      purpose: 'milestone',
      amountPaise: String(MILESTONE - CREDIT),
      contributionPaise: String(CREDIT),
    });
  });

  it("refunds the fee from {Brand}'s own money against a milestone hold (S6)", async () => {
    const { data } = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'milestone',
        purposeRef: MILESTONE_REF,
        amountPaise: String(MILESTONE),
      },
    });
    await capture(data!.intent.providerOrderRef, MILESTONE);
    const holdId = data!.hold.id;
    const res = await h.client('svc-commerce').POST('/v1/holds/{holdId}/platform-refund', {
      params: { path: { holdId }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: String(CREDIT), reason: 'Inspection fee credited to the project' },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data).toMatchObject({ kind: 'platform', holdId, amount: { amountPaise: '59000' } });
    // The milestone's hold, and so the vendor's money, is untouched.
    expect(await holdRow(holdId)).toMatchObject({ status: 'held', refundedPaise: 0n });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(MILESTONE);
    expect(await balance(h, 'promotion_expense')).toBe(CREDIT);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(CREDIT);
  });
});
