// Equipment rental's wire shapes (docs/design/equipment-rental.md §4): money as paise strings,
// times as ISO strings. Input is validated here, at the boundary, and turned into the services'
// own types.
import { requirePrincipal } from '@platform/authz';
import { Paise, PositivePaise, type FastifyRequest } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { DepositView } from './deposits';
import type { Actor } from './context';
import type { BlockInput, EquipmentInput } from './equipment';
import type { BookingRequest } from './bookings';
import type { Decision, RecordInput, ReturnInput } from './lifecycle';
import {
  ADDRESS_MAX,
  BILLING_UNITS,
  BOOKING_STATUSES,
  CONDITIONS,
  DISPUTE_OUTCOMES,
  EQUIPMENT_STATUSES,
  HANDOVER_MODES,
  HOURS_RUN_MAX,
  KIND_MAX,
  NOTE_MAX,
  PHOTOS_MAX,
  RATE_MAX,
  TITLE_MAX,
  UNITS_MAX,
  VEHICLE_CLASSES,
  WORDS_MAX,
  type Quote,
} from './rules';
import type { Block, Booking, Equipment, RentalDispute, RentalRecord } from './schema';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
export const When = z.iso.datetime();
const Words = (max: number) => z.string().trim().min(1).max(max);
const Reason = z.string().trim().min(3).max(NOTE_MAX);
const iso = (d: Date | null) => d?.toISOString() ?? null;
const paise = (v: bigint | null) => (v === null ? null : v.toString());
const toPaise = (v: string | null | undefined) => (v == null ? null : BigInt(v));
/** A rate or deposit an owner sets: whole paise, within what a booking's sums can hold. */
const Rate = PositivePaise.refine((v) => BigInt(v) <= RATE_MAX, 'too large');
const DepositRate = Paise.refine((v) => BigInt(v) <= RATE_MAX, 'too large');

// ---- Machines ----

const EquipmentFields = z.object({
  kind: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .max(KIND_MAX),
  title: Words(TITLE_MAX),
  description: z.string().max(WORDS_MAX).nullish(),
  makeModel: z.string().max(TITLE_MAX).nullish(),
  city: z.string().max(80).nullish(),
  locationNote: z.string().max(ADDRESS_MAX).nullish(),
  units: z.number().int().min(1).max(UNITS_MAX),
  rateHourPaise: Rate.nullish(),
  rateDayPaise: Rate.nullish(),
  rateMonthPaise: Rate.nullish(),
  depositPaise: DepositRate.nullish(),
  operatorAvailable: z.boolean(),
  operatorRateDayPaise: Rate.nullish(),
  selfPickup: z.boolean(),
  delivers: z.boolean(),
  transportVehicle: z.enum(VEHICLE_CLASSES).nullish(),
});
const handedOver = (b: { selfPickup: boolean; delivers: boolean }) => b.selfPickup || b.delivers;
const HANDED_OVER = { message: 'Offer pickup, delivery or both.', path: ['selfPickup'] };
export const EquipmentBody = EquipmentFields.refine(handedOver, HANDED_OVER);
export const EquipmentEditBody = EquipmentFields.extend({
  version: z.number().int().min(1),
}).refine(handedOver, HANDED_OVER);
export const StatusBody = z.object({ status: z.enum(['listed', 'paused', 'retired']) });

export const equipmentInput = (b: z.infer<typeof EquipmentBody>): EquipmentInput => ({
  kind: b.kind,
  title: b.title,
  description: b.description ?? null,
  makeModel: b.makeModel ?? null,
  city: b.city ?? null,
  locationNote: b.locationNote ?? null,
  units: b.units,
  rateHourPaise: toPaise(b.rateHourPaise),
  rateDayPaise: toPaise(b.rateDayPaise),
  rateMonthPaise: toPaise(b.rateMonthPaise),
  depositPaise: toPaise(b.depositPaise),
  operatorAvailable: b.operatorAvailable,
  operatorRateDayPaise: toPaise(b.operatorRateDayPaise),
  selfPickup: b.selfPickup,
  delivers: b.delivers,
  transportVehicle: b.transportVehicle ?? null,
});

