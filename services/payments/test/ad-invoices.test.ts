// Sellers' ad invoices (docs/design/sponsored-placement.md §6, A8, A9): core-api's statement
// becomes {Brand}'s tax invoice at 18% GST with its receivable, once per statement; the seller's
// next releases recover it, oldest first, the payouts reduced by exactly what they took; the
// recoveries sum to the invoice; the books and the aggregator's day reconcile without a break.
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { holds, invoices, payouts } from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { activePayee, balance, fundedHold, releaseHold, VENDOR, WORKED } from './fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.execute(sql`truncate ad_recoveries, ad_invoices`);
});
afterEach(async () => {
  expect(await trialBalance(h.service.db)).toBe(0n);
});

const SELLER = 'org_01M4T000000000000000SEKKR1';
const SELLER_GSTIN = '29AAECK1234M1Z2';
const SEPTEMBER = `adi_${'0'.repeat(22)}000A`;
const OCTOBER = `adi_${'0'.repeat(22)}000B`;
/** The harness clock starts at 2026-10-13 11:30 IST. */
const DAY = '2026-10-13';
const LATER = '2026-10-15';

interface AdInvoiceView {
  id: string;
  statementRef: string;
  status: string;
  totalPaise: string;
  recoveredPaise: string;
  invoiceId: string;
  number: string;
  recoveries: { holdId: string; amountPaise: string }[];
}

async function activeSeller() {
  const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
    body: {
      partyRef: SELLER,
      partyKind: 'seller',
      businessType: 'private_limited',
      legalName: 'Kaveri Building Supplies Pvt Ltd',
      pan: 'AAECK1234M',
      gstin: SELLER_GSTIN,
      gstClassification: 'registered',
      email: 'accounts@kaveri.example',
      bank: {
        accountNumber: '000987654321',
        ifsc: 'HDFC0001234',
        holderName: 'Kaveri Building Supplies Pvt Ltd',
      },
    },
  });
  if (!res.data) throw new Error(`seller onboarding failed: ${JSON.stringify(res.error)}`);
  await h.webhook({
    type: 'submerchant.updated',
    providerAccountRef: h.provider.accounts.get(SELLER)?.providerAccountRef as string,
    status: 'activated',
  });
}

/** core-api's statement as it sends it: taxable and 18% GST, half up. */
const statement = (statementRef: string, month: string, taxablePaise: bigint) => ({
  statementRef,
  payeeRef: SELLER,
  month,
  clicks: 40,
  taxablePaise: taxablePaise.toString(),
  gstPaise: ((taxablePaise * 18n + 50n) / 100n).toString(),
  description: `Sponsored placement: 40 clicks in ${month}`,
});

async function issue(body: ReturnType<typeof statement>, token = 'svc-core-api') {
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/ad-invoices',
    headers: { authorization: `Bearer ${token}` },
    payload: body,
  });
  return { status: res.statusCode, body: res.json() as { adInvoice: AdInvoiceView } };
}

async function listed(query: string) {
  const res = await h.app.inject({
    method: 'GET',
    url: `/v1/ad-invoices?${query}`,
    headers: { authorization: 'Bearer finance-1' },
  });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { adInvoices: AdInvoiceView[] }).adInvoices;
}

/** ₹12,980 held for goods; its release: 0.1% TDS, 0.5% TCS, 5% commission with 18% GST. */
const HELD = 1_298_000n;
const TAXABLE = 1_100_000n;
const NET = 1_226_500n;
const release = () => {
  const tcs = (TAXABLE * 50n) / 10_000n;
  const commission = (TAXABLE * 500n) / 10_000n;
  return {
    payeeRef: SELLER,
    payeeKind: 'seller' as const,
    gstClassification: 'registered' as const,
    supplyPaise: String(HELD),
    supplyTaxablePaise: String(TAXABLE),
    tdsPaise: String(TAXABLE / 1000n),
    tcsCgstPaise: String(tcs / 2n),
    tcsSgstPaise: String(tcs / 2n),
    commissionPaise: String(commission),
    commissionGstPaise: String((commission * 1800n) / 10_000n),
    customerStateCode: '29',
  };
};

