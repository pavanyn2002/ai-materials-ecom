// Goods tax invoices and credit notes (docs/design/materials-orders.md Q4, C7, C8): a seller's
// invoice with lines and its registered address at dispatch, credit notes only for refunded money,
// and a release that must equal the invoice less its credit notes.
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { invoices, refunds } from '../src/db/schema';
import { invoiceHtml } from '../src/invoices/invoices';
import { activePayee, fundedHold, refundHold, releaseHold, VENDOR, WORKED } from './fixtures';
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
const ADDRESS = '14 Old Madras Road, Bengaluru, Karnataka 560016';
const SUPPLIER = {
  gstin: SELLER_GSTIN,
  name: 'Kaveri Building Supplies Pvt Ltd',
  address: ADDRESS,
};

/** 10 boxes of tiles at ₹1,000 and 5 bags of adhesive at ₹400, both at 18%: ₹14,160. */
const LINES = [
  {
    description: 'Vitrified floor tile 600×600 (SKU TILE-600-GRY)',
    hsnCode: '690721',
    quantity: '10',
    unit: 'BOX',
    taxablePaise: '1000000',
    gstRateBps: 1800,
    gstPaise: '180000',
  },
  {
    description: 'Tile adhesive 20 kg (SKU ADH-20)',
    hsnCode: '3214',
    quantity: '5',
    unit: 'BAG',
    taxablePaise: '200000',
    gstRateBps: 1800,
    gstPaise: '36000',
  },
];
const ORDER_TOTAL = 1_416_000n;

async function activeSeller(partyRef = SELLER) {
  const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
    body: {
      partyRef,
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
    providerAccountRef: h.provider.accounts.get(partyRef)?.providerAccountRef as string,
    status: 'activated',
  });
}

const issue = (holdId: string, body: Record<string, unknown> = {}) =>
  h.client('svc-commerce').POST('/v1/holds/{holdId}/supply-invoice', {
    params: { path: { holdId } },
    body: { payeeRef: SELLER, supplier: SUPPLIER, placeOfSupply: '29', lines: LINES, ...body },
  });

const credit = (invoiceId: string, lines: unknown[], key: string = randomUUID()) =>
  h.client('svc-commerce').POST('/v1/invoices/{invoiceId}/credit-notes', {
    params: { path: { invoiceId }, header: { 'idempotency-key': key } },
    body: { reason: 'Two boxes broken on delivery', lines: lines as never },
  });

const paise = (m: { amountPaise: string } | undefined) => m?.amountPaise;

/** Refunds part of the hold and has the aggregator complete it, so the hold can release. */
async function refundDone(holdId: string, amountPaise: bigint) {
  const res = await refundHold(h, 'svc-commerce', holdId, amountPaise);
  const [row] = await h.service.db.select().from(refunds).where(eq(refunds.id, res.data!.id));
  await h.webhook({
    type: 'refund.processed',
    refundId: row!.id,
    providerRefundRef: row!.providerRefundRef as string,
  });
}
const listFor = async (holdId: string) =>
  (await h.client('finance-1').GET('/v1/invoices', { params: { query: { holdId } } })).data
    ?.invoices ?? [];

/** The seller's release of what the invoice stands for: 0.1% TDS, 0.5% TCS, 5% commission. */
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

