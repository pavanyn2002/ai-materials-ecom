// The Rule 46 fields the printed frame lacked before FG-05 (docs/design/gst-documents.md §2): an
// engineering reading of the CGST Rules, the CA to confirm. Pure; read by the printed document and
// by the e-invoice payload, so the two always give the same answer.
import type { InvoiceKind } from '../db/schema';
import type { Invoice } from './invoices';

/**
 * The kinds on which the recipient pays the tax under reverse charge (s.9(3), s.9(4)). None of
 * Payments' kinds is: {Brand}'s fees and services are taxed forward, a supplier's invoice issued on
 * its behalf charges its own GST, and a s.9(5) supply is taxed on {Brand} as its deemed supplier,
 * which is not reverse charge on the recipient. A kind that is goes here.
 */
export const REVERSE_CHARGE_KINDS: readonly InvoiceKind[] = [];

/** r.46(p): "Whether tax is payable on reverse charge". */
export const reverseChargeOf = (invoice: Pick<Invoice, 'kind'>): boolean =>
  REVERSE_CHARGE_KINDS.includes(invoice.kind);

/**
 * r.46(q): who signs the document, the supplier (or {Brand} as supplier) by its authorised
 * signatory; null on a document with an IRN, which the IRP's digital signature authenticates.
 */
export function signatoryOf(
  invoice: Pick<Invoice, 'irn' | 'issuerName'>,
  platformName: string,
): { name: string } | null {
  if (invoice.irn) return null;
  return { name: invoice.issuerName ?? platformName };
}
