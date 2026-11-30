// Commerce tables, Wave 1 (docs/design/materials-orders.md §2): anchor sellers' price lists,
// projects' materials lists, materials orders and their claims. A site note and the name of whoever
// took delivery are personal data and never logged; the site's address stays in Identity.
// Wave 2 (docs/design/offers.md §2): sellers' locations, offers (the price list grown up), stock
// reservations and the append-only stock movement log. TD-08a (§3.1): each offer's stock clock
// and each seller's connector runs.
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  LocationStatus,
  MovementKind,
  MovementSource,
  OfferStatus,
  ReservationStatus,
} from './offer-rules';
import type { Connector, StockSource } from './stock-rules';
import type { DeliveryMode } from './checkout-rules';
import type {
  ClaimLine,
  ClaimStatus,
  OrderKind,
  OrderLine,
  OrderStatus,
  PriceUnit,
  RefundLine,
} from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** A seller's warehouse or pickup point (offers.md §2): its city is its service area (Q2). */
export const commerceLocations = pgTable(
  'commerce_locations',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The seller's own code, the file sync's key; fixed, like the seller and city. */
    code: text('code').notNull(),
    name: text('name').notNull(),
    line1: text('line1').notNull(),
    line2: text('line2'),
    city: text('city').notNull(),
    /** Two letters, as Identity's addresses. */
    stateCode: text('state_code').notNull(),
    pincode: text('pincode').notNull(),
    /**
     * Who the carrier asks for at a pickup (marketplace-orders.md Q13): a business contact, still
     * masked in audit. A location without them cannot ship marketplace orders.
     */
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    status: text('status').$type<LocationStatus>().notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_locations_code_uq').on(t.sellerOrgId, t.code),
    check(
      'commerce_locations_contact_ck',
      sql`(${t.contactName} is null) = (${t.contactPhone} is null) and (${t.contactPhone} is null or ${t.contactPhone} ~ '^[6-9][0-9]{9}$')`,
    ),
    check(
      'commerce_locations_ck',
      sql`${t.status} in ('active', 'closed') and ${t.pincode} ~ '^[1-9][0-9]{5}$' and ${t.stateCode} ~ '^[A-Z]{2}$'`,
    ),
  ],
);

/**
 * A seller's offer of a variant (offers.md §2): at one of its locations, or, for R1-11's price
 * list, city-wide with no location (Q2 of materials-orders.md: delivery to site included).
 */
