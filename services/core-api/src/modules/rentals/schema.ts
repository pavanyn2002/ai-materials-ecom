// Equipment rental's tables (docs/design/equipment-rental.md §2; TX-06). Migration 0202. Money is
// bigint paise. The renter's site address and note are the only personal data (§2).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  BillingUnit,
  BookingStatus,
  Condition,
  DisputeOutcome,
  EquipmentStatus,
  HandoverMode,
  Quote,
  RecordKind,
} from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

export const rentalEquipment = pgTable(
  'rental_equipment',
  {
    id: text('id').primaryKey(),
    ownerOrgId: text('owner_org_id').notNull(),
    /** A code from the business's list (`rentals.equipment.kinds`). */
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    makeModel: text('make_model'),
    city: text('city'),
    locationNote: text('location_note'),
    /** Units the owner has: scaffolding sets, mixers. */
    units: integer('units').notNull(),
    rateHourPaise: paise('rate_hour_paise'),
    rateDayPaise: paise('rate_day_paise'),
    rateMonthPaise: paise('rate_month_paise'),
    /** A deposit for one unit, when the machine sets one; else the business's share of the rent. */
    depositPaise: paise('deposit_paise'),
    operatorAvailable: boolean('operator_available').notNull(),
    operatorRateDayPaise: paise('operator_rate_day_paise'),
    selfPickup: boolean('self_pickup').notNull(),
    delivers: boolean('delivers').notNull(),
    /** The vehicle class that carries it (handover.md V1): a fact, not checked here. */
    transportVehicle: text('transport_vehicle'),
    status: text('status').$type<EquipmentStatus>().notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('rental_equipment_owner_idx').on(t.ownerOrgId, t.status, t.createdAt),
    index('rental_equipment_browse_idx').on(t.status, t.kind, t.city),
    check(
      'rental_equipment_ck',
      sql`${t.status} in ('draft', 'listed', 'paused', 'retired') and ${t.units} between 1 and 10000 and char_length(${t.title}) between 1 and 120 and char_length(${t.kind}) between 1 and 40 and (${t.description} is null or char_length(${t.description}) <= 2000) and (${t.makeModel} is null or char_length(${t.makeModel}) <= 120) and (${t.city} is null or char_length(${t.city}) <= 80) and (${t.locationNote} is null or char_length(${t.locationNote}) <= 300) and (${t.rateHourPaise} is null or ${t.rateHourPaise} > 0) and (${t.rateDayPaise} is null or ${t.rateDayPaise} > 0) and (${t.rateMonthPaise} is null or ${t.rateMonthPaise} > 0) and (${t.depositPaise} is null or ${t.depositPaise} >= 0) and (${t.operatorRateDayPaise} is null or ${t.operatorRateDayPaise} > 0) and (${t.operatorAvailable} or ${t.operatorRateDayPaise} is null) and (${t.selfPickup} or ${t.delivers}) and (${t.transportVehicle} is null or ${t.transportVehicle} in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck')) and (${t.status} <> 'listed' or ${t.rateHourPaise} is not null or ${t.rateDayPaise} is not null or ${t.rateMonthPaise} is not null) and ${t.version} >= 1`,
    ),
  ],
);

/** A period the owner takes units out of hire (maintenance, its own use). */
export const rentalBlocks = pgTable(
  'rental_blocks',
  {
    id: text('id').primaryKey(),
    equipmentId: text('equipment_id')
      .notNull()
      .references(() => rentalEquipment.id),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    units: integer('units').notNull(),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('rental_blocks_equipment_idx').on(t.equipmentId, t.startsAt),
    check(
      'rental_blocks_ck',
      sql`${t.endsAt} > ${t.startsAt} and ${t.units} between 1 and 10000 and char_length(${t.reason}) between 1 and 200`,
    ),
  ],
);

