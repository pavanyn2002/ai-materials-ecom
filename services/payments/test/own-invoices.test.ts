// A vendor's own tax invoices for off-platform clients (docs/design/toolkit.md K3, K4, §4):
// numbered per supplier GSTIN and prefix without gaps, once per subject, refused for another
// party's GSTIN, cancelled by one credit note, PDFs owned by the vendor, and in its GST month.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { formatNumber, requestInvoiceDocuments } from '../src/invoices/invoices';
import { OWN_NUMBER, ownNumber } from '../src/invoices/own';
import { activePayee, VENDOR, VENDOR_9_5 } from './fixtures';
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

/** The fixtures' registered vendor (fixtures.ts `kyc`). */
const GSTIN = '29ABCDE1234F1Z5';
const ULID = (n: number) => String(n).padStart(26, '0');
const subject = (n: number) => `tki_${ULID(n)}`;
const CLIENT = `tkc_${ULID(1)}`;

/** 120 sq ft of tiling at ₹90 and a fixed ₹2,500 job, both at 18%: ₹15,694. */
const body = (n: number, overrides: Record<string, unknown> = {}) => ({
  subjectRef: subject(n),
  supplier: {
    gstin: GSTIN,
    name: 'Sharma Interiors',
    address: '42 Indiranagar 100 Feet Road, Bengaluru, KA 560038',
  },
  buyer: { name: 'Meera Iyer', gstin: null, address: '7, 2nd Main, Indiranagar, Bengaluru' },
  recipientRef: CLIENT,
  placeOfSupply: '29',
  prefix: 'INV',
  description: 'Bathroom retiling',
  lines: [
    {
      description: 'Floor tiling',
      code: '9954',
      quantity: '120',
      unit: 'SQF',
      taxablePaise: '1080000',
      gstRateBps: 1800,
      gstPaise: '194400',
    },
    {
      description: 'Debris removal',
      code: '9954',
      quantity: '1',
      unit: 'OTH',
      taxablePaise: '250000',
      gstRateBps: 1800,
      gstPaise: '45000',
    },
  ],
  ...overrides,
});

const issue = (n: number, overrides: Record<string, unknown> = {}, token = 'svc-core-api') =>
  h.client(token).POST('/v1/parties/{partyRef}/invoices', {
    params: { path: { partyRef: VENDOR } },
    body: body(n, overrides) as never,
  });

describe('numbers', () => {
  it('fit Rule 46 and keep invoices and credit notes apart', () => {
    expect(ownNumber('INV', '2026-27', 1)).toBe('INV-2627-T-00001');
    expect(ownNumber('ABC', '2026-27', 99_999)).toBe('ABC-2627-T-99999');
    expect(ownNumber('ABC', '2026-27', 12, true)).toBe('ABC-2627-C-00012');
    expect(ownNumber('ABC', '2026-27', 99_999).length).toBeLessThanOrEqual(16);
    expect(() => ownNumber('INV', '2026-27', 100_000)).toThrow(/every number/);
    expect(() => ownNumber('ABCD', '2026-27', 1)).toThrow(/prefix/);
    expect(OWN_NUMBER.test('INV-2627-T-00001')).toBe(true);
  });

  it('can never be one of the platform’s, whatever layout Ops set', () => {
    // The platform's layouts have at most two separators (invoice.series.pattern); three refuse.
    expect(formatNumber('{prefix}-{fy}-{seq:5}', 'INV', '2026-27', 1)).toBe('INV-2627-00001');
    expect(OWN_NUMBER.test(formatNumber('{prefix}-{fy}-{seq:5}', 'INV', '2026-27', 1))).toBe(false);
    expect(OWN_NUMBER.test(formatNumber('{prefix}/{fy}/{seq:6}', 'SP', '2026-27', 7))).toBe(false);
    expect(() => formatNumber('{prefix}-{fy}-T-{seq:5}', 'INV', '2026-27', 1)).toThrow();
  });
});

