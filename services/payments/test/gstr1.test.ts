// The platform's GSTR-1 input over Postgres (docs/design/gst-documents.md §5): its own invoices in
// B2B, B2CL and B2CS, its s.9(5) supplies in Table 15, suppliers' documents through it in Table
// 14 net of their credit notes, documents waiting for an IRN left out, Finance staff only.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { invoices, refunds } from '../src/db/schema';
import { activePayee, fundedHold, refundHold, releaseHold, VENDOR_9_5, WORKED } from './fixtures';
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

const PLATFORM = '29AAAAA0000A1Z5';
const SELLER = 'org_01M4T000000000000000SEKKR1';
const SELLER_GSTIN = '29AAECK1234M1Z2';
const SUPPLIER = {
  gstin: SELLER_GSTIN,
  name: 'Kaveri Building Supplies Pvt Ltd',
  address: '14 Old Madras Road, Bengaluru, Karnataka 560016',
};
const LINE = {
  description: 'Vitrified floor tile 600×600',
  hsnCode: '690721',
  quantity: '10',
  unit: 'BOX',
  taxablePaise: '1000000',
  gstRateBps: 1800,
  gstPaise: '180000',
};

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

/** A seller's goods invoice of ₹11,800 and a credit note of ₹2,360 on two boxes refunded. */
async function goodsWithCredit() {
  await activeSeller();
  const { hold } = await fundedHold(h, 1_180_000n);
  const issued = await h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
    params: { path: { holdId: hold.id } },
    body: { payeeRef: SELLER, supplier: SUPPLIER, placeOfSupply: '29', lines: [LINE] },
  });
  expect(issued.response.status, JSON.stringify(issued.error)).toBe(201);
  const refund = await refundHold(h, 'svc-commerce', hold.id, 236_000n);
  const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, refund.data!.id));
  await h.webhook({
    type: 'refund.processed',
    refundId: row!.id,
    providerRefundRef: row!.providerRefundRef as string,
  });
  const note = await h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
    params: {
      path: { invoiceId: issued.data!.invoice.id },
      header: { 'idempotency-key': randomUUID() },
    },
    body: {
      reason: 'Two boxes broken on delivery',
      lines: [{ lineNo: 1, quantity: '2', taxablePaise: '200000', gstPaise: '36000' }],
    },
  });
  expect(note.response.status, JSON.stringify(note.error)).toBe(201);
}

/** A platform invoice written directly: what no release issues today (B2CL, a pending IRN). */
async function platformInvoice(over: Partial<typeof invoices.$inferInsert>) {
  const taxable = over.taxablePaise ?? 20_000_000n;
  const igst = over.igstPaise ?? (taxable * 18n) / 100n;
  await h.service.db.insert(invoices).values({
    id: `inv_${randomUUID().replace(/-/g, '').slice(0, 26)}`,
    number: 'PF/2627/009001',
    kind: 'platform_fee',
    issuerGstin: PLATFORM,
    recipientKind: 'customer',
    recipientRef: CUSTOMER,
    placeOfSupply: '27',
    sacCode: '998599',
    description: 'Platform fee',
    taxablePaise: taxable,
    cgstPaise: 0n,
    sgstPaise: 0n,
    igstPaise: igst,
    totalPaise: taxable + igst,
    holdId: `hld_${randomUUID()}`,
    entryId: `je_${randomUUID()}`,
    issuedAt: new Date('2026-10-12T06:00:00.000Z'),
    ...over,
  });
}

const report = (query: { month: string; gstin?: string }, token = 'finance-1') =>
  h.client(token).GET('/v1/tax/gstr1', { params: { query } });

