// A seller's own invoices against a business's purchase order, and the buyer's match of them
// (docs/design/invoice-matching.md M3, M6, M9, M10; plan TD-15): the match's state and each
// finding in the seller's words, the AI's reading of a value with where it was read, and the
// review form read into core-api's document body (amounts typed in rupees, sent in paise). Pure and
// browser-safe: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type SellerMatch = Json<'/v1/orgs/{orgId}/seller-orders/{id}/matching'>;
export type MatchFinding = SellerMatch['findings'][number];
export type SupplierDocument = SellerMatch['documents'][number];
export type ExtractAnswer =
  CoreApiPaths['/v1/orgs/{orgId}/seller-orders/{id}/invoices/extract']['post']['responses'][200]['content']['application/json'];
/** The AI's reading of a document: each value with its page, the words read and how sure. */
export type InvoiceDraft = NonNullable<ExtractAnswer['draft']>['draft'];
export type DraftValue = InvoiceDraft['number'];
export type NoDraftReason = Extract<ExtractAnswer, { draft: null }>['reason'];

export const DOCUMENT_ID = /^sdc_[0-9A-HJKMNP-TV-Z]{26}$/;
export const EXTRACTION_ID = /^dex_[0-9A-HJKMNP-TV-Z]{26}$/;
export const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

export const MATCH_TEXT: Record<SellerMatch['status'], string> = {
  not_applicable: 'The buyer does not match this order’s invoices.',
  awaiting_documents: 'No invoice yet.',
  awaiting_receipt: 'Invoiced; the buyer matches it once the goods arrive and are received.',
  matched: 'Your invoices agree with the purchase order and what the site received.',
  exceptions: 'Your invoices disagree with the purchase order or what the site received.',
};

export const REMEDY_TEXT: Record<SellerMatch['remedy'], string> = {
  none: '',
  hold_payout:
    'Your payout for this order waits until these are put right (withdraw and record the invoice again) or our team accepts them.',
  refund_investigation:
    'You were paid already; our team is looking into whether the buyer is owed a refund.',
};

const inr = (paise: string) => {
  const n = BigInt(paise);
  const sign = n < 0n ? '-' : '';
  const abs = n < 0n ? -n : n;
  return `${sign}₹${(abs / 100n).toLocaleString('en-IN')}.${String(abs % 100n).padStart(2, '0')}`;
};
const figure = (f: Pick<MatchFinding, 'unit'>, value: string) =>
  f.unit === 'paise' ? inr(value) : f.unit === 'bps' ? `${Number(value) / 100}%` : value;
const whose = (f: Pick<MatchFinding, 'set'>) =>
  f.set === 'issued' ? 'The invoice we issued for you' : 'Your own invoices';

/** One finding in the seller's words, with its figures (M3, M4). */
export function findingWords(f: MatchFinding): string {
  switch (f.code) {
    case 'qty_over_ordered':
      return `${whose(f)} bill ${f.actual} of line ${f.lineNo}; the purchase order has ${f.expected}.`;
    case 'qty_over_received':
      return `${whose(f)} bill ${f.actual} of line ${f.lineNo}; the site received ${f.expected}.`;
    case 'price':
      return `Line ${f.lineNo} is billed at ${figure(f, f.actual)}; the purchase order’s rate makes it ${figure(f, f.expected)}.`;
    case 'tax':
      return f.unit === 'bps'
        ? `Line ${f.lineNo} carries GST at ${figure(f, f.actual)}; the purchase order’s is ${figure(f, f.expected)}.`
        : `Line ${f.lineNo} carries GST of ${figure(f, f.actual)}; ${figure(f, f.expected)} at the purchase order’s rate.`;
    case 'freight':
      return `Your freight with GST is ${figure(f, f.actual)}; the purchase order’s is ${figure(f, f.expected)}.`;
    case 'duplicate_invoice':
      return `Invoice ${f.actual} is also recorded on your order(s) ${f.otherOrderIds.join(', ')}.`;
    case 'issued_conflict':
      return `We issued tax invoice ${f.expected} for this supply on your behalf; your invoice ${f.actual} would be a second one. Record our invoice’s number instead, or withdraw yours.`;
    case 'receipt_missing':
      return 'Delivered, and the buyer has not recorded what arrived yet.';
  }
}

/** M9: where a drafted value was read, for the line under its field. */
export function evidenceText(v: DraftValue): string | null {
  if (v.problem && v.problem !== 'missing') {
    return `Could not be read (${v.problem.replace('_', ' ')})${v.printed ? `: “${v.printed}”` : ''}. Type it in.`;
  }
  if (v.value === null) return null;
  const where = v.page ? `page ${v.page}` : 'the document';
  const words = v.source ? `: “${v.source}”` : '';
  const sure = v.confidence < 80 ? ` Check it: read with ${v.confidence}% confidence.` : '';
  return `Read from ${where}${words}.${sure}`;
}

