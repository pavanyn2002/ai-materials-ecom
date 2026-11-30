// An invoice's printed document (docs/design/adaptability.md §6.4, R3-30): the variables of the
// invoice kinds' set (`@platform/templating/documents`) built from the invoice as issued, which
// document kind it is, and the template core-api's register has in force at its issue. The
// statutory blocks are code; a template arranges and styles them. Pure but for the template read.
import { brand } from '@brand/config';
import { formatInr, Money, type AppError } from '@platform/kernel';
import {
  invoiceDocumentKind,
  pickTemplate,
  renderWithFallback,
  type DocumentKind,
  type InvoiceVariables,
  type TemplateItem,
} from '@platform/templating/documents';
import type { PlatformIssuer } from '../db/schema';
import { istTime } from '../einvoice/print';
import type { Invoice, InvoiceLine } from './invoices';
import { levyAmountOf } from './levies';
import { reverseChargeOf, signatoryOf } from './rule46';

/** What a document keeps of the template it was rendered with (A3): core-api's item ref. */
export interface TemplateRef {
  kind: string;
  key: string;
  itemId: string;
  revision: number;
}

/**
 * The `document_template` items in force at an instant (core-api's `GET /internal/customise/
 * items`), each as its key, its HTML and its ref. Throws when core-api cannot answer: the PDF
 * waits for the next run rather than print with a template that may not be the one in force.
 */
export type DocumentTemplates = (at: Date) => Promise<TemplateItem<TemplateRef>[]>;

/** The entity printed on an invoice issued before R2-75 kept one: the shipped brand's. */
const SHIPPED_ISSUER: Pick<PlatformIssuer, 'entityName' | 'address' | 'gstin'> = brand.legal;

const inr = (paise: bigint) => formatInr(Money.ofPaise(paise));
const istDate = (at: Date) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/**
 * Which document kind an invoice is (§6.4): a vendor's own (toolkit), a credit note, a supply
 * issued on a supplier's behalf, a Pro subscription, an ad invoice (platform fee keyed `ad:`),
 * else {Brand}'s own service invoice.
 */
export function invoiceKindOf(invoice: Pick<Invoice, 'kind' | 'requestKey'>, own: boolean): string {
  if (own) return 'toolkit.invoice';
  switch (invoice.kind) {
    case 'credit_note':
      return 'credit_note';
    // FG-05: a supplier's debit note against its invoice.
    case 'debit_note':
      return 'debit_note';
    case 'supply':
      return 'invoice.supply';
    case 'subscription':
      return 'invoice.subscription';
    case 'platform_fee':
      return invoice.requestKey?.startsWith('ad:') ? 'invoice.ads' : 'invoice.platform';
    // {Brand}'s own service to a customer (a paid inspection, TF-13) prints as its other services.
    case 'platform_service':
      return 'invoice.platform';
    default:
      return 'invoice.platform';
  }
}

