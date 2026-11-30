// Marketplace tables (docs/design/marketplace-orders.md §2): customers' carts, checkouts (one
// payment intent over many seller orders, which are R1-11's `materials_orders` of kind
// `marketplace`), and returns. A checkout's delivery contact is personal data: never logged,
// masked in audit, sent only to the carrier.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  CheckoutStatus,
  ReturnKind,
  ReturnOutcome,
  ReturnReason,
  ReturnStatus,
} from './checkout-rules';
import type {
  InspectedLine,
  OpsReturnDecision,
  ReturnAuthorisedAs,
  SupplierReturnResponse,
} from './return-rules';
import type { ClaimLine, RefundLine } from './rules';
import { commercePriceItems, materialsOrders } from './schema';
import { commerceProcurementContexts } from './schema-procurement';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** PRD §5.2: who takes the goods at the site, on which floor; personal data. */
export interface DeliveryContact {
  contactName: string;
  /** Ten digits. */
  contactPhone: string;
  floor: string | null;
  note: string | null;
}

/**
 * The business a checkout was bought for (trade-accounts.md T3), as its invoices name it: frozen
 * at checkout, so a later change at Network never reaches a placed order.
 */
export interface CheckoutBuyer {
  legalName: string;
  /** Null for a GST-unregistered business (T5). */
  gstin: string | null;
  /** The registered address on one line. */
  address: string | null;
  /** The trade tier its lines were priced at; null when it had none. */
  tier: string | null;
}

/** Whom a customer's cart is bought for (trade-accounts.md §2): no row means themselves. */
/** A promotion the checkout applied, as the customer saw it (promotions.md §2). */
/** A no-cost EMI checkout's plan, as the customer picked it (financing.md §4). */
export interface CheckoutEmiPlan {
  issuer: string;
  tenureMonths: number;
  annualRateBps: number;
  /** The bank's instalment on what the customer pays, as shown (string paise). */
  monthlyPaise: string;
}

/**
 * How a checkout is paid: the aggregator's checkout, the business's lender (trade-credit.md TC3)
 * or the buyer's bank transfer (material-bank-transfer.md T1).
 */
export type CheckoutPayWith = 'checkout' | 'trade_credit' | 'bank_transfer' | 'supplier_credit';

export interface CheckoutPromotion {
  promotionId: string;
  name: string;
  code: string | null;
  amountPaise: string;
  /** Its amount in each seller order (by order id), so refunds give back the right one (P5). */
  orders: Record<string, string>;
}