/** Why there is no reading (G6): the form always works by hand. */
export const NO_DRAFT: Record<NoDraftReason, string> = {
  disabled: 'Reading documents is switched off just now. Type the invoice in.',
  quota: 'You have used today’s readings. Type the invoice in, or try again tomorrow.',
  refused: 'This document could not be read. Type the invoice in.',
  invalid_output: 'The reading did not come out right. Try again, or type the invoice in.',
  failed: 'Reading failed just now. Try again in a minute, or type the invoice in.',
};

/** Paise as the form shows them in rupees (`1234.50`); empty for none. */
export function rupeesOf(paise: string | null | undefined): string {
  if (paise === null || paise === undefined || !/^-?\d+$/.test(paise)) return '';
  const n = BigInt(paise);
  const abs = n < 0n ? -n : n;
  return `${n < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/**
 * Rupees as typed (`1,234.5`, `₹ 1234.50`, `-0.40`) to whole paise as digits; null when it is not
 * an amount with at most two decimals.
 */
export function paiseOf(typed: string, allowNegative = false): string | null {
  const s = typed.replace(/[₹,\s]/g, '');
  const m = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m || (m[1] && !allowNegative)) return null;
  const paise = BigInt(m[2]!) * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
  return `${m[1] && paise > 0n ? '-' : ''}${paise}`;
}

/** A GST rate as typed in per cent (`18`, `9+9`) to basis points; null when it is not one. */
export function rateOf(typed: string): number | null {
  const parts = typed.replace(/[%\s]/g, '').split('+');
  if (parts.length > 2 || parts.some((p) => !/^\d{1,2}(\.\d{1,2})?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc + Math.round(Number(p) * 100), 0);
}

export interface InvoiceBody {
  kind: 'invoice' | 'credit_note';
  number: string;
  issuedOn: string;
  supplierGstin: string | null;
  againstId: string | null;
  lines: {
    lineNo: number;
    description: string;
    quantity: string;
    taxablePaise: string;
    gstRateBps: number;
    gstPaise: string;
  }[];
  freightPaise: string | null;
  freightGstPaise: string | null;
  roundOffPaise: string | null;
  totalPaise: string;
  fileId: string;
  extractionId: string | null;
}

/**
 * The review form read into core-api's body: each purchase order line with a quantity is billed
 * (whole units, its value, GST rate and GST); amounts in rupees to paise. Null with the field that
 * is wrong; core-api checks everything again (lines on its purchase order, totals adding up).
 */
export function readInvoiceForm(
  form: FormData,
  lines: readonly { lineNo: number; description: string }[],
): { body: InvoiceBody } | { problem: string } {
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const kind = text('kind') === 'credit_note' ? 'credit_note' : 'invoice';
  const number = text('number');
  if (!number || number.length > 40) return { problem: 'number' };
  const issuedOn = text('issuedOn');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issuedOn)) return { problem: 'issuedOn' };
  const fileId = text('fileId');
  if (!MEDIA_ID.test(fileId)) return { problem: 'file' };
  const extractionId = EXTRACTION_ID.test(text('extractionId')) ? text('extractionId') : null;
  const againstId = kind === 'credit_note' ? text('againstId') : '';
  if (kind === 'credit_note' && !DOCUMENT_ID.test(againstId)) return { problem: 'againstId' };
  const billed: InvoiceBody['lines'] = [];
  for (const l of lines) {
    const quantity = text(`quantity-${l.lineNo}`);
    if (!quantity || quantity === '0') continue;
    if (!/^\d{1,7}$/.test(quantity)) return { problem: `quantity-${l.lineNo}` };
    const taxable = paiseOf(text(`taxable-${l.lineNo}`));
    const gst = paiseOf(text(`gst-${l.lineNo}`));
    const rate = rateOf(text(`rate-${l.lineNo}`));
    if (taxable === null) return { problem: `taxable-${l.lineNo}` };
    if (gst === null) return { problem: `gst-${l.lineNo}` };
    if (rate === null) return { problem: `rate-${l.lineNo}` };
    billed.push({
      lineNo: l.lineNo,
      description: l.description.slice(0, 300),
      quantity,
      taxablePaise: taxable,
      gstRateBps: rate,
      gstPaise: gst,
    });
  }
  if (billed.length === 0) return { problem: 'lines' };
  const optional = (name: string, negative = false): string | null | false => {
    const typed = text(name);
    if (!typed) return null;
    return paiseOf(typed, negative) ?? false;
  };
  const freight = optional('freight');
  const freightGst = optional('freightGst');
  const roundOff = optional('roundOff', true);
  if (freight === false || freightGst === false || roundOff === false)
    return { problem: 'charges' };
  const total = paiseOf(text('total'));
  if (total === null) return { problem: 'total' };
  const gstin = text('supplierGstin').toUpperCase();
  return {
    body: {
      kind,
      number,
      issuedOn,
      supplierGstin: gstin || null,
      againstId: againstId || null,
      lines: billed,
      freightPaise: freight,
      freightGstPaise: freightGst,
      roundOffPaise: roundOff,
      totalPaise: total,
      fileId,
      extractionId,
    },
  };
}
