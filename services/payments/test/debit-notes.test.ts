// A seller's debit note against its goods invoice (docs/design/gst-documents.md §3; FG-05): its own
// series, only for money already in the order's hold (D1), never on a levied line (D4), replayed by
// key; the release is the invoice less its credit notes plus its debit notes (D2), a credit note
// may credit what a debit note added (D5), and the seller's GST month counts it.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { invoices, refunds } from '../src/db/schema';
import { invoiceHtml, linesOf } from '../src/invoices/invoices';
import { activePayee, fundedHold, refundHold, releaseHold, WORKED } from './fixtures';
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
/** The tiles' price up by ₹50 a box: ₹500 and its ₹90 GST, already topped up into the hold. */
const RISE = [{ lineNo: 1, quantity: '0', taxablePaise: '50000', gstPaise: '9000' }];
const RISE_TOTAL = 59_000n;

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

const issue = (holdId: string) =>
  h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
    params: { path: { holdId } },
    body: { payeeRef: SELLER, supplier: SUPPLIER, placeOfSupply: '29', lines: LINES },
  });
const debit = (
  invoiceId: string,
  lines: unknown[],
  key: string = randomUUID(),
  token = 'svc-commerce',
) =>
  h.client(token).POST('/v1/invoices/{invoiceId}/debit-notes', {
    params: { path: { invoiceId }, header: { 'idempotency-key': key } },
    body: { reason: 'Tile price revised by the maker', lines: lines as never },
  });
const credit = (invoiceId: string, lines: unknown[]) =>
  h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
    params: { path: { invoiceId }, header: { 'idempotency-key': randomUUID() } },
    body: { reason: 'Boxes returned', lines: lines as never },
  });
async function refundDone(holdId: string, amountPaise: bigint) {
  const res = await refundHold(h, 'svc-commerce', holdId, amountPaise);
  const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, res.data!.id));
  await h.webhook({
    type: 'refund.processed',
    refundId: row!.id,
    providerRefundRef: row!.providerRefundRef as string,
  });
}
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

async function invoicedWithRoom(room = RISE_TOTAL) {
  await activeSeller();
  const { hold } = await fundedHold(h, ORDER_TOTAL + room);
  const invoice = (await issue(hold.id)).data!.invoice;
  return { hold, invoice };
}

