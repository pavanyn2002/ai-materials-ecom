// What the routes say of a business's suppliers, rate agreements and call-offs
// (docs/design/rate-agreements.md §4; plan TD-27): the business's view and the supplier's.
// An invite's code is shown to the business only while it waits; an agreement's terms are shown
// to its two parties only; each side is named to the other by its organisation, never by member.
import { IsoDate, Paise } from '@platform/http';
import { z } from 'zod';
import { Id } from './dto';
import {
  AGREEMENT_STANDINGS,
  AGREEMENT_VERSION_STATUSES,
  CALL_OFF_STATUSES,
  lineKeyOf,
  MAX_DISCOUNT_BPS,
  MAX_TERMS_TEXT,
  RATE_AGREEMENT_STATUSES,
  RATE_LINES_CEILING,
  SUPPLIER_LINK_STATUSES,
} from './rate-agreement-rules';
import type { AgreementDetail } from './rate-agreements';
import type { CallOff, RateAgreementVersion, SupplierLink } from './schema-rate-agreements';
import type { SupplierLinkView } from './supplier-links';

const When = z.iso.datetime();
const Side = z.enum(['buyer', 'supplier']).nullable();
const PaiseText = z.string().regex(/^[1-9]\d{0,15}$/);
const Quantity = z.number().int().min(1).max(10_000_000);
const Words = z.string().trim().min(1).max(MAX_TERMS_TEXT).nullable();

export const SupplierLinkDto = z.object({
  id: z.string(),
  status: z.enum(SUPPLIER_LINK_STATUSES),
  label: z.string(),
  /** The one-time code to hand the supplier, while the invite waits; null otherwise. */
  code: z.string().nullable(),
  sellerOrgId: z.string().nullable(),
  supplierName: z.string().nullable(),
  /** The supplier passes the ready-to-sell checks now (TD-08); null while not joined. */
  ready: z.boolean().nullable(),
  invitedAt: When,
  acceptedAt: When.nullable(),
  endedAt: When.nullable(),
  endedSide: Side,
});

export const BuyerLinkDto = z.object({
  id: z.string(),
  status: z.enum(SUPPLIER_LINK_STATUSES),
  buyerOrgId: z.string(),
  buyerName: z.string().nullable(),
  acceptedAt: When.nullable(),
  endedAt: When.nullable(),
  endedSide: Side,
});

export const supplierLinkOut = ({
  link,
  supplierName,
  ready,
}: SupplierLinkView): z.infer<typeof SupplierLinkDto> => ({
  id: link.id,
  status: link.status,
  label: link.label,
  code: link.status === 'invited' ? link.code : null,
  sellerOrgId: link.sellerOrgId,
  supplierName,
  ready,
  invitedAt: link.invitedAt.toISOString(),
  acceptedAt: link.acceptedAt?.toISOString() ?? null,
  endedAt: link.endedAt?.toISOString() ?? null,
  endedSide: link.endedSide,
});

export const buyerLinkOut = (
  link: SupplierLink,
  nameOf: Map<string, string>,
): z.infer<typeof BuyerLinkDto> => ({
  id: link.id,
  status: link.status,
  buyerOrgId: link.buyerOrgId,
  buyerName: nameOf.get(link.buyerOrgId) ?? null,
  acceptedAt: link.acceptedAt?.toISOString() ?? null,
  endedAt: link.endedAt?.toISOString() ?? null,
  endedSide: link.endedSide,
});

// ---- Terms ---------------------------------------------------------------------------------------

const OfferLineIn = z.strictObject({
  lineNo: z.number().int().min(1).max(RATE_LINES_CEILING),
  kind: z.literal('offer'),
  offerId: Id('cpi'),
  /** Per unit, before GST. */
  unitPricePaise: PaiseText,
  minQuantity: Quantity,
  /** The units agreed over the agreement's life; null: no ceiling. */
  maxQuantity: Quantity.nullable(),
});
const CategoryLineIn = z.strictObject({
  lineNo: z.number().int().min(1).max(RATE_LINES_CEILING),
  kind: z.literal('category'),
  categoryId: Id('cat'),
  /** Off the supplier's offer price before GST at each call-off. */
  discountBps: z.number().int().min(1).max(MAX_DISCOUNT_BPS),
  minQuantity: Quantity,
});

