// An issued invoice as an e-invoice document (docs/design/adaptability.md §4.4): {Brand}'s
// registration as it was on the invoice's date (`platform_issuer`), or the supplier it issued for
// (FG-06), the recipient's name and
// address as the invoice holds them, each line (or the invoice as one service line), its levies.
// The IRP needs a place's PIN code and locality, which the platform keeps as one address text:
// they are read from it, and an address without a PIN code is refused, never guessed. Pure.
import type { Invoice, InvoiceLine } from '../invoices/invoices';
import { levyAmountOf, lineLevyOf } from '../invoices/levies';
import { reverseChargeOf } from '../invoices/rule46';
import {
  EInvoiceDataError,
  type DocType,
  type EInvoiceDocument,
  type EInvoiceItem,
  type EInvoiceParty,
  type SupplyType,
} from './payload';

const PIN_IN_TEXT = /(?<!\d)[1-9]\d{5}(?!\d)/;
const PIN_IN_TEXT_ALL = /(?<!\d)([1-9]\d{5})(?!\d)/g;
/** Whether an address text carries a PIN code the IRP can take (`Pin`). */
export const hasPinCode = (address: string): boolean => PIN_IN_TEXT.test(address);
/** A state written in capitals beside the PIN code (`KA`, `KARNATAKA`): not the locality. */
const STATE_IN_CAPITALS = /^[A-Z][A-Z ]*$/;
/** The IRP's state code for a place of supply outside India. */
const OUTSIDE_INDIA = '96';
/** The IRP's most for each address line. */
const ADDRESS_LINE = 100;

/** Address text in at most two lines of 100 characters, cut at commas where it can be. */
function addressLines(text: string): { addr1: string; addr2?: string | undefined } {
  if (text.length <= ADDRESS_LINE) return { addr1: text };
  const cut = text.lastIndexOf(',', ADDRESS_LINE);
  const at = cut > 0 ? cut : ADDRESS_LINE;
  const rest = text
    .slice(at)
    .replace(/^[,\s]+/, '')
    .slice(0, ADDRESS_LINE);
  return { addr1: text.slice(0, at).trim(), ...(rest ? { addr2: rest } : {}) };
}

/**
 * A party from its GSTIN, legal name and address text: the last six-digit number is its PIN code,
 * the locality the comma-separated part that held it, or the part before when it stood alone or
 * beside a state written in capitals (`…, Bengaluru, KA 560001`, as Network formats one). The
 * recipient's missing PIN code waits as its missing detail (EINVOICE_BUYER_DETAILS_MISSING); the
 * platform's as its own address being incomplete (EINVOICE_ADDRESS_INCOMPLETE).
 */
export function partyFromText(
  input: { gstin: string; legalName: string; address: string },
  role: 'SellerDtls' | 'BuyerDtls',
  /** FG-06: whose address a missing seller PIN code is: the platform's, or the supplier's. */
  seller: 'platform' | 'supplier' = 'platform',
): EInvoiceParty {
  const parts = input.address
    .replace(/\s+/g, ' ')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const at = parts.findLastIndex((p) => PIN_IN_TEXT.test(p));
  const pin = at < 0 ? undefined : [...parts[at]!.matchAll(PIN_IN_TEXT_ALL)].pop()?.[1];
  if (!pin) {
    throw role === 'SellerDtls'
      ? new EInvoiceDataError(
          'EINVOICE_ADDRESS_INCOMPLETE',
          seller === 'supplier'
            ? "The supplier's registered address has no PIN code; Ops correct it in Network."
            : "The platform's address (brand.legal.address) has no PIN code.",
          'SellerDtls.Pin',
        )
      : new EInvoiceDataError(
          'EINVOICE_BUYER_DETAILS_MISSING',
          "The recipient's PIN code is missing: its registered address has none.",
          'BuyerDtls.Pin',
        );
  }
  const own = parts[at]!.replace(pin, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s-]+|[\s-]+$/g, '');
  const rest = parts.flatMap((p, i) => (i !== at ? [p] : own ? [own] : []));
  return {
    gstin: input.gstin,
    legalName: input.legalName,
    ...addressLines(rest.join(', ')),
    location:
      (STATE_IN_CAPITALS.test(own) ? parts[at - 1] : undefined) || own || parts[at - 1] || '',
    pincode: pin,
    stateCode: input.gstin.slice(0, 2),
  };
}

