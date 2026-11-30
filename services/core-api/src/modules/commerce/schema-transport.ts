// Buyer-chosen transport (docs/design/buyer-transport.md §3; TD-30): a seller's transport card
// (the ways it offers and its rates per PIN code zone), the way a buyer chose for each seller order
// as shown at checkout, and the changes a buyer asked for and the seller decided. No personal data:
// the buyer gives no words with an ask; the site stays with the checkout. Migration 0211.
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
import { materialsOrders } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import type { DistanceBand, TransportMode, TruckClass } from './transport-rules';
import type { VehicleStatus } from './vehicle-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: 'bigint' });

/** A price per band before GST, in paise as a string; null where not offered (jsonb). */
export type StoredRates = Record<DistanceBand, string | null>;
/** An option as the buyer was shown it (jsonb: paise as strings). */
export interface StoredOption {
  mode: TransportMode;
  vehicleClass: TruckClass | null;
  available: boolean;
  reasons: string[];
  freightPaise: string | null;
  gstPaise: string | null;
  totalPaise: string | null;
  earliestDate: string | null;
  windowFrom: string | null;
  windowTo: string | null;
  check: VehicleStatus | null;
}

/** T2: what a seller offers. None, or not in force: its consignments go as before. */
export const commerceTransportCards = pgTable(
  'commerce_transport_cards',
  {
    sellerOrgId: text('seller_org_id').primaryKey(),
    active: boolean('active').notNull(),
    courier: boolean('courier').notNull(),
    pickup: boolean('pickup').notNull(),
    /** Its own delivery's rates; null when it does not deliver itself. */
    ownRates: jsonb('own_rates').$type<StoredRates | null>(),
    trucks: jsonb('trucks').$type<{ vehicleClass: TruckClass; rates: StoredRates }[]>().notNull(),
    prepDays: integer('prep_days').notNull(),
    windowFrom: integer('window_from').notNull(),
    windowTo: integer('window_to').notNull(),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check(
      'commerce_transport_cards_ck',
      sql`${t.version} >= 1 and ${t.prepDays} between 0 and 7 and ${t.windowFrom} between 0 and 22 and ${t.windowTo} between 1 and 23 and ${t.windowFrom} < ${t.windowTo} and jsonb_typeof(${t.trucks}) = 'array'`,
    ),
  ],
);
export type TransportCardRow = typeof commerceTransportCards.$inferSelect;

/** T12: the way chosen for a seller order, as shown at checkout; T14 changes its way. */
export const commerceOrderTransport = pgTable(
  'commerce_order_transport',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    checkoutId: text('checkout_id')
      .notNull()
      .references(() => commerceCheckouts.id),
    customerId: text('customer_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    mode: text('mode').$type<TransportMode>().notNull(),
    vehicleClass: text('vehicle_class').$type<TruckClass>(),
    band: text('band').$type<DistanceBand>().notNull(),
    /** The chosen way's freight and GST as shown, before TD-09's unloading. */
    freightPaise: money('freight_paise').notNull(),
    freightGstPaise: money('freight_gst_paise').notNull(),
    earliestDate: date('earliest_date', { mode: 'string' }),
    windowFrom: text('window_from'),
    windowTo: text('window_to'),
    checkStatus: text('check_status').$type<VehicleStatus>(),
    /** Every option as shown at checkout. */
    options: jsonb('options').$type<StoredOption[]>().notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_order_transport_seller_idx').on(t.sellerOrgId),
    index('commerce_order_transport_checkout_idx').on(t.checkoutId),
    check(
      'commerce_order_transport_ck',
      sql`${t.mode} in ('seller', 'courier', 'truck', 'pickup') and ${t.band} in ('local', 'city', 'region', 'outstation') and (${t.mode} = 'truck') = (${t.vehicleClass} is not null) and (${t.vehicleClass} is null or ${t.vehicleClass} in ('three_wheeler', 'mini_truck', 'pickup_truck', 'truck')) and ${t.freightPaise} >= 0 and ${t.freightGstPaise} >= 0 and (${t.checkStatus} is null or ${t.checkStatus} in ('fits', 'review', 'unsuitable')) and ${t.version} >= 1`,
    ),
  ],
);
export type OrderTransport = typeof commerceOrderTransport.$inferSelect;

export const TRANSPORT_CHANGE_STATUSES = ['asked', 'agreed', 'declined', 'withdrawn'] as const;
export type TransportChangeStatus = (typeof TRANSPORT_CHANGE_STATUSES)[number];

/** T14: a change the buyer asked for and the seller decided. One open per order. */
export const commerceTransportChanges = pgTable(
  'commerce_transport_changes',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    customerId: text('customer_id').notNull(),
    fromMode: text('from_mode').$type<TransportMode>().notNull(),
    fromVehicle: text('from_vehicle').$type<TruckClass>(),
    toMode: text('to_mode').$type<TransportMode>().notNull(),
    toVehicle: text('to_vehicle').$type<TruckClass>(),
    status: text('status').$type<TransportChangeStatus>().notNull(),
    /** The supplier's words with its decision. */
    note: text('note'),
    askedBy: text('asked_by').notNull(),
    askedAt: ts('asked_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
  },
  (t) => [
    index('commerce_transport_changes_order_idx').on(t.orderId, t.askedAt),
    uniqueIndex('commerce_transport_changes_open_uq')
      .on(t.orderId)
      .where(sql`${t.status} = 'asked'`),
    check(
      'commerce_transport_changes_ck',
      sql`${t.fromMode} in ('seller', 'courier', 'truck', 'pickup') and ${t.toMode} in ('seller', 'courier', 'truck', 'pickup') and (${t.fromMode} = 'truck') = (${t.fromVehicle} is not null) and (${t.toMode} = 'truck') = (${t.toVehicle} is not null) and ${t.status} in ('asked', 'agreed', 'declined', 'withdrawn') and (${t.status} = 'asked') = (${t.decidedAt} is null) and (${t.decidedBy} is null) = (${t.decidedAt} is null) and (${t.note} is null or char_length(${t.note}) <= 300)`,
    ),
  ],
);
export type TransportChange = typeof commerceTransportChanges.$inferSelect;