describe('the ad invoice (§6, A8)', () => {
  it('is {Brand}’s 18% GST invoice to the seller with its receivable, once per statement', async () => {
    await activeSeller();
    const issued = await issue(statement(SEPTEMBER, '2026-09', 150_000n));
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    expect(issued.body.adInvoice).toMatchObject({
      statementRef: SEPTEMBER,
      status: 'open',
      totalPaise: '177000',
      recoveredPaise: '0',
      recoveries: [],
    });
    const [invoice] = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.id, issued.body.adInvoice.invoiceId));
    expect(invoice).toMatchObject({
      kind: 'platform_fee',
      number: issued.body.adInvoice.number,
      sacCode: '998365',
      recipientKind: 'seller',
      recipientRef: SELLER,
      recipientGstin: SELLER_GSTIN,
      placeOfSupply: '29',
      taxablePaise: 150_000n,
      cgstPaise: 13_500n,
      sgstPaise: 13_500n,
      igstPaise: 0n,
      totalPaise: 177_000n,
      holdId: SEPTEMBER,
    });
    expect(await balance(h, 'ads_receivable', SELLER)).toBe(177_000n);
    expect(await balance(h, 'advertising_revenue')).toBe(150_000n);
    expect(await balance(h, 'gst_output_fees_payable')).toBe(27_000n);

    // The same statement again answers the same invoice; other amounts are refused.
    const again = await issue(statement(SEPTEMBER, '2026-09', 150_000n));
    expect(again.status).toBe(200);
    expect(again.body.adInvoice.id).toBe(issued.body.adInvoice.id);
    const other = await issue(statement(SEPTEMBER, '2026-09', 160_000n));
    expect(other.status).toBe(409);
    const wrongGst = await issue({ ...statement(OCTOBER, '2026-10', 150_000n), gstPaise: '27001' });
    expect(wrongGst.status).toBe(422);
    const badRef = await issue({ ...statement(OCTOBER, '2026-10', 150_000n), statementRef: 'x' });
    expect(badRef.status).toBe(400);
    expect((await issue(statement(OCTOBER, '2026-10', 150_000n), 'customer')).status).toBe(403);
    expect(await balance(h, 'ads_receivable', SELLER)).toBe(177_000n);

    const mine = await listed(`payeeRef=${SELLER}`);
    expect(mine.map((i) => i.statementRef)).toEqual([SEPTEMBER]);
  });
});

