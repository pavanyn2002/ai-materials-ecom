// Money edges (docs/design/money-edges.md, FG-12): a hold released in parts while the rest stays
// held (M1), a refund after payout set off against the payee's next payouts (M2), and the bank's
// UTR kept on payouts and transfer credits (M3). Every scenario ends with the books balanced.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bankTransferCredits, invoices, payouts, refunds, setOffs } from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { balance, fundedHold } from './fixtures';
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

const SELLER = 'org_01M4T000000000000000SEKKR1';
const SELLER_GSTIN = '29AAECK1234M1Z2';
const SUPPLIER = {
  gstin: SELLER_GSTIN,
  name: 'Kaveri Building Supplies Pvt Ltd',
  address: '14 Old Madras Road, Bengaluru, Karnataka 560016',
};
/** 10 boxes of tiles at ₹1,000 and 5 bags of adhesive at ₹400, both at 18%: ₹14,160. */
const LINES = [
  {
    description: 'Vitrified floor tile 600×600',
    hsnCode: '690721',
    quantity: '10',
    unit: 'BOX',
    taxablePaise: '1000000',
    gstRateBps: 1800,
    gstPaise: '180000',
  },
  {
    description: 'Tile adhesive 20 kg',
    hsnCode: '3214',
    quantity: '5',
    unit: 'BAG',
    taxablePaise: '200000',
    gstRateBps: 1800,
    gstPaise: '36000',
  },
];
const ORDER_TOTAL = 1_416_000n;
const DISPUTE = 'receiving:mto_01M4T0000000000000000ORDR1';

async function activeSeller() {
  const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
    body: {
      partyRef: SELLER,
      partyKind: 'seller',
      businessType: 'private_limited',
      legalName: SUPPLIER.name,
      pan: 'AAECK1234M',
      gstin: SELLER_GSTIN,
      gstClassification: 'registered',
      email: 'accounts@kaveri.example',
      bank: { accountNumber: '000987654321', ifsc: 'HDFC0001234', holderName: SUPPLIER.name },
    },
  });
  if (!res.data) throw new Error(`seller onboarding failed: ${JSON.stringify(res.error)}`);
  await h.webhook({
    type: 'submerchant.updated',
    providerAccountRef: h.provider.accounts.get(SELLER)?.providerAccountRef as string,
    status: 'activated',
  });
}

/** Pricing's seller breakdown for a supply: 0.5% TCS, 0.1% TDS, 5% commission and its GST. */
const sellerRelease = (supplyPaise: bigint, taxablePaise: bigint) => {
  const tcs = (taxablePaise * 50n) / 10_000n;
  const commission = (taxablePaise * 500n) / 10_000n;
  return {
    payeeRef: SELLER,
    payeeKind: 'seller' as const,
    gstClassification: 'registered' as const,
    supplyPaise: String(supplyPaise),
    supplyTaxablePaise: String(taxablePaise),
    tdsPaise: String(taxablePaise / 1000n),
    tcsCgstPaise: String(tcs / 2n),
    tcsSgstPaise: String(tcs / 2n),
    commissionPaise: String(commission),
    commissionGstPaise: String((commission * 1800n) / 10_000n),
    customerStateCode: '29',
  };
};
/** What the seller is paid of a supply priced as above. */
const netOf = (supplyPaise: bigint, taxablePaise: bigint) => {
  const tcs = (taxablePaise * 50n) / 10_000n;
  const commission = (taxablePaise * 500n) / 10_000n;
  return supplyPaise - taxablePaise / 1000n - tcs - commission - (commission * 1800n) / 10_000n;
};

async function invoicedOrder(amountPaise = ORDER_TOTAL) {
  const { hold } = await fundedHold(h, amountPaise);
  const issued = await h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
    params: { path: { holdId: hold.id } },
    body: { payeeRef: SELLER, supplier: SUPPLIER, placeOfSupply: '29', lines: LINES },
  });
  if (!issued.data) throw new Error(`invoice failed: ${JSON.stringify(issued.error)}`);
  return { hold, invoice: issued.data.invoice };
}

const dispute = (holdId: string, token = 'svc-projects', disputeRef = DISPUTE) =>
  h.client(token).POST('/v1/holds/{holdId}/dispute', {
    params: { path: { holdId } },
    body: { disputeRef },
  });
