// The seller's own invoices and the buyer's match in Seller Hub (docs/design/invoice-matching.md
// M3, M6, M9; plan TD-15): every state, remedy and finding in the seller's words with its
// figures; a drafted value says where it was read and asks to check a doubtful one; the review form
// becomes core-api's body (rupees typed, paise sent, empty lines left out) or names what is wrong;
// an invoice uploads as a PDF or a photo.
import { describe, expect, it } from 'vitest';
import {
  evidenceText,
  findingWords,
  MATCH_TEXT,
  NO_DRAFT,
  paiseOf,
  rateOf,
  readInvoiceForm,
  REMEDY_TEXT,
  rupeesOf,
  type DraftValue,
  type MatchFinding,
} from '../src/lib/invoices';
import { ERRORS, NOTICES } from '../src/lib/messages';
import { maxBytesOf, photoProblem, purposeOf, typesOf } from '../src/lib/photo-upload';

const finding = (over: Partial<MatchFinding>): MatchFinding => ({
  key: 'qty_over_ordered:supplier:1',
  code: 'qty_over_ordered',
  set: 'supplier',
  lineNo: 1,
  documentId: null,
  unit: 'units',
  expected: '90',
  actual: '100',
  difference: '10',
  tolerance: '0',
  otherOrderIds: [],
  fingerprint: 'ab',
  firstSeen: '2026-11-17T06:00:00.000Z',
  blocks: true,
  overridden: null,
  ...over,
});

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const FILE = 'med_01M4T0000000000000000000F1';
const LINES = [
  { lineNo: 1, description: 'OPC 53 cement' },
  { lineNo: 2, description: 'River sand' },
];

describe('the match in the seller’s words (M3, M10)', () => {
  it('names every state and remedy, and a held payout says how it is freed', () => {
    expect(Object.keys(MATCH_TEXT)).toHaveLength(5);
    expect(REMEDY_TEXT.hold_payout).toContain('waits until');
    expect(REMEDY_TEXT.refund_investigation).toContain('refund');
  });

  it('says each finding with its figures', () => {
    expect(findingWords(finding({}))).toBe(
      'Your own invoices bill 100 of line 1; the purchase order has 90.',
    );
    expect(
      findingWords(
        finding({ set: 'issued', code: 'qty_over_received', expected: '85', actual: '90' }),
      ),
    ).toContain('The invoice we issued for you');
    expect(
      findingWords(
        finding({ code: 'price', unit: 'paise', expected: '2975000', actual: '2975170' }),
      ),
    ).toContain('₹29,751.70');
    expect(
      findingWords(
        finding({ code: 'issued_conflict', unit: 'text', expected: 'SP/1', actual: 'TALLY/42' }),
      ),
    ).toContain('second one');
    for (const code of ['tax', 'freight', 'duplicate_invoice', 'receipt_missing'] as const) {
      expect(findingWords(finding({ code, unit: code === 'tax' ? 'bps' : 'paise' }))).toBeTruthy();
    }
  });
});

describe('a drafted value’s evidence (M9)', () => {
  const v = (over: Partial<DraftValue>): DraftValue => ({
    value: 'INV/42',
    printed: 'INV/42',
    page: 1,
    source: 'Invoice No: INV/42',
    confidence: 95,
    problem: null,
    ...over,
  });

  it('says where a value was read, and asks to check a doubtful one', () => {
    expect(evidenceText(v({}))).toBe('Read from page 1: “Invoice No: INV/42”.');
    expect(evidenceText(v({ confidence: 60 }))).toContain('60% confidence');
    expect(evidenceText(v({ value: null, problem: 'ambiguous', printed: '1.200' }))).toContain(
      'Could not be read',
    );
    expect(evidenceText(v({ value: null, problem: 'missing', printed: null }))).toBeNull();
  });

  it('has words for every reason there is no reading', () => {
    expect(Object.keys(NO_DRAFT).sort()).toEqual(
      ['disabled', 'failed', 'invalid_output', 'quota', 'refused'].sort(),
    );
  });
});

