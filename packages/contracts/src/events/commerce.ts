// Materials orders events (core-api commerce module, docs/design/materials-orders.md §6). Ids and
// dates only.
import { z } from 'zod';
import { defineEvent } from './define-event';

const OrderId = z.string().startsWith('mto_');
const UserId = z.string().startsWith('usr_');
const OrgId = z.string().startsWith('org_');
const Base = { orderId: OrderId, customerId: UserId, sellerOrgId: OrgId };

/** The customer paid into the hold (C3): the seller confirms or declines. */
export const MaterialsOrderPaidV1 = defineEvent('commerce.materials_order.paid.v1', z.object(Base));

/**
 * v1 with the order's project, so the attach rate is per project (docs/design/kpis.md).
 * core-api emits v2; consumers keep v1 for messages already queued.
 */
export const MaterialsOrderPaidV2 = defineEvent(
  'commerce.materials_order.paid.v2',
  z.object({ ...Base, projectId: z.string().startsWith('prj_') }),
);

/** The seller confirmed, with the date it will deliver. */
export const MaterialsOrderConfirmedV1 = defineEvent(
  'commerce.materials_order.confirmed.v1',
  z.object({ ...Base, promisedDate: z.iso.date() }),
);

/** The goods left the seller with its tax invoice (and e-way bill above ₹50,000). */
export const MaterialsOrderDispatchedV1 = defineEvent(
  'commerce.materials_order.dispatched.v1',
  z.object(Base),
);

/** Delivered with proof (C5): damage is reported before `claimBy`; the seller is paid at `releaseAt`. */
export const MaterialsOrderDeliveredV1 = defineEvent(
  'commerce.materials_order.delivered.v1',
  z.object({ ...Base, releaseAt: z.iso.datetime(), claimBy: z.iso.datetime() }),
);

/** The customer claimed damage at delivery; the hold is disputed until Ops decide. */
export const MaterialsOrderClaimRaisedV1 = defineEvent(
  'commerce.materials_order.claim_raised.v1',
  z.object(Base),
);

/** Ops decided a claim: `refund` waits for Finance's refund of the disputed hold. */
export const MaterialsOrderClaimResolvedV1 = defineEvent(
  'commerce.materials_order.claim_resolved.v1',
  z.object({ ...Base, outcome: z.enum(['reject', 'refund']), refundPaise: z.string().nullable() }),
);

/** Payments released the hold to the seller after the return window (D14). */
export const MaterialsOrderReleasedV1 = defineEvent(
  'commerce.materials_order.released.v1',
  z.object({ ...Base, payoutIds: z.array(z.string()) }),
);

/** Cancelled: the payment lapsed, or the customer, the seller or Ops cancelled (refunded). */
export const MaterialsOrderCancelledV1 = defineEvent(
  'commerce.materials_order.cancelled.v1',
  z.object({
    orderId: OrderId,
    customerId: UserId,
    /** The seller, once the order was paid; it hears of it. */
    sellerOrgId: OrgId.nullable(),
    by: z.enum(['customer', 'seller', 'staff', 'system']),
  }),
);

/**
 * A tracked offer's stock on hand fell to its low-stock threshold or below (docs/design/offers.md
 * O7): once per crossing. The seller hears of it; `locationId` is null for a city-wide offer.
 */
export const OfferLowStockV1 = defineEvent(
  'commerce.offer.low_stock.v1',
  z.object({
    offerId: z.string().startsWith('cpi_'),
    sellerOrgId: OrgId,
    variantId: z.string().startsWith('var_'),
    locationId: z.string().startsWith('slo_').nullable(),
  }),
);

/**
 * What search lists of a product changed (storefront-gaps.md §3): an offer of it was created,
 * edited, put on or off sale, or its stock reached zero or left it. Search reads the facts anew.
 */
export const OfferChangedV1 = defineEvent(
  'commerce.offer.changed.v1',
  z.object({ productId: z.string().startsWith('prd_') }),
);

// Marketplace checkouts and seller orders (core-api commerce module,
// docs/design/marketplace-orders.md §5). A seller order is one seller's part of a checkout; its id
// is a materials order's (`mto_`), its kind `marketplace`. Ids, dates and amounts only.
const CheckoutId = z.string().startsWith('chk_');
const SellerBase = {
  orderId: OrderId,
  checkoutId: CheckoutId,
  customerId: UserId,
  sellerOrgId: OrgId,
};
const Paise = z.string().regex(/^\d+$/);