export const commercePriceItems = pgTable(
  'commerce_price_items',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    variantId: text('variant_id').notNull(),
    /** The location's city for a located offer. */
    city: text('city').notNull(),
    /** Null for a city-wide offer (R1-11's price list). */
    locationId: text('location_id').references(() => commerceLocations.id),
    /** Per unit, excluding GST. */
    pricePaise: paise('price_paise').notNull(),
    /** The MRP the seller declares for its stock (O10). */
    mrpPaise: paise('mrp_paise'),
    unit: text('unit').$type<PriceUnit>().notNull(),
    minQuantity: integer('min_quantity').notNull(),
    /** Per order; null for no limit beyond an order's own. */
    maxQuantity: integer('max_quantity'),
    /** Days from order to delivery from this offer. */
    leadDays: integer('lead_days').notNull().default(1),
    /** Untracked means always available (Q3); then on hand and reserved stay 0. */
    stockTracked: boolean('stock_tracked').notNull().default(false),
    stockOnHand: integer('stock_on_hand').notNull().default(0),
    stockReserved: integer('stock_reserved').notNull().default(0),
    lowStockThreshold: integer('low_stock_threshold'),
    /** Set when the low-stock alert went out; cleared once stock is above the threshold (O7). */
    lowStockAlertedAt: ts('low_stock_alerted_at'),
    /**
     * §3.1 (TD-08a): when on hand was last counted, by whom (`stock_source`) and when that count
     * reached us. Only a count sets them; null until one is recorded, and on untracked offers.
     */
    stockObservedAt: ts('stock_observed_at'),
    stockSource: text('stock_source').$type<StockSource>(),
    stockSyncedAt: ts('stock_synced_at'),
    /** §3.1: when a movement here last changed on hand (a sale, a return, an adjustment). */
    stockMovedAt: ts('stock_moved_at'),
    status: text('status').$type<OfferStatus>().notNull(),
    /** Ops took it down (marketplace-operations.md M2): off sale whatever the seller sets. */
    blockedAt: ts('blocked_at'),
    blockedBy: text('blocked_by'),
    blockReason: text('block_reason'),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_price_items_uq')
      .on(t.sellerOrgId, t.variantId, sql`lower(${t.city})`)
      .where(sql`${t.locationId} is null`),
    uniqueIndex('commerce_price_items_location_uq')
      .on(t.sellerOrgId, t.variantId, t.locationId)
      .where(sql`${t.locationId} is not null`),
    index('commerce_price_items_variant_idx').on(t.variantId, t.status),
    index('commerce_price_items_seller_idx').on(t.sellerOrgId, t.locationId),
    check(
      'commerce_price_items_ck',
      sql`${t.pricePaise} > 0 and ${t.minQuantity} >= 1 and ${t.status} in ('active', 'withdrawn')`,
    ),
    check(
      'commerce_price_items_block_ck',
      sql`(${t.blockedAt} is null) = (${t.blockReason} is null) and (${t.blockedAt} is null) = (${t.blockedBy} is null)`,
    ),
    // O2: available stock is never below zero; untracked offers hold no counts.
    check(
      'commerce_price_items_offer_ck',
      sql`${t.stockReserved} >= 0 and ${t.stockReserved} <= ${t.stockOnHand} and ${t.leadDays} between 0 and 365 and (${t.maxQuantity} is null or ${t.maxQuantity} >= ${t.minQuantity}) and (${t.mrpPaise} is null or ${t.mrpPaise} > 0) and (${t.lowStockThreshold} is null or ${t.lowStockThreshold} >= 0) and (${t.stockTracked} or (${t.stockOnHand} = 0 and ${t.stockReserved} = 0 and ${t.lowStockThreshold} is null))`,
    ),
    // §3.1: a count has its source and its arrival; an untracked offer has no clock.
    check(
      'commerce_price_items_stock_clock_ck',
      sql`(${t.stockSource} is null or ${t.stockSource} in ('manual', 'file', 'api', 'tally')) and (${t.stockObservedAt} is null) = (${t.stockSource} is null) and (${t.stockObservedAt} is null) = (${t.stockSyncedAt} is null) and (${t.stockTracked} or (${t.stockObservedAt} is null and ${t.stockMovedAt} is null))`,
    ),
  ],
);

/** Stock a checkout holds (offers.md §3, O6): once per caller reference. */
export const commerceStockReservations = pgTable(
  'commerce_stock_reservations',
  {
    id: text('id').primaryKey(),
    offerId: text('offer_id')
      .notNull()
      .references(() => commercePriceItems.id),
    /** The caller's key, such as a checkout line. */
    ref: text('ref').notNull().unique(),
    quantity: integer('quantity').notNull(),
    /** Whether it took tracked stock when made. */
    counted: boolean('counted').notNull(),
    status: text('status').$type<ReservationStatus>().notNull(),
    expiresAt: ts('expires_at').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_stock_reservations_due_idx').on(t.status, t.expiresAt),
    check(
      'commerce_stock_reservations_ck',
      sql`${t.quantity} > 0 and ${t.status} in ('held', 'released', 'sold')`,
    ),
  ],
);

