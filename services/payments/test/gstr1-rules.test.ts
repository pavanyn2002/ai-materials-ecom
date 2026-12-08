// The platform's GSTR-1 input, pure (docs/design/gst-documents.md §5): the rate a document was
// charged at, the table it goes in, and rows that sum exactly to the documents they summarise.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  b2bRows,
  b2clRows,
  b2csRows,
  docSeriesRows,
  hsnRows,
  noteRows,
  rateBpsOf,
  sectionOf,
  seriesOf,
  STANDARD_RATES_BPS,
  sumAmounts,
  table14Rows,
  table15Rows,
  type Gstr1Doc,
} from '../src/invoices/gstr1-rules';
import { inReportOf } from '../src/invoices/gstr1';

const PLATFORM = '29AAAAA0000A1Z5';
const THRESHOLD = 10_000_000n;
const OCT = new Date('2026-10-10T06:00:00.000Z');

const pct = (paise: bigint, bps: bigint) => (paise * bps * 2n + 10_000n) / 20_000n;

function doc(over: Partial<Gstr1Doc> & { taxablePaise?: bigint; rateBps?: bigint } = {}): Gstr1Doc {
  const taxable = over.taxablePaise ?? 100_000n;
  const gst = pct(taxable, over.rateBps ?? 1800n);
  const place = over.placeOfSupply ?? '29';
  const intra = place === (over.issuerGstin ?? PLATFORM).slice(0, 2);
  const half = gst / 2n;
  return {
    id: 'inv_1',
    number: 'CM/2627/000001',
    kind: 'commission',
    issuerGstin: PLATFORM,
    recipientGstin: null,
    placeOfSupply: place,
    sacCode: '998599',
    issuedAt: OCT,
    cgstPaise: intra ? half : 0n,
    sgstPaise: intra ? gst - half : 0n,
    igstPaise: intra ? 0n : gst,
    levyPaise: 0n,
    totalPaise: taxable + gst,
    original: null,
    cancelled: false,
    ...over,
    taxablePaise: taxable,
  };
}

describe('the rate a document was charged at', () => {
  it('reads each standard rate back from its rounded tax', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 10_000n, max: 100_000_000_000n }),
        fc.constantFrom(...STANDARD_RATES_BPS),
        (taxable, rate) => {
          expect(rateBpsOf(taxable, pct(taxable, BigInt(rate)))).toBe(rate);
        },
      ),
    );
  });

  it('keeps a rate far from every standard one, and says 0 for no taxable value', () => {
    expect(rateBpsOf(100_000n, 15_000n)).toBe(1500);
    expect(rateBpsOf(0n, 0n)).toBe(0);
    // ₹1.01 at 18%: 18 paise, 1782 bps, is 18%.
    expect(rateBpsOf(101n, 18n)).toBe(1800);
  });
});

describe('which table a document goes in', () => {
  it('B2B with a GSTIN; B2CL inter-state above the threshold; else B2CS', () => {
    expect(sectionOf(doc({ recipientGstin: '27AAAPZ1234C1Z9' }), THRESHOLD)).toBe('b2b');
    const big = 20_000_000n;
    expect(sectionOf(doc({ placeOfSupply: '27', taxablePaise: big }), THRESHOLD)).toBe('b2cl');
    expect(sectionOf(doc({ placeOfSupply: '29', taxablePaise: big }), THRESHOLD)).toBe('b2cs');
    // At the threshold exactly, still B2CS: "exceeding" it is B2CL.
    const atThreshold = doc({ placeOfSupply: '27', taxablePaise: THRESHOLD, rateBps: 0n });
    expect(sectionOf(atThreshold, THRESHOLD)).toBe('b2cs');
  });

  it('puts a note where its invoice went: by the invoice’s value, not its own', () => {
    const note = doc({
      kind: 'credit_note',
      placeOfSupply: '27',
      taxablePaise: 1_000n,
      original: { number: 'PF/2627/000001', issuedAt: OCT, totalPaise: 30_000_000n },
    });
    expect(sectionOf(note, THRESHOLD)).toBe('b2cl');
    expect(noteRows([note], THRESHOLD).cdnur).toHaveLength(1);
    expect(b2csRows([note], THRESHOLD)).toEqual([]);
  });

  it('classifies every document into exactly one of the three tables', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.constantFrom('29', '27', '33'),
        fc.bigInt({ min: 1n, max: 50_000_000n }),
        (registered, place, taxable) => {
          const d = doc({
            recipientGstin: registered ? '27AAAPZ1234C1Z9' : null,
            placeOfSupply: place,
            taxablePaise: taxable,
          });
          const tables = [b2bRows([d]), b2clRows([d], THRESHOLD), b2csRows([d], THRESHOLD)];
          expect(tables.filter((t) => t.length > 0)).toHaveLength(1);
        },
      ),
    );
  });
});

