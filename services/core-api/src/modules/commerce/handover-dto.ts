// Vehicle checks, pickup bookings and handovers as routes show them (docs/design/handover.md §4;
// plan TD-19). An identity document is only ever its kind and last four characters; the
// collector's phone is shown to the buyer who gave it and the seller who hands over, never in a
// list for Ops.
import { IsoDate } from '@platform/http';
import { z } from 'zod';
import { VEHICLE_CLASSES } from '../logistics';
import { Id } from './dto';
import {
  COLLECTOR_KINDS,
  HANDED_BY_TYPES,
  HANDOVER_KINDS,
  HANDOVER_METHODS,
  HANDOVER_PLACES,
  ID_KINDS,
  PICKUP_FAILURES,
  RECEIVER_ROLES,
} from './handover-rules';
import type { Handover, HandoverDispute, PickupBooking } from './schema-handovers';
import { VEHICLE_REASONS, VEHICLE_STATUSES, type VehicleCheck } from './vehicle-rules';

const Vehicle = z.enum(VEHICLE_CLASSES);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
/** Only the last four: a whole number is refused before it is read (P2). */
const Last4 = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{4}$/, 'the last four letters or digits only');

export const VehicleCheckDto = z.object({
  status: z.enum(VEHICLE_STATUSES),
  needed: Vehicle.nullable(),
  vehicle: Vehicle.nullable(),
  siteLargest: Vehicle.nullable(),
  load: z
    .object({
      weightGrams: z.number().int(),
      volumeLitres: z.number().int(),
      longestMm: z.number().int(),
      heaviestPieceGrams: z.number().int(),
    })
    .nullable(),
  reasons: z.array(z.enum(VEHICLE_REASONS)),
});

export const vehicleCheckOut = (check: VehicleCheck): z.infer<typeof VehicleCheckDto> => ({
  status: check.status,
  needed: check.needed,
  vehicle: check.vehicle,
  siteLargest: check.siteLargest,
  load: check.load,
  reasons: check.reasons,
});

/** What the supplier says of its vehicle as the goods leave (V8). */
export const VehicleFields = {
  /** The vehicle sent; checked against the load and the site. */
  vehicleClass: Vehicle.optional(),
  /** It looked at what the check asks to be reviewed (needed under a strict policy). */
  vehicleConfirmed: z.boolean().optional(),
};

export const VehicleCheckBody = z.object({
  /** A part's lines; the whole order when left out. */
  lines: z
    .array(z.object({ lineNo: z.number().int().min(1), quantity: z.number().int().min(1) }))
    .min(1)
    .max(100)
    .optional(),
  vehicleClass: Vehicle.optional(),
});

// ---- Store pickup (P1–P6) ----

export const BookingBody = z.object({
  slotDate: IsoDate,
  slotFrom: Time,
  slotTo: Time,
  collector: z.enum(COLLECTOR_KINDS),
  collectorName: z.string().trim().max(120).nullish(),
  collectorPhone: z.string().trim().max(20).nullish(),
  idKind: z.enum(ID_KINDS).nullish(),
  idLast4: Last4.nullish(),
  vehicleClass: Vehicle.nullish(),
  vehicleNumber: z.string().trim().max(20).nullish(),
  /** The version read; a stale one is 409 `BOOKING_CHANGED`. Left out for a first booking. */
  version: z.number().int().min(1).optional(),
});

export const BookingDto = z.object({
  orderId: z.string(),
  slotDate: IsoDate,
  slotFrom: z.string(),
  slotTo: z.string(),
  collector: z.enum(COLLECTOR_KINDS),
  collectorName: z.string().nullable(),
  collectorPhone: z.string().nullable(),
  /** The document the collector will show: its kind and last four characters. */
  collectorId: z.object({ kind: z.enum(ID_KINDS), last4: z.string() }).nullable(),
  vehicleClass: Vehicle.nullable(),
  vehicleNumber: z.string().nullable(),
  changesLeft: z.number().int(),
  cancelledAt: z.iso.datetime().nullable(),
  version: z.number().int(),
  /** handover.md V6: the buyer's vehicle against the load, when they named one. */
  vehicle: VehicleCheckDto.nullable(),
});