/** Every change to an offer's on hand or reserved (O3); append-only (database trigger). */
export const commerceStockMovements = pgTable(
  'commerce_stock_movements',
  {
    id: text('id').primaryKey(),
    offerId: text('offer_id')
      .notNull()
      .references(() => commercePriceItems.id),
    kind: text('kind').$type<MovementKind>().notNull(),
    onHandDelta: integer('on_hand_delta').notNull(),
    reservedDelta: integer('reserved_delta').notNull(),
    onHandAfter: integer('on_hand_after').notNull(),
    reservedAfter: integer('reserved_after').notNull(),
    reservationId: text('reservation_id'),
    source: text('source').$type<MovementSource>().notNull(),
    /**
     * The POS's bill or return line that moved it (seller-pos.md P4), `pbl_…:2`, or the branch
     * transfer (`sxf_…`, branch-transfers.md B4); else null.
     */
    ref: text('ref'),
    actorType: text('actor_type'),
    actorId: text('actor_id'),
    /** §3.1: why a reasoned adjustment (`received`, `damaged`, `counted`) was made. */
    reason: text('reason'),
    /** §3.1: when its source saw a count, or when a counter sale was billed; else null. */
    observedAt: ts('observed_at'),
    /**
     * §3.1: a count older than what the offer knew, recorded and not applied: the newer time it
     * lost to, and the count it carried. Its deltas are 0 and its afters the offer's counts.
     */
    supersededAt: ts('superseded_at'),
    proposedOnHand: integer('proposed_on_hand'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('commerce_stock_movements_offer_idx').on(t.offerId, t.createdAt),
    check(
      'commerce_stock_movements_ck',
      sql`${t.kind} in ('set', 'reserved', 'released', 'sold', 'restocked', 'received', 'damaged', 'counted', 'transfer_out', 'transfer_in', 'transfer_cancelled', 'transfer_reversed') and ${t.source} in ('sync', 'edit', 'checkout', 'expiry', 'cancellation', 'pos', 'pos_return', 'api', 'tally', 'transfer') and ${t.onHandAfter} >= 0 and ${t.reservedAfter} >= 0 and (${t.source} not in ('pos', 'pos_return', 'transfer') or ${t.ref} is not null) and ((${t.source} = 'transfer') = (${t.kind} in ('transfer_out', 'transfer_in', 'transfer_cancelled', 'transfer_reversed')))`,
    ),
    // §3.1: an adjustment names its reason and who made it.
    check(
      'commerce_stock_movements_reason_ck',
      sql`(${t.kind} not in ('received', 'damaged', 'counted') or (${t.reason} is not null and ${t.actorId} is not null)) and (${t.reason} is null or char_length(${t.reason}) between 3 and 500)`,
    ),
    // §3.1: a superseded count moved nothing and lost to a later time.
    check(
      'commerce_stock_movements_superseded_ck',
      sql`(${t.supersededAt} is null) = (${t.proposedOnHand} is null) and (${t.supersededAt} is null or (${t.kind} in ('set', 'counted') and ${t.onHandDelta} = 0 and ${t.reservedDelta} = 0 and ${t.proposedOnHand} >= 0 and ${t.observedAt} is not null and ${t.observedAt} < ${t.supersededAt}))`,
    ),
  ],
);

/**
 * §3.1 (TD-08a): each seller connector's last clean run and last failed run (a run with a refused
 * item or a refused file), and how many runs have failed since the last clean one. Seller Hub
 * reads it; one row per seller and connector, written by the run.
 */
export const commerceStockSyncs = pgTable(
  'commerce_stock_syncs',
  {
    sellerOrgId: text('seller_org_id').notNull(),
    connector: text('connector').$type<Connector>().notNull(),
    lastSuccessAt: ts('last_success_at'),
    lastFailureAt: ts('last_failure_at'),
    /** The first refused item's code, or the whole run's. */
    lastFailureCode: text('last_failure_code'),
    /** Runs that failed since the last clean one. */
    failures: integer('failures').notNull().default(0),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sellerOrgId, t.connector] }),
    check(
      'commerce_stock_syncs_ck',
      sql`${t.connector} in ('api', 'tally', 'file', 'pos') and ${t.failures} >= 0 and (${t.lastFailureAt} is null) = (${t.lastFailureCode} is null) and (${t.lastFailureCode} is null or ${t.lastFailureCode} ~ '^[A-Za-z][A-Za-z0-9_]{0,59}$') and (${t.lastSuccessAt} is not null or ${t.lastFailureAt} is not null)`,
    ),
  ],
);

/**
 * Every price and MRP an offer has had, and when it was on sale at them
 * (consumer-protection-2026.md CP6): a row on its creation and on each change of its price, its
 * MRP or whether it can be bought, in the changing transaction; append-only (database trigger).
 * The prior price shown against today's is read from it, counting on-sale time only.
 */
export const commerceOfferPrices = pgTable(
  'commerce_offer_prices',
  {
    id: text('id').primaryKey(),
    offerId: text('offer_id')
      .notNull()
      .references(() => commercePriceItems.id),
    /** Per unit, excluding GST, from `recordedAt` until the next row. */
    pricePaise: paise('price_paise').notNull(),
    mrpPaise: paise('mrp_paise'),
    /** Active, not taken down (M2) and its location open: someone could buy at this price. */
    onSale: boolean('on_sale').notNull(),
    recordedAt: ts('recorded_at').notNull(),
  },
  (t) => [
    index('commerce_offer_prices_offer_idx').on(t.offerId, t.recordedAt),
    check(
      'commerce_offer_prices_ck',
      sql`${t.pricePaise} > 0 and (${t.mrpPaise} is null or ${t.mrpPaise} > 0)`,
    ),
  ],
);