/** One capture funded every seller order of the checkout: the customer's order is placed. */
export const CheckoutPaidV1 = defineEvent(
  'commerce.checkout.paid.v1',
  z.object({
    checkoutId: CheckoutId,
    customerId: UserId,
    orderIds: z.array(OrderId),
    totalPaise: Paise,
    /** What the customer paid: the total less {Brand}'s promotions (promotions.md §2). */
    payPaise: Paise.optional(),
  }),
);

/**
 * v1 with {Brand}'s contribution, so the promotion cost and uplift KPIs read it (kpis.md §1.1,
 * R2-69): `payPaise` = `totalPaise` − `discountPaise` + the checkout's installations. core-api
 * emits v2; consumers keep v1 for messages already queued.
 */
export const CheckoutPaidV2 = defineEvent(
  'commerce.checkout.paid.v2',
  z.object({
    checkoutId: CheckoutId,
    customerId: UserId,
    orderIds: z.array(OrderId),
    totalPaise: Paise,
    payPaise: Paise,
    /** The promotions' total {Brand} pays into the holds (promotions.md P2); 0 without any. */
    discountPaise: Paise,
  }),
);

/** The payment window closed unpaid: every seller order cancelled, its stock released. */
export const CheckoutLapsedV1 = defineEvent(
  'commerce.checkout.lapsed.v1',
  z.object({ checkoutId: CheckoutId, customerId: UserId }),
);

/** The seller's share is held: it accepts by `acceptBy` or the order is cancelled (M4). */
export const SellerOrderPaidV1 = defineEvent(
  'commerce.seller_order.paid.v1',
  z.object({ ...SellerBase, acceptBy: z.iso.datetime() }),
);

/** Accepted: the pickup booked (platform delivery) or a date promised (the seller's own). */
export const SellerOrderAcceptedV1 = defineEvent(
  'commerce.seller_order.accepted.v1',
  z.object({ ...SellerBase, promisedDate: z.iso.date() }),
);

/** The goods left the seller with its tax invoice (and e-way bill above ₹50,000). */
export const SellerOrderDispatchedV1 = defineEvent(
  'commerce.seller_order.dispatched.v1',
  z.object(SellerBase),
);

/** Delivered with proof: damage is claimed before `claimBy`, returns asked before `returnBy`. */
export const SellerOrderDeliveredV1 = defineEvent(
  'commerce.seller_order.delivered.v1',
  z.object({
    ...SellerBase,
    releaseAt: z.iso.datetime(),
    claimBy: z.iso.datetime(),
    returnBy: z.iso.datetime(),
  }),
);

/** Cancelled before dispatch, or by the system (not accepted in time, returned undelivered). */
export const SellerOrderCancelledV1 = defineEvent(
  'commerce.seller_order.cancelled.v1',
  z.object({ ...SellerBase, by: z.enum(['customer', 'seller', 'staff', 'system']) }),
);

/** A refund to source is on its way (M9): its amount and when it is expected. */
export const SellerOrderRefundStartedV1 = defineEvent(
  'commerce.seller_order.refund_started.v1',
  z.object({
    ...SellerBase,
    amountPaise: Paise,
    expectedBy: z.iso.date(),
    cause: z.enum(['cancelled', 'returned']),
  }),
);

/**
 * A seller order's trouble its buyer is told of (supplier-fulfilment.md F7, plan TD-09): the
 * supplier's delay, with the date it now expects, or a delivery attempt that failed. Once per
 * report; the exception names its owner at Ops, never in the event.
 */
export const SellerOrderTroubleRaisedV1 = defineEvent(
  'commerce.seller_order.trouble_raised.v1',
  z.object({
    ...SellerBase,
    exceptionId: z.string().startsWith('oex_'),
    kind: z.enum(['supplier_delay', 'delivery_failed', 'recipient_unavailable']),
    expectedDate: z.iso.date().nullable(),
  }),
);

/**
 * The supplier asks for a charge beyond what was agreed at checkout (F6): the buyer approves or
 * declines it; nothing is owed until then.
 */
export const SellerOrderExtraProposedV1 = defineEvent(
  'commerce.seller_order.extra_proposed.v1',
  z.object({
    ...SellerBase,
    extraId: z.string().startsWith('oxc_'),
    amountPaise: Paise,
  }),
);

