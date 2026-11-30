// Store pickup bookings and proof of handover (docs/design/handover.md; plan TD-19): the slot
// a buyer books and the person it names to collect (an identity document's last four characters,
// never the whole number), each handover of goods (delivery or pickup, of an order or a part) with
// who handed over, who took them, when, where, photos, a signature or a code, each photo or
// signature proving one handover only, and a buyer's dispute of one. A handover is kept as written:
// a trigger refuses any delete, and any update but erasure's (who took the goods and the
// document's last four as "[erased]", the device's position and the signature cleared). Migration
// 0185.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { VehicleClass } from '../logistics';
import type {
  CollectorKind,
  HandedByType,
  HandoverKind,
  HandoverMethod,
  HandoverPlace,
  IdKind,
  ReceiverRole,
} from './handover-rules';
import { materialsOrders } from './schema';
import { commerceOrderDispatches } from './schema-receiving';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** P1, P2: a pickup order's slot and who may collect it. One per order. */
export const commercePickupBookings = pgTable(
  'commerce_pickup_bookings',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    customerId: text('customer_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The day (IST) and window the buyer comes. */
    slotDate: date('slot_date', { mode: 'string' }).notNull(),
    slotFrom: text('slot_from').notNull(),
    slotTo: text('slot_to').notNull(),
    collector: text('collector').$type<CollectorKind>().notNull(),
    /** Personal data (erased with the customer): who collects, when not the buyer. */
    collectorName: text('collector_name'),
    collectorPhone: text('collector_phone'),
    collectorIdKind: text('collector_id_kind').$type<IdKind>(),
    /** The identity document's last four characters only. */
    collectorIdLast4: text('collector_id_last4'),
    vehicleClass: text('vehicle_class').$type<VehicleClass>(),
    vehicleNumber: text('vehicle_number'),
    /** Changes after the first booking (P6). */
    changes: integer('changes').notNull(),
    cancelledAt: ts('cancelled_at'),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_pickup_bookings_seller_idx').on(t.sellerOrgId, t.slotDate),
    // Erasure finds a person's bookings.
    index('commerce_pickup_bookings_customer_idx').on(t.customerId),
    check(
      'commerce_pickup_bookings_ck',
      sql`${t.collector} in ('self', 'other') and ${t.slotFrom} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.slotTo} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.slotFrom} < ${t.slotTo} and (${t.collector} = 'other') = (${t.collectorName} is not null) and (${t.collectorName} is null or char_length(${t.collectorName}) between 1 and 120) and (${t.collectorPhone} is null or char_length(${t.collectorPhone}) between 1 and 20) and (${t.collectorIdKind} is null) = (${t.collectorIdLast4} is null) and (${t.collectorIdKind} is null or ${t.collectorIdKind} in ('aadhaar', 'driving_licence', 'voter_id', 'pan', 'passport', 'employee_id', 'other')) and (${t.collectorIdLast4} is null or char_length(${t.collectorIdLast4}) between 1 and 8) and (${t.vehicleClass} is null or ${t.vehicleClass} in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck')) and (${t.vehicleNumber} is null or char_length(${t.vehicleNumber}) between 4 and 15) and ${t.changes} >= 0 and ${t.version} >= 1`,
    ),
  ],
);
export type PickupBooking = typeof commercePickupBookings.$inferSelect;