/** HSN chapter 99 is services (SAC). */
const isService = (code: string) => code.startsWith('99');

/** A note's line that changes only the price (quantity 0, FG-05's debit note). */
const NO_QUANTITY = /^0+(\.0+)?$/;

function lineItem(line: InvoiceLine): EInvoiceItem {
  // FG-06: a line that only changes the value carries no quantity to the IRP (`Qty` is optional
  // in INV-01; its unit price is then the line's value). CA and GSP to confirm.
  const valueOnly = NO_QUANTITY.test(line.quantity);
  return {
    description: line.description,
    hsn: line.hsnCode,
    isService: isService(line.hsnCode),
    quantity: valueOnly ? null : line.quantity,
    unit: isService(line.hsnCode) || valueOnly ? null : line.unit,
    discountPaise: line.discountPaise,
    taxablePaise: line.taxablePaise,
    gstRateBps: line.gstRateBps,
    cgstPaise: line.cgstPaise,
    sgstPaise: line.sgstPaise,
    igstPaise: line.igstPaise,
    levies: line.levies.map(lineLevyOf).map((l) => ({
      code: l.code,
      returnColumn: l.returnColumn,
      computation: l.computation,
      rateBps: l.rateBps,
      amountPaise: l.amountPaise,
      basePaise: l.basePaise,
    })),
  };
}

/** The IRP's GST rates (INV-01's list), in basis points. */
const IRP_GST_RATES_BPS = [0, 10, 25, 100, 150, 300, 500, 600, 750, 1200, 1800, 2800, 4000];
/** The IRP takes a tax amount within one rupee of its rate on the assessable value. */
const IRP_TOLERANCE_PAISE = 100n;

/**
 * An invoice without lines (a release's fee, a subscription) is one service item: its rate is the
 * IRP rate its GST is at, half up; GST at no listed rate, or a levy without its rate, is refused.
 */
function invoiceItem(invoice: Invoice): EInvoiceItem {
  if (invoice.levies.length > 0) {
    const codes = invoice.levies.map((l) => levyAmountOf(l).code).join(', ');
    throw new EInvoiceDataError(
      'EINVOICE_LEVY_UNMAPPED',
      `The invoice's levies (${codes}) have no line with their rate.`,
      'ItemList.0.levies',
    );
  }
  const gst = invoice.cgstPaise + invoice.sgstPaise + invoice.igstPaise;
  const distance = (bps: number) => {
    const d = (invoice.taxablePaise * BigInt(bps) + 5_000n) / 10_000n - gst;
    return d < 0n ? -d : d;
  };
  const rate = IRP_GST_RATES_BPS.reduce((best, bps) =>
    distance(bps) < distance(best) ? bps : best,
  );
  if (distance(rate) > IRP_TOLERANCE_PAISE) {
    throw new EInvoiceDataError(
      'EINVOICE_RATE_UNKNOWN',
      `The invoice's GST is at no rate the IRP lists.`,
      'ItemList.0.GstRt',
    );
  }
  return {
    description: invoice.description,
    hsn: invoice.sacCode,
    isService: true,
    quantity: null,
    unit: null,
    discountPaise: 0n,
    taxablePaise: invoice.taxablePaise,
    gstRateBps: rate,
    cgstPaise: invoice.cgstPaise,
    sgstPaise: invoice.sgstPaise,
    igstPaise: invoice.igstPaise,
    levies: [],
  };
}

/** The IRP's document type: a credit note `CRN`, a debit note `DBN` (FG-05), else `INV`. */
export const docTypeOf = (kind: Invoice['kind']): DocType =>
  kind === 'credit_note' ? 'CRN' : kind === 'debit_note' ? 'DBN' : 'INV';