describe('goods invoices at dispatch (Q4, C8)', () => {
  it('issues the seller’s invoice with its lines and registered address, in its own series', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const res = await issue(hold.id);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data?.invoice).toMatchObject({
      number: 'SP/2627/000001',
      kind: 'supply',
      issuerGstin: SELLER_GSTIN,
      issuerName: SUPPLIER.name,
      issuerAddress: ADDRESS,
      recipientKind: 'customer',
      recipientRef: CUSTOMER,
      placeOfSupply: '29',
      sacCode: '690721',
      originalInvoiceId: null,
    });
    const invoice = res.data!.invoice;
    expect([invoice.taxable, invoice.cgst, invoice.sgst, invoice.total].map(paise)).toEqual([
      '1200000',
      '108000',
      '108000',
      '1416000',
    ]);
    expect(invoice.lines.map((l) => [l.lineNo, l.quantity, l.unit, paise(l.cgst)])).toEqual([
      [1, '10', 'BOX', '90000'],
      [2, '5', 'BAG', '18000'],
    ]);
    // A repeat returns the same invoice; other lines for the same order are refused.
    const again = await issue(hold.id);
    expect(again.response.status).toBe(200);
    expect(again.data?.invoice.id).toBe(invoice.id);
    const other = await issue(hold.id, { lines: [LINES[0]] });
    expect(other.error).toMatchObject({ error: { code: 'INVOICE_EXISTS' } });
    // Ops corrected the seller's address after the invoice was issued: a retry gets the invoice
    // as issued (a legal document), not a refusal that would block the dispatch.
    const moved = await issue(hold.id, {
      supplier: { ...SUPPLIER, address: '12 New Road, Peenya, Bengaluru 560058' },
    });
    expect(moved.response.status).toBe(200);
    expect(moved.data?.invoice).toMatchObject({ id: invoice.id, issuerAddress: ADDRESS });

    const [row] = await h.service.db
      .select()
      .from(invoices)
      .where(sql`kind = 'supply'`);
    const html = invoiceHtml(row!, []);
    expect(html).toContain(ADDRESS);
  });

  it('invoices a business buyer by name, address and GSTIN, and its credit note too', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const buyer = {
      name: 'Studio Aangan Design LLP',
      gstin: '29AAPFS1234K1Z9',
      address: '4 Lavelle Road, Bengaluru, KA 560001',
    };
    const bad = await issue(hold.id, { buyer: { ...buyer, gstin: '29AAPFS1234K' } });
    expect(bad.response.status).toBe(400);
    const res = await issue(hold.id, { buyer });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data?.invoice).toMatchObject({
      recipientRef: CUSTOMER,
      recipientGstin: buyer.gstin,
      recipientName: buyer.name,
      recipientAddress: buyer.address,
      placeOfSupply: '29',
    });
    await refundDone(hold.id, 236_000n);
    const note = await credit(res.data!.invoice.id, [
      { lineNo: 1, quantity: '2', taxablePaise: '200000', gstPaise: '36000' },
    ]);
    expect(note.data?.invoice).toMatchObject({
      kind: 'credit_note',
      recipientGstin: buyer.gstin,
      recipientName: buyer.name,
      recipientAddress: buyer.address,
    });
    const [row] = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.id, res.data!.invoice.id));
    const html = invoiceHtml(row!, []);
    expect(html).toContain('Billed to <strong>Studio Aangan Design LLP</strong>');
    expect(html).toContain(`GSTIN ${buyer.gstin}`);
    // A consumer is still billed by reference, without a name.
    expect(invoiceHtml({ ...row!, recipientName: null, recipientGstin: null }, [])).toContain(
      `Billed to ${CUSTOMER}</p>`,
    );
  });

  it('charges IGST on every line when the site is in another state', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const res = await issue(hold.id, { placeOfSupply: '33' });
    expect(res.data?.invoice.lines.map((l) => paise(l.igst))).toEqual(['180000', '36000']);
    expect(paise(res.data?.invoice.cgst)).toBe('0');
  });

  it('refuses another GSTIN, a non-seller, wrong tax, more than the hold, or a hold not held', async () => {
    await activeSeller();
    await activePayee(h);
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const gstin = await issue(hold.id, { supplier: { ...SUPPLIER, gstin: '29ABCDE1234F1Z5' } });
    expect(gstin.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
    const vendor = await issue(hold.id, {
      payeeRef: VENDOR,
      supplier: { ...SUPPLIER, gstin: '29ABCDE1234F1Z5' },
    });
    expect(vendor.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
    const tax = await issue(hold.id, { lines: [{ ...LINES[0], gstPaise: '180001' }] });
    expect(tax.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
    const small = await fundedHold(h, 100_000n);
    const over = await issue(small.hold.id);
    expect(over.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
    await refundHold(h, 'svc-commerce', small.hold.id, 100_000n);
    const refunded = await issue(small.hold.id, {
      lines: [{ ...LINES[1], quantity: '1', taxablePaise: '40000', gstPaise: '7200' }],
    });
    expect(refunded.error).toMatchObject({ error: { code: 'HOLD_INVALID_TRANSITION' } });
    expect(await listFor(hold.id)).toEqual([]);
  });
});

describe('credit notes for refunded money (C7)', () => {
  const TWO_BOXES = [{ lineNo: 1, quantity: '2', taxablePaise: '200000', gstPaise: '36000' }];

  it('names the entity its invoice named, whatever registration starts since (cities.md M4)', async () => {
    await activeSeller();
    // A Telangana delivery before the platform registered there: the head office issues on behalf.
    h.clock.set(new Date('2026-12-02T06:00:00.000Z'));
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const invoice = (await issue(hold.id, { placeOfSupply: '36' })).data!.invoice;
    const from = new Date('2026-12-03T00:00:00.000Z');
    h.settings.rows.push(
      {
        key: 'brand.legal.gstin',
        value: '36AAAAA0000A1Z5',
        from,
        scope: 'state:36',
        id: 'cfv_tg1',
      },
      {
        key: 'brand.legal.address',
        value: 'Test office, Hyderabad',
        from,
        scope: 'state:36',
        id: 'cfv_tg2',
      },
    );
    h.clock.set(new Date('2026-12-04T06:00:00.000Z'));
    await refundHold(h, 'svc-commerce', hold.id, 236_000n);
    const note = await credit(invoice.id, TWO_BOXES);
    expect(note.response.status, JSON.stringify(note.error)).toBe(201);
    const issuers = (
      await h.service.db.execute<{ id: string; gstin: string }>(
        sql`select id, platform_issuer->>'gstin' as gstin from invoices where id in (${invoice.id}, ${note.data!.invoice.id})`,
      )
    ).rows;
    expect(issuers.map((r) => r.gstin)).toEqual(['29AAAAA0000A1Z5', '29AAAAA0000A1Z5']);
  });

  it('credits refunded lines only, in the seller’s CN series, once per key', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const invoice = (await issue(hold.id)).data!.invoice;
    // Nothing refunded yet: a credit note would credit money the customer still has held.
    const early = await credit(invoice.id, TWO_BOXES);
    expect(early.error).toMatchObject({ error: { code: 'CREDIT_EXCEEDS_REFUND' } });

    await refundHold(h, 'svc-commerce', hold.id, 236_000n);
    const key = randomUUID();
    const note = await credit(invoice.id, TWO_BOXES, key);
    expect(note.response.status, JSON.stringify(note.error)).toBe(201);
    expect(note.data?.invoice).toMatchObject({
      number: 'CN/2627/000001',
      kind: 'credit_note',
      issuerGstin: SELLER_GSTIN,
      issuerAddress: ADDRESS,
      originalInvoiceId: invoice.id,
    });
    expect(note.data?.invoice.lines[0]).toMatchObject({
      lineNo: 1,
      originalLineNo: 1,
      quantity: '2',
      hsnCode: '690721',
      unit: 'BOX',
    });
    expect(paise(note.data?.invoice.total)).toBe('236000');
    const replay = await credit(invoice.id, TWO_BOXES, key);
    expect(replay.response.status).toBe(200);
    expect(replay.data?.invoice.id).toBe(note.data?.invoice.id);
    const reused = await credit(invoice.id, [{ ...TWO_BOXES[0], quantity: '1' }], key);
    expect(reused.error).toMatchObject({ error: { code: 'IDEMPOTENCY_MISMATCH' } });
    // Beyond the refund, and beyond the line, are both refused.
    const more = await credit(invoice.id, TWO_BOXES);
    expect(more.error).toMatchObject({ error: { code: 'CREDIT_EXCEEDS_REFUND' } });
    await refundHold(h, 'svc-commerce', hold.id, 1_180_000n);
    const beyond = await credit(invoice.id, [
      { lineNo: 1, quantity: '9', taxablePaise: '900000', gstPaise: '162000' },
    ]);
    expect(beyond.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
    const [row] = await h.service.db
      .select()
      .from(invoices)
      .where(sql`kind = 'credit_note'`);
    const html = invoiceHtml(
      row!,
      [],
      (
        await h.service.db
          .select()
          .from(invoices)
          .where(sql`kind = 'supply'`)
      )[0],
    );
    expect(html).toContain('Credit note');
    expect(html).toContain(`Against invoice <strong>${invoice.number}</strong>`);
  });

  it('lists invoices by id for a trade statement, at most 200 (trade-extras.md E2)', async () => {
    await activeSeller();
    const a = await fundedHold(h, ORDER_TOTAL);
    const b = await fundedHold(h, ORDER_TOTAL);
    const first = (await issue(a.hold.id)).data!.invoice;
    const second = (await issue(b.hold.id)).data!.invoice;
    await refundDone(a.hold.id, 236_000n);
    const note = (await credit(first.id, TWO_BOXES)).data!.invoice;
    const byIds = async (ids: string) =>
      h.client('finance-1').GET('/v1/invoices', { params: { query: { ids } } });
    const res = await byIds(`${first.id},${note.id},${first.id}`);
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.invoices.map((i) => i.id).sort()).toEqual([first.id, note.id].sort());
    expect(res.data?.invoices.some((i) => i.id === second.id)).toBe(false);
    expect(res.data?.invoices.find((i) => i.id === note.id)?.lines).toHaveLength(1);
    const tooMany = Array.from({ length: 201 }, (_, i) => `inv_${i}`).join(',');
    expect((await byIds(tooMany)).response.status).toBe(400);
  });

  it('narrows invoices by id to those issued in a window, its end left out (trade-extras.md E2)', async () => {
    await activeSeller();
    const a = await fundedHold(h, ORDER_TOTAL);
    const b = await fundedHold(h, ORDER_TOTAL);
    const first = (await issue(a.hold.id)).data!.invoice;
    h.clock.advance(86_400_000);
    const second = (await issue(b.hold.id)).data!.invoice;
    const list = (query: { issuedFrom?: string; issuedTo?: string }) =>
      h.client('finance-1').GET('/v1/invoices', {
        params: { query: { ids: `${first.id},${second.id}`, ...query } },
      });
    const idsOf = (res: Awaited<ReturnType<typeof list>>) => res.data?.invoices.map((i) => i.id);
    expect(idsOf(await list({ issuedFrom: second.issuedAt }))).toEqual([second.id]);
    expect(idsOf(await list({ issuedTo: second.issuedAt }))).toEqual([first.id]);
    expect(idsOf(await list({ issuedFrom: first.issuedAt, issuedTo: second.issuedAt }))).toEqual([
      first.id,
    ]);
    expect((await list({ issuedFrom: '2026-10' })).response.status).toBe(400);
  });

  it('refuses a credit note against an invoice that is not a goods invoice', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const [commission] = await listFor(hold.id);
    const res = await credit(commission!.id, TWO_BOXES);
    expect(res.error).toMatchObject({ error: { code: 'INVOICE_INVALID' } });
  });
});