export const bookingOut = (
  row: PickupBooking,
  changesLeft: number,
  vehicle: VehicleCheck | null,
): z.infer<typeof BookingDto> => ({
  orderId: row.orderId,
  slotDate: row.slotDate,
  slotFrom: row.slotFrom,
  slotTo: row.slotTo,
  collector: row.collector,
  collectorName: row.collectorName,
  collectorPhone: row.collectorPhone,
  collectorId:
    row.collectorIdKind && row.collectorIdLast4
      ? { kind: row.collectorIdKind, last4: row.collectorIdLast4 }
      : null,
  vehicleClass: row.vehicleClass,
  vehicleNumber: row.vehicleNumber,
  changesLeft,
  cancelledAt: row.cancelledAt?.toISOString() ?? null,
  version: row.version,
  vehicle: vehicle ? vehicleCheckOut(vehicle) : null,
});

/** P3, P4: what the counter records of who collects. */
export const CollectorBody = z.object({
  name: z.string().trim().min(2).max(120),
  idKind: z.enum(ID_KINDS).optional(),
  idLast4: Last4.optional(),
});

export const PickupFailedBody = z.object({
  outcome: z.enum(PICKUP_FAILURES),
  note: z.string().trim().min(3).max(500),
});

// ---- Handovers (H1–H6) ----

/** The proof a supplier adds to its own delivery, besides photos and who took it (H3). */
export const HandoverFields = {
  /** The receiver's signature: an image the supplier uploaded. */
  signatureMediaId: Id('med').optional(),
  receiverRole: z.enum(RECEIVER_ROLES).optional(),
  /** The device's position at the handover. */
  where: z.object({ lat: z.number(), lng: z.number() }).optional(),
};

export const HandoverDto = z.object({
  id: z.string(),
  orderId: z.string(),
  /** A part of the order; null when the order went whole. */
  dispatchId: z.string().nullable(),
  kind: z.enum(HANDOVER_KINDS),
  method: z.enum(HANDOVER_METHODS),
  handedByType: z.enum(HANDED_BY_TYPES),
  handedBy: z.string().nullable(),
  receivedBy: z.string(),
  receiverRole: z.enum(RECEIVER_ROLES),
  collectorId: z.object({ kind: z.enum(ID_KINDS), last4: z.string() }).nullable(),
  place: z.enum(HANDOVER_PLACES),
  placeRef: z.string().nullable(),
  where: z.object({ lat: z.number(), lng: z.number() }).nullable(),
  photoIds: z.array(z.string()),
  signatureMediaId: z.string().nullable(),
  codeVerified: z.boolean(),
  at: z.iso.datetime(),
  dispute: z
    .object({ reason: z.string(), disputedAt: z.iso.datetime(), exceptionId: z.string() })
    .nullable(),
});

export const handoverOut = (
  h: Handover,
  dispute: HandoverDispute | undefined,
): z.infer<typeof HandoverDto> => ({
  id: h.id,
  orderId: h.orderId,
  dispatchId: h.dispatchId,
  kind: h.kind,
  method: h.method,
  handedByType: h.handedByType,
  handedBy: h.handedBy,
  receivedBy: h.receivedBy,
  receiverRole: h.receiverRole,
  collectorId:
    h.collectorIdKind && h.collectorIdLast4
      ? { kind: h.collectorIdKind, last4: h.collectorIdLast4 }
      : null,
  place: h.place,
  placeRef: h.placeRef,
  where: h.lat !== null && h.lng !== null ? { lat: h.lat, lng: h.lng } : null,
  photoIds: h.photoIds,
  signatureMediaId: h.signatureMediaId,
  codeVerified: h.codeVerified,
  at: h.at.toISOString(),
  dispute: dispute
    ? {
        reason: dispute.reason,
        disputedAt: dispute.disputedAt.toISOString(),
        exceptionId: dispute.exceptionId,
      }
    : null,
});

export const HandoversDto = z.object({ handovers: z.array(HandoverDto) });

export const DisputeBody = z.object({ reason: z.string().trim().min(10).max(1000) });