export const rentalBookings = pgTable(
  'rental_bookings',
  {
    id: text('id').primaryKey(),
    equipmentId: text('equipment_id')
      .notNull()
      .references(() => rentalEquipment.id),
    ownerOrgId: text('owner_org_id').notNull(),
    renterUserId: text('renter_user_id').notNull(),
    quantity: integer('quantity').notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    billingUnit: text('billing_unit').$type<BillingUnit>().notNull(),
    withOperator: boolean('with_operator').notNull(),
    handoverMode: text('handover_mode').$type<HandoverMode>().notNull(),
    /** Where a delivery goes. Personal data. */
    siteAddress: text('site_address'),
    /** The renter's words to the owner. Personal data. */
    note: text('note'),
    /** The price as it was worked out at the request (I3). */
    quote: jsonb('quote').$type<StoredQuote>().notNull(),
    rentPaise: paise('rent_paise').notNull(),
    operatorPaise: paise('operator_paise').notNull(),
    depositPaise: paise('deposit_paise').notNull(),
    depositIntentId: text('deposit_intent_id'),
    depositHoldId: text('deposit_hold_id'),
    depositDueAt: ts('deposit_due_at'),
    depositPaidAt: ts('deposit_paid_at'),
    depositRefundedPaise: paise('deposit_refunded_paise').notNull(),
    depositRetainedPaise: paise('deposit_retained_paise').notNull(),
    status: text('status').$type<BookingStatus>().notNull(),
    declineReason: text('decline_reason'),
    cancelledBy: text('cancelled_by').$type<'renter' | 'owner'>(),
    cancelReason: text('cancel_reason'),
    requestedAt: ts('requested_at').notNull(),
    confirmedAt: ts('confirmed_at'),
    endedAt: ts('ended_at'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('rental_bookings_equipment_idx').on(t.equipmentId, t.status, t.startsAt),
    index('rental_bookings_owner_idx').on(t.ownerOrgId, t.status, t.requestedAt),
    index('rental_bookings_renter_idx').on(t.renterUserId, t.requestedAt),
    check(
      'rental_bookings_ck',
      sql`${t.status} in ('requested', 'awaiting_deposit', 'confirmed', 'on_hire', 'returned', 'disputed', 'settled', 'declined', 'cancelled', 'expired') and ${t.billingUnit} in ('hour', 'day', 'month') and ${t.handoverMode} in ('pickup', 'delivery') and ${t.quantity} between 1 and 10000 and ${t.endsAt} > ${t.startsAt} and ${t.rentPaise} >= 0 and ${t.operatorPaise} >= 0 and ${t.depositPaise} >= 0 and ${t.depositRefundedPaise} >= 0 and ${t.depositRetainedPaise} >= 0 and ${t.depositRefundedPaise} + ${t.depositRetainedPaise} <= ${t.depositPaise} and (${t.handoverMode} <> 'delivery' or ${t.siteAddress} is not null) and (${t.siteAddress} is null or char_length(${t.siteAddress}) between 1 and 300) and (${t.note} is null or char_length(${t.note}) <= 500) and (${t.cancelledBy} is null or ${t.cancelledBy} in ('renter', 'owner')) and (${t.status} <> 'settled' or ${t.depositRefundedPaise} + ${t.depositRetainedPaise} = ${t.depositPaise}) and ${t.version} >= 1`,
    ),
  ],
);

/** The quote as kept on a booking: paise as decimal strings, as jsonb has no bigint. */
export interface StoredQuote {
  unit: BillingUnit;
  unitCount: number;
  unitPricePaise: string;
  rentPaise: string;
  operatorDays: number;
  operatorPaise: string;
  depositPaise: string;
  totalPaise: string;
}

export const quoteToStore = (q: Quote): StoredQuote => ({
  unit: q.unit,
  unitCount: q.unitCount,
  unitPricePaise: q.unitPricePaise.toString(),
  rentPaise: q.rentPaise.toString(),
  operatorDays: q.operatorDays,
  operatorPaise: q.operatorPaise.toString(),
  depositPaise: q.depositPaise.toString(),
  totalPaise: q.totalPaise.toString(),
});

/** A handover or a return: one of each per booking. */
export const rentalRecords = pgTable(
  'rental_records',
  {
    id: text('id').primaryKey(),
    bookingId: text('booking_id')
      .notNull()
      .references(() => rentalBookings.id),
    kind: text('kind').$type<RecordKind>().notNull(),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: ts('recorded_at').notNull(),
    condition: text('condition').$type<Condition>().notNull(),
    /** Hours the machine ran, from its meter; a return's. */
    hoursRun: integer('hours_run'),
    vehicleClass: text('vehicle_class'),
    /** The last four characters of the vehicle's number, no more. */
    vehicleLast4: text('vehicle_last4'),
    note: text('note'),
    photoMediaIds: jsonb('photo_media_ids').$type<string[]>().notNull(),
    /** A return's damage claim: its amount and the owner's words. */
    claimPaise: paise('claim_paise'),
    claimNote: text('claim_note'),
  },
  (t) => [
    uniqueIndex('rental_records_booking_kind_uq').on(t.bookingId, t.kind),
    check(
      'rental_records_ck',
      sql`${t.kind} in ('handover', 'return') and ${t.condition} in ('good', 'fair', 'damaged') and (${t.hoursRun} is null or ${t.hoursRun} between 0 and 100000) and (${t.vehicleLast4} is null or char_length(${t.vehicleLast4}) between 1 and 4) and (${t.note} is null or char_length(${t.note}) <= 1000) and jsonb_typeof(${t.photoMediaIds}) = 'array' and jsonb_array_length(${t.photoMediaIds}) <= 10 and (${t.claimPaise} is null or (${t.kind} = 'return' and ${t.claimPaise} > 0)) and (${t.claimNote} is null or char_length(${t.claimNote}) <= 1000)`,
    ),
  ],
);

/** A photo proves one record only (I7). */
export const rentalProofMedia = pgTable(
  'rental_proof_media',
  {
    mediaId: text('media_id').primaryKey(),
    recordId: text('record_id')
      .notNull()
      .references(() => rentalRecords.id),
  },
  (t) => [index('rental_proof_media_record_idx').on(t.recordId)],
);

/** A renter's dispute of a damage claim, and Ops' decision. */
export const rentalDisputes = pgTable(
  'rental_disputes',
  {
    id: text('id').primaryKey(),
    bookingId: text('booking_id')
      .notNull()
      .references(() => rentalBookings.id),
    ownerOrgId: text('owner_org_id').notNull(),
    reason: text('reason').notNull(),
    raisedBy: text('raised_by').notNull(),
    raisedAt: ts('raised_at').notNull(),
    outcome: text('outcome').$type<DisputeOutcome>(),
    retainedPaise: paise('retained_paise'),
    decisionNote: text('decision_note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
  },
  (t) => [
    uniqueIndex('rental_disputes_booking_uq').on(t.bookingId),
    index('rental_disputes_open_idx').on(t.decidedAt, t.raisedAt),
    check(
      'rental_disputes_ck',
      sql`char_length(${t.reason}) between 3 and 500 and (${t.outcome} is null or ${t.outcome} in ('renter', 'owner', 'split')) and (${t.outcome} is null) = (${t.decidedAt} is null) and (${t.outcome} is null) = (${t.retainedPaise} is null) and (${t.outcome} is null) = (${t.decidedBy} is null) and (${t.decisionNote} is null or char_length(${t.decisionNote}) <= 500)`,
    ),
  ],
);

export type Equipment = typeof rentalEquipment.$inferSelect;
export type Block = typeof rentalBlocks.$inferSelect;
export type Booking = typeof rentalBookings.$inferSelect;
export type RentalRecord = typeof rentalRecords.$inferSelect;
export type RentalDispute = typeof rentalDisputes.$inferSelect;