/** H1: one handover of goods, kept as written. */
export const commerceHandovers = pgTable(
  'commerce_handovers',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    /** A part of the seller's own delivery (goods-receiving.md R2); null for the whole order. */
    dispatchId: text('dispatch_id').references(() => commerceOrderDispatches.id),
    sellerOrgId: text('seller_org_id').notNull(),
    customerId: text('customer_id').notNull(),
    kind: text('kind').$type<HandoverKind>().notNull(),
    /** The strongest proof it has: a code, a signature, else photos. */
    method: text('method').$type<HandoverMethod>().notNull(),
    handedByType: text('handed_by_type').$type<HandedByType>().notNull(),
    /** The user who handed over (the seller's or staff member); null for a carrier. */
    handedBy: text('handed_by'),
    /** Personal data (erased with the customer): the receiver's or collector's name. */
    receivedBy: text('received_by').notNull(),
    receiverRole: text('receiver_role').$type<ReceiverRole>().notNull(),
    collectorIdKind: text('collector_id_kind').$type<IdKind>(),
    collectorIdLast4: text('collector_id_last4'),
    place: text('place').$type<HandoverPlace>().notNull(),
    /** The site's address id, or the counter's location id. */
    placeRef: text('place_ref'),
    /** The device's position (cleared on erasure). */
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    photoIds: text('photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The receiver's signature (cleared on erasure; the method stays `signature`). */
    signatureMediaId: text('signature_media_id'),
    codeVerified: boolean('code_verified').notNull(),
    at: ts('at').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    // One handover per order sent whole, and one per part.
    uniqueIndex('commerce_handovers_whole_uq')
      .on(t.orderId)
      .where(sql`${t.dispatchId} is null`),
    uniqueIndex('commerce_handovers_part_uq')
      .on(t.dispatchId)
      .where(sql`${t.dispatchId} is not null`),
    // An order's handovers (whole and parts) in time order.
    index('commerce_handovers_order_idx').on(t.orderId, t.at),
    index('commerce_handovers_seller_idx').on(t.sellerOrgId, t.at),
    // Erasure finds a person's handovers.
    index('commerce_handovers_customer_idx').on(t.customerId),
    check(
      'commerce_handovers_ck',
      sql`${t.kind} in ('delivery', 'pickup') and ${t.method} in ('code', 'signature', 'photo') and ${t.handedByType} in ('seller', 'carrier', 'staff') and (${t.handedByType} = 'carrier') = (${t.handedBy} is null) and char_length(${t.receivedBy}) between 1 and 120 and ${t.receiverRole} in ('buyer', 'collector', 'site_staff', 'other') and (${t.collectorIdKind} is null) = (${t.collectorIdLast4} is null) and (${t.collectorIdLast4} is null or char_length(${t.collectorIdLast4}) between 1 and 8) and ${t.place} in ('site', 'counter') and (${t.lat} is null) = (${t.lng} is null) and (${t.lat} is null or (${t.lat} between -90 and 90 and ${t.lng} between -180 and 180)) and (${t.method} <> 'signature' or ${t.signatureMediaId} is not null or ${t.receivedBy} = '[erased]') and (${t.method} <> 'code' or ${t.codeVerified}) and (${t.method} <> 'photo' or cardinality(${t.photoIds}) > 0) and (${t.kind} = 'pickup') = (${t.place} = 'counter')`,
    ),
  ],
);
export type Handover = typeof commerceHandovers.$inferSelect;

/** H2: a photo or signature proves one handover only (any order, any part). */
export const commerceHandoverMedia = pgTable(
  'commerce_handover_media',
  {
    mediaId: text('media_id').primaryKey(),
    handoverId: text('handover_id')
      .notNull()
      .references(() => commerceHandovers.id),
  },
  (t) => [index('commerce_handover_media_handover_idx').on(t.handoverId)],
);

/** H6: the buyer's dispute of a handover; one per handover, with Ops' exception. */
export const commerceHandoverDisputes = pgTable(
  'commerce_handover_disputes',
  {
    handoverId: text('handover_id')
      .primaryKey()
      .references(() => commerceHandovers.id),
    orderId: text('order_id').notNull(),
    customerId: text('customer_id').notNull(),
    /** The buyer's words (erased with them). */
    reason: text('reason').notNull(),
    exceptionId: text('exception_id').notNull(),
    disputedBy: text('disputed_by').notNull(),
    disputedAt: ts('disputed_at').notNull(),
  },
  (t) => [
    index('commerce_handover_disputes_order_idx').on(t.orderId),
    index('commerce_handover_disputes_customer_idx').on(t.customerId),
    check('commerce_handover_disputes_ck', sql`char_length(${t.reason}) between 1 and 1000`),
  ],
);
export type HandoverDispute = typeof commerceHandoverDisputes.$inferSelect;
