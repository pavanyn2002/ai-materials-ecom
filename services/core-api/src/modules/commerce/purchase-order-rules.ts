// A business's purchase orders (docs/design/purchasing.md §9; plan TD-06): the rules of the
// buyer's numbered commercial record over one seller order: its number in the business's series,
// what a revision records (both parties as their documents name them, the lines as ordered, the
// freight, the site, the date wanted, how it is paid, the approval it was placed under), which
// changes an amendment may make, and what the supplier acknowledges. A purchase order is not the
// seller's tax invoice (Payments numbers that) and not a receipt (TD-10). Pure, so tested without
// a database.
import type { CheckoutPayWith } from './schema-marketplace';
import type { DeliveryMode } from './checkout-rules';
import type { OrderLine, OrderStatus } from './rules';

/** `draft`: its checkout waits for payment, it has no number yet and nobody is shown it. */
export const PURCHASE_ORDER_STATUSES = ['draft', 'issued', 'cancelled'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const PO_REVISION_KINDS = ['issued', 'amended', 'cancelled'] as const;
export type PoRevisionKind = (typeof PO_REVISION_KINDS)[number];

/** How the supplier acknowledged a revision: accepting the order, saying so, or ending it itself. */
export const PO_ACKNOWLEDGED_VIA = ['accept', 'acknowledge', 'cancel'] as const;
export type PoAcknowledgedVia = (typeof PO_ACKNOWLEDGED_VIA)[number];

/** Who ended a purchase order: the order core's cancellers (marketplace-orders.md M6). */
export type PoCancelledBy = 'customer' | 'seller' | 'staff' | 'system';

/** `commerce.purchase_orders.number_format` as shipped: `PO/2627/00001`. */
export const PO_NUMBER_FORMAT = 'PO/{fy}/{seq}';
/** A format is capitals, digits, `/` and `-` with `{seq}` once and `{fy}` at most once. */
export const PO_NUMBER_FORMAT_PATTERN =
  '^(?=.*\\{seq\\})(?!.*\\{seq\\}.*\\{seq\\})(?!.*\\{fy\\}.*\\{fy\\})(?:[A-Z0-9/-]|\\{fy\\}|\\{seq\\})+$';
export const PO_NUMBER_FORMAT_MAX = 24;
export const PO_NUMBER_DIGITS = 5;
export const PO_NUMBER_DIGITS_CEILING = 9;
/** The database's bound on a number. */
export const PO_NUMBER_MAX = 40;
/** `commerce.purchase_orders.max_revisions`: amendments stop there; a cancellation never does. */
export const MAX_PO_REVISIONS = 50;
export const PO_REVISIONS_CEILING = 500;
/** `commerce.purchase_orders.changes_per_hour`: one person's amendments, cancellations and acknowledgments. */
export const PO_CHANGES_DEFAULT = 60;
/** The buyer's terms and instructions on a purchase order, in their words. */
export const MAX_PO_TERMS_NOTE = 1000;
/** A fulfilment order not yet dispatched: what an amendment or the buyer's cancellation may touch. */
export const PO_OUTSTANDING: readonly OrderStatus[] = ['paid', 'confirmed'];

/** A party as its documents name it (the goods invoice's supplier and buyer blocks). */
export interface PoParty {
  orgId: string;
  legalName: string;
  /** Null for a GST-unregistered business. */
  gstin: string | null;
  /** The registered address on one line; null when Network has none. */
  address: string | null;
}

export interface PoSupplier extends PoParty {
  /** The supplier's GST state code. */
  stateCode: string;
}

/** What one unit holds (catalogue.md I3), as the catalogue said when the order was placed. */
export interface PoPack {
  netQuantity: string;
  netQuantityUnit: string;
}

/** What is kept at placement for the first revision: read then, never looked up again. */
export interface PoPlacement {
  supplier: PoSupplier;
  /** Each variant's pack, where the catalogue gives one. */
  packs: Record<string, PoPack>;
}

export interface PoLine {
  lineNo: number;
  variantId: string;
  sku: string;
  /** The product and its specification, as the order line froze them. */
  description: string;
  hsn: string;
  /** The GST unit quantity code the price is per. */
  unit: string;
  quantity: number;
  pack: PoPack | null;
  unitPricePaise: string;
  taxablePaise: string;
  gstRateBps: number;
  gstPaise: string;
  /** With GST and any levy besides it. */
  totalPaise: string;
  sample: boolean;
}

/** One revision's terms. Money is whole paise as digits. */
export interface PoRevisionBody {
  buyer: PoParty;
  supplier: PoSupplier;
  /** Where the goods ship from and who carries them. */
  origin: { locationId: string | null; deliveryMode: DeliveryMode | null; interstate: boolean };
  /** Where they go: the place, never the contact (that stays with the checkout). */
  site: {
    addressId: string;
    city: string;
    pincode: string;
    stateCode: string;
    /** The business's site it was bought for (purchasing.md P6). */
    procurementContextId: string | null;
  };
  /** The date the buyer wants the goods by; null when none was given. */
  wantedBy: string | null;
  /** The delivery date promised at the checkout. */
  promisedDate: string | null;
  lines: PoLine[];
  freight: { paise: string; gstRateBps: number; gstPaise: string };
  totals: {
    taxablePaise: string;
    gstPaise: string;
    levyPaise: string;
    /** The goods with GST and levies. */
    goodsPaise: string;
    /** The goods and the freight with its GST: what the order's hold holds. */
    totalPaise: string;
  };
  payment: {
    /** Paid in full into {Brand}'s hold before the supplier is asked: at checkout or by a lender. */
    payWith: CheckoutPayWith;
    emi: boolean;
    paidAt: string;
  };
  /** The approval it was placed under (purchasing.md P12); null when none was needed. */
  approvalId: string | null;
  /** The buyer's terms and instructions, in their words. */
  termsNote: string | null;
  /** Set by the revision that ends it: every line is cancelled, none is outstanding. */
  cancellation: { by: PoCancelledBy; reason: string | null } | null;
}

const yearDigits = (fy: string) => `${fy.slice(2, 4)}${fy.slice(5, 7)}`;

/** Whether a format restarts its numbers every financial year. */
export const yearlySeries = (format: string): boolean => format.includes('{fy}');

/** The series a number is drawn from: the financial year's, or the business's one running series. */
export const seriesPeriod = (format: string, fy: string): string =>
  yearlySeries(format) ? fy : '';

/** A number in the format: `{fy}` is the year's four digits (`2627`), `{seq}` zero-padded. */
export function purchaseOrderNumber(
  format: string,
  digits: number,
  fy: string,
  seq: number,
): string {
  return format
    .replace('{fy}', yearDigits(fy))
    .replace('{seq}', String(seq).padStart(digits, '0'))
    .slice(0, PO_NUMBER_MAX);
}

/** An order line as a purchase order states it. */
export const poLineOf = (line: OrderLine, packs: Readonly<Record<string, PoPack>>): PoLine => ({
  lineNo: line.lineNo,
  variantId: line.variantId,
  sku: line.sku,
  description: line.description,
  hsn: line.hsn,
  unit: line.unit,
  quantity: line.quantity,
  pack: packs[line.variantId] ?? null,
  unitPricePaise: line.unitPricePaise,
  taxablePaise: line.taxablePaise,
  gstRateBps: line.gstRateBps,
  gstPaise: line.gstPaise,
  totalPaise: line.totalPaise,
  sample: line.sample === true,
});

/** The order and its checkout, as far as a first revision reads them. */
export interface PoOrderFacts {
  sellerOrgId: string;
  locationId: string | null;
  deliveryMode: DeliveryMode | null;
  interstate: boolean;
  addressId: string;
  city: string;
  pincode: string;
  siteStateCode: string;
  wantedBy: string | null;
  promisedDate: string | null;
  lines: readonly OrderLine[];
  taxablePaise: bigint;
  gstPaise: bigint;
  levyPaise: bigint;
  amountPaise: bigint;
  freightPaise: bigint;
  freightGstRateBps: number;
  freightGstPaise: bigint;
}

export interface PoCheckoutFacts {
  buyerOrgId: string;
  buyer: { legalName: string; gstin: string | null; address: string | null };
  procurementContextId: string | null;
  payWith: CheckoutPayWith;
  emi: boolean;
}

/** The first revision: the order as it was paid for, with both parties as their documents name them. */
export function firstRevisionOf(input: {
  order: PoOrderFacts;
  checkout: PoCheckoutFacts;
  placement: PoPlacement;
  approvalId: string | null;
  paidAt: Date;
}): PoRevisionBody {
  const { order, checkout, placement } = input;
  return {
    buyer: {
      orgId: checkout.buyerOrgId,
      legalName: checkout.buyer.legalName,
      gstin: checkout.buyer.gstin,
      address: checkout.buyer.address,
    },
    supplier: placement.supplier,
    origin: {
      locationId: order.locationId,
      deliveryMode: order.deliveryMode,
      interstate: order.interstate,
    },
    site: {
      addressId: order.addressId,
      city: order.city,
      pincode: order.pincode,
      stateCode: order.siteStateCode,
      procurementContextId: checkout.procurementContextId,
    },
    wantedBy: order.wantedBy,
    promisedDate: order.promisedDate,
    lines: order.lines.map((line) => poLineOf(line, placement.packs)),
    freight: {
      paise: String(order.freightPaise),
      gstRateBps: order.freightGstRateBps,
      gstPaise: String(order.freightGstPaise),
    },
    totals: {
      taxablePaise: String(order.taxablePaise),
      gstPaise: String(order.gstPaise),
      levyPaise: String(order.levyPaise),
      goodsPaise: String(order.amountPaise),
      totalPaise: String(order.amountPaise + order.freightPaise + order.freightGstPaise),
    },
    payment: {
      payWith: checkout.payWith,
      emi: checkout.emi,
      paidAt: input.paidAt.toISOString(),
    },
    approvalId: input.approvalId,
    termsNote: null,
    cancellation: null,
  };
}

/** What an amendment may change now: nothing that moves money or stock (purchasing.md P19). */
export interface PoAmendment {
  /** The date wanted; null takes it off. Left out: unchanged. */
  wantedBy?: string | null | undefined;
  /** The buyer's terms and instructions; null takes them off. Left out: unchanged. */
  termsNote?: string | null | undefined;
}

export const PO_AMENDABLE = ['wantedBy', 'termsNote'] as const;
export type PoAmendedField = (typeof PO_AMENDABLE)[number];

/** The terms after an amendment and the fields it changed; none when it says nothing new. */
export function amendedBody(
  body: PoRevisionBody,
  change: PoAmendment,
): { body: PoRevisionBody; changed: PoAmendedField[] } {
  const next = { ...body };
  const changed: PoAmendedField[] = [];
  if (change.wantedBy !== undefined && change.wantedBy !== body.wantedBy) {
    next.wantedBy = change.wantedBy;
    changed.push('wantedBy');
  }
  const note = change.termsNote === undefined ? undefined : change.termsNote?.trim() || null;
  if (note !== undefined && note !== body.termsNote) {
    next.termsNote = note;
    changed.push('termsNote');
  }
  return { body: next, changed };
}

/** The terms of the revision that ends it. */
export const cancelledBody = (
  body: PoRevisionBody,
  by: PoCancelledBy,
  reason: string | null,
): PoRevisionBody => ({ ...body, cancellation: { by, reason } });

/**
 * Where a purchase order's goods stand (need-by.md §7): the fulfilment order's progress read
 * against the purchase order, for a BOQ's rows and the lists. A refund without the purchase
 * order's own cancellation does not happen: the order core tells it of every cancellation.
 */
export const PO_PROGRESS = [
  'issued',
  'acknowledged',
  'dispatched',
  'delivered',
  'cancelled',
] as const;
export type PoProgress = (typeof PO_PROGRESS)[number];

/** Fulfilment states past delivery: the goods reached the site, whatever followed. */
const DELIVERED_STATUSES: readonly OrderStatus[] = [
  'delivered',
  'claimed',
  'returning',
  'released',
];

export function progressOf(
  po: { status: PurchaseOrderStatus; revision: number; acknowledgedRevision: number | null },
  fulfilment: { status: OrderStatus; dispatchedAt: Date | null; deliveredAt: Date | null },
): PoProgress {
  if (po.status === 'cancelled') return 'cancelled';
  if (fulfilment.deliveredAt || DELIVERED_STATUSES.includes(fulfilment.status)) return 'delivered';
  if (fulfilment.dispatchedAt || fulfilment.status === 'dispatched') return 'dispatched';
  if (po.acknowledgedRevision === po.revision) return 'acknowledged';
  return 'issued';
}

/** Whether the supplier still owes an acknowledgment of the terms in force. */
export const awaitsAcknowledgment = (po: {
  status: PurchaseOrderStatus;
  revision: number;
  acknowledgedRevision: number | null;
}): boolean => po.status !== 'draft' && po.acknowledgedRevision !== po.revision;