/** A project's materials list (Q1): catalogue variants and how many are needed. */
export const materialsListItems = pgTable(
  'materials_list_items',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    variantId: text('variant_id').notNull(),
    quantity: integer('quantity').notNull(),
    note: text('note'),
    addedByKind: text('added_by_kind').$type<'customer' | 'vendor' | 'staff'>().notNull(),
    addedBy: text('added_by').notNull(),
    status: text('status').$type<'open' | 'removed'>().notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('materials_list_items_open_uq')
      .on(t.projectId, t.variantId)
      .where(sql`${t.status} = 'open'`),
    check('materials_list_items_quantity_ck', sql`${t.quantity} between 1 and 10000000`),
  ],
);

/**
 * A materials order (R1-11) or, since R1-13, a marketplace seller order: one seller's part of a
 * checkout (marketplace-orders.md §2, Q1). Both share the order core; R1-11's routes read only
 * project orders.
 */
export const materialsOrders = pgTable(
  'materials_orders',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<OrderKind>().notNull().default('project'),
    /** A project order's project; null for a marketplace order. */
    projectId: text('project_id'),
    /** A marketplace order's checkout. */
    checkoutId: text('checkout_id'),
    /** Who carries a marketplace order: Logistics, or the seller (a city-wide offer, Q12). */
    deliveryMode: text('delivery_mode').$type<DeliveryMode>(),
    /** Where a platform-delivered order ships from. */
    locationId: text('location_id'),
    /** A marketplace order of samples only (samples.md S3): free delivery, never returnable. */
    sample: boolean('sample').notNull().default(false),
    /** The consignment's freight as quoted at checkout, excluding GST; in the hold (M2). */
    freightPaise: paise('freight_paise')
      .notNull()
      .default(sql`0`),
    freightGstRateBps: integer('freight_gst_rate_bps').notNull().default(0),
    freightGstPaise: paise('freight_gst_paise')
      .notNull()
      .default(sql`0`),
    /** M4: a paid marketplace order not accepted by then is cancelled. */
    acceptBy: ts('accept_by'),
    /** The forward shipment, booked at acceptance. */
    shipmentId: text('shipment_id'),
    /** M5: the carrier's verified OTP stood in for a proof photo. */
    proofOtpVerified: boolean('proof_otp_verified').notNull().default(false),
    /**
     * A pickup order's code for the counter (trade-extras.md E4): only its digest, bound to the
     * order and issue; wrong entries counted, at five it locks; at most five codes are given.
     */
    pickupCodeHmac: text('pickup_code_hmac'),
    pickupCodeIssuedAt: ts('pickup_code_issued_at'),
    pickupCodeIssues: integer('pickup_code_issues').notNull().default(0),
    pickupCodeAttempts: integer('pickup_code_attempts').notNull().default(0),
    /** When the seller entered the buyer's code: the goods were handed over. */
    pickedUpAt: ts('picked_up_at'),
    /** A cancellation's refund: when it was asked for, and when it reached the source (M9). */
    refundRequestedAt: ts('refund_requested_at'),
    refundedAt: ts('refunded_at'),
    customerId: text('customer_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    addressId: text('address_id').notNull(),
    city: text('city').notNull(),
    pincode: text('pincode').notNull(),
    /** The site's GST state code: the place of supply. */
    siteStateCode: text('site_state_code').notNull(),
    /** Delivery instructions: personal data, never logged, shown to the seller once paid. */
    siteNote: text('site_note'),
    wantedBy: date('wanted_by'),
    /** The frozen lines (C2). */
    lines: jsonb('lines').$type<OrderLine[]>().notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    /**
     * The lines' levies besides GST (adaptability.md §4.2, R3-16), in `amountPaise`; 0 without
     * one, as every order before (0138).
     */
    levyPaise: paise('levy_paise')
      .notNull()
      .default(sql`0`),
    amountPaise: paise('amount_paise').notNull(),
    sellerStateCode: text('seller_state_code').notNull(),
    interstate: boolean('interstate').notNull(),
    pricingVersion: integer('pricing_version').notNull(),
    pricedAt: ts('priced_at').notNull(),
    intentId: text('intent_id').notNull(),
    holdId: text('hold_id').notNull(),
    status: text('status').$type<OrderStatus>().notNull(),
    promisedDate: date('promised_date'),
    confirmedAt: ts('confirmed_at'),
    /** The seller's goods tax invoice at Payments (Q4). */
    invoiceId: text('invoice_id'),
    invoiceNumber: text('invoice_number'),
    ewayBillNumber: text('eway_bill_number'),
    /** A generated e-way bill's validity (gst-services.md §3). */
    ewayBillValidUntil: ts('eway_bill_valid_until'),
    /** The number was generated here (G3), not given by the seller. */
    ewayBillGenerated: boolean('eway_bill_generated').notNull().default(false),
    vehicleNumber: text('vehicle_number'),
    dispatchedAt: ts('dispatched_at'),
    proofPhotoIds: text('proof_photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Whoever took delivery at the site, as the seller says: personal data. */
    receivedBy: text('received_by'),
    deliveredAt: ts('delivered_at'),
    /**
     * When the customer confirmed the goods arrived (R1-52 SVC-5): their claim window runs from
     * it; without it, claims stay open until the release.
     */
    acknowledgedAt: ts('acknowledged_at'),
    /** D14: `commerce.release.after_delivery_days` after delivery, read then (C3). */
    releaseAt: ts('release_at'),
    /** `commerce.claims.window_hours` at the delivery (C3); null before it, or 48 if delivered earlier. */
    claimWindowHours: integer('claim_window_hours'),
    /** When the overdue sweep last tried to release it: next tried 15 minutes on, last (§4). */
    releaseTriedAt: ts('release_tried_at'),
    releasedAt: ts('released_at'),
    cancelReason: text('cancel_reason'),
    cancelledBy: text('cancelled_by').$type<'customer' | 'seller' | 'staff' | 'system'>(),
    /** The seller's credit note for a cancelled order that was invoiced. */
    creditNoteId: text('credit_note_id'),
    /** When the sweep last asked for a cancellation's refund or credit note, as above (§4). */
    refundTriedAt: ts('refund_tried_at'),
    /**
     * What {Brand} paid into the order's hold for promotions (promotions.md §5), the sum of its
     * lines' `discountPaise`; and how much of it refunds have returned to {Brand} (P5).
     */
    contributionPaise: paise('contribution_paise')
      .notNull()
      .default(sql`0`),
    contributionReturnedPaise: paise('contribution_returned_paise')
      .notNull()
      .default(sql`0`),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /**
     * Custom fields' values by field name (adaptability.md §6.1, D-ADAPT-9): read and written only
     * through the customise module, which strips what a caller may not read.
     */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    // §6.1: filters by containment; each filterable field also gets an expression index from
    // the activation job (`cfx_…`, not in this schema).
    index('materials_orders_custom_gin').using('gin', t.custom),
    check(
      'materials_orders_custom_ck',
      sql`jsonb_typeof(${t.custom}) = 'object' and octet_length(${t.custom}::text) <= 131072`,
    ),
    // A city-scoped queue's PIN prefix condition (cities.md C7, L3).
    index('materials_orders_pincode_idx').on(t.pincode.op('text_pattern_ops')),
    index('materials_orders_customer_idx').on(t.customerId, t.createdAt),
    index('materials_orders_seller_idx').on(t.sellerOrgId, t.status),
    index('materials_orders_status_idx').on(t.status, t.releaseAt),
    index('materials_orders_project_idx').on(t.projectId),
    index('materials_orders_checkout_idx').on(t.checkoutId),
    index('materials_orders_kind_idx').on(t.kind, t.status, t.acceptBy),
    uniqueIndex('materials_orders_hold_uq').on(t.holdId),
    check(
      'materials_orders_money_ck',
      sql`${t.amountPaise} > 0 and ${t.gstPaise} >= 0 and ${t.taxablePaise} > 0 and ${t.levyPaise} >= 0 and ${t.amountPaise} = ${t.gstPaise} + ${t.taxablePaise} + ${t.levyPaise}`,
    ),
    // A project order has its project; a marketplace one its checkout and who carries it.
    check(
      'materials_orders_kind_ck',
      sql`${t.kind} in ('project', 'marketplace') and (${t.kind} = 'marketplace' or ${t.projectId} is not null) and (${t.kind} = 'project' or (${t.checkoutId} is not null and ${t.deliveryMode} is not null)) and (${t.deliveryMode} is null or ${t.deliveryMode} in ('platform', 'seller', 'pickup')) and (${t.deliveryMode} not in ('platform', 'pickup') or ${t.locationId} is not null)`,
    ),
    // trade-extras.md E4: a pickup has no freight and no shipment; its code only for pickups.
    check(
      'materials_orders_pickup_ck',
      sql`(${t.deliveryMode} is distinct from 'pickup' or (${t.freightPaise} = 0 and ${t.freightGstPaise} = 0 and ${t.shipmentId} is null)) and (${t.deliveryMode} is not distinct from 'pickup' or (${t.pickupCodeIssues} = 0 and ${t.pickedUpAt} is null)) and ${t.pickupCodeIssues} between 0 and 5 and ${t.pickupCodeAttempts} between 0 and 5 and (${t.pickupCodeIssues} = 0) = (${t.pickupCodeHmac} is null)`,
    ),
    // samples.md S3: a sample order is a marketplace order delivered free.
    check(
      'materials_orders_sample_ck',
      sql`not ${t.sample} or (${t.kind} = 'marketplace' and ${t.freightPaise} = 0 and ${t.freightGstPaise} = 0)`,
    ),
    check(
      'materials_orders_freight_ck',
      sql`${t.freightPaise} >= 0 and ${t.freightGstPaise} >= 0 and ${t.freightGstRateBps} between 0 and 10000 and (${t.kind} = 'marketplace' or (${t.freightPaise} = 0 and ${t.freightGstPaise} = 0))`,
    ),
    check(
      'materials_orders_acknowledged_ck',
      sql`${t.acknowledgedAt} is null or ${t.deliveredAt} is not null`,
    ),
    // promotions.md P2, P6: {Brand} pays part of a marketplace order, never all of it.
    check(
      'materials_orders_contribution_ck',
      sql`${t.contributionPaise} >= 0 and ${t.contributionReturnedPaise} between 0 and ${t.contributionPaise} and ${t.contributionPaise} < ${t.amountPaise} + ${t.freightPaise} + ${t.freightGstPaise} and (${t.kind} = 'marketplace' or ${t.contributionPaise} = 0)`,
    ),
  ],
);

/** A damage claim at delivery (Q6): one per order. */
export const materialsOrderClaims = pgTable(
  'materials_order_claims',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .unique()
      .references(() => materialsOrders.id),
    customerId: text('customer_id').notNull(),
    description: text('description').notNull(),
    photoIds: text('photo_ids').array().notNull(),
    lines: jsonb('lines').$type<ClaimLine[]>().notNull(),
    status: text('status').$type<ClaimStatus>().notNull(),
    /** What Ops accepted, priced per line (C6, C7). */
    refundLines: jsonb('refund_lines').$type<RefundLine[]>(),
    refundPaise: paise('refund_paise'),
    /**
     * R1-52 SVC-8: a rejection one Ops member asked for, waiting for another to approve (the claim
     * stays open meanwhile). Cleared when declined; kept once approved, beside `decided_by`.
     */
    rejectRequestedBy: text('reject_requested_by'),
    rejectRequestedAt: ts('reject_requested_at'),
    rejectRequestNote: text('reject_request_note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    creditNoteId: text('credit_note_id'),
    settledAt: ts('settled_at'),
    /** When the sweep last failed to settle it: next tried 15 minutes on, last (C7). */
    settleTriedAt: ts('settle_tried_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('materials_order_claims_status_idx').on(t.status, t.updatedAt),
    // A request has who, when and why, or none of them (SVC-8).
    check(
      'materials_order_claims_reject_request_ck',
      sql`(${t.rejectRequestedBy} is null) = (${t.rejectRequestedAt} is null) and (${t.rejectRequestedBy} is null) = (${t.rejectRequestNote} is null)`,
    ),
  ],
);

export type PriceItem = typeof commercePriceItems.$inferSelect;
/** An offer is a price item row (offers.md Q1). */
export type Offer = PriceItem;

/**
 * M2 (marketplace-operations.md): an offer is on sale while its seller keeps it active and Ops
 * have not taken it down.
 */
export const onSale = (offer: Pick<Offer, 'status' | 'blockedAt'>) =>
  offer.status === 'active' && offer.blockedAt === null;

/** `onSale` in SQL. */
export const offerOnSale = () =>
  and(eq(commercePriceItems.status, 'active'), isNull(commercePriceItems.blockedAt));
export type Location = typeof commerceLocations.$inferSelect;
export type Reservation = typeof commerceStockReservations.$inferSelect;
export type Movement = typeof commerceStockMovements.$inferSelect;
export type StockSync = typeof commerceStockSyncs.$inferSelect;
export type OfferPriceRow = typeof commerceOfferPrices.$inferSelect;
export type ListItem = typeof materialsListItems.$inferSelect;
export type MaterialsOrder = typeof materialsOrders.$inferSelect;
export type Claim = typeof materialsOrderClaims.$inferSelect;