describe('its recovery from the seller’s payouts (A9)', () => {
  it('takes the oldest first, reduces each payout exactly and reconciles the day', async () => {
    await activeSeller();
    await issue(statement(SEPTEMBER, '2026-09', 150_000n));
    h.clock.advance(60_000);
    // October's: ₹11,000 with ₹1,980 GST, more than one payout covers.
    await issue(statement(OCTOBER, '2026-10', 1_100_000n));
    const owed = 177_000n + 1_298_000n;
    expect(await balance(h, 'ads_receivable', SELLER)).toBe(owed);

    // The first release's net (₹12,265) goes to the invoices: no payout, the hold released.
    const first = await fundedHold(h, HELD);
    const one = await releaseHold(h, 'svc-projects', first.hold.id, release());
    expect(one.response.status, JSON.stringify(one.error)).toBe(200);
    expect(one.data?.payouts).toEqual([]);
    const [held] = await h.service.db.select().from(holds).where(eq(holds.id, first.hold.id));
    expect(held?.status).toBe('released');

    // The second's payout is its net less what October still owes.
    const second = await fundedHold(h, HELD);
    const two = await releaseHold(h, 'svc-projects', second.hold.id, release());
    expect(two.response.status, JSON.stringify(two.error)).toBe(200);
    const left = owed - NET;
    expect(two.data?.payouts.map((p) => p.amount.amountPaise)).toEqual([String(NET - left)]);
    // A replay answers the same payout and recovers nothing again.
    const replay = await releaseHold(h, 'svc-projects', second.hold.id, release());
    expect(replay.data?.payouts.map((p) => p.id)).toEqual(two.data?.payouts.map((p) => p.id));

    const both = await listed(`statementRefs=${SEPTEMBER},${OCTOBER}`);
    const september = both.find((i) => i.statementRef === SEPTEMBER);
    const october = both.find((i) => i.statementRef === OCTOBER);
    expect(september).toMatchObject({ status: 'recovered', recoveredPaise: '177000' });
    expect(september?.recoveries).toEqual([
      { holdId: first.hold.id, amountPaise: '177000', createdAt: expect.any(String) },
    ]);
    expect(october).toMatchObject({ status: 'recovered', recoveredPaise: '1298000' });
    expect(october?.recoveries).toEqual([
      { holdId: first.hold.id, amountPaise: String(NET - 177_000n), createdAt: expect.any(String) },
      { holdId: second.hold.id, amountPaise: String(left), createdAt: expect.any(String) },
    ]);
    for (const invoice of [september!, october!]) {
      const sum = invoice.recoveries.reduce((s, r) => s + BigInt(r.amountPaise), 0n);
      expect(sum).toBe(BigInt(invoice.totalPaise));
    }
    expect(await balance(h, 'ads_receivable', SELLER)).toBe(0n);

    // The aggregator reports both captures and the one transfer: the day has no break.
    const payoutId = two.data!.payouts[0]!.id;
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.id, payoutId));
    const transferRef = payout!.providerTransferRef!;
    await h.webhook({ type: 'transfer.settled', payoutId, providerTransferRef: transferRef });
    expect(await balance(h, 'vendor_payable', SELLER)).toBe(0n);
    const at = h.clock.now();
    const line = (type: 'payment' | 'transfer', providerRef: string, amountPaise: bigint) => ({
      type,
      providerRef,
      amountPaise,
      feePaise: 0n,
      taxPaise: 0n,
      occurredAt: at,
    });
    h.provider.reports.set(DAY, [
      line('payment', first.providerPaymentRef, HELD),
      line('payment', second.providerPaymentRef, HELD),
      line('transfer', transferRef, NET - left),
    ]);
    const finance = h.client('finance-1');
    h.clock.set(new Date(Date.parse(`${LATER}T07:00:00+05:30`) + 24 * 60 * 60_000));
    const imported = await finance.POST('/v1/settlement-reports/import', {
      body: { reportDate: DAY },
    });
    expect(imported.data, JSON.stringify(imported.error)).toMatchObject({ lineCount: 3 });
    const run = await finance.POST('/v1/reconciliation/run', { body: { runDate: LATER } });
    expect(run.data).toMatchObject({ breaksFound: 0, trialBalancePaise: '0' });
  });

  it('serialises two releases of one seller at once: neither takes more than is owed', async () => {
    await activeSeller();
    // ₹12,980 owed: more than one release's net, less than two.
    await issue(statement(OCTOBER, '2026-10', 1_100_000n));
    const owed = 1_298_000n;
    const first = await fundedHold(h, HELD);
    const second = await fundedHold(h, HELD);
    const both = await Promise.all([
      releaseHold(h, 'svc-projects', first.hold.id, release()),
      releaseHold(h, 'svc-projects', second.hold.id, release()),
    ]);
    for (const one of both) expect(one.response.status, JSON.stringify(one.error)).toBe(200);
    // One release's net all went to the invoice; the other paid out what was left after it.
    const paid = both.flatMap((one) => one.data?.payouts.map((p) => p.amount.amountPaise) ?? []);
    expect(paid).toEqual([String(2n * NET - owed)]);
    const [october] = await listed(`statementRefs=${OCTOBER}`);
    expect(october).toMatchObject({ status: 'recovered', recoveredPaise: String(owed) });
    const taken = october?.recoveries.map((r) => r.amountPaise).sort();
    expect(taken).toEqual([String(NET), String(owed - NET)].sort());
    expect(await balance(h, 'ads_receivable', SELLER)).toBe(0n);
  });

  it('never touches a vendor’s payout, or a seller’s with nothing owed', async () => {
    await activeSeller();
    await activePayee(h, VENDOR, 'registered');
    await issue(statement(SEPTEMBER, '2026-09', 150_000n));
    const vendorHold = await fundedHold(h, BigInt(WORKED.supplyPaise));
    const paid = await releaseHold(h, 'svc-projects', vendorHold.hold.id, { ...WORKED });
    expect(paid.response.status, JSON.stringify(paid.error)).toBe(200);
    // ₹1,18,000 less ₹100 TDS, ₹500 TCS and ₹11,800 commission with GST.
    expect(paid.data?.payouts.map((p) => p.amount.amountPaise)).toEqual(['10560000']);
    expect(await balance(h, 'ads_receivable', SELLER)).toBe(177_000n);

    // Once recovered, the seller's next payout is its whole net.
    const first = await fundedHold(h, HELD);
    await releaseHold(h, 'svc-projects', first.hold.id, release());
    const second = await fundedHold(h, HELD);
    const whole = await releaseHold(h, 'svc-projects', second.hold.id, release());
    expect(whole.data?.payouts.map((p) => p.amount.amountPaise)).toEqual([String(NET)]);
  });
});
