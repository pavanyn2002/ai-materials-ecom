// How Logistics' routes read and answer (docs/design/logistics.md §4). Money is paise as strings;
// addresses and contacts appear only on Ops' view of one shipment.
import { requirePrincipal } from '@platform/authz';
import { IsoDate, Paise, type FastifyRequest } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  PICKUP_CODE,
  PICKUP_STATES,
  pickupView,
  VEHICLE_CLASSES,
  type PickupFacts,
} from './pickup-rules';
import type { EwayBillInvoice } from './provider';
import type { ConsignmentQuote } from './quotes';
import {
  CARRIER_STATUSES,
  EVENT_OUTCOMES,
  MAX_ITEMS,
  MAX_LEAD_DAYS,
  MAX_QUANTITY,
  MAX_QUOTE_QUANTITY,
  MAX_QUOTE_SELLERS,
  PINCODE,
  REFERENCE_KINDS,
  SHIPMENT_STATUSES,
} from './rules';
import type { Shipment, TrackingEventRow } from './schema';
import type { Actor } from './store';

export const Id = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`), `a ${prefix}_ id`);
export const Pincode = z.string().regex(PINCODE, 'a 6-digit PIN code');
const When = z.iso.datetime();
const PaiseIn = z.string().regex(/^\d{1,13}$/, 'whole paise');
const Gstin = z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'a GSTIN');
const iso = (d: Date | null) => d?.toISOString() ?? null;

export const Items = z
  .array(
    z.object({
      variantId: Id('var'),
      quantity: z.number().int().min(1).max(MAX_QUANTITY),
    }),
  )
  .min(1)
  .max(MAX_ITEMS);

const AddressBody = z.object({
  name: z.string().trim().min(1).max(120),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).nullable().default(null),
  city: z.string().trim().min(2).max(100),
  state: z.string().regex(/^[A-Z]{2}$/, 'a two-letter state code'),
  pincode: Pincode,
  contactName: z.string().trim().min(1).max(120),
  contactPhone: z.string().regex(/^[6-9]\d{9}$/, 'a 10-digit mobile number'),
});
const DeliveryBody = AddressBody.extend({
  floor: z.string().trim().max(100).nullable().default(null),
  note: z.string().trim().max(500).nullable().default(null),
});

export const CreateBody = z.object({
  referenceKind: z.enum(REFERENCE_KINDS),
  referenceId: z.string().regex(/^[a-z]{2,4}_[0-9A-HJKMNP-TV-Z]{26}$/, 'an id'),
  sellerOrgId: Id('org'),
  pickup: AddressBody,
  delivery: DeliveryBody,
  items: Items,
  declaredValuePaise: PaiseIn,
  leadDays: z.number().int().min(0).max(MAX_LEAD_DAYS).optional(),
});

const InvoiceBody = z.object({
  number: z.string().regex(/^[A-Za-z0-9/-]{1,16}$/, 'at most 16 letters, digits, / or -'),
  date: IsoDate,
  supplierGstin: Gstin,
  recipientGstin: Gstin.nullable().default(null),
  lines: z
    .array(
      z.object({
        hsn: z.string().regex(/^\d{4,8}$/),
        description: z.string().trim().min(1).max(200),
        quantity: z.number().int().min(1).max(MAX_QUANTITY),
        unit: z.string().regex(/^[A-Z]{3}$/, 'a GST unit code'),
        taxablePaise: PaiseIn,
        gstRateBps: z.number().int().min(0).max(10_000),
      }),
    )
    .min(1)
    .max(100),
  cgstPaise: PaiseIn,
  sgstPaise: PaiseIn,
  igstPaise: PaiseIn,
});

export const BookBody = z.object({
  ewayBillNumber: z.string().optional(),
  invoice: InvoiceBody.optional(),
});

export const toInvoice = (body: z.infer<typeof InvoiceBody>): EwayBillInvoice => ({
  ...body,
  lines: body.lines.map((l) => ({ ...l, taxablePaise: BigInt(l.taxablePaise) })),
  cgstPaise: BigInt(body.cgstPaise),
  sgstPaise: BigInt(body.sgstPaise),
  igstPaise: BigInt(body.igstPaise),
});

const FreightDto = z.object({
  carrierRatePaise: Paise,
  marginBps: z.number().int(),
  /** The taxable value: the carrier's rate plus the margin. */
  freightPaise: Paise,
  gstRateBps: z.number().int(),
  gstPaise: Paise,
  totalPaise: Paise,
});

/** pickup-otp.md §4: the pickup's code as staff and sellers see it; never the code itself. */
export const PickupDto = z.object({
  /** Handed over against the driver's code (P1). */
  required: z.boolean(),
  state: z.enum(PICKUP_STATES),
  expiresAt: When.nullable(),
  attemptsLeft: z.number().int(),
  /** New codes the carrier can still be asked for (P4). */
  issuesLeft: z.number().int(),
  confirmedAt: When.nullable(),
});

export function pickupOut(s: PickupFacts, now: Date): z.infer<typeof PickupDto> {
  const view = pickupView(s, now);
  return { ...view, expiresAt: iso(view.expiresAt), confirmedAt: iso(view.confirmedAt) };
}

export const PickupCodeBody = z.object({
  /** The six digits the carrier's driver shows. */
  code: z.string().trim().regex(PICKUP_CODE, 'six digits'),
});

export const VehicleClassDto = z.enum(VEHICLE_CLASSES);

export const ShipmentDto = z.object({
  id: z.string(),
  referenceKind: z.enum(REFERENCE_KINDS),
  referenceId: z.string(),
  sellerOrgId: z.string(),
  status: z.enum(SHIPMENT_STATUSES),
  provider: z.string(),
  awb: z.string().nullable(),
  pickupPincode: z.string(),
  deliveryPincode: z.string(),
  items: z.array(z.object({ variantId: z.string(), quantity: z.number().int() })),
  weightGrams: z.number().int(),
  chargeableWeightGrams: z.number().int(),
  declaredValuePaise: Paise,
  freight: FreightDto,
  leadDays: z.number().int(),
  transitDays: z.number().int(),
  readyDate: IsoDate,
  pickupDate: IsoDate,
  promisedDate: IsoDate,
  ewayBillNumber: z.string().nullable(),
  ewayBillValidUntil: When.nullable(),
  invoiceNumber: z.string().nullable(),
  bookedAt: When.nullable(),
  pickedUpAt: When.nullable(),
  deliveredAt: When.nullable(),
  returnedAt: When.nullable(),
  cancelledAt: When.nullable(),
  cancelReason: z.string().nullable(),
  failureNote: z.string().nullable(),
  /** P7: the vehicle the carrier sends; null for shipments quoted before R2-55. */
  vehicleClass: VehicleClassDto.nullable(),
  /** The driver's code at the seller's door (pickup-otp.md); `pickup` is the address. */
  pickupCode: PickupDto,
  createdAt: When,
  updatedAt: When,
});

const AddressDto = z.object({
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  state: z.string(),
  pincode: z.string(),
  contactName: z.string(),
  contactPhone: z.string(),
});

export const ShipmentDetailDto = ShipmentDto.extend({
  pickup: AddressDto,
  delivery: AddressDto.extend({ floor: z.string().nullable(), note: z.string().nullable() }),
  parcels: z.array(
    z.object({
      variantId: z.string(),
      count: z.number().int(),
      weightGrams: z.number().int(),
      lengthMm: z.number().int(),
      widthMm: z.number().int(),
      heightMm: z.number().int(),
      source: z.enum(['variant', 'category']),
    }),
  ),
  /** L6: who received it, how, and links to the photos' EXIF-free variants. */
  proof: z
    .object({
      method: z.enum(['photo', 'otp']),
      receivedBy: z.string(),
      otpVerified: z.boolean(),
      photos: z.array(z.object({ id: z.string(), url: z.string().nullable() })),
    })
    .nullable(),
  timeline: z.array(
    z.object({
      status: z.enum(CARRIER_STATUSES),
      at: When,
      location: z.string().nullable(),
      note: z.string().nullable(),
      via: z.enum(['webhook', 'poll']),
      outcome: z.enum(EVENT_OUTCOMES),
    }),
  ),
});

export function shipmentOut(s: Shipment, now: Date): z.infer<typeof ShipmentDto> {
  return {
    id: s.id,
    referenceKind: s.referenceKind,
    referenceId: s.referenceId,
    sellerOrgId: s.sellerOrgId,
    status: s.status,
    provider: s.provider,
    awb: s.awb,
    pickupPincode: s.pickupPincode,
    deliveryPincode: s.deliveryPincode,
    items: s.items,
    weightGrams: s.weightGrams,
    chargeableWeightGrams: s.chargeableWeightGrams,
    declaredValuePaise: String(s.declaredValuePaise),
    freight: {
      carrierRatePaise: String(s.carrierRatePaise),
      marginBps: s.marginBps,
      freightPaise: String(s.freightPaise),
      gstRateBps: s.freightGstRateBps,
      gstPaise: String(s.freightGstPaise),
      totalPaise: String(s.freightTotalPaise),
    },
    leadDays: s.leadDays,
    transitDays: s.transitDays,
    readyDate: s.readyDate,
    pickupDate: s.pickupDate,
    promisedDate: s.promisedDate,
    ewayBillNumber: s.ewayBillNumber,
    ewayBillValidUntil: iso(s.ewayBillValidUntil),
    invoiceNumber: s.invoiceNumber,
    bookedAt: iso(s.bookedAt),
    pickedUpAt: iso(s.pickedUpAt),
    deliveredAt: iso(s.deliveredAt),
    returnedAt: iso(s.returnedAt),
    cancelledAt: iso(s.cancelledAt),
    cancelReason: s.cancelReason,
    failureNote: s.failureNote,
    vehicleClass: s.vehicleClass,
    pickupCode: pickupOut(s, now),
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export function shipmentDetailOut(
  s: Shipment,
  timeline: readonly TrackingEventRow[],
  urls: ReadonlyMap<string, { url: string | null }>,
  now: Date,
): z.infer<typeof ShipmentDetailDto> {
  return {
    ...shipmentOut(s, now),
    pickup: s.pickupAddress,
    delivery: s.deliveryAddress,
    parcels: s.parcels,
    proof:
      s.podMethod && s.podReceivedBy
        ? {
            method: s.podMethod,
            receivedBy: s.podReceivedBy,
            otpVerified: s.podOtpVerified ?? false,
            photos: s.podPhotoIds.map((id) => ({ id, url: urls.get(id)?.url ?? null })),
          }
        : null,
    timeline: timeline.map((e) => ({
      status: e.status,
      at: e.at.toISOString(),
      location: e.location,
      note: e.note,
      via: e.via,
      outcome: e.outcome,
    })),
  };
}

export const QuoteBody = z.object({
  deliveryPincode: Pincode,
  items: z
    .array(
      z.object({
        sellerOrgId: Id('org'),
        variantId: Id('var'),
        quantity: z.number().int().min(1).max(MAX_QUOTE_QUANTITY),
      }),
    )
    .min(1)
    .max(MAX_ITEMS)
    // Each seller is a carrier quote: a cart's worth, not a crawl of the marketplace.
    .refine(
      (items) => new Set(items.map((i) => i.sellerOrgId)).size <= MAX_QUOTE_SELLERS,
      `at most ${MAX_QUOTE_SELLERS} sellers`,
    ),
});

export const QuoteDto = z.object({
  deliveryPincode: z.string(),
  /** Every seller's goods can be delivered there. */
  serviceable: z.boolean(),
  /** Freight with GST for every seller that delivers. */
  freightTotalPaise: Paise,
  consignments: z.array(
    z.object({
      sellerOrgId: z.string(),
      serviceable: z.boolean(),
      pickupDate: IsoDate.nullable(),
      promisedDate: IsoDate.nullable(),
      transitDays: z.number().int().nullable(),
      chargeableWeightGrams: z.number().int().nullable(),
      freightPaise: Paise.nullable(),
      freightGstPaise: Paise.nullable(),
      freightTotalPaise: Paise.nullable(),
      /** pickup-otp.md P7: the vehicle the carrier sends; null where it does not serve. */
      vehicleClass: VehicleClassDto.nullable(),
    }),
  ),
  /** The promise per item: its seller's (everything one seller sends travels together). */
  items: z.array(
    z.object({
      sellerOrgId: z.string(),
      variantId: z.string(),
      quantity: z.number().int(),
      promisedDate: IsoDate.nullable(),
    }),
  ),
});

export function consignmentOut(c: ConsignmentQuote) {
  return {
    sellerOrgId: c.sellerOrgId,
    serviceable: c.serviceable,
    pickupDate: c.promise?.pickupDate ?? null,
    promisedDate: c.promise?.promisedDate ?? null,
    transitDays: c.transitDays,
    chargeableWeightGrams: c.chargeableWeightGrams,
    freightPaise: c.freight ? String(c.freight.freightPaise) : null,
    freightGstPaise: c.freight ? String(c.freight.gstPaise) : null,
    freightTotalPaise: c.freight ? String(c.freight.totalPaise) : null,
    vehicleClass: c.vehicleClass,
  };
}

export const VehicleBandsBody = z.object({
  twoWheelerMaxGrams: z.number().int().min(1).max(2_000_000),
  threeWheelerMaxGrams: z.number().int().min(1).max(2_000_000),
});
export const VehicleBandsDto = VehicleBandsBody.extend({
  /** Nobody has changed them: the defaults below are in force. */
  isDefault: z.boolean(),
  defaults: VehicleBandsBody,
  updatedAt: When.nullable(),
});

export const HolidayDto = z.object({ date: IsoDate, name: z.string(), updatedAt: When });
export const ParcelDefaultDto = z.object({
  categoryId: z.string(),
  weightGrams: z.number().int(),
  lengthMm: z.number().int(),
  widthMm: z.number().int(),
  heightMm: z.number().int(),
  updatedAt: When,
});
export const ParcelSizeBody = z.object({
  weightGrams: z.number().int().min(1).max(5_000_000),
  lengthMm: z.number().int().min(1).max(20_000),
  widthMm: z.number().int().min(1).max(20_000),
  heightMm: z.number().int().min(1).max(20_000),
});

/** Staff only: Ops' routes act as the person signed in. */
export const actorOf = (request: FastifyRequest): Actor => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return {
    type: principal.kind === 'staff' ? 'staff' : 'user',
    id: principal.userId,
    requestId: request.id,
  };
};
