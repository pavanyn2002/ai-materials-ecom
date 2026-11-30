// The counter's GST rows as CSV and the words of its pages (seller-pos.md §4.2, §4.3).
import { describe, expect, it } from 'vitest';
import {
  dateOf,
  flagName,
  posGstCsv,
  returnable,
  tenderName,
  today,
  type PosBillView,
  type PosGstView,
} from '../src/lib/pos-report';

const rate = { rateBps: 1800, taxablePaise: '200000', cgstPaise: '18000', sgstPaise: '18000' };

const report: PosGstView = {
  month: '2026-10',
  b2b: [
    {
      gstin: '29AABCB1234C1Z5',
      legalName: '=Bhoomi, Builders',
      number: 'KBS/2627/000002',
      date: '2026-10-13',
      valuePaise: '236000',
      placeOfSupply: '29',
      ...rate,
    },
  ],
  b2cs: [{ placeOfSupply: '29', ...rate }],
  creditNotes: [
    {
      gstin: '29AABCB1234C1Z5',
      legalName: 'Bhoomi Builders',
      number: 'KBSR/2627/000001',
      date: '2026-10-14',
      billNumber: 'KBS/2627/000002',
      billDate: '2026-10-13',
      valuePaise: '118000',
      placeOfSupply: '29',
      ...rate,
    },
  ],
  hsn: [{ hsn: '69072100', unit: 'BOX', quantity: 2, totalPaise: '236000', ...rate }],
  documents: [
    {
      kind: 'bill',
      from: 'KBS/2627/000001',
      to: 'KBS/2627/000010',
      total: 10,
      cancelled: 3,
      missing: 1,
    },
    {
      kind: 'credit_note',
      from: 'KBSR/2627/000001',
      to: 'KBSR/2627/000001',
      total: 1,
      cancelled: 0,
      missing: 0,
    },
  ],
  taxablePaise: '200000',
  cgstPaise: '18000',
  sgstPaise: '18000',
};

describe('the counter’s GST CSV (§4.3)', () => {
  it('writes each GSTR-1 section, defusing formulas', () => {
    expect(posGstCsv(report, 'b2b')).toBe(
      'Buyer GSTIN,Buyer,Bill,Date,Bill value,Place of supply,GST rate %,Taxable,CGST,SGST\r\n' +
        `29AABCB1234C1Z5,"'=Bhoomi, Builders",KBS/2627/000002,2026-10-13,2360.00,29,18.00,2000.00,180.00,180.00\r\n`,
    );
    expect(posGstCsv(report, 'b2cs')).toBe(
      'Place of supply,GST rate %,Taxable,CGST,SGST\r\n29,18.00,2000.00,180.00,180.00\r\n',
    );
    expect(posGstCsv(report, 'cdnr').split('\r\n')[1]).toBe(
      '29AABCB1234C1Z5,Bhoomi Builders,KBSR/2627/000001,2026-10-14,KBS/2627/000002,2026-10-13,1180.00,18.00,2000.00,180.00,180.00',
    );
    expect(posGstCsv(report, 'hsn').split('\r\n')[1]).toBe(
      '69072100,BOX,18.00,2,2000.00,180.00,180.00,2360.00',
    );
    expect(posGstCsv(report, 'docs').split('\r\n').slice(1, 3)).toEqual([
      'Invoices for outward supply,KBS/2627/000001,KBS/2627/000010,10,3,1,6',
      'Credit notes,KBSR/2627/000001,KBSR/2627/000001,1,0,0,1',
    ]);
  });
});

describe('the counter’s words', () => {
  it('names tenders and flags, and what is left to return', () => {
    expect(tenderName('credit')).toBe('Credit on your book');
    expect(tenderName('barter')).toBe('barter');
    expect(flagName('stock_short')).toMatch(/recount/);
    expect(flagName('other')).toBe('other');
    const bill = {
      lines: [
        { lineNo: 1, quantity: 3 },
        { lineNo: 2, quantity: 1 },
      ],
      returns: [{ lines: [{ lineNo: 1, quantity: 2 }] }, { lines: [{ lineNo: 1, quantity: 1 }] }],
    } as unknown as PosBillView;
    expect(returnable(bill)).toEqual([
      { lineNo: 1, left: 0 },
      { lineNo: 2, left: 1 },
    ]);
  });

  it('reads dates and today in IST', () => {
    expect(dateOf('2026-10-13')).toBe('2026-10-13');
    expect(dateOf('2026-13-01')).toBeNull();
    expect(dateOf(undefined)).toBeNull();
    expect(today(new Date('2026-10-13T20:00:00Z'))).toBe('2026-10-14');
  });
});
