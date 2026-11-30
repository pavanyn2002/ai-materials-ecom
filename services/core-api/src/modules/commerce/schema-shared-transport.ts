// Shared transport (docs/design/shared-transport.md §3; plan TD-24): a supplier's own opt-in,
// and a trip as the buyer chose it at checkout: the vehicle, the day, the rule, the trip's freight
// and, per seller order, its stop in the pickup order with its window, its basis, its share with
// GST and its own freight apart. A stop is kept as written: a trigger refuses any delete, and any
// update but Ops' order and windows (S11, S12). No personal data: the site's address stays with
// the checkout. Migration 0191.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { VehicleClass } from '../logistics';
import { materialsOrders } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import type { AllocationRule } from './shared-transport-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: 'bigint' });

/** S2: a supplier's own choice to share vehicles; none is off. */
export const commerceSharedTransportSuppliers = pgTable(
  'commerce_shared_transport_suppliers',
  {
    sellerOrgId: text('seller_org_id').primaryKey(),
    optedIn: boolean('opted_in').notNull(),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [check('commerce_shared_transport_suppliers_ck', sql`${t.version} >= 1`)],
);
export type SharedTransportSupplier = typeof commerceSharedTransportSuppliers.$inferSelect;

/** S11: a trip as chosen at checkout. One per checkout. */
export const commerceSharedTrips = pgTable(
  'commerce_shared_trips',
  {
    id: text('id').primaryKey(),
    checkoutId: text('checkout_id')
      .notNull()
      .references(() => commerceCheckouts.id),
    customerId: text('customer_id').notNull(),
    buyerOrgId: text('buyer_org_id'),
    /** The site's city (staff scoped to cities see theirs); never its address. */
    city: text('city').notNull(),
    vehicleClass: text('vehicle_class').$type<VehicleClass>().notNull(),
    allocation: text('allocation').$type<AllocationRule>().notNull(),
    stops: integer('stops').notNull(),
    /** The trip's freight before GST: the carrier's for the combined load and the further stops. */
    freightPaise: money('freight_paise').notNull(),
    gstRateBps: integer('gst_rate_bps').notNull(),
    /** The shares' GST together. */
    gstPaise: money('gst_paise').notNull(),
    /** The stops' own freights together, before GST: what they would have paid apart. */
    ownFreightPaise: money('own_freight_paise').notNull(),
    stopChargePaise: money('stop_charge_paise').notNull(),
    leadDays: integer('lead_days').notNull(),
    /** The day every stop is ready, the day the vehicle collects, and the promise (IST). */
    readyDate: date('ready_date', { mode: 'string' }).notNull(),
    pickupDate: date('pickup_date', { mode: 'string' }).notNull(),
    promisedDate: date('promised_date', { mode: 'string' }).notNull(),
    version: integer('version').notNull(),
    sequencedBy: text('sequenced_by'),
    sequencedAt: ts('sequenced_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_shared_trips_checkout_uq').on(t.checkoutId),
    index('commerce_shared_trips_customer_idx').on(t.customerId),
    index('commerce_shared_trips_pickup_idx').on(t.pickupDate),
    check(
      'commerce_shared_trips_ck',
      sql`${t.vehicleClass} in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck') and ${t.allocation} in ('weight', 'volume', 'value', 'equal') and ${t.stops} >= 2 and ${t.freightPaise} >= 0 and ${t.gstPaise} >= 0 and ${t.stopChargePaise} >= 0 and ${t.freightPaise} <= ${t.ownFreightPaise} and ${t.gstRateBps} between 0 and 10000 and ${t.leadDays} >= 0 and ${t.readyDate} <= ${t.pickupDate} and ${t.pickupDate} <= ${t.promisedDate} and ${t.version} >= 1 and (${t.sequencedBy} is null) = (${t.sequencedAt} is null)`,
    ),
  ],
);
export type SharedTrip = typeof commerceSharedTrips.$inferSelect;

/** S11, S12: one seller order's stop on a trip, its share kept as written. */
export const commerceSharedTripStops = pgTable(
  'commerce_shared_trip_stops',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    tripId: text('trip_id')
      .notNull()
      .references(() => commerceSharedTrips.id),
    sellerOrgId: text('seller_org_id').notNull(),
    /** Its place in the pickup order, from 1; Ops may change it before the trip is under way. */
    seq: integer('seq').notNull(),
    windowFrom: text('window_from').notNull(),
    windowTo: text('window_to').notNull(),
    /** Its part of the rule's basis: grams, litres, paise, or 1. */
    basis: bigint('basis', { mode: 'bigint' }).notNull(),
    weightGrams: integer('weight_grams').notNull(),
    volumeLitres: integer('volume_litres').notNull(),
    sharePaise: money('share_paise').notNull(),
    shareGstPaise: money('share_gst_paise').notNull(),
    /** What it would have paid carried apart, before GST. */
    ownFreightPaise: money('own_freight_paise').notNull(),
  },
  (t) => [
    index('commerce_shared_trip_stops_trip_idx').on(t.tripId, t.seq),
    index('commerce_shared_trip_stops_seller_idx').on(t.sellerOrgId),
    check(
      'commerce_shared_trip_stops_ck',
      sql`${t.seq} >= 1 and ${t.windowFrom} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.windowTo} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.windowFrom} < ${t.windowTo} and ${t.basis} >= 0 and ${t.weightGrams} >= 0 and ${t.volumeLitres} >= 0 and ${t.sharePaise} >= 0 and ${t.shareGstPaise} >= 0 and ${t.sharePaise} <= ${t.ownFreightPaise}`,
    ),
  ],
);
export type SharedTripStop = typeof commerceSharedTripStops.$inferSelect;