/** The invoice's variables (v1): as Rule 46 prints them, from the invoice as it was issued. */
export function invoiceVariables(
  invoice: Invoice,
  lines: readonly InvoiceLine[] = [],
  original?: Invoice,
  /** The signed QR code as an image (a `data:` URL), on an invoice with an IRN (R3-18). */
  qr?: string,
): InvoiceVariables {
  const legal = invoice.platformIssuer ?? SHIPPED_ISSUER;
  const credit = invoice.kind === 'credit_note';
  const debit = invoice.kind === 'debit_note';
  const taxes: [string, bigint][] = [
    ['CGST', invoice.cgstPaise],
    ['SGST', invoice.sgstPaise],
    ['IGST', invoice.igstPaise],
    // Each levy besides GST under its own label (§4.2); none on an invoice without one.
    ...invoice.levies.map(levyAmountOf).map((l): [string, bigint] => [l.label, l.amountPaise]),
  ];
  return {
    number: invoice.number,
    credit,
    debit,
    issuedOn: istDate(invoice.issuedAt),
    placeOfSupply: invoice.placeOfSupply,
    reference: invoice.holdId,
    description: invoice.description,
    sac: invoice.sacCode,
    taxable: inr(invoice.taxablePaise),
    total: inr(invoice.totalPaise),
    supplier: invoice.issuerName
      ? {
          name: invoice.issuerName,
          address: invoice.issuerAddress,
          gstin: invoice.issuerGstin,
          pan: null,
          cin: null,
        }
      : {
          name: legal.entityName,
          address: legal.address,
          gstin: legal.gstin,
          // {Brand} is named as it was on the invoice's date (R2-75), with its PAN and CIN.
          pan: invoice.platformIssuer?.pan ?? null,
          cin: invoice.platformIssuer?.cin ?? null,
        },
    issuedBy: invoice.issuerName ? { name: legal.entityName, gstin: legal.gstin } : null,
    // CP4: a s.9(5) invoice names the unregistered vendor who provided the service.
    serviceProvider: invoice.providerName ? { name: invoice.providerName } : null,
    recipient: {
      name: invoice.recipientName,
      reference: invoice.recipientRef,
      address: invoice.recipientAddress,
      gstin: invoice.recipientGstin,
    },
    original:
      (credit || debit) && original
        ? { number: original.number, issuedOn: istDate(original.issuedAt) }
        : null,
    // r.46(p) and (q) (FG-05).
    reverseCharge: reverseChargeOf(invoice),
    signature: signatoryOf(invoice, legal.entityName),
    irn:
      invoice.irn && invoice.irnAckNo && invoice.irnAckAt
        ? {
            number: invoice.irn,
            ackNo: invoice.irnAckNo,
            ackAt: istTime(invoice.irnAckAt),
            cancelledAt: invoice.irnCancelledAt ? istTime(invoice.irnCancelledAt) : null,
            qr: qr ?? null,
          }
        : null,
    hasLines: lines.length > 0,
    // s.15(3)(a): a seller's own discount is shown on the invoice, before the taxable value.
    discounted: lines.some((l) => l.discountPaise > 0n),
    // §4.2: a levy's column only when a line bears one: an invoice without one prints as before.
    levied: lines.some((l) => l.levyPaise > 0n),
    lines: lines.map((l) => ({
      description: l.description,
      hsn: l.hsnCode,
      quantity: l.quantity,
      unit: l.unit,
      discount: inr(l.discountPaise),
      taxable: inr(l.taxablePaise),
      gstRate: `${l.gstRateBps / 100}%`,
      gst: inr(l.cgstPaise + l.sgstPaise + l.igstPaise),
      levies: l.levies
        .map(levyAmountOf)
        .map((x) => ({ label: x.label, amount: inr(x.amountPaise) })),
    })),
    taxes: taxes
      .filter(([, paise]) => paise > 0n)
      .map(([name, paise]) => ({ name, amount: inr(paise) })),
  };
}

/** The kind's declaration; every kind `invoiceKindOf` answers is declared. */
export const documentKindOf = (kind: string): DocumentKind => {
  const declared = invoiceDocumentKind(kind);
  if (!declared) throw new Error(`${kind} is not an invoice document kind`);
  return declared;
};

/**
 * The invoice's HTML with the template in force at its issue for its kind, its issuing
 * registration's state and English (Payments does not know a recipient's language), or the
 * shipped one; a template that cannot print this invoice's statutory text falls back to it.
 */
export function renderInvoiceDocument(
  invoice: Invoice,
  kind: string,
  variables: InvoiceVariables,
  items: readonly TemplateItem<TemplateRef>[],
): { html: string; ref: TemplateRef | null; fallback?: AppError } {
  const chosen = pickTemplate(items, kind, {
    state: invoice.issuerGstin.slice(0, 2),
    language: 'en',
  });
  return renderWithFallback(
    documentKindOf(kind),
    chosen,
    variables as unknown as Readonly<Record<string, unknown>>,
  );
}
