// The counter's reports for the seller's accountant (seller-pos.md §4.2, §4.3): the month's GSTR-1
// rows of counter sales as CSV (B2B, B2CS, credit notes, HSN, documents issued), and the words
// the day-end and bill pages use. Pure.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupeesPlain, text, toCsv } from './csv';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type PosGstView = Ok<'/v1/orgs/{orgId}/pos/gst-report'>;
export type PosDayEndView = Ok<'/v1/orgs/{orgId}/pos/day-end'>;
export type PosBillView = Ok<'/v1/orgs/{orgId}/pos/bills/{billId}'>;

export const POS_GST_SECTIONS = ['b2b', 'b2cs', 'cdnr', 'hsn', 'docs'] as const;
export type PosGstSection = (typeof POS_GST_SECTIONS)[number];

export const POS_GST_SECTION_NAMES: Record<PosGstSection, string> = {
  b2b: 'B2B bills (table 4)',
  b2cs: 'B2C small (table 7)',
  cdnr: 'Credit notes to businesses (table 9B)',
  hsn: 'HSN summary (table 12)',
  docs: 'Documents issued (table 13)',
};

const RATE = (bps: number) => (bps / 100).toFixed(2);

/** One section of the counter's GST month as CSV. */
export function posGstCsv(report: PosGstView, section: PosGstSection): string {
  switch (section) {
    case 'b2b':
      return toCsv([
        [
          'Buyer GSTIN',
          'Buyer',
          'Bill',
          'Date',
          'Bill value',
          'Place of supply',
          'GST rate %',
          'Taxable',
          'CGST',
          'SGST',
        ].map(text),
        ...report.b2b.map((r) => [
          text(r.gstin),
          text(r.legalName),
          text(r.number),
          text(r.date),
          rupeesPlain(r.valuePaise),
          text(r.placeOfSupply),
          RATE(r.rateBps),
          rupeesPlain(r.taxablePaise),
          rupeesPlain(r.cgstPaise),
          rupeesPlain(r.sgstPaise),
        ]),
      ]);
    case 'b2cs':
      return toCsv([
        ['Place of supply', 'GST rate %', 'Taxable', 'CGST', 'SGST'].map(text),
        ...report.b2cs.map((r) => [
          text(r.placeOfSupply),
          RATE(r.rateBps),
          rupeesPlain(r.taxablePaise),
          rupeesPlain(r.cgstPaise),
          rupeesPlain(r.sgstPaise),
        ]),
      ]);
    case 'cdnr':
      return toCsv([
        [
          'Buyer GSTIN',
          'Buyer',
          'Credit note',
          'Date',
          'Against bill',
          'Bill date',
          'Note value',
          'GST rate %',
          'Taxable',
          'CGST',
          'SGST',
        ].map(text),
        ...report.creditNotes.map((r) => [
          text(r.gstin),
          text(r.legalName),
          text(r.number),
          text(r.date),
          text(r.billNumber),
          text(r.billDate),
          rupeesPlain(r.valuePaise),
          RATE(r.rateBps),
          rupeesPlain(r.taxablePaise),
          rupeesPlain(r.cgstPaise),
          rupeesPlain(r.sgstPaise),
        ]),
      ]);
    case 'hsn':
      return toCsv([
        ['HSN', 'Unit', 'GST rate %', 'Quantity', 'Taxable', 'CGST', 'SGST', 'Total'].map(text),
        ...report.hsn.map((r) => [
          text(r.hsn),
          text(r.unit),
          RATE(r.rateBps),
          String(r.quantity),
          rupeesPlain(r.taxablePaise),
          rupeesPlain(r.cgstPaise),
          rupeesPlain(r.sgstPaise),
          rupeesPlain(r.totalPaise),
        ]),
      ]);
    case 'docs':
      return toCsv([
        ['Document', 'From', 'To', 'Total', 'Cancelled', 'Not synced', 'Net issued'].map(text),
        ...report.documents.map((d) => [
          text(d.kind === 'bill' ? 'Invoices for outward supply' : 'Credit notes'),
          text(d.from),
          text(d.to),
          String(d.total),
          String(d.cancelled),
          String(d.missing),
          String(d.total - d.cancelled - d.missing),
        ]),
      ]);
  }
}

export const TENDER_NAMES: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  credit: 'Credit on your book',
};

export const tenderName = (method: string): string => TENDER_NAMES[method] ?? method;

export const FLAG_NAMES: Record<string, string> = {
  stock_short: 'Sold more than your stock showed: recount it',
  rate_differs: 'GST rate changed while the tablet was offline: check with your accountant',
};

export const flagName = (flag: string): string => FLAG_NAMES[flag] ?? flag;

/** What can still come back on each line of a bill, after its returns. */
export function returnable(
  bill: Pick<PosBillView, 'lines' | 'returns'>,
): { lineNo: number; left: number }[] {
  return bill.lines.map((l) => ({
    lineNo: l.lineNo,
    left:
      l.quantity -
      bill.returns
        .flatMap((r) => r.lines)
        .filter((r) => r.lineNo === l.lineNo)
        .reduce((acc, r) => acc + r.quantity, 0),
  }));
}

/** Today in IST, `YYYY-MM-DD`. */
export const today = (now = new Date()): string =>
  new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** A date `YYYY-MM-DD`, or null. */
export const dateOf = (value: string | null | undefined): string | null =>
  value && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) ? value : null;