export const EquipmentDto = z.object({
  id: z.string(),
  ownerOrgId: z.string(),
  kind: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  makeModel: z.string().nullable(),
  city: z.string().nullable(),
  locationNote: z.string().nullable(),
  units: z.number().int(),
  rateHourPaise: Paise.nullable(),
  rateDayPaise: Paise.nullable(),
  rateMonthPaise: Paise.nullable(),
  depositPaise: Paise.nullable(),
  operatorAvailable: z.boolean(),
  operatorRateDayPaise: Paise.nullable(),
  selfPickup: z.boolean(),
  delivers: z.boolean(),
  transportVehicle: z.string().nullable(),
  status: z.enum(EQUIPMENT_STATUSES),
  version: z.number().int(),
  createdAt: When,
  updatedAt: When,
});

export const equipmentOut = (e: Equipment): z.infer<typeof EquipmentDto> => ({
  id: e.id,
  ownerOrgId: e.ownerOrgId,
  kind: e.kind,
  title: e.title,
  description: e.description,
  makeModel: e.makeModel,
  city: e.city,
  locationNote: e.locationNote,
  units: e.units,
  rateHourPaise: paise(e.rateHourPaise),
  rateDayPaise: paise(e.rateDayPaise),
  rateMonthPaise: paise(e.rateMonthPaise),
  depositPaise: paise(e.depositPaise),
  operatorAvailable: e.operatorAvailable,
  operatorRateDayPaise: paise(e.operatorRateDayPaise),
  selfPickup: e.selfPickup,
  delivers: e.delivers,
  transportVehicle: e.transportVehicle,
  status: e.status,
  version: e.version,
  createdAt: e.createdAt.toISOString(),
  updatedAt: e.updatedAt.toISOString(),
});

export const BlockBody = z.object({
  startsAt: When,
  endsAt: When,
  units: z.number().int().min(1).max(UNITS_MAX),
  reason: Words(200),
});
export const blockInput = (b: z.infer<typeof BlockBody>): BlockInput => ({
  startsAt: new Date(b.startsAt),
  endsAt: new Date(b.endsAt),
  units: b.units,
  reason: b.reason,
});
export const BlockDto = z.object({
  id: z.string(),
  startsAt: When,
  endsAt: When,
  units: z.number().int(),
  reason: z.string(),
});
export const blockOut = (b: Block) => ({
  id: b.id,
  startsAt: b.startsAt.toISOString(),
  endsAt: b.endsAt.toISOString(),
  units: b.units,
  reason: b.reason,
});

export const AvailabilityQuery = z.object({ from: When, to: When });
export const AvailabilityDto = z.object({
  segments: z.array(z.object({ from: When, to: When, free: z.number().int() })),
});

// ---- Quotes and bookings ----

export const QuoteBody = z.object({
  unit: z.enum(BILLING_UNITS),
  startsAt: When,
  endsAt: When,
  quantity: z.number().int().min(1).max(UNITS_MAX),
  withOperator: z.boolean(),
  handoverMode: z.enum(HANDOVER_MODES),
  siteAddress: z.string().max(ADDRESS_MAX).nullish(),
  note: z.string().max(NOTE_MAX).nullish(),
});
export const bookingRequest = (b: z.infer<typeof QuoteBody>): BookingRequest => ({
  unit: b.unit,
  startsAt: new Date(b.startsAt),
  endsAt: new Date(b.endsAt),
  quantity: b.quantity,
  withOperator: b.withOperator,
  handoverMode: b.handoverMode,
  siteAddress: b.siteAddress ?? null,
  note: b.note ?? null,
});