describe('the release of an invoiced order (C7)', () => {
  it('releases exactly the invoice less its credit notes, with the commission invoice only', async () => {
    await activeSeller();
    const { hold } = await fundedHold(h, ORDER_TOTAL);
    const invoice = (await issue(hold.id)).data!.invoice;
    await refundDone(hold.id, 236_000n);
    await credit(invoice.id, [
      { lineNo: 1, quantity: '2', taxablePaise: '200000', gstPaise: '36000' },
    ]);

    // The whole order is no longer what the invoice stands for.
    const stale = await releaseHold(
      h,
      'svc-projects',
      hold.id,
      sellerRelease(1_180_000n, 1_200_000n),
    );
    expect(stale.error).toMatchObject({ error: { code: 'BREAKDOWN_INVALID_LINE' } });
    const scheduled = await h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId: hold.id } },
      body: {
        autoReleaseAt: '2026-10-20T06:00:00.000Z',
        breakdown: sellerRelease(1_180_000n, 1_000_000n),
      },
    });
    expect(scheduled.response.status, JSON.stringify(scheduled.error)).toBe(200);
    const released = await releaseHold(
      h,
      'svc-projects',
      hold.id,
      sellerRelease(1_180_000n, 1_000_000n),
    );
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    // ₹11,800 − ₹10 TDS − ₹50 TCS − ₹590 commission with GST.
    expect(paise(released.data?.payouts[0]?.amount)).toBe('1115000');
    const kinds = (await listFor(hold.id)).map((i) => i.kind).sort();
    expect(kinds).toEqual(['commission', 'credit_note', 'supply']);
    const gstr8 = await h.client('finance-1').GET('/v1/tax/gstr8', {
      params: { query: { month: '2026-10' } },
    });
    expect(gstr8.data?.suppliers).toEqual([
      expect.objectContaining({
        gstin: SELLER_GSTIN,
        taxable: expect.objectContaining({ amountPaise: '1000000' }),
      }),
    ]);
    expect(gstr8.data?.reconciled).toBe(true);

    // The seller's own month (seller-hub.md §9 Q9): its invoice and credit note, net of each other,
    // the same TCS as GSTR-8 counts for its GSTIN, and the commission invoice issued to it.
    const report = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
      params: { path: { partyRef: SELLER }, query: { month: '2026-10' } },
    });
    expect(report.data, JSON.stringify(report.error)).toMatchObject({
      gstins: [SELLER_GSTIN],
      documents: [
        { kind: 'supply', number: invoice.number, creditsNumber: null, recipientGstin: null },
        { kind: 'credit_note', creditsNumber: invoice.number },
      ],
      tcs: [{ holdId: hold.id, gstin: SELLER_GSTIN, taxable: { amountPaise: '1000000' } }],
      totals: { taxable: { amountPaise: '1000000' } },
    });
    const supplier = gstr8.data!.suppliers[0]!;
    expect(report.data?.totals.tcs.amountPaise).toBe(
      String(
        BigInt(supplier.tcsCgst.amountPaise) +
          BigInt(supplier.tcsSgst.amountPaise) +
          BigInt(supplier.tcsIgst.amountPaise),
      ),
    );
    const hsnTaxable = report.data!.hsnSummary.reduce(
      (sum, row) => sum + BigInt(row.taxable.amountPaise),
      0n,
    );
    expect(hsnTaxable).toBe(1_000_000n);
    expect(report.data?.commissionInvoices).toHaveLength(1);
    const other = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
      params: {
        path: { partyRef: 'org_01M4T0000000000000000OTHER1' },
        query: { month: '2026-10' },
      },
    });
    expect(other.data).toMatchObject({
      gstins: [],
      documents: [],
      tcs: [],
      commissionInvoices: [],
    });
    // Another party onboarded under the same GSTIN sees none of this seller's documents.
    const sameGstin = 'org_01M4T0000000000000SAMEGST1';
    await activeSeller(sameGstin);
    const twin = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
      params: { path: { partyRef: sameGstin }, query: { month: '2026-10' } },
    });
    expect(twin.data).toMatchObject({
      gstins: [SELLER_GSTIN],
      documents: [],
      hsnSummary: [],
      tcs: [],
      totals: { taxable: { amountPaise: '0' } },
    });
    const badMonth = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
      params: { path: { partyRef: SELLER }, query: { month: '2026-13' } },
    });
    expect(badMonth.response.status).toBe(400);
  });

  it('prints a vendor’s registered address on its service invoice at release', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      ...WORKED,
      supplierGstin: '29ABCDE1234F1Z5',
      supplierName: 'Vendor A1 Tiling',
      supplierAddress: '3 Church Street, Bengaluru, Karnataka 560001',
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const supply = (await listFor(hold.id)).find((i) => i.kind === 'supply');
    expect(supply?.issuerAddress).toBe('3 Church Street, Bengaluru, Karnataka 560001');
    // Issued for the vendor, but a service at release: not in its goods report.
    const [row] = await h.service.db.select().from(invoices).where(eq(invoices.id, supply!.id));
    expect(row?.issuerRef).toBe(VENDOR);
    const report = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
      params: { path: { partyRef: VENDOR }, query: { month: '2026-10' } },
    });
    expect(report.data?.documents).toEqual([]);
    const lone = await fundedHold(h, 11_800_000n);
    const orphan = await releaseHold(h, 'svc-projects', lone.hold.id, {
      ...WORKED,
      supplierAddress: '3 Church Street, Bengaluru, Karnataka 560001',
    });
    expect(orphan.error).toMatchObject({ error: { code: 'BREAKDOWN_INVALID_LINE' } });
  });
});