/** The customer is returning goods: the seller's hold is disputed until the return settles. */
export const SellerOrderReturnRequestedV1 = defineEvent(
  'commerce.seller_order.return_requested.v1',
  z.object({
    ...SellerBase,
    returnId: z.string().startsWith('ret_'),
    outcome: z.enum(['refund', 'replace']),
  }),
);

/** A doorstep damage or shortage claim (R1-11's), on a marketplace order. */
export const SellerOrderClaimRaisedV1 = defineEvent(
  'commerce.seller_order.claim_raised.v1',
  z.object(SellerBase),
);

/** Ops decided the claim: `refund` waits for Finance's refund of the disputed hold. */
export const SellerOrderClaimResolvedV1 = defineEvent(
  'commerce.seller_order.claim_resolved.v1',
  z.object({
    ...SellerBase,
    outcome: z.enum(['reject', 'refund']),
    refundPaise: z.string().nullable(),
  }),
);

/** Payments released the seller's share after its own return window (D14). */
export const SellerOrderReleasedV1 = defineEvent(
  'commerce.seller_order.released.v1',
  z.object({ ...SellerBase, payoutIds: z.array(z.string()) }),
);

// Samples (docs/design/samples.md §5, D22). Ids, dates and amounts only.
const SampleRefundId = z.string().startsWith('smr_');

/** A sample line was delivered: its 90 days to order the product start now (S5). */
export const SampleDeliveredV1 = defineEvent(
  'commerce.sample.delivered.v1',
  z.object({
    ...SellerBase,
    sampleRefundId: SampleRefundId,
    variantId: z.string().startsWith('var_'),
    productId: z.string(),
    amountPaise: Paise,
    windowEndsAt: z.iso.datetime(),
  }),
);

/** The customer's order of the sampled product was delivered: the sample fee is due back (S6). */
export const SampleConvertedV1 = defineEvent(
  'commerce.sample.converted.v1',
  z.object({
    sampleRefundId: SampleRefundId,
    orderId: OrderId,
    productOrderId: OrderId,
    customerId: UserId,
    productId: z.string(),
    amountPaise: Paise,
  }),
);

/** Payments is refunding the sample fee to source (D12): its amount and when it is expected. */
export const SampleRefundStartedV1 = defineEvent(
  'commerce.sample.refund_started.v1',
  z.object({
    sampleRefundId: SampleRefundId,
    orderId: OrderId,
    checkoutId: CheckoutId,
    customerId: UserId,
    amountPaise: Paise,
    expectedBy: z.iso.date(),
  }),
);

/** A seller bid on an RFQ, or changed its bid (rfqs.md §5): the buyer hears of it. */
export const RfqBidSubmittedV1 = defineEvent(
  'commerce.rfq.bid_submitted.v1',
  z.object({
    rfqId: z.string().startsWith('rfq_'),
    bidId: z.string().startsWith('rfb_'),
    customerId: UserId,
    sellerOrgId: OrgId,
  }),
);

// Trade buying extras (docs/design/trade-extras.md §6).

/**
 * A pickup order is ready at the seller's location (E4): the buyer's code for the counter, the
 * `issue`-th one given. The code goes to Comms only: never logged.
 */
export const SellerOrderReadyForPickupV1 = defineEvent(
  'commerce.seller_order.ready_for_pickup.v1',
  z.object({
    ...SellerBase,
    locationId: z.string().startsWith('slo_'),
    code: z.string().regex(/^\d{6}$/),
    issue: z.number().int().min(1).max(5),
  }),
);

/**
 * A scheduled reorder's day (E3): its lines priced again at its place, what the available ones
 * come to with GST; the buyer puts it in the cart and pays, nothing is bought for them.
 */
export const ReorderDueV1 = defineEvent(
  'commerce.reorder.due.v1',
  z.object({
    reorderId: z.string().startsWith('rod_'),
    customerId: UserId,
    dueOn: z.iso.date(),
    pricedPaise: Paise,
    available: z.number().int().min(0),
    unavailable: z.number().int().min(0),
  }),
);

/**
 * A reminder of what a business owes its supplier on credit (supplier-credit.md D13, SC6,
 * TD-17): one per entry and offset, sent to the buying business's people with the balance as it
 * stood when it was written. The money is paid to the supplier directly; the platform collects none.
 */