export const QuoteDto = z.object({
  unit: z.enum(BILLING_UNITS),
  unitCount: z.number().int(),
  unitPricePaise: Paise,
  rentPaise: Paise,
  operatorDays: z.number().int(),
  operatorPaise: Paise,
  depositPaise: Paise,
  totalPaise: Paise,
});
export const quoteOut = (q: Quote): z.infer<typeof QuoteDto> => ({
  unit: q.unit,
  unitCount: q.unitCount,
  unitPricePaise: q.unitPricePaise.toString(),
  rentPaise: q.rentPaise.toString(),
  operatorDays: q.operatorDays,
  operatorPaise: q.operatorPaise.toString(),
  depositPaise: q.depositPaise.toString(),
  totalPaise: q.totalPaise.toString(),
});

const DepositDto = z.object({
  amountPaise: Paise,
  dueAt: When.nullable(),
  paidAt: When.nullable(),
  refundedPaise: Paise,
  retainedPaise: Paise,
  /** False when Payments could not be asked just now: what is shown may be a little old. */
  checked: z.boolean(),
  /** How to pay, for the renter while the deposit is due. */
  checkout: z.record(z.string(), z.unknown()).nullable(),
});

export const BookingDto = z.object({
  id: z.string(),
  equipmentId: z.string(),
  ownerOrgId: z.string(),
  status: z.enum(BOOKING_STATUSES),
  quantity: z.number().int(),
  startsAt: When,
  endsAt: When,
  billingUnit: z.enum(BILLING_UNITS),
  withOperator: z.boolean(),
  handoverMode: z.enum(HANDOVER_MODES),
  siteAddress: z.string().nullable(),
  note: z.string().nullable(),
  quote: QuoteDto,
  deposit: DepositDto,
  declineReason: z.string().nullable(),
  cancelledBy: z.enum(['renter', 'owner']).nullable(),
  cancelReason: z.string().nullable(),
  requestedAt: When,
  confirmedAt: When.nullable(),
  endedAt: When.nullable(),
  version: z.number().int(),
});

const unchecked: DepositView = { checked: true, checkout: null };

export const bookingOut = (
  b: Booking,
  view: DepositView = unchecked,
): z.infer<typeof BookingDto> => ({
  id: b.id,
  equipmentId: b.equipmentId,
  ownerOrgId: b.ownerOrgId,
  status: b.status,
  quantity: b.quantity,
  startsAt: b.startsAt.toISOString(),
  endsAt: b.endsAt.toISOString(),
  billingUnit: b.billingUnit,
  withOperator: b.withOperator,
  handoverMode: b.handoverMode,
  siteAddress: b.siteAddress,
  note: b.note,
  quote: b.quote,
  deposit: {
    amountPaise: b.depositPaise.toString(),
    dueAt: iso(b.depositDueAt),
    paidAt: iso(b.depositPaidAt),
    refundedPaise: b.depositRefundedPaise.toString(),
    retainedPaise: b.depositRetainedPaise.toString(),
    checked: view.checked,
    checkout: view.checkout,
  },
  declineReason: b.declineReason,
  cancelledBy: b.cancelledBy,
  cancelReason: b.cancelReason,
  requestedAt: b.requestedAt.toISOString(),
  confirmedAt: iso(b.confirmedAt),
  endedAt: iso(b.endedAt),
  version: b.version,
});

export const BookingsDto = z.object({ bookings: z.array(BookingDto) });
export const BookingsQuery = z.object({ status: z.enum(BOOKING_STATUSES).optional() });

// ---- Records, disputes ----

const Photos = z.array(Id('med')).max(PHOTOS_MAX);
const RecordFields = {
  condition: z.enum(CONDITIONS),
  hoursRun: z.number().int().min(0).max(HOURS_RUN_MAX).nullish(),
  vehicleClass: z.enum(VEHICLE_CLASSES).nullish(),
  vehicleLast4: z.string().trim().min(1).max(4).nullish(),
  note: z.string().max(1000).nullish(),
  photoMediaIds: Photos,
};
export const HandoverBody = z.object(RecordFields);
export const ReturnBody = z.object({
  ...RecordFields,
  claimPaise: PositivePaise.nullish(),
  claimNote: z.string().max(1000).nullish(),
});