describe('the review form (M6)', () => {
  it('reads rupees into paise, and rates in per cent', () => {
    expect(paiseOf('1,234.5')).toBe('123450');
    expect(paiseOf('₹ 0.40')).toBe('40');
    expect(paiseOf('-0.40')).toBeNull();
    expect(paiseOf('-0.40', true)).toBe('-40');
    expect(paiseOf('12.345')).toBeNull();
    expect(rateOf('9 + 9')).toBe(1800);
    expect(rateOf('18%')).toBe(1800);
    expect(rateOf('abc')).toBeNull();
    expect(rupeesOf('123450')).toBe('1234.50');
    expect(rupeesOf('-40')).toBe('-0.40');
  });

  it('bills the lines with a quantity, and names what is wrong', () => {
    const read = readInvoiceForm(
      form({
        orderId: 'x',
        fileId: FILE,
        kind: 'invoice',
        number: 'INV/42',
        issuedOn: '2026-10-15',
        supplierGstin: '29abcde1234f1z5',
        'quantity-1': '10',
        'taxable-1': '3,500',
        'rate-1': '28',
        'gst-1': '980',
        'quantity-2': '',
        roundOff: '-0.40',
        total: '4479.60',
      }),
      LINES,
    );
    expect(read).toEqual({
      body: {
        kind: 'invoice',
        number: 'INV/42',
        issuedOn: '2026-10-15',
        supplierGstin: '29ABCDE1234F1Z5',
        againstId: null,
        lines: [
          {
            lineNo: 1,
            description: 'OPC 53 cement',
            quantity: '10',
            taxablePaise: '350000',
            gstRateBps: 2800,
            gstPaise: '98000',
          },
        ],
        freightPaise: null,
        freightGstPaise: null,
        roundOffPaise: '-40',
        totalPaise: '447960',
        fileId: FILE,
        extractionId: null,
      },
    });
    const base = { fileId: FILE, number: 'A', issuedOn: '2026-10-15', total: '1' };
    expect(readInvoiceForm(form({ ...base }), LINES)).toEqual({ problem: 'lines' });
    expect(readInvoiceForm(form({ ...base, 'quantity-1': '1.5' }), LINES)).toEqual({
      problem: 'quantity-1',
    });
    expect(
      readInvoiceForm(form({ ...base, kind: 'credit_note', 'quantity-1': '1' }), LINES),
    ).toEqual({
      problem: 'againstId',
    });
    expect(readInvoiceForm(form({ ...base, fileId: 'x' }), LINES)).toEqual({ problem: 'file' });
  });

  it('has a notice and an error for every step and refusal', () => {
    for (const n of ['invoice_recorded', 'invoice_confirmed', 'invoice_withdrawn'] as const) {
      expect(NOTICES[n]).toBeTruthy();
    }
    for (const e of [
      'invoice_type',
      'invoice_form',
      'invoice_check',
      'DOCUMENT_EXISTS',
      'DOCUMENT_TOTAL',
      'SELF_CONFIRM',
      'EXTRACTION_UNKNOWN',
      'invoice_file',
    ]) {
      expect(ERRORS[e], e).toBeTruthy();
    }
  });
});

describe('the document’s upload (M6)', () => {
  it('takes an invoice as a PDF or a photo of up to 10 MB', () => {
    expect(purposeOf('invoice')).toBe('supplier_invoice');
    expect(typesOf('supplier_invoice')).toContain('application/pdf');
    expect(typesOf('supplier_invoice')).toContain('image/jpeg');
    expect(maxBytesOf('supplier_invoice')).toBe(10 * 1024 * 1024);
    const pdf = new Blob(['%PDF'], { type: 'application/pdf' });
    expect(photoProblem(pdf, 'invoice')).toBeUndefined();
    expect(photoProblem(new Blob(['x'], { type: 'text/plain' }), 'invoice')).toBe('invoice_type');
  });
});