describe('rows sum exactly to their documents', () => {
  const arbDoc = fc
    .record({
      place: fc.constantFrom('29', '27'),
      taxable: fc.bigInt({ min: 1n, max: 5_000_000n }),
      rate: fc.constantFrom(500n, 1200n, 1800n),
      kind: fc.constantFrom('commission', 'platform_fee', 'credit_note', 'debit_note'),
    })
    .map(({ place, taxable, rate, kind }) =>
      doc({ placeOfSupply: place, taxablePaise: taxable, rateBps: rate, kind }),
    );

  it('B2CS sums equal the B2C documents’ signed sums', () => {
    fc.assert(
      fc.property(fc.array(arbDoc, { maxLength: 30 }), (docs) => {
        const rows = b2csRows(docs, THRESHOLD);
        const total = rows.reduce((s, r) => s + r.taxablePaise, 0n);
        expect(total).toBe(sumAmounts(docs).taxablePaise);
        const keys = rows.map((r) => `${r.supplyType}|${r.placeOfSupply}|${r.rateBps}`);
        expect(new Set(keys).size).toBe(keys.length);
      }),
    );
  });

  it('the HSN summary and Table 14 sum to the same signed totals', () => {
    fc.assert(
      fc.property(fc.array(arbDoc, { maxLength: 30 }), (docs) => {
        const sum = sumAmounts(docs);
        const hsn = hsnRows(docs).reduce((s, r) => s + r.valuePaise, 0n);
        const t14 = table14Rows(docs).reduce((s, r) => s + r.valuePaise, 0n);
        expect(hsn).toBe(sum.valuePaise);
        expect(t14).toBe(sum.valuePaise);
      }),
    );
  });

  it('a credit note counts against, a debit note for', () => {
    const invoice = doc({ taxablePaise: 100_000n });
    const credit = doc({ kind: 'credit_note', taxablePaise: 30_000n });
    const debit = doc({ kind: 'debit_note', taxablePaise: 5_000n });
    expect(sumAmounts([invoice, credit, debit]).taxablePaise).toBe(75_000n);
    expect(table14Rows([invoice, credit, debit])[0]).toMatchObject({
      taxablePaise: 75_000n,
      documents: 3,
    });
  });
});

describe('notes, s.9(5) and series', () => {
  it('lists a note to a registered recipient with its type and invoice, unsigned', () => {
    const note = doc({
      kind: 'credit_note',
      number: 'CN/2627/000001',
      recipientGstin: '27AAAPZ1234C1Z9',
      taxablePaise: 10_000n,
      original: { number: 'CM/2627/000001', issuedAt: OCT, totalPaise: 118_000n },
    });
    const [row] = noteRows([note], THRESHOLD).cdnr;
    expect(row).toMatchObject({
      noteType: 'C',
      originalNumber: 'CM/2627/000001',
      originalIssuedOn: '2026-10-10',
      taxablePaise: 10_000n,
    });
  });

  it('Table 15: per document to a registered recipient, summed by place and rate otherwise', () => {
    const rows = table15Rows([
      doc({ kind: 'service_9_5', number: 'SV/2627/000001' }),
      doc({ kind: 'service_9_5', number: 'SV/2627/000002' }),
      doc({ kind: 'service_9_5', number: 'SV/2627/000003', recipientGstin: '29AAACB9876Q1Z2' }),
    ]);
    expect(rows.map((r) => [r.section, r.number, r.taxablePaise])).toEqual([
      ['b2b', 'SV/2627/000003', 100_000n],
      ['b2c', null, 200_000n],
    ]);
    expect(rows.every((r) => r.supplierGstin === null)).toBe(true);
  });

  it('Table 13: each series’ first and last numbers, totals and cancelled', () => {
    expect(seriesOf('CM/2627/000012')).toEqual({ series: 'CM/2627', seq: 12 });
    expect(seriesOf('PF-2627-0003')).toEqual({ series: 'PF-2627', seq: 3 });
    const rows = docSeriesRows([
      doc({ number: 'CM/2627/000003' }),
      doc({ number: 'CM/2627/000001', cancelled: true }),
      doc({ number: 'CM/2627/000010' }),
      doc({ number: 'PF/2627/000002', kind: 'platform_fee' }),
      doc({ number: 'CN/2627/000001', kind: 'credit_note' }),
    ]);
    expect(rows).toEqual([
      {
        nature: 'credit_notes',
        series: 'CN/2627',
        from: 'CN/2627/000001',
        to: 'CN/2627/000001',
        total: 1,
        cancelled: 0,
        net: 1,
      },
      {
        nature: 'invoices',
        series: 'CM/2627',
        from: 'CM/2627/000001',
        to: 'CM/2627/000010',
        total: 3,
        cancelled: 1,
        net: 2,
      },
      {
        nature: 'invoices',
        series: 'PF/2627',
        from: 'PF/2627/000002',
        to: 'PF/2627/000002',
        total: 1,
        cancelled: 0,
        net: 1,
      },
    ]);
  });
});

describe('one registration’s report', () => {
  const inReport = inReportOf('29AAACB1234F1Z5');

  it('holds that registration’s own documents and its state’s suppliers’, as awaitingIrn counts them', () => {
    expect(inReport({ issuerRef: null, issuerGstin: '29AAACB1234F1Z5' })).toBe(true);
    expect(inReport({ issuerRef: null, issuerGstin: '27AAACB1234F1Z3' })).toBe(false);
    expect(inReport({ issuerRef: 'org_s1', issuerGstin: '29AABCS9999K1Z1' })).toBe(true);
    expect(inReport({ issuerRef: 'org_s2', issuerGstin: '07AABCS9999K1Z9' })).toBe(false);
  });

  it('holds every document without a registration named', () => {
    expect(inReportOf(undefined)({ issuerRef: null, issuerGstin: '27AAACB1234F1Z3' })).toBe(true);
  });
});