describe('debit notes (FG-05, gst-documents.md §3)', () => {
  it('issues the seller’s debit note in its own series, naming its invoice', async () => {
    const { hold, invoice } = await invoicedWithRoom();
    const key = randomUUID();
    const res = await debit(invoice.id, RISE, key);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data?.invoice).toMatchObject({
      number: 'DN/2627/000001',
      kind: 'debit_note',
      issuerGstin: SELLER_GSTIN,
      issuerName: SUPPLIER.name,
      originalInvoiceId: invoice.id,
      holdId: hold.id,
      taxable: { amountPaise: '50000' },
      cgst: { amountPaise: '4500' },
      sgst: { amountPaise: '4500' },
      total: { amountPaise: '59000' },
      lines: [expect.objectContaining({ originalLineNo: 1, quantity: '0', hsnCode: '690721' })],
    });
    // Replayed by key; another body under it is refused.
    const again = await debit(invoice.id, RISE, key);
    expect(again.response.status).toBe(200);
    expect(again.data?.invoice.id).toBe(res.data?.invoice.id);
    const other = await debit(
      invoice.id,
      [{ ...RISE[0], taxablePaise: '10000', gstPaise: '1800' }],
      key,
    );
    expect(other.response.status).toBe(409);

    // Printed as a debit note against its invoice, with r.46(p) and (q).
    const [row] = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.id, res.data!.invoice.id));
    const html = invoiceHtml(
      row!,
      (await linesOf(h.service.db, [row!.id])).get(row!.id) ?? [],
      (await h.service.db.select().from(invoices).where(eq(invoices.id, invoice.id)))[0],
    );
    expect(html).toContain('<h1>Debit note</h1>');
    expect(html).toContain(`Against invoice <strong>${invoice.number}</strong>`);
    expect(html).toContain('Whether tax is payable on reverse charge: <strong>No</strong>');
    expect(html).toContain('Authorised signatory');
  });

  it('refuses one the hold does not cover (D1), a wrong GST, a levied or unknown line, a non-goods invoice', async () => {
    const { invoice } = await invoicedWithRoom(10_000n);
    expect((await debit(invoice.id, RISE)).error).toMatchObject({
      error: { code: 'DEBIT_EXCEEDS_HOLD' },
    });
    const wrongGst = await debit(invoice.id, [{ ...RISE[0], gstPaise: '9001' }]);
    expect(wrongGst.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
    const unknown = await debit(invoice.id, [{ ...RISE[0], lineNo: 9 }]);
    expect(unknown.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
    const twice = await debit(invoice.id, [RISE[0], RISE[0]]);
    expect(twice.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
    // Only services issue documents.
    expect((await debit(invoice.id, RISE, randomUUID(), 'finance-1')).response.status).toBe(403);

    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const list = await h.client('finance-1').GET('/v1/invoices', {
      params: { query: { holdId: hold.id } },
    });
    const commission = list.data!.invoices[0]!;
    expect((await debit(commission.id, RISE)).error).toMatchObject({
      error: { code: 'INVOICE_INVALID' },
    });
  });

  it('releases the invoice plus its debit notes (D2), and a released hold takes none', async () => {
    const { hold, invoice } = await invoicedWithRoom();
    expect((await debit(invoice.id, RISE)).response.status).toBe(201);
    const stale = await releaseHold(
      h,
      'svc-projects',
      hold.id,
      sellerRelease(ORDER_TOTAL, 1_200_000n),
    );
    // The invoice alone no longer matches the hold or the documents: refused.
    expect(stale.data, JSON.stringify(stale.error)).toBeUndefined();
    // With the documents but not the whole hold, refused at the goods check.
    const short = await releaseHold(
      h,
      'svc-projects',
      hold.id,
      sellerRelease(ORDER_TOTAL + RISE_TOTAL, 1_200_000n),
    );
    expect(short.data, JSON.stringify(short.error)).toBeUndefined();
    const released = await releaseHold(
      h,
      'svc-projects',
      hold.id,
      sellerRelease(ORDER_TOTAL + RISE_TOTAL, 1_250_000n),
    );
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    expect((await debit(invoice.id, RISE)).error).toMatchObject({
      error: { code: 'HOLD_INVALID_TRANSITION' },
    });

    // The seller's GST month counts it with its invoice (D2), and Finance's lists show it.
    const report = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
      params: { path: { partyRef: SELLER }, query: { month: '2026-10' } },
    });
    expect(report.data, JSON.stringify(report.error)).toMatchObject({
      documents: [
        { kind: 'supply', number: invoice.number },
        { kind: 'debit_note', creditsNumber: invoice.number },
      ],
      totals: { taxable: { amountPaise: '1250000' } },
    });
    const tiles = report.data!.hsnSummary.find((r) => r.hsnCode === '690721');
    expect(tiles).toMatchObject({ quantity: '10', taxable: { amountPaise: '1050000' } });
  });

  it('lets a credit note credit what a debit note added, within what was refunded (D5)', async () => {
    const { hold, invoice } = await invoicedWithRoom();
    await debit(invoice.id, RISE);
    // Every box returned at its raised price: ₹10,500 and ₹1,890 GST.
    const all = [{ lineNo: 1, quantity: '10', taxablePaise: '1050000', gstPaise: '189000' }];
    expect((await credit(invoice.id, all)).error).toMatchObject({
      error: { code: 'CREDIT_EXCEEDS_REFUND' },
    });
    await refundDone(hold.id, 1_239_000n);
    const res = await credit(invoice.id, all);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    // Nothing beyond the raised line.
    const more = await credit(invoice.id, [
      { lineNo: 1, quantity: '0.001', taxablePaise: '100', gstPaise: '18' },
    ]);
    expect(more.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
  });
});