describe('the platform’s GSTR-1 input', () => {
  it('puts each document in its table, Table 14 net of credit notes, Table 15 for s.9(5)', async () => {
    await activePayee(h);
    await activePayee(h, VENDOR_9_5, 'unregistered');
    // A registered vendor: its commission invoice to it (B2B) and its own invoice (Table 14).
    const registered = await fundedHold(h, 11_800_000n);
    const supplied = await releaseHold(h, 'svc-projects', registered.hold.id, {
      ...WORKED,
      supplierGstin: '29ABCDE1234F1Z5',
      supplierName: 'Sharma Interiors',
    });
    expect(supplied.response.status, JSON.stringify(supplied.error)).toBe(200);
    // An unregistered vendor: commission and platform fee to consumers (B2CS), s.9(5) (Table 15).
    const unregistered = await fundedHold(h, 1_191_682n);
    const released = await releaseHold(h, 'svc-projects', unregistered.hold.id, {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '1000000',
      gst95Paise: '180000',
      platformFeePaise: '9900',
      platformFeeGstPaise: '1782',
      commissionPaise: '100000',
      commissionGstPaise: '18000',
      tdsPaise: '1000',
      serviceSacCode: '995461',
    });
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    await goodsWithCredit();
    // An inter-state ₹2 lakh fee to a consumer (B2CL), and one waiting for its IRN (left out).
    await platformInvoice({});
    await platformInvoice({ number: 'PF/2627/009002', einvoiceStatus: 'pending' });

    const res = await report({ month: '2026-10' });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const r = res.data!;
    expect(r.awaitingIrn).toBe(1);
    expect(r.b2clThreshold.amountPaise).toBe('10000000');
    expect(r.registrations.map((g) => g.gstin)).toEqual([PLATFORM]);
    const own = r.registrations[0]!;
    expect(own.b2b).toEqual([
      expect.objectContaining({
        recipientGstin: '29ABCDE1234F1Z5',
        number: 'CM/2627/000001',
        kind: 'commission',
        reverseCharge: 'N',
        rateBps: 1800,
        taxable: { amountPaise: '1000000', currency: 'INR' },
      }),
    ]);
    expect(own.b2cl.map((x) => [x.number, x.placeOfSupply, x.igst.amountPaise])).toEqual([
      ['PF/2627/009001', '27', '3600000'],
    ]);
    // The unregistered vendor's commission and the customer's fee, both intra-state at 18%.
    expect(
      own.b2cs.map((x) => [x.supplyType, x.placeOfSupply, x.rateBps, x.taxable.amountPaise]),
    ).toEqual([['intra', '29', 1800, '109900']]);
    expect(own.docs.map((d) => [d.nature, d.series, d.total])).toEqual([
      ['invoices', 'CM/2627', 2],
      ['invoices', 'PF/2627', 2],
    ]);
    expect(r.table15).toEqual([
      expect.objectContaining({
        section: 'b2c',
        supplierGstin: null,
        placeOfSupply: '29',
        rateBps: 1800,
        taxable: { amountPaise: '1000000', currency: 'INR' },
      }),
    ]);
    // The vendor's ₹1,00,000 and the seller's ₹10,000 less its ₹2,000 credit note.
    expect(r.table14.map((t) => [t.supplierGstin, t.documents, t.taxable.amountPaise])).toEqual([
      ['29AAECK1234M1Z2', 2, '800000'],
      ['29ABCDE1234F1Z5', 1, '10000000'],
    ]);

    // One registration: its own tables and its state's suppliers; another state's has nothing.
    const one = (await report({ month: '2026-10', gstin: PLATFORM })).data!;
    expect(one.registrations).toHaveLength(1);
    expect(one.table14).toHaveLength(2);
    const other = (await report({ month: '2026-10', gstin: '27AAAAA0000A1Z5' })).data!;
    expect([other.registrations, other.table14, other.table15]).toEqual([[], [], []]);
    // A month with nothing.
    const empty = (await report({ month: '2026-09' })).data!;
    expect([empty.registrations, empty.table14, empty.table15]).toEqual([[], [], []]);
  });

  it('counts an invoice whose IRN was cancelled only in Table 13', async () => {
    await platformInvoice({
      recipientGstin: '27AAAPZ1234C1Z9',
      kind: 'commission',
      number: 'CM/2627/009001',
      einvoiceStatus: 'cancelled',
      irn: 'a'.repeat(64),
      irnAckNo: '182610270000001',
      irnAckAt: new Date('2026-10-12T06:00:00.000Z'),
      signedQr: 'qr',
      irnCancelledAt: new Date('2026-10-12T07:00:00.000Z'),
    });
    const r = (await report({ month: '2026-10' })).data!;
    const own = r.registrations[0]!;
    expect(own.b2b).toEqual([]);
    expect(own.docs).toEqual([
      expect.objectContaining({ series: 'CM/2627', total: 1, cancelled: 1, net: 0 }),
    ]);
    expect(own.totals.documents).toBe(0);
  });

  it('adds debit notes: a supplier’s to Table 14, the platform’s to Table 9B as type D', async () => {
    await goodsWithCredit();
    const [goods] = await h.service.db.select().from(invoices).where(eq(invoices.kind, 'supply'));
    await platformInvoice({
      number: 'DN/2627/000001',
      kind: 'debit_note',
      issuerGstin: SELLER_GSTIN,
      issuerName: SUPPLIER.name,
      issuerRef: SELLER,
      placeOfSupply: '29',
      taxablePaise: 100_000n,
      cgstPaise: 9_000n,
      sgstPaise: 9_000n,
      igstPaise: 0n,
      totalPaise: 118_000n,
      holdId: goods!.holdId,
      entryId: null,
      originalInvoiceId: goods!.id,
    });
    await platformInvoice({
      number: 'CM/2627/009001',
      kind: 'commission',
      recipientGstin: '27AAAPZ1234C1Z9',
      taxablePaise: 100_000n,
      igstPaise: 18_000n,
      totalPaise: 118_000n,
    });
    const [commission] = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.number, 'CM/2627/009001'));
    await platformInvoice({
      number: 'DN/2627/000001',
      kind: 'debit_note',
      recipientGstin: '27AAAPZ1234C1Z9',
      taxablePaise: 10_000n,
      igstPaise: 1_800n,
      totalPaise: 11_800n,
      holdId: commission!.holdId,
      originalInvoiceId: commission!.id,
    });
    const r = (await report({ month: '2026-10' })).data!;
    expect(r.table14.map((t) => [t.supplierGstin, t.documents, t.taxable.amountPaise])).toEqual([
      [SELLER_GSTIN, 3, '900000'],
    ]);
    const own = r.registrations[0]!;
    expect(own.cdnr).toEqual([
      expect.objectContaining({
        noteType: 'D',
        number: 'DN/2627/000001',
        originalNumber: 'CM/2627/009001',
        recipientGstin: '27AAAPZ1234C1Z9',
        taxable: { amountPaise: '10000', currency: 'INR' },
      }),
    ]);
    expect(own.docs.map((d) => [d.nature, d.series, d.total])).toEqual([
      ['debit_notes', 'DN/2627', 1],
      ['invoices', 'CM/2627', 1],
    ]);
    expect(own.totals.taxable.amountPaise).toBe('110000');
  });

  it('is for Finance staff only, and refuses a bad month', async () => {
    for (const token of ['svc-core-api', 'svc-projects', 'support']) {
      expect((await report({ month: '2026-10' }, token)).response.status, token).toBe(403);
    }
    expect((await report({ month: '2026-13' })).response.status).toBe(400);
    expect((await report({ month: '2026-10', gstin: 'not-a-gstin' })).response.status).toBe(400);
  });

  it('fails closed when the threshold cannot be read', async () => {
    h.settings.unknownKeys.push('tax.gstr1.b2cl_threshold_paise');
    // A month not read before: a value read once at an instant past is kept (settings.ts).
    const res = await report({ month: '2026-08' });
    expect(res.response.status).toBe(503);
    expect(res.error).toMatchObject({ error: { code: 'SETTINGS_UNAVAILABLE' } });
  });
});