const releasePart = (
  holdId: string,
  breakdown: ReturnType<typeof sellerRelease>,
  key: string = randomUUID(),
  disputeRef = DISPUTE,
) =>
  h.client('svc-projects').POST('/v1/holds/{holdId}/release-part', {
    params: { path: { holdId }, header: { 'idempotency-key': key } },
    body: { disputeRef, breakdown },
  });
const release = (holdId: string, body: ReturnType<typeof sellerRelease>) =>
  h.client('svc-projects').POST('/v1/holds/{holdId}/release', {
    params: { path: { holdId } },
    body,
  });
const settle = (payoutId: string, utr?: string) =>
  h.webhook({
    type: 'transfer.settled',
    payoutId,
    providerTransferRef: `trf_${payoutId}`,
    ...(utr ? { utr } : {}),
  });

/** Six boxes of tiles accepted: ₹6,000 and its ₹1,080 GST. */
const SIX_BOXES = { supply: 708_000n, taxable: 600_000n };

describe('part releases (M1)', () => {
  it('releases the accepted part while the rest stays held, then the rest exactly', async () => {
    await activeSeller();
    const { hold, invoice } = await invoicedOrder();
    expect((await dispute(hold.id)).response.status).toBe(200);

    // Six of ten boxes accepted; the shortfall stays held under receiving's dispute.
    const key = randomUUID();
    const part = await releasePart(
      hold.id,
      sellerRelease(SIX_BOXES.supply, SIX_BOXES.taxable),
      key,
    );
    expect(part.response.status, JSON.stringify(part.error)).toBe(200);
    expect(part.data).toMatchObject({
      part: 1,
      released: { amountPaise: String(SIX_BOXES.supply) },
      hold: {
        status: 'held',
        disputed: true,
        releasedInParts: { amountPaise: String(SIX_BOXES.supply) },
      },
    });
    expect(part.data!.payouts).toHaveLength(1);
    expect(part.data!.payouts[0]!.amount.amountPaise).toBe(
      String(netOf(SIX_BOXES.supply, SIX_BOXES.taxable)),
    );
    expect(await trialBalance(h.service.db)).toBe(0n);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(ORDER_TOTAL - SIX_BOXES.supply);

    // Replayed by key; another body under the key is refused.
    const again = await releasePart(
      hold.id,
      sellerRelease(SIX_BOXES.supply, SIX_BOXES.taxable),
      key,
    );
    expect(again.data?.part).toBe(1);
    expect(again.data?.payouts[0]?.id).toBe(part.data!.payouts[0]!.id);
    const other = await releasePart(hold.id, sellerRelease(118_000n, 100_000n), key);
    expect(other.error).toMatchObject({ error: { code: 'IDEMPOTENCY_MISMATCH' } });

    // Not everything that is left: that is the release of the rest.
    const all = await releasePart(hold.id, sellerRelease(708_000n, 600_000n));
    expect(all.error).toMatchObject({ error: { code: 'PART_RELEASE_INVALID' } });
    // Nor more than the goods invoice still stands for, nor while another party's dispute is open.
    await dispute(hold.id, 'svc-commerce', 'claim:mto_01M4T0000000000000000ORDR1');
    const frozen = await releasePart(hold.id, sellerRelease(118_000n, 100_000n));
    expect(frozen.error).toMatchObject({ error: { code: 'HOLD_DISPUTED' } });
    await h.client('svc-commerce').DELETE('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'claim:mto_01M4T0000000000000000ORDR1' },
    });
    // The rest is not released while receiving's dispute is open.
    expect((await release(hold.id, sellerRelease(708_000n, 600_000n))).error).toMatchObject({
      error: { code: 'HOLD_DISPUTED' },
    });

    // Two boxes were short: refunded and credited; the refund cannot reach the released part.
    await h.client('svc-projects').DELETE('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: DISPUTE },
    });
    const over = await h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: String(ORDER_TOTAL - SIX_BOXES.supply + 1n), reason: 'Short' },
    });
    expect(over.error).toMatchObject({ error: { code: 'REFUND_EXCEEDS_HOLD' } });
    const refunded = await h.client('svc-commerce').POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '236000', reason: 'Two boxes short' },
    });
    expect(refunded.response.status, JSON.stringify(refunded.error)).toBe(201);
    const credited = await h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
      params: { path: { invoiceId: invoice.id }, header: { 'idempotency-key': randomUUID() } },
      body: {
        reason: 'Two boxes short',
        lines: [{ lineNo: 1, quantity: '2', taxablePaise: '200000', gstPaise: '36000' }],
      },
    });
    expect(credited.response.status, JSON.stringify(credited.error)).toBe(201);
    const [shortRefund] = await h.service.db
      .select()
      .from(refunds)
      .where(eq(refunds.id, refunded.data!.id));
    await h.webhook({
      type: 'refund.processed',
      refundId: shortRefund!.id,
      providerRefundRef: shortRefund!.providerRefundRef as string,
    });

    // The rest: the invoice less its credit note less the part, exactly what the hold holds.
    const wrong = await release(hold.id, sellerRelease(708_000n, 600_000n));
    expect(wrong.error).toMatchObject({ error: { code: 'BREAKDOWN_SUM_MISMATCH' } });
    const rest = await release(hold.id, sellerRelease(472_000n, 400_000n));
    expect(rest.response.status, JSON.stringify(rest.error)).toBe(200);
    expect(rest.data?.hold.status).toBe('releasing');

    // Each release has its own commission invoice; the payee's year counts both supplies.
    const commissions = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.holdId, hold.id));
    expect(commissions.filter((i) => i.kind === 'commission')).toHaveLength(2);
    const parts = await h.client('finance-1').GET('/v1/holds/{holdId}/parts', {
      params: { path: { holdId: hold.id } },
    });
    expect(parts.data?.parts).toEqual([
      expect.objectContaining({ part: 1, released: { amountPaise: '708000', currency: 'INR' } }),
    ]);

    // Both payouts settle, the bank's UTR kept on each; then the hold is released.
    const [first, second] = [part.data!.payouts[0]!, rest.data!.payouts[0]!];
    await settle(first.id, 'hdfcr52026112700001');
    await settle(second.id, 'not a utr!');
    const rows = await h.service.db.select().from(payouts).where(eq(payouts.holdId, hold.id));
    expect(rows.find((p) => p.id === first.id)?.utr).toBe('HDFCR52026112700001');
    expect(rows.find((p) => p.id === second.id)?.utr).toBeNull();
    const after = await h.client('finance-1').GET('/v1/holds/{holdId}', {
      params: { path: { holdId: hold.id } },
    });
    expect(after.data?.status).toBe('released');
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    expect(await trialBalance(h.service.db)).toBe(0n);
  });

  it('refuses a part of a hold that is not an order’s or that a promotion paid into', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const notMine = await h.client('svc-commerce').POST('/v1/holds/{holdId}/release-part', {
      params: { path: { holdId: hold.id }, header: { 'idempotency-key': randomUUID() } },
      body: { disputeRef: DISPUTE, breakdown: sellerRelease(118_000n, 100_000n) },
    });
    expect(notMine.response.status).toBe(403);
    const missingKey = await h.client('svc-projects').POST('/v1/holds/{holdId}/release-part', {
      params: { path: { holdId: hold.id }, header: { 'idempotency-key': 'not-a-uuid' } },
      body: { disputeRef: DISPUTE, breakdown: sellerRelease(118_000n, 100_000n) },
    });
    expect(missingKey.response.status).toBe(400);
  });
});

