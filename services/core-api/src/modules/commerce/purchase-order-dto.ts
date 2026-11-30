// A purchase order as the API shows it (docs/design/purchasing.md §9.3; plan TD-06): the
// head for a list, and one with a revision's terms, every revision with the supplier's
// acknowledgment of it, and what it maps to (the fulfilment order, its shipment, the seller's tax
// invoice by reference), each named as what it is. The buyer alone sees its site's address and
// the approval it was placed under; a member is named only to their own side.
import { IsoDate } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { DELIVERY_MODES } from './checkout-rules';
import { When } from './dto';
import {
  awaitsAcknowledgment,
  PO_ACKNOWLEDGED_VIA,
  PO_OUTSTANDING,
  PO_PROGRESS,
  PO_REVISION_KINDS,
  progressOf,
  type PoRevisionBody,
} from './purchase-order-rules';
import type { PurchaseOrderDetail } from './purchase-order-store';
import { ORDER_STATUSES } from './rules';
import type { MaterialsOrder } from './schema';
import type { PurchaseOrder } from './schema-purchase-orders';

const Paise = z.string();

const PartyDto = z.object({
  orgId: z.string(),
  legalName: z.string(),
  gstin: z.string().nullable(),
  /** The registered address on one line. */
  address: z.string().nullable(),
});

/** What the lists show of a purchase order. */
export const PurchaseOrderDto = z.object({
  id: z.string(),
  /** Its number in the buying business's series. */
  number: z.string(),
  status: z.enum(['issued', 'cancelled']),
  /** The revision in force. */
  revision: z.number().int(),
  /** The latest revision the supplier acknowledged; null when none. */
  acknowledgedRevision: z.number().int().nullable(),
  /** The supplier has not acknowledged the revision in force. */
  awaitsAcknowledgment: z.boolean(),
  buyerOrgId: z.string(),
  supplier: z.object({ orgId: z.string(), legalName: z.string() }),
  /** The checkout it was placed with and the fulfilment (seller) order it is the record of. */
  checkoutId: z.string(),
  orderId: z.string(),
  /** Where the fulfilment order stands: the goods and the money move there, not here. */
  orderStatus: z.enum(ORDER_STATUSES),
  /** The same in five words, for a BOQ's rows and the lists (need-by.md §7). */
  progress: z.enum(PO_PROGRESS),
  /** The delivery date promised: the checkout's, or the supplier's own once it accepted with one. */
  promisedDate: IsoDate.nullable(),
  /** The goods and the freight with GST, as the revision in force states them (paise). */
  totalPaise: Paise,
  wantedBy: IsoDate.nullable(),
  issuedAt: When,
  cancelledAt: When.nullable(),
});

const TermsDto = z.object({
  /** The revision these terms are of. */
  revision: z.number().int(),
  buyer: PartyDto,
  supplier: PartyDto.extend({ stateCode: z.string() }),
  /** Where the goods ship from, and who carries them. */
  origin: z.object({
    locationId: z.string().nullable(),
    deliveryMode: z.enum(DELIVERY_MODES).nullable(),
    interstate: z.boolean(),
  }),
  /** Where they go. The address is the business's own site's; a member's own is never shown. */
  site: z.object({
    city: z.string(),
    pincode: z.string(),
    stateCode: z.string(),
    procurementContextId: z.string().nullable(),
    address: z.string().nullable(),
  }),
  wantedBy: IsoDate.nullable(),
  /** The delivery date promised at the checkout. */
  promisedDate: IsoDate.nullable(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      variantId: z.string(),
      sku: z.string(),
      /** The product and its specification. */
      description: z.string(),
      hsn: z.string(),
      /** The unit the price is per (a GST unit quantity code). */
      unit: z.string(),
      quantity: z.number().int(),
      /** What one unit holds; null when the catalogue gave none. */
      pack: z.object({ netQuantity: z.string(), netQuantityUnit: z.string() }).nullable(),
      unitPricePaise: Paise,
      taxablePaise: Paise,
      gstRateBps: z.number().int(),
      gstPaise: Paise,
      totalPaise: Paise,
      sample: z.boolean(),
    }),
  ),
  freight: z.object({ paise: Paise, gstRateBps: z.number().int(), gstPaise: Paise }),
  totals: z.object({
    taxablePaise: Paise,
    gstPaise: Paise,
    levyPaise: Paise,
    goodsPaise: Paise,
    totalPaise: Paise,
  }),
  /** Paid in full into the platform's hold before the supplier was asked. */
  payment: z.object({
    payWith: z.enum(['checkout', 'trade_credit', 'bank_transfer', 'supplier_credit']),
    emi: z.boolean(),
    paidAt: When,
  }),
  /** The buyer's terms and instructions. */
  termsNote: z.string().nullable(),
  cancellation: z
    .object({
      by: z.enum(['customer', 'seller', 'staff', 'system']),
      reason: z.string().nullable(),
    })
    .nullable(),
});