function supplyTypeOf(invoice: Invoice): SupplyType {
  if (invoice.placeOfSupply !== OUTSIDE_INDIA) return 'B2B';
  return invoice.igstPaise > 0n ? 'EXPWP' : 'EXPWOP';
}

/**
 * Who supplies, as the IRP is told (`SellerDtls`): the platform's registration as it was on the
 * invoice's date, or (FG-06, seller-invoicing.md §3.3) the supplier the platform issued for, by
 * its GSTIN, legal name and registered address as the invoice holds them. Either missing is
 * refused, never guessed.
 */
function sellerOf(invoice: Invoice): EInvoiceParty {
  if (invoice.issuerRef !== null) {
    if (!invoice.issuerName || !invoice.issuerAddress) {
      throw new EInvoiceDataError(
        'EINVOICE_SUPPLIER_DETAILS_MISSING',
        "The supplier's legal name or registered address is missing on the invoice.",
        'SellerDtls',
      );
    }
    return partyFromText(
      {
        gstin: invoice.issuerGstin,
        legalName: invoice.issuerName,
        address: invoice.issuerAddress,
      },
      'SellerDtls',
      'supplier',
    );
  }
  const issuer = invoice.platformIssuer;
  if (!issuer) {
    throw new EInvoiceDataError(
      'EINVOICE_ISSUER_MISSING',
      "The platform's registration was not kept on the invoice.",
      'SellerDtls',
    );
  }
  return partyFromText(
    { gstin: invoice.issuerGstin, legalName: issuer.entityName, address: issuer.address },
    'SellerDtls',
  );
}

/**
 * The document the IRP is sent for an invoice. `buyer` stands in for the recipient's name and
 * address where the invoice holds none; without either, the document cannot be registered.
 */
export function einvoiceDocumentOf(input: {
  invoice: Invoice;
  lines: readonly InvoiceLine[];
  original?: Invoice | undefined;
  buyer?: { legalName: string; address: string } | null | undefined;
}): EInvoiceDocument {
  const { invoice } = input;
  const seller = sellerOf(invoice);
  if (!invoice.recipientGstin) {
    throw new EInvoiceDataError(
      'EINVOICE_BUYER_DETAILS_MISSING',
      'The recipient has no GSTIN.',
      'BuyerDtls.Gstin',
    );
  }
  const name = invoice.recipientName ?? input.buyer?.legalName;
  const address = invoice.recipientAddress ?? input.buyer?.address;
  if (!name || !address) {
    const missing = [!name ? 'legal name' : null, !address ? 'registered address' : null]
      .filter(Boolean)
      .join(' and ');
    throw new EInvoiceDataError(
      'EINVOICE_BUYER_DETAILS_MISSING',
      `The recipient's ${missing} ${missing.includes(' and ') ? 'are' : 'is'} missing.`,
      !name ? 'BuyerDtls.LglNm' : 'BuyerDtls.Addr1',
    );
  }
  // A credit or debit note (FG-05: `DBN`, s.34(3)) names its invoice as the preceding document.
  const note = invoice.kind === 'credit_note' || invoice.kind === 'debit_note';
  return {
    supplyType: supplyTypeOf(invoice),
    // r.46(p): the same answer the printed document gives (gst-documents.md §2).
    reverseCharge: reverseChargeOf(invoice),
    docType: docTypeOf(invoice.kind),
    number: invoice.number,
    issuedAt: invoice.issuedAt,
    seller,
    buyer: partyFromText({ gstin: invoice.recipientGstin, legalName: name, address }, 'BuyerDtls'),
    placeOfSupply: invoice.placeOfSupply,
    items: input.lines.length > 0 ? input.lines.map(lineItem) : [invoiceItem(invoice)],
    totalPaise: invoice.totalPaise,
    ...(note && input.original
      ? { preceding: { number: input.original.number, issuedAt: input.original.issuedAt } }
      : {}),
    // FG-06: a supplier's document names the platform as the e-commerce operator it sold through,
    // by the registration that issued it (CA to confirm).
    ...(invoice.issuerRef !== null && invoice.platformIssuer
      ? { ecommerceGstin: invoice.platformIssuer.gstin }
      : {}),
  };
}