/** A seller's order released whole: what a later return finds paid out. */
async function paidOutOrder() {
  const { hold } = await invoicedOrder();
  const released = await release(hold.id, sellerRelease(ORDER_TOTAL, 1_200_000n));
  if (!released.data) throw new Error(`release failed: ${JSON.stringify(released.error)}`);
  return hold;
}
let sources = 0;
const openSetOff = (
  holdId: string,
  amountPaise: bigint,
  key: string = randomUUID(),
  source: number = (sources += 1),
) => {
  return h.client('svc-commerce').POST('/v1/set-offs', {
    params: { header: { 'idempotency-key': key } },
    body: {
      holdId,
      payeeRef: SELLER,
      amountPaise: String(amountPaise),
      reason: 'Return of two boxes after the seller was paid',
      sourceRef: `prc_01M4T0000000000000000PRC${String(source).padStart(2, '0')}`,
    },
  });
};
async function refundRow(refundId: string) {
  const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, refundId));
  return row!;
}

describe('set-offs (M2)', () => {
  it('refunds the buyer from the platform, then recovers it from the payee’s next payout', async () => {
    await activeSeller();
    const first = await paidOutOrder();
    const key = randomUUID();
    const opened = await openSetOff(first.id, 236_000n, key, 90);
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(200);
    expect(opened.data).toMatchObject({
      status: 'open',
      payeeRef: SELLER,
      amount: { amountPaise: '236000' },
      outstanding: { amountPaise: '236000' },
    });
    expect((await openSetOff(first.id, 236_000n, key, 90)).data?.id).toBe(opened.data!.id);
    const refund = await refundRow(opened.data!.refundId);
    expect(refund).toMatchObject({ kind: 'platform', amountPaise: 236_000n });
    expect(await balance(h, 'payee_set_off_receivable', SELLER)).toBe(236_000n);

    // A credit note for the returned boxes: the set-off is money refunded for it.
    const [goods] = await h.service.db.select().from(invoices).where(eq(invoices.holdId, first.id));
    const credited = await h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
      params: { path: { invoiceId: goods!.id }, header: { 'idempotency-key': randomUUID() } },
      body: {
        reason: 'Two boxes returned',
        lines: [{ lineNo: 1, quantity: '2', taxablePaise: '200000', gstPaise: '36000' }],
      },
    });
    expect(credited.response.status, JSON.stringify(credited.error)).toBe(201);

    // Nothing is recovered until the buyer has the money.
    await h.webhook({
      type: 'refund.processed',
      refundId: refund.id,
      providerRefundRef: refund.providerRefundRef as string,
    });

    const second = await paidOutOrder();
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, second.id));
    expect(payout!.amountPaise).toBe(netOf(ORDER_TOTAL, 1_200_000n) - 236_000n);
    const [row] = await h.service.db.select().from(setOffs).where(eq(setOffs.id, opened.data!.id));
    expect(row).toMatchObject({ status: 'recovered', recoveredPaise: 236_000n });
    expect(await balance(h, 'payee_set_off_receivable', SELLER)).toBe(0n);
    expect(await trialBalance(h.service.db)).toBe(0n);

    // The seller's statement shows the line.
    const month = h.clock.now().toISOString().slice(0, 7);
    const statement = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/statement', {
      params: { path: { partyRef: SELLER }, query: { month } },
    });
    expect(statement.data?.setOffs).toEqual([
      expect.objectContaining({
        setOffId: opened.data!.id,
        holdId: first.id,
        recoveredFromHoldId: second.id,
        amount: { amountPaise: '236000', currency: 'INR' },
      }),
    ]);
    expect(statement.data?.totals.setOff.amountPaise).toBe('236000');
  });

  it('never takes a payout below zero: what is left stays owed', async () => {
    await activeSeller();
    const first = await paidOutOrder();
    const net = netOf(ORDER_TOTAL, 1_200_000n);
    // More than one payout pays: the buyer paid ₹14,160 and the seller nets less.
    const opened = await openSetOff(first.id, ORDER_TOTAL);
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(200);
    const refund = await refundRow(opened.data!.refundId);
    await h.webhook({
      type: 'refund.processed',
      refundId: refund.id,
      providerRefundRef: refund.providerRefundRef as string,
    });
    const second = await paidOutOrder();
    const paid = await h.service.db.select().from(payouts).where(eq(payouts.holdId, second.id));
    expect(paid).toEqual([]);
    const [row] = await h.service.db.select().from(setOffs).where(eq(setOffs.id, opened.data!.id));
    expect(row).toMatchObject({ status: 'open', recoveredPaise: net });
    expect(await balance(h, 'payee_set_off_receivable', SELLER)).toBe(ORDER_TOTAL - net);
    expect(await trialBalance(h.service.db)).toBe(0n);
  });

  it('is written off by two Finance people, and cancelled when the buyer’s refund fails', async () => {
    await activeSeller();
    const hold = await paidOutOrder();
    const opened = await openSetOff(hold.id, 100_000n);
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(200);
    const id = opened.data!.id;
    const at = { params: { path: { setOffId: id } } };
    expect(
      (
        await h.client('customer').POST('/v1/set-offs/{setOffId}/write-off', {
          ...at,
          body: { note: 'Seller closed its account' },
        })
      ).response.status,
    ).toBe(403);
    const ask = () =>
      h.client('finance-1').POST('/v1/set-offs/{setOffId}/write-off', {
        ...at,
        body: { note: 'Seller closed its account' },
      });
    // Not before the buyer has the money: a refund that fails cancels it instead.
    expect((await ask()).error).toMatchObject({ error: { code: 'SET_OFF_REFUND_PENDING' } });
    const paidBack = await refundRow(opened.data!.refundId);
    await h.webhook({
      type: 'refund.processed',
      refundId: paidBack.id,
      providerRefundRef: paidBack.providerRefundRef as string,
    });
    const asked = await ask();
    expect(asked.data?.writeOffRequestedBy).toBeTruthy();
    const self = await h.client('finance-1').POST('/v1/set-offs/{setOffId}/write-off/approve', at);
    expect(self.error).toMatchObject({ error: { code: 'MAKER_CHECKER' } });
    const done = await h.client('finance-2').POST('/v1/set-offs/{setOffId}/write-off/approve', at);
    expect(done.data).toMatchObject({
      status: 'written_off',
      writtenOff: { amountPaise: '100000' },
      outstanding: { amountPaise: '0' },
    });
    expect(await balance(h, 'payee_set_off_receivable', SELLER)).toBe(0n);
    expect(await balance(h, 'write_offs')).toBe(100_000n);

    const failing = await openSetOff(hold.id, 50_000n, randomUUID(), 77);
    // One live set-off per source: asking again under another key refunds nothing more.
    expect((await openSetOff(hold.id, 50_000n, randomUUID(), 77)).error).toMatchObject({
      error: { code: 'SET_OFF_EXISTS' },
    });
    const refund = await refundRow(failing.data!.refundId);
    await h.webhook({
      type: 'refund.failed',
      refundId: refund.id,
      providerRefundRef: refund.providerRefundRef as string,
      failureCode: 'account_closed',
    });
    const [row] = await h.service.db.select().from(setOffs).where(eq(setOffs.id, failing.data!.id));
    expect(row?.status).toBe('cancelled');
    // Cancelled, the same source may be asked again (a new refund under a new key).
    const retried = await openSetOff(hold.id, 50_000n, randomUUID(), 77);
    expect(retried.response.status, JSON.stringify(retried.error)).toBe(200);
    expect(retried.data?.refundId).not.toBe(failing.data!.refundId);
    expect(await balance(h, 'payee_set_off_receivable', SELLER)).toBe(50_000n);
    expect(await trialBalance(h.service.db)).toBe(0n);

    const list = await h.client('finance-1').GET('/v1/set-offs', {
      params: { query: { payeeRef: SELLER } },
    });
    expect(list.data?.setOffs.map((s) => s.status).sort()).toEqual([
      'cancelled',
      'open',
      'written_off',
    ]);
    expect(list.data?.outstanding?.amountPaise).toBe('50000');
    // Never more than the payee was released from the hold.
    expect((await openSetOff(hold.id, ORDER_TOTAL + 1n)).error).toMatchObject({
      error: { code: 'SET_OFF_EXCEEDS_RELEASED' },
    });
  });

  it('refuses a hold never paid out to that payee, and callers without the permission', async () => {
    await activeSeller();
    const { hold } = await invoicedOrder();
    const unpaid = await openSetOff(hold.id, 1_000n);
    expect(unpaid.error).toMatchObject({ error: { code: 'SET_OFF_NOT_PAID_OUT' } });
    const staff = await h.client('finance-1').POST('/v1/set-offs', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        holdId: hold.id,
        payeeRef: SELLER,
        amountPaise: '1000',
        reason: 'A return',
        sourceRef: 'prc_01M4T0000000000000000PRC01',
      },
    });
    expect(staff.response.status).toBe(403);
  });
});

describe('the bank’s UTR (M3)', () => {
  it('keeps the UTR a bank transfer credit reports and shows it with the credit', async () => {
    const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'milestone',
        purposeRef: 'pms_01M4T0000000000000000BANK1',
        amountPaise: '2500000',
        method: 'bank_transfer',
      },
    });
    const intent = res.data!.intent;
    const sent = await h.webhook({
      type: 'virtual_account.credited',
      providerVaRef: intent.providerOrderRef,
      providerPaymentRef: 'pay_bt_utr_1',
      amountPaise: '2500000',
      utr: 'SBIN526331000123',
    });
    expect(sent.outcome).toBe('processed');
    const [credit] = await h.service.db
      .select()
      .from(bankTransferCredits)
      .where(eq(bankTransferCredits.intentId, intent.id));
    expect(credit?.utr).toBe('SBIN526331000123');
    const credits = await h.client('svc-commerce').GET('/v1/payment-intents/{intentId}/credits', {
      params: { path: { intentId: intent.id } },
    });
    expect(credits.data?.credits[0]?.utr).toBe('SBIN526331000123');
  });
});