export const PurchaseOrderDetailDto = PurchaseOrderDto.extend({
  terms: TermsDto,
  /** The approval it was placed under (purchasing.md P12); the buyer's alone, null otherwise. */
  approvalId: z.string().nullable(),
  revisions: z.array(
    z.object({
      revision: z.number().int(),
      kind: z.enum(PO_REVISION_KINDS),
      /** The fields an amendment changed. */
      changed: z.array(z.string()),
      /** Who wrote it; null for the system. */
      createdBy: z.string().nullable(),
      createdAt: When,
      /**
       * The supplier's acknowledgment of this revision; null when it gave none. Its member (`by`)
       * is named to the supplier alone.
       */
      acknowledgment: z
        .object({ by: z.string().nullable(), at: When, via: z.enum(PO_ACKNOWLEDGED_VIA) })
        .nullable(),
    }),
  ),
  /**
   * What the purchase order maps to, each named as what it is: the fulfilment order's shipment,
   * the seller's tax invoice and credit note (Payments' documents, by reference), and the
   * delivery. A purchase order is none of them.
   */
  fulfilment: z.object({
    orderId: z.string(),
    status: z.enum(ORDER_STATUSES),
    shipmentId: z.string().nullable(),
    dispatchedAt: When.nullable(),
    deliveredAt: When.nullable(),
    invoiceId: z.string().nullable(),
    invoiceNumber: z.string().nullable(),
    creditNoteId: z.string().nullable(),
  }),
  /** Whether it may still be amended or cancelled: nothing is dispatched yet. */
  outstanding: z.boolean(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Whose member wrote a revision: the buyer's, the supplier's, or neither's (Ops, the system). */
function writtenBy(kind: string, body: PoRevisionBody): 'buyer' | 'supplier' | null {
  if (kind === 'amended') return 'buyer';
  if (kind !== 'cancelled') return null;
  if (body.cancellation?.by === 'customer') return 'buyer';
  return body.cancellation?.by === 'seller' ? 'supplier' : null;
}

export function purchaseOrderOut(
  row: PurchaseOrder,
  body: PoRevisionBody,
  fulfilment: MaterialsOrder,
): z.infer<typeof PurchaseOrderDto> {
  return {
    id: row.id,
    number: row.number!,
    status: row.status === 'cancelled' ? 'cancelled' : 'issued',
    revision: row.revision,
    acknowledgedRevision: row.acknowledgedRevision,
    awaitsAcknowledgment: awaitsAcknowledgment(row),
    buyerOrgId: row.buyerOrgId,
    supplier: { orgId: body.supplier.orgId, legalName: body.supplier.legalName },
    checkoutId: row.checkoutId,
    orderId: row.orderId,
    orderStatus: fulfilment.status,
    progress: progressOf(row, fulfilment),
    promisedDate: fulfilment.promisedDate,
    totalPaise: body.totals.totalPaise,
    wantedBy: body.wantedBy,
    issuedAt: row.issuedAt!.toISOString(),
    cancelledAt: iso(row.cancelledAt),
  };
}

/** One purchase order as its reader sees it, at the revision asked for (the one in force). */
export function purchaseOrderDetailOut(
  detail: PurchaseOrderDetail,
  fulfilment: MaterialsOrder,
  as: 'buyer' | 'supplier',
  shown: { revision?: number | undefined; siteAddress: string | null },
): z.infer<typeof PurchaseOrderDetailDto> {
  const { order: row, revisions, acknowledgments } = detail;
  const inForce = revisions.find((x) => x.revision === row.revision);
  const asked = revisions.find((x) => x.revision === (shown.revision ?? row.revision));
  if (!inForce || !asked) {
    throw new AppError('NOT_FOUND', 404, 'No such revision of the purchase order.');
  }
  const { body } = asked;
  const acknowledged = new Map(acknowledgments.map((a) => [a.revision, a]));
  return {
    ...purchaseOrderOut(row, inForce.body, fulfilment),
    terms: {
      revision: asked.revision,
      buyer: body.buyer,
      supplier: body.supplier,
      origin: body.origin,
      site: {
        city: body.site.city,
        pincode: body.site.pincode,
        stateCode: body.site.stateCode,
        procurementContextId: as === 'buyer' ? body.site.procurementContextId : null,
        address: as === 'buyer' ? shown.siteAddress : null,
      },
      wantedBy: body.wantedBy,
      promisedDate: body.promisedDate,
      lines: body.lines,
      freight: body.freight,
      totals: body.totals,
      payment: body.payment,
      termsNote: body.termsNote,
      cancellation: body.cancellation,
    },
    approvalId: as === 'buyer' ? row.approvalId : null,
    revisions: revisions.map((x) => {
      const a = acknowledged.get(x.revision);
      return {
        revision: x.revision,
        kind: x.kind,
        changed: x.changed,
        // A member is named only to their own side; Ops and the system to neither.
        createdBy: writtenBy(x.kind, x.body) === as ? x.createdBy : null,
        createdAt: x.createdAt.toISOString(),
        acknowledgment: a
          ? {
              by: as === 'supplier' ? a.acknowledgedBy : null,
              at: a.acknowledgedAt.toISOString(),
              via: a.via,
            }
          : null,
      };
    }),
    fulfilment: {
      orderId: fulfilment.id,
      status: fulfilment.status,
      shipmentId: fulfilment.shipmentId,
      dispatchedAt: iso(fulfilment.dispatchedAt),
      deliveredAt: iso(fulfilment.deliveredAt),
      invoiceId: fulfilment.invoiceId,
      invoiceNumber: fulfilment.invoiceNumber,
      creditNoteId: fulfilment.creditNoteId,
    },
    outstanding: row.status === 'issued' && PO_OUTSTANDING.includes(fulfilment.status),
  };
}