/** A3: a version's terms as proposed; prices before GST, freight quoted at each call-off. */
export const TermsBody = z.strictObject({
  validFrom: IsoDate,
  validUntil: IsoDate,
  /** The business's sites it applies to; null: every site. */
  contextIds: z.array(Id('pcx')).min(1).max(200).nullable(),
  lines: z
    .array(z.discriminatedUnion('kind', [OfferLineIn, CategoryLineIn]))
    .min(1)
    .max(RATE_LINES_CEILING),
  valueCeilingPaise: PaiseText.nullable(),
  minOrderPaise: PaiseText.nullable(),
  paymentTerms: Words,
  note: Words,
  /** The supplier's private quote it was made from (its bid), if any. */
  sourceBidId: Id('rfb').nullable().optional(),
});

const TermsDto = z.object({
  validFrom: IsoDate,
  validUntil: IsoDate,
  contextIds: z.array(z.string()).nullable(),
  lines: z.array(
    z.discriminatedUnion('kind', [
      z.object({
        lineNo: z.number().int(),
        kind: z.literal('offer'),
        offerId: z.string(),
        variantId: z.string(),
        unitPricePaise: Paise,
        minQuantity: z.number().int(),
        maxQuantity: z.number().int().nullable(),
      }),
      z.object({
        lineNo: z.number().int(),
        kind: z.literal('category'),
        categoryId: z.string(),
        discountBps: z.number().int(),
        minQuantity: z.number().int(),
      }),
    ]),
  ),
  valueCeilingPaise: Paise.nullable(),
  minOrderPaise: Paise.nullable(),
  paymentTerms: z.string().nullable(),
  note: z.string().nullable(),
  sourceBidId: z.string().nullable(),
});

const VersionDto = z.object({
  version: z.number().int(),
  status: z.enum(AGREEMENT_VERSION_STATUSES),
  terms: TermsDto,
  proposedAt: When,
  decidedAt: When.nullable(),
  decisionNote: z.string().nullable(),
});

const versionOut = (row: RateAgreementVersion): z.infer<typeof VersionDto> => ({
  version: row.version,
  status: row.status,
  terms: row.terms,
  proposedAt: row.proposedAt.toISOString(),
  decidedAt: row.decidedAt?.toISOString() ?? null,
  decisionNote: row.decisionNote,
});

export const AgreementDto = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(RATE_AGREEMENT_STATUSES),
  /** As it reads today: proposed, not yet begun, in force, past its last day, or ended. */
  standing: z.enum(AGREEMENT_STANDINGS),
  buyerOrgId: z.string(),
  sellerOrgId: z.string(),
  supplierLinkId: z.string(),
  /** The other party's name, as Network names its organisation. */
  partyName: z.string().nullable(),
  latestVersion: z.number().int(),
  inForce: VersionDto.nullable(),
  versions: z.array(VersionDto),
  /** What the live call-offs use of each line in force, and what is left of its agreed units. */
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      usedQuantity: z.number().int(),
      remainingQuantity: z.number().int().nullable(),
    }),
  ),
  usedValuePaise: Paise,
  remainingValuePaise: Paise.nullable(),
  createdAt: When,
  endedAt: When.nullable(),
  endedSide: Side,
});