describe('own invoices', () => {
  it('are issued on the vendor’s behalf in its own series, once per subject', async () => {
    await activePayee(h);
    const first = await issue(1);
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    expect(first.data?.invoice).toMatchObject({
      number: 'INV-2627-T-00001',
      kind: 'supply',
      issuerGstin: GSTIN,
      issuerName: 'Sharma Interiors',
      recipientRef: CLIENT,
      recipientName: 'Meera Iyer',
      placeOfSupply: '29',
      taxable: { amountPaise: '1330000' },
      cgst: { amountPaise: '119700' },
      sgst: { amountPaise: '119700' },
      igst: { amountPaise: '0' },
      total: { amountPaise: '1569400' },
      holdId: subject(1),
    });
    expect(first.data?.invoice.lines).toHaveLength(2);

    // The same request again is the same invoice; other content for the subject is refused.
    const again = await issue(1);
    expect(again.response.status).toBe(200);
    expect(again.data?.invoice.id).toBe(first.data?.invoice.id);
    const other = await issue(1, { description: 'Something else' });
    expect(other.error?.error.code).toBe('INVOICE_EXISTS');

    // Another subject takes the next number; another prefix starts its own series.
    expect((await issue(2)).data?.invoice.number).toBe('INV-2627-T-00002');
    expect((await issue(3, { prefix: 'TL' })).data?.invoice.number).toBe('TL-2627-T-00001');
    // Inter-state: all IGST.
    const igst = await issue(4, { placeOfSupply: '27' });
    expect(igst.data?.invoice).toMatchObject({
      number: 'INV-2627-T-00003',
      cgst: { amountPaise: '0' },
      igst: { amountPaise: '239400' },
    });
  });

  it('never share or skip a number when issued at once', async () => {
    await activePayee(h);
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => issue(10 + i)));
    const numbers = results.map((r) => r.data?.invoice.number).sort();
    expect(numbers).toEqual(
      Array.from({ length: 8 }, (_, i) => ownNumber('INV', '2026-27', i + 1)),
    );
  });

  it('refuse wrong GST, another party’s GSTIN, an unregistered party and other callers', async () => {
    await activePayee(h);
    const wrongTax = await issue(1, {
      lines: [{ ...body(1).lines[0], gstPaise: '194401' }],
    });
    expect(wrongTax.error?.error.code).toBe('INVOICE_INVALID');
    const otherGstin = await issue(2, {
      supplier: { ...body(2).supplier, gstin: '29AAKFS1234P1Z5' },
    });
    expect(otherGstin.error?.error.code).toBe('INVOICE_INVALID');
    expect((await issue(3, {}, 'svc-projects')).response.status).toBe(403);
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const unregistered = await h.client('svc-core-api').POST('/v1/parties/{partyRef}/invoices', {
      params: { path: { partyRef: VENDOR_9_5 } },
      body: body(4) as never,
    });
    expect(unregistered.error?.error.code).toBe('INVOICE_INVALID');
    // A failed issue took no number: the next one is the first.
    expect((await issue(5)).data?.invoice.number).toBe('INV-2627-T-00001');
  });

  it('are cancelled by one credit note for the whole invoice', async () => {
    await activePayee(h);
    const invoice = (await issue(1)).data!.invoice;
    const cancel = (partyRef = VENDOR) =>
      h.client('svc-core-api').POST('/v1/parties/{partyRef}/invoices/{invoiceId}/cancel', {
        params: { path: { partyRef, invoiceId: invoice.id } },
        body: { reason: 'Client changed the scope' },
      });
    expect((await cancel(VENDOR_9_5)).response.status).toBe(404);
    const note = await cancel();
    expect(note.response.status, JSON.stringify(note.error)).toBe(201);
    expect(note.data?.invoice).toMatchObject({
      kind: 'credit_note',
      number: 'INV-2627-C-00001',
      originalInvoiceId: invoice.id,
      total: { amountPaise: '1569400' },
    });
    expect(note.data?.invoice.lines.map((l) => l.originalLineNo)).toEqual([1, 2]);
    const again = await cancel();
    expect(again.response.status).toBe(200);
    expect(again.data?.invoice.id).toBe(note.data?.invoice.id);
  });

  it('have PDFs owned by the vendor and count in its GST month', async () => {
    await activePayee(h);
    const invoice = (await issue(1)).data!.invoice;
    await h.client('svc-core-api').POST('/v1/parties/{partyRef}/invoices/{invoiceId}/cancel', {
      params: { path: { partyRef: VENDOR, invoiceId: invoice.id } },
      body: { reason: 'Client changed the scope' },
    });
    const asked: { ownerKind: string; ownerId: string }[] = [];
    const render = async (input: { ownerKind: 'user' | 'org'; ownerId: string; html: string }) => {
      asked.push({ ownerKind: input.ownerKind, ownerId: input.ownerId });
      expect(input.html).toContain('Meera Iyer');
      return `med_01M4T0000000000000000000${String(asked.length).padStart(2, '0')}`;
    };
    expect(await requestInvoiceDocuments(h.services.invoices, render)).toBe(2);
    expect(asked).toEqual([
      { ownerKind: 'org', ownerId: VENDOR },
      { ownerKind: 'org', ownerId: VENDOR },
    ]);
    const read = await h
      .client('svc-core-api')
      .GET('/v1/invoices', { params: { query: { ids: invoice.id } } });
    expect(read.data?.invoices[0]?.documentMediaId).toMatch(/^med_/);

    const report = await h.client('svc-core-api').GET('/v1/parties/{partyRef}/gst-report', {
      params: { path: { partyRef: VENDOR }, query: { month: '2026-10' } },
    });
    expect(report.data, JSON.stringify(report.error)).toMatchObject({
      documents: [
        { kind: 'supply', number: invoice.number },
        { kind: 'credit_note', creditsNumber: invoice.number },
      ],
      totals: { taxable: { amountPaise: '0' } },
    });
  });
});