export const recordInput = (b: z.infer<typeof HandoverBody>): RecordInput => ({
  condition: b.condition,
  hoursRun: b.hoursRun ?? null,
  vehicleClass: b.vehicleClass ?? null,
  vehicleLast4: b.vehicleLast4 ?? null,
  note: b.note ?? null,
  photoMediaIds: b.photoMediaIds,
});
export const returnInput = (b: z.infer<typeof ReturnBody>): ReturnInput => ({
  ...recordInput(b),
  claimPaise: toPaise(b.claimPaise),
  claimNote: b.claimNote ?? null,
});

export const RecordDto = z.object({
  id: z.string(),
  kind: z.enum(['handover', 'return']),
  recordedBy: z.string(),
  recordedAt: When,
  condition: z.enum(CONDITIONS),
  hoursRun: z.number().int().nullable(),
  vehicleClass: z.string().nullable(),
  vehicleLast4: z.string().nullable(),
  note: z.string().nullable(),
  photoMediaIds: z.array(z.string()),
  claimPaise: Paise.nullable(),
  claimNote: z.string().nullable(),
});
export const recordOut = (r: RentalRecord): z.infer<typeof RecordDto> => ({
  id: r.id,
  kind: r.kind,
  recordedBy: r.recordedBy,
  recordedAt: r.recordedAt.toISOString(),
  condition: r.condition,
  hoursRun: r.hoursRun,
  vehicleClass: r.vehicleClass,
  vehicleLast4: r.vehicleLast4,
  note: r.note,
  photoMediaIds: r.photoMediaIds,
  claimPaise: paise(r.claimPaise),
  claimNote: r.claimNote,
});

export const DisputeDto = z.object({
  id: z.string(),
  bookingId: z.string(),
  reason: z.string(),
  raisedAt: When,
  outcome: z.enum(DISPUTE_OUTCOMES).nullable(),
  retainedPaise: Paise.nullable(),
  decisionNote: z.string().nullable(),
  decidedAt: When.nullable(),
});
export const disputeOut = (d: RentalDispute): z.infer<typeof DisputeDto> => ({
  id: d.id,
  bookingId: d.bookingId,
  reason: d.reason,
  raisedAt: d.raisedAt.toISOString(),
  outcome: d.outcome,
  retainedPaise: paise(d.retainedPaise),
  decisionNote: d.decisionNote,
  decidedAt: iso(d.decidedAt),
});

export const DetailDto = z.object({
  booking: BookingDto,
  records: z.array(RecordDto),
  dispute: DisputeDto.nullable(),
});

export const ReasonBody = z.object({ reason: Reason });
export const DisputeBody = z.object({ reason: Reason });
export const DecideBody = z.object({
  outcome: z.enum(DISPUTE_OUTCOMES),
  /** For a split: the amount kept for the owner. */
  splitPaise: Paise.nullish(),
  note: z.string().max(NOTE_MAX).nullish(),
});
export const decision = (b: z.infer<typeof DecideBody>): Decision => ({
  outcome: b.outcome,
  splitPaise: toPaise(b.splitPaise),
  note: b.note ?? null,
});

// ---- Who is calling ----

export const actorOf = (request: FastifyRequest): Actor => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return {
    type: principal.kind === 'staff' ? 'staff' : 'user',
    id: principal.userId,
    requestId: request.id,
  };
};

/** The organisations a signed-in person belongs to: a machine of theirs cannot be hired by them. */
export const orgIdsOf = (request: FastifyRequest): string[] => {
  const principal = requirePrincipal(request);
  return principal.kind === 'user' ? principal.memberships.map((m) => m.orgId) : [];
};

export const userIdOf = (request: FastifyRequest): string => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Customers only.');
  return principal.userId;
};