export const SupplierCreditReminderV1 = defineEvent(
  'commerce.supplier_credit.reminder.v1',
  z.object({
    accountId: z.string().startsWith('cca_'),
    entryId: z.string().startsWith('cce_'),
    orderId: OrderId,
    supplierOrgId: OrgId,
    buyerOrgId: OrgId,
    supplierName: z.string().min(1).max(200),
    /** What is still owed on the order, in paise. */
    owedPaise: Paise,
    dueOn: z.iso.date(),
    /** Days from the due day this reminder is for: negative before it, zero on it, positive after. */
    offsetDays: z.number().int(),
    overdue: z.boolean(),
    /**
     * FG-03 (msme-payments.md MP4): the supplier gave a Udyam number, so the order falls due within
     * the MSMED Act's days and paying late costs the buyer its income-tax deduction (s.43B(h)).
     * Absent from reminders written before it.
     */
    msme: z.boolean().optional(),
  }),
);

/**
 * A business's BOQ rows newly overdue, at risk or without a known lead time (need-by.md N4,
 * plan TD-23): its owners hear once per alert raised. Counts only, never the rows' items.
 */
export const BoqScheduleAlertedV1 = defineEvent(
  'commerce.boq.schedule_alerted.v1',
  z.object({
    boqId: z.string().startsWith('boq_'),
    buyerOrgId: OrgId,
    raisedOn: z.iso.date(),
    overdue: z.number().int().min(0),
    atRisk: z.number().int().min(0),
    leadTimeUnknown: z.number().int().min(0),
  }),
);

/**
 * A business member asked for approval of a purchase (purchasing.md §8, FG-10 H4): the business's
 * owners hear that it waits. Ids, the amount and its expiry only, never the note.
 */
export const PurchaseApprovalRequestedV1 = defineEvent(
  'commerce.purchase_approval.requested.v1',
  z.object({
    approvalId: z.string().startsWith('pap_'),
    buyerOrgId: OrgId,
    /** The member who asked (a user id). */
    requestedBy: z.string().min(1).max(64),
    amountPaise: Paise,
    expiresAt: z.iso.datetime(),
  }),
);

/** A purchase approval was decided: the member who asked hears of it (FG-10 H4). Never the note. */
export const PurchaseApprovalDecidedV1 = defineEvent(
  'commerce.purchase_approval.decided.v1',
  z.object({
    approvalId: z.string().startsWith('pap_'),
    buyerOrgId: OrgId,
    /** The member who asked (a user id). */
    requestedBy: z.string().min(1).max(64),
    outcome: z.enum(['approved', 'rejected']),
  }),
);

/**
 * Invoice matching began or stopped holding the supplier's payout for a finding
 * (invoice-matching.md M10, FG-10 H5): the supplier hears of each change. Never a figure.
 */
export const InvoiceMatchHoldChangedV1 = defineEvent(
  'commerce.invoice_match.hold_changed.v1',
  z.object({ ...SellerBase, held: z.boolean() }),
);

/**
 * The buyer booked or moved a store pickup's slot (handover.md P1, §7 item 6; FG-10 H6): the
 * supplier hears of the day and window. Never who collects or their document.
 */
export const SellerOrderPickupBookedV1 = defineEvent(
  'commerce.seller_order.pickup_booked.v1',
  z.object({
    ...SellerBase,
    slotDate: z.iso.date(),
    slotFrom: z.string().regex(/^\d{2}:\d{2}$/),
    slotTo: z.string().regex(/^\d{2}:\d{2}$/),
    /** True when an earlier booking was moved. */
    changed: z.boolean(),
  }),
);

/**
 * The buyer disputed a handover (handover.md H6, §7 item 6; FG-10 H6): the supplier hears that Ops
 * look into it. Never the buyer's words.
 */
export const SellerOrderHandoverDisputedV1 = defineEvent(
  'commerce.seller_order.handover_disputed.v1',
  z.object({ ...SellerBase, handoverId: z.string().startsWith('hov_') }),
);

/**
 * A business's GSTR-2B imported for a period, with purchase documents in its books that the 2B
 * lacks (gstr2b-reconciliation.md G-N1, FG-29): its owners hear once per import, to chase the
 * suppliers. The count only, never figures, numbers or names.
 */
export const Gstr2bAtRiskV1 = defineEvent(
  'commerce.itc_reconciliation.at_risk.v1',
  z.object({
    orgId: OrgId,
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    importId: z.string().startsWith('gbi_'),
    count: z.number().int().min(1),
  }),
);
