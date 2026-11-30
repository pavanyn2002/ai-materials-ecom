// Logistics tables (docs/design/logistics.md §2): shipments, the carrier's tracking events, Ops'
// holiday list and parcel defaults per category. A shipment's pickup and delivery contacts and its
// receiver's name are personal data: never logged, masked in audit, sent only to the carrier.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { VehicleClass } from './pickup-rules';
import type { DeliveryAddress, ShipAddress } from './provider';
import type { CarrierStatus, EventOutcome, Parcel, ReferenceKind, ShipmentStatus } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

export const logisticsShipments = pgTable(
  'logistics_shipments',
  {
    id: text('id').primaryKey(),
    referenceKind: text('reference_kind').$type<ReferenceKind>().notNull(),
    referenceId: text('reference_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    provider: text('provider').notNull(),
    /**
     * The provider instance that started it (adaptability.md §8, R3-32): its in-flight calls and
     * webhooks stay with that instance after a switch; null for the environment's default.
     */
    providerInstance: text('provider_instance'),
    /** The carrier's booking and its tracking number, from `booked` on. */
    providerRef: text('provider_ref'),
    awb: text('awb'),
    status: text('status').$type<ShipmentStatus>().notNull(),
    pickupPincode: text('pickup_pincode').notNull(),
    deliveryPincode: text('delivery_pincode').notNull(),
    /** Personal data (the contacts). */
    pickupAddress: jsonb('pickup_address').$type<ShipAddress>().notNull(),
    deliveryAddress: jsonb('delivery_address').$type<DeliveryAddress>().notNull(),
    items: jsonb('items').$type<{ variantId: string; quantity: number }[]>().notNull(),
    parcels: jsonb('parcels').$type<Parcel[]>().notNull(),
    weightGrams: integer('weight_grams').notNull(),
    chargeableWeightGrams: integer('chargeable_weight_grams').notNull(),
    /** The consignment value: the goods' taxable value plus GST (L3). */
    declaredValuePaise: paise('declared_value_paise').notNull(),
    carrierRatePaise: paise('carrier_rate_paise').notNull(),
    marginBps: integer('margin_bps').notNull(),
    freightPaise: paise('freight_paise').notNull(),
    freightGstRateBps: integer('freight_gst_rate_bps').notNull(),
    freightGstPaise: paise('freight_gst_paise').notNull(),
    freightTotalPaise: paise('freight_total_paise').notNull(),
    leadDays: integer('lead_days').notNull(),
    transitDays: integer('transit_days').notNull(),
    readyDate: date('ready_date').notNull(),
    pickupDate: date('pickup_date').notNull(),
    promisedDate: date('promised_date').notNull(),
    ewayBillNumber: text('eway_bill_number'),
    ewayBillValidUntil: ts('eway_bill_valid_until'),
    /** The invoice the e-way bill quotes. */
    invoiceNumber: text('invoice_number'),
    bookedAt: ts('booked_at'),
    pickedUpAt: ts('picked_up_at'),
    deliveredAt: ts('delivered_at'),
    returnedAt: ts('returned_at'),
    cancelledAt: ts('cancelled_at'),
    cancelReason: text('cancel_reason'),
    /** The carrier's note on the last failed attempt. */
    failureNote: text('failure_note'),
    /** The carrier's time of the last applied event (L5). */
    lastEventAt: ts('last_event_at'),
    polledAt: ts('polled_at'),
    podMethod: text('pod_method').$type<'photo' | 'otp'>(),
    podPhotoIds: text('pod_photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Who took delivery, as the carrier reports it: personal data. */
    podReceivedBy: text('pod_received_by'),
    podOtpVerified: boolean('pod_otp_verified'),
    /** pickup-otp.md P7: the vehicle the carrier sends, fixed at quote; null before R2-55. */
    vehicleClass: text('vehicle_class').$type<VehicleClass>(),
    /** P1: collected only against the driver's code; set at booking. */
    pickupCodeRequired: boolean('pickup_code_required').notNull().default(false),
    /** P2: HMAC of the code bound to the shipment and issue; never returned. */
    pickupCodeDigest: text('pickup_code_digest'),
    /** P4: codes issued so far. */
    pickupCodeIssue: integer('pickup_code_issue').notNull().default(0),
    pickupCodeExpiresAt: ts('pickup_code_expires_at'),
    pickupCodeAttempts: integer('pickup_code_attempts').notNull().default(0),
    pickupCodeLockedAt: ts('pickup_code_locked_at'),
    pickupConfirmedAt: ts('pickup_confirmed_at'),
    /** Who entered the code: a seller's member or staff. */
    pickupConfirmedBy: text('pickup_confirmed_by'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // A city-scoped queue's PIN prefix condition (cities.md C7, L3).
    index('logistics_shipments_pincode_idx').on(t.deliveryPincode.op('text_pattern_ops')),
    uniqueIndex('logistics_shipments_reference_uq')
      .on(t.referenceKind, t.referenceId)
      .where(sql`${t.status} <> 'cancelled'`),
    uniqueIndex('logistics_shipments_provider_ref_uq').on(t.provider, t.providerRef),
    index('logistics_shipments_poll_idx').on(t.status, t.polledAt),
    index('logistics_shipments_seller_idx').on(t.sellerOrgId, t.status),
    check(
      'logistics_shipments_money_ck',
      sql`${t.carrierRatePaise} >= 0 and ${t.freightPaise} >= ${t.carrierRatePaise} and ${t.freightGstPaise} >= 0 and ${t.freightTotalPaise} = ${t.freightPaise} + ${t.freightGstPaise} and ${t.declaredValuePaise} >= 0`,
    ),
    check(
      'logistics_shipments_vehicle_ck',
      sql`${t.vehicleClass} is null or ${t.vehicleClass} in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck')`,
    ),
    // pickup-otp.md P1: a shipment that needs its code leaves `booked` only with it.
    check(
      'logistics_shipments_pickup_ck',
      sql`not ${t.pickupCodeRequired} or ${t.status} in ('quoted', 'booked', 'cancelled') or ${t.pickupConfirmedAt} is not null`,
    ),
    // P2–P4: a required code has its digest, expiry and issue; five wrong entries lock it.
    check(
      'logistics_shipments_pickup_code_ck',
      sql`(not ${t.pickupCodeRequired} or (${t.pickupCodeDigest} is not null and ${t.pickupCodeExpiresAt} is not null and ${t.pickupCodeIssue} between 1 and 5)) and ${t.pickupCodeAttempts} between 0 and 5 and (${t.pickupCodeLockedAt} is not null) = (${t.pickupCodeAttempts} = 5)`,
    ),
  ],
);

/**
 * pickup-otp.md P7: the weight bands, one row (`default`); absent means the defaults.
 * Read by nothing since R2-74 folded it into the settings register (configuration.md §2; migration 0099
 * copied its values). Writable this release for the previous one (ADR-0019), whose saves 0101's
 * trigger copies onto the register; read-only from the next release, then dropped.
 */
export const logisticsVehicleBands = pgTable(
  'logistics_vehicle_bands',
  {
    id: text('id').primaryKey(),
    twoWheelerMaxGrams: integer('two_wheeler_max_grams').notNull(),
    threeWheelerMaxGrams: integer('three_wheeler_max_grams').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check('logistics_vehicle_bands_id_ck', sql`${t.id} = 'default'`),
    check(
      'logistics_vehicle_bands_ck',
      sql`${t.twoWheelerMaxGrams} >= 1 and ${t.threeWheelerMaxGrams} > ${t.twoWheelerMaxGrams} and ${t.threeWheelerMaxGrams} <= 2000000`,
    ),
  ],
);

/** The carrier's updates for a shipment: its timeline, each stored once (L5). */
export const logisticsTrackingEvents = pgTable(
  'logistics_tracking_events',
  {
    id: text('id').primaryKey(),
    shipmentId: text('shipment_id')
      .notNull()
      .references(() => logisticsShipments.id),
    provider: text('provider').notNull(),
    /** The carrier's own id for the update. */
    eventId: text('event_id').notNull(),
    status: text('status').$type<CarrierStatus>().notNull(),
    at: ts('at').notNull(),
    location: text('location'),
    note: text('note'),
    via: text('via').$type<'webhook' | 'poll'>().notNull(),
    outcome: text('outcome').$type<EventOutcome>().notNull(),
    receivedAt: ts('received_at').notNull(),
    /** When the retry last tried a pending update: the least recently tried go first (§7). */
    triedAt: ts('tried_at'),
  },
  (t) => [
    uniqueIndex('logistics_tracking_events_uq').on(t.provider, t.eventId),
    index('logistics_tracking_events_shipment_idx').on(t.shipmentId, t.at),
    index('logistics_tracking_events_pending_idx')
      .on(t.receivedAt)
      .where(sql`${t.outcome} = 'pending'`),
  ],
);

/** Q3: days that are not working days, besides Sundays. */
export const logisticsHolidays = pgTable('logistics_holidays', {
  date: date('date').primaryKey(),
  name: text('name').notNull(),
  updatedBy: text('updated_by').notNull(),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/** Q8: a category's packed weight and size for variants that have none of their own. */
export const logisticsParcelDefaults = pgTable(
  'logistics_parcel_defaults',
  {
    categoryId: text('category_id').primaryKey(),
    weightGrams: integer('weight_grams').notNull(),
    lengthMm: integer('length_mm').notNull(),
    widthMm: integer('width_mm').notNull(),
    heightMm: integer('height_mm').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check(
      'logistics_parcel_defaults_ck',
      sql`${t.weightGrams} > 0 and ${t.lengthMm} > 0 and ${t.widthMm} > 0 and ${t.heightMm} > 0`,
    ),
  ],
);

export type Shipment = typeof logisticsShipments.$inferSelect;
export type TrackingEventRow = typeof logisticsTrackingEvents.$inferSelect;
export type Holiday = typeof logisticsHolidays.$inferSelect;
export type ParcelDefault = typeof logisticsParcelDefaults.$inferSelect;