/** The coupon a signed-in customer typed for their cart (promotions.md §6). */
export const commerceCartCoupons = pgTable('commerce_cart_coupons', {
  customerId: text('customer_id').primaryKey(),
  code: text('code').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

export const commerceCartBuyers = pgTable('commerce_cart_buyers', {
  customerId: text('customer_id').primaryKey(),
  /** A verified business the customer belongs to, checked again on every read (T1). */
  orgId: text('org_id').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/** A signed-in customer's cart line (Q3): an offer of a variant and how many. */
export const commerceCartLines = pgTable(
  'commerce_cart_lines',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    variantId: text('variant_id').notNull(),
    /** The seller's offer chosen; the buy box winner unless the customer picked another. */
    offerId: text('offer_id')
      .notNull()
      .references(() => commercePriceItems.id),
    quantity: integer('quantity').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_cart_lines_uq').on(t.customerId, t.variantId),
    check('commerce_cart_lines_quantity_ck', sql`${t.quantity} between 1 and 10000000`),
  ],
);

/** One checkout: the customer's order, one payment intent over its seller orders (M1, M2). */
export const commerceCheckouts = pgTable(
  'commerce_checkouts',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    addressId: text('address_id').notNull(),
    city: text('city').notNull(),
    pincode: text('pincode').notNull(),
    /** The site's GST state code: the place of supply. */
    siteStateCode: text('site_state_code').notNull(),
    delivery: jsonb('delivery').$type<DeliveryContact>().notNull(),
    /** The business bought for (trade-accounts.md T3); null for a personal purchase. */
    buyerOrgId: text('buyer_org_id'),
    buyer: jsonb('buyer').$type<CheckoutBuyer>(),
    /** A vendor's purchase for a job (procurement.md V3); null for a shop purchase. */
    projectId: text('project_id'),
    /**
     * The business's site it was bought for (purchasing.md P6, TD-04): the checkout delivers to
     * that site's address, one of the business's own; null otherwise. Frozen with the terms.
     */
    procurementContextId: text('procurement_context_id'),
    /** The buyer's own words for whom and what it was bought (trade-extras.md E1); no money. */
    clientLabel: text('client_label'),
    projectLabel: text('project_label'),
    /** The sellers' locations the buyer collects from (E4): their consignments carry no freight. */
    pickupLocationIds: text('pickup_location_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    taxablePaise: paise('taxable_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    /** The goods' levies besides GST (adaptability.md §4.2, R3-16), in `goodsPaise`; 0 without. */
    levyPaise: paise('levy_paise')
      .notNull()
      .default(sql`0`),
    goodsPaise: paise('goods_paise').notNull(),
    freightPaise: paise('freight_paise').notNull(),
    freightGstPaise: paise('freight_gst_paise').notNull(),
    totalPaise: paise('total_paise').notNull(),
    /** {Brand}-funded promotions on the checkout (promotions.md §2): the customer pays the rest. */
    discountPaise: paise('discount_paise')
      .notNull()
      .default(sql`0`),
    /** The RFQ it orders at its accepted bids' prices (rfqs.md §2); null otherwise. */
    rfqId: text('rfq_id'),
    /** The call-off it places at an agreement's rates (rate-agreements.md A6); null otherwise. */
    callOffId: text('call_off_id'),
    /** Its installations' quick jobs, platform fees included (installation.md §2); not in the total. */
    installationPaise: paise('installation_paise')
      .notNull()
      .default(sql`0`),
    promotions: jsonb('promotions')
      .$type<CheckoutPromotion[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** The no-cost EMI plan the customer picked (financing.md §2); null otherwise. */
    emiPlan: jsonb('emi_plan').$type<CheckoutEmiPlan>(),
    /**
     * How it is paid (trade-credit.md TC3): at the aggregator's checkout, or by the business's
     * lender from its trade credit line, into the same holds.
     */
    payWith: text('pay_with').$type<CheckoutPayWith>().notNull().default('checkout'),
    intentId: text('intent_id').notNull().unique(),
    status: text('status').$type<CheckoutStatus>().notNull(),
    /** The payment window's end, as Payments set it. */
    expiresAt: ts('expires_at').notNull(),
    pricingVersion: integer('pricing_version').notNull(),
    pricedAt: ts('priced_at').notNull(),
    paidAt: ts('paid_at'),
    lapsedAt: ts('lapsed_at'),
    /**
     * marketplace-orders.md §11: when Payments was last asked about it, waiting after its time
     * to pay with no word; the sweep asks the least recently asked first.
     */
    paymentAskedAt: ts('payment_asked_at'),
    /** FG-13 (buyer-extras.md DL4): the unpaid checkout this one replaced by an edit. */
    replacesCheckoutId: text('replaces_checkout_id'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_checkouts_customer_idx').on(t.customerId, t.createdAt),
    // FG-13 (DL4): one checkout an edit made from a given-up one, at most.
    uniqueIndex('commerce_checkouts_replaces_uq')
      .on(t.replacesCheckoutId)
      .where(sql`${t.replacesCheckoutId} is not null`),
    // §11: the checkouts still waiting, by when their time to pay ended (the recovery sweep).
    index('commerce_checkouts_pending_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'pending_payment'`),
    // A business's purchases, which Ops weigh for its tier (trade-accounts.md Q2).
    index('commerce_checkouts_buyer_idx').on(t.buyerOrgId, t.paidAt),
    // A vendor's spend by project (procurement.md V5).
    index('commerce_checkouts_project_idx').on(t.buyerOrgId, t.projectId, t.paidAt),
    // A business's orders found and totalled by client (trade-extras.md E1).
    index('commerce_checkouts_client_idx')
      .on(t.buyerOrgId, t.clientLabel)
      .where(sql`${t.clientLabel} is not null`),
    check(
      'commerce_checkouts_labels_ck',
      sql`(${t.clientLabel} is null or char_length(${t.clientLabel}) between 1 and 60) and (${t.projectLabel} is null or char_length(${t.projectLabel}) between 1 and 60) and cardinality(${t.pickupLocationIds}) <= 10`,
    ),
    // A job's purchase is a business's (V1).
    check(
      'commerce_checkouts_project_ck',
      sql`${t.projectId} is null or ${t.buyerOrgId} is not null`,
    ),
    check('commerce_checkouts_buyer_ck', sql`(${t.buyerOrgId} is null) = (${t.buyer} is null)`),
    // P6: a site's purchase is its business's.
    index('commerce_checkouts_context_idx')
      .on(t.procurementContextId)
      .where(sql`${t.procurementContextId} is not null`),
    foreignKey({
      name: 'commerce_checkouts_context_fk',
      columns: [t.procurementContextId],
      foreignColumns: [commerceProcurementContexts.id],
    }),
    check(
      'commerce_checkouts_context_ck',
      sql`${t.procurementContextId} is null or ${t.buyerOrgId} is not null`,
    ),
    // TC3: trade credit is a business's, never with a no-cost EMI plan; nor is a bank transfer
    // (material-bank-transfer.md T2).
    check(
      'commerce_checkouts_pay_with_ck',
      sql`${t.payWith} in ('checkout', 'trade_credit', 'bank_transfer', 'supplier_credit') and (${t.payWith} = 'checkout' or (${t.payWith} = 'trade_credit' and ${t.buyerOrgId} is not null and ${t.emiPlan} is null) or (${t.payWith} = 'bank_transfer' and ${t.emiPlan} is null) or (${t.payWith} = 'supplier_credit' and ${t.buyerOrgId} is not null and ${t.emiPlan} is null))`,
    ),
    // promotions.md P2: the customer always pays something.
    check(
      'commerce_checkouts_discount_ck',
      sql`${t.discountPaise} >= 0 and ${t.discountPaise} < ${t.totalPaise} and jsonb_typeof(${t.promotions}) = 'array'`,
    ),
    check(
      'commerce_checkouts_ck',
      sql`${t.status} in ('pending_payment', 'paid', 'lapsed') and ${t.siteStateCode} ~ '^[0-9]{2}$' and ${t.pincode} ~ '^[1-9][0-9]{5}$' and ${t.taxablePaise} > 0 and ${t.gstPaise} >= 0 and ${t.levyPaise} >= 0 and ${t.goodsPaise} = ${t.taxablePaise} + ${t.gstPaise} + ${t.levyPaise} and ${t.freightPaise} >= 0 and ${t.freightGstPaise} >= 0 and ${t.totalPaise} = ${t.goodsPaise} + ${t.freightPaise} + ${t.freightGstPaise} and (${t.status} <> 'paid' or ${t.paidAt} is not null) and (${t.status} <> 'lapsed' or ${t.lapsedAt} is not null)`,
    ),
  ],
);

/**
 * A return of a delivered marketplace order (Q8), or a shortfall credit (TD-11, returns.md R1,
 * R2): several per order, one open at a time, each for some lines and quantities; none beside a
 * claim (M7).
 */
export const commerceReturns = pgTable(
  'commerce_returns',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    /**
     * A customer's `return` (M7), a seller's `warranty` return of an accepted claim
     * (warranties.md W6): never a refund, never the order's hold or status; or a `shortfall`
     * credit of goods that never arrived, with no pickup (returns.md R2).
     */
    kind: text('kind').$type<ReturnKind>().notNull().default('return'),
    /** The service request a warranty return answers. */
    serviceRequestId: text('service_request_id'),
    customerId: text('customer_id').notNull(),
    reason: text('reason').$type<ReturnReason>().notNull(),
    description: text('description').notNull(),
    /** The customer's own `site_photo` uploads (none for a shortfall credit). */
    photoIds: text('photo_ids').array().notNull(),
    lines: jsonb('lines').$type<ClaimLine[]>().notNull(),
    outcome: text('outcome').$type<ReturnOutcome>().notNull(),
    status: text('status').$type<ReturnStatus>().notNull(),
    /** The returned lines priced as the order priced them, after earlier refunds (M8, R4). */
    refundLines: jsonb('refund_lines').$type<RefundLine[]>().notNull(),
    /** Their value, plus the freight when nothing is kept (Q6). */
    refundPaise: paise('refund_paise').notNull(),
    /** The pickup from the site back to the seller (platform delivery). */
    shipmentId: text('shipment_id'),
    replacementShipmentId: text('replacement_shipment_id'),
    /**
     * R3: when, by whom and as what the pickup was authorised (the policy, the supplier, Ops or
     * the deadline); null while it waits for the supplier, and on returns before TD-11.
     */
    authorisedAt: ts('authorised_at'),
    authorisedAs: text('authorised_as').$type<ReturnAuthorisedAs>(),
    authorisedBy: text('authorised_by'),
    /** R3: when the supplier must answer by; null when nobody waits for it. */
    respondBy: ts('respond_by'),
    supplierResponse: text('supplier_response').$type<SupplierReturnResponse>(),
    supplierRespondedBy: text('supplier_responded_by'),
    supplierRespondedAt: ts('supplier_responded_at'),
    supplierNote: text('supplier_note'),
    /** R3: Ops' decision on a return refused or unanswered, with who and why. */
    opsDecision: text('ops_decision').$type<OpsReturnDecision>(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    /** R6: the supplier's inspection of the goods come back, and its deadline. */
    inspectBy: ts('inspect_by'),
    inspection: jsonb('inspection').$type<InspectedLine[]>(),
    inspectedBy: text('inspected_by'),
    inspectedAt: ts('inspected_at'),
    inspectionNote: text('inspection_note'),
    /** The supplier says the goods are not what was returned: the refund waits for Ops. */
    objection: boolean('objection').notNull().default(false),
    /**
     * When Ops decided the objection (review H2), apart from `opsDecision`, which Ops' R3
     * authorisation of a pickup also sets. The refund waits while there is an objection and this
     * is null.
     */
    objectionDecidedAt: ts('objection_decided_at'),
    /** The supplier put the resaleable units back on sale (never the damaged ones). */
    restocked: boolean('restocked').notNull().default(false),
    /** R7: the refund's attempt (its Payments key), and the last failure. */
    refundAttempt: integer('refund_attempt').notNull().default(0),
    refundFailedAt: ts('refund_failed_at'),
    refundFailureCode: text('refund_failure_code'),
    /**
     * Payments' refund of the current attempt (TD-12 review): a failure or a success is applied
     * only for it, so a late event of an earlier attempt moves nothing. Null before migration 0186.
     */
    refundId: text('refund_id'),
    receivedAt: ts('received_at'),
    refundRequestedAt: ts('refund_requested_at'),
    refundedAt: ts('refunded_at'),
    replacedAt: ts('replaced_at'),
    /** The seller's credit note for the returned lines (C7). */
    creditNoteId: text('credit_note_id'),
    settledAt: ts('settled_at'),
    withdrawnAt: ts('withdrawn_at'),
    /** When the sweep last failed to move it on: next tried 15 minutes on, last. */
    triedAt: ts('tried_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // One open customer return or credit per order (R1); one open warranty return per order (W6).
    uniqueIndex('commerce_returns_open_uq')
      .on(t.orderId)
      .where(
        sql`${t.kind} in ('return', 'shortfall') and ${t.status} not in ('settled', 'withdrawn')`,
      ),
    uniqueIndex('commerce_returns_warranty_uq')
      .on(t.orderId)
      .where(sql`${t.kind} = 'warranty' and ${t.status} not in ('settled', 'withdrawn')`),
    index('commerce_returns_status_idx').on(t.status, t.updatedAt),
    index('commerce_returns_order_idx').on(t.orderId, t.createdAt),
    check(
      'commerce_returns_ck',
      sql`${t.kind} in ('return', 'warranty', 'shortfall') and (${t.kind} = 'warranty') = (${t.serviceRequestId} is not null) and (${t.kind} <> 'warranty' or ${t.outcome} = 'replace') and (${t.kind} <> 'shortfall' or (${t.outcome} = 'refund' and ${t.shipmentId} is null and ${t.reason} = 'not_delivered')) and ${t.status} in ('requested', 'picked_up', 'received', 'refunding', 'refunded', 'replacing', 'replaced', 'settled', 'withdrawn') and ${t.reason} in ('damaged', 'defective', 'wrong_item', 'not_as_described', 'not_needed', 'not_delivered') and ${t.outcome} in ('refund', 'replace') and (${t.kind} = 'shortfall' or cardinality(${t.photoIds}) > 0) and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) > 0 and ${t.refundPaise} > 0 and (${t.authorisedAt} is null) = (${t.authorisedAs} is null) and (${t.authorisedAs} is null or ${t.authorisedAs} in ('policy', 'supplier', 'ops', 'silence')) and (${t.supplierResponse} is null or ${t.supplierResponse} in ('accept', 'refuse')) and (${t.supplierResponse} is null) = (${t.supplierRespondedAt} is null) and (${t.opsDecision} is null or ${t.opsDecision} in ('authorise', 'reject')) and (${t.opsDecision} is null) = (${t.decidedAt} is null) and (${t.supplierNote} is null or char_length(${t.supplierNote}) <= 500) and (${t.decisionNote} is null or char_length(${t.decisionNote}) <= 500) and (${t.inspectionNote} is null or char_length(${t.inspectionNote}) <= 500) and (${t.inspection} is null) = (${t.inspectedAt} is null) and ${t.refundAttempt} >= 0 and (${t.status} not in ('received', 'refunding', 'refunded', 'replacing', 'replaced') or ${t.receivedAt} is not null) and (${t.status} not in ('refunding', 'refunded') or (${t.outcome} = 'refund' and ${t.refundRequestedAt} is not null)) and (${t.status} <> 'refunded' or ${t.refundedAt} is not null) and (${t.status} not in ('replacing', 'replaced') or ${t.outcome} = 'replace') and (${t.status} <> 'replaced' or ${t.replacedAt} is not null) and (${t.status} <> 'withdrawn' or ${t.withdrawnAt} is not null) and (${t.status} <> 'settled' or (${t.settledAt} is not null and (${t.outcome} = 'replace' or ${t.creditNoteId} is not null)))`,
    ),
  ],
);

/**
 * Ops' working notes on a seller order (marketplace-operations.md §2): who called whom, what was
 * agreed. Never shown to the customer or the seller.
 */
export const commerceOrderNotes = pgTable(
  'commerce_order_notes',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    note: text('note').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('commerce_order_notes_order_idx').on(t.orderId, t.createdAt),
    check('commerce_order_notes_ck', sql`char_length(${t.note}) between 3 and 1000`),
  ],
);

export type CartLine = typeof commerceCartLines.$inferSelect;
export type Checkout = typeof commerceCheckouts.$inferSelect;
export type Return = typeof commerceReturns.$inferSelect;

/** A cart shared as a link (shared-carts.md §2): its lines, never its prices (H2). */
export const commerceSharedCarts = pgTable(
  'commerce_shared_carts',
  {
    id: text('id').primaryKey(),
    sharerId: text('sharer_id').notNull(),
    /** SHA-256 of the link's token (H1); the token itself is never stored. */
    tokenHash: text('token_hash').notNull(),
    lines: jsonb('lines').$type<{ variantId: string; quantity: number }[]>().notNull(),
    note: text('note'),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    firstOpenedAt: ts('first_opened_at'),
    lastOpenedAt: ts('last_opened_at'),
    openedCount: integer('opened_count').notNull().default(0),
    takenCount: integer('taken_count').notNull().default(0),
    boughtAt: ts('bought_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_shared_carts_token_uq').on(t.tokenHash),
    index('commerce_shared_carts_sharer_idx').on(t.sharerId, t.createdAt),
    check(
      'commerce_shared_carts_ck',
      sql`jsonb_array_length(${t.lines}) between 1 and 500 and (${t.note} is null or char_length(${t.note}) <= 300) and ${t.openedCount} >= 0 and ${t.takenCount} >= 0`,
    ),
  ],
);

/** Who took a shared cart into their own (one row each), so their checkout marks it bought. */
export const commerceSharedCartTakes = pgTable(
  'commerce_shared_cart_takes',
  {
    sharedCartId: text('shared_cart_id')
      .notNull()
      .references(() => commerceSharedCarts.id),
    customerId: text('customer_id').notNull(),
    takenAt: ts('taken_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_shared_cart_takes_uq').on(t.sharedCartId, t.customerId),
    index('commerce_shared_cart_takes_customer_idx').on(t.customerId, t.takenAt),
  ],
);