export function agreementOut(
  detail: AgreementDetail,
  partyName: string | null,
): z.infer<typeof AgreementDto> {
  const { agreement, inForce, use, remaining } = detail;
  return {
    id: agreement.id,
    name: agreement.name,
    status: agreement.status,
    standing: detail.standing,
    buyerOrgId: agreement.buyerOrgId,
    sellerOrgId: agreement.sellerOrgId,
    supplierLinkId: agreement.supplierLinkId,
    partyName,
    latestVersion: agreement.latestVersion,
    inForce: inForce ? versionOut(inForce) : null,
    versions: detail.versions.map(versionOut),
    lines: (inForce?.terms.lines ?? []).map((l) => ({
      lineNo: l.lineNo,
      usedQuantity: use.byKey.get(lineKeyOf(l)) ?? 0,
      remainingQuantity: remaining?.byLine.get(l.lineNo) ?? null,
    })),
    usedValuePaise: String(use.valuePaise),
    remainingValuePaise:
      remaining && remaining.valuePaise !== null ? String(remaining.valuePaise) : null,
    createdAt: agreement.createdAt.toISOString(),
    endedAt: agreement.endedAt?.toISOString() ?? null,
    endedSide: agreement.endedSide,
  };
}

// ---- Call-offs -----------------------------------------------------------------------------------

export const CallOffBody = z.strictObject({
  /** The business's open site with an address (purchasing.md P6). */
  contextId: Id('pcx'),
  lines: z
    .array(
      z.strictObject({
        lineNo: z.number().int().min(1).max(RATE_LINES_CEILING),
        quantity: Quantity,
        /** For a category line: the supplier's offer of the product wanted. */
        offerId: Id('cpi').optional(),
      }),
    )
    .min(1)
    .max(RATE_LINES_CEILING),
  wantedBy: IsoDate.optional(),
  note: z.string().trim().min(1).max(500).optional(),
});

export const CallOffDto = z.object({
  id: z.string(),
  agreementId: z.string(),
  agreementVersion: z.number().int(),
  status: z.enum(CALL_OFF_STATUSES),
  contextId: z.string(),
  wantedBy: IsoDate.nullable(),
  note: z.string().nullable(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      offerId: z.string(),
      variantId: z.string(),
      quantity: z.number().int(),
      unitPricePaise: Paise,
      amountPaise: Paise,
      orderId: z.string().nullable(),
      /** Its order was cancelled and its units given back to the agreement. */
      released: z.boolean(),
      /** Units its seller closed and will not send, given back to the agreement. */
      releasedQuantity: z.number().int(),
    }),
  ),
  /** Its goods at the agreed rates, before GST. */
  amountPaise: Paise,
  checkoutId: z.string().nullable(),
  createdAt: When,
  createdBy: z.string(),
  placedBy: z.string().nullable(),
});

export const callOffOut = (row: CallOff): z.infer<typeof CallOffDto> => ({
  id: row.id,
  agreementId: row.agreementId,
  agreementVersion: row.agreementVersion,
  status: row.status,
  contextId: row.procurementContextId,
  wantedBy: row.wantedBy,
  note: row.note,
  lines: row.lines.map((l) => ({
    lineNo: l.lineNo,
    offerId: l.offerId,
    variantId: l.variantId,
    quantity: l.quantity,
    unitPricePaise: l.unitPricePaise,
    amountPaise: l.amountPaise,
    orderId: l.orderId,
    released: l.released,
    releasedQuantity: l.released ? l.quantity : (l.releasedQuantity ?? 0),
  })),
  amountPaise: String(row.amountPaise),
  checkoutId: row.checkoutId,
  createdAt: row.createdAt.toISOString(),
  createdBy: row.createdBy,
  placedBy: row.placedBy,
});

export const CompareDto = z.object({
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      variantId: z.string(),
      agreedUnitPaise: Paise,
      /** The supplier's own public price now; null when its offer is not offered at the site. */
      listUnitPaise: Paise.nullable(),
      /** Another seller's best offer at the site now, at its own price; null when none. */
      market: z
        .object({ offerId: z.string(), sellerOrgId: z.string(), unitPaise: Paise })
        .nullable(),
    }),
  ),
});
