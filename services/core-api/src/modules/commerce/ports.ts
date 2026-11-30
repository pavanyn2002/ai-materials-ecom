// What Commerce reads and asks of other modules and services (docs/design/materials-orders.md §7),
// wired in app.ts so the module imports no other module's internals. Network calls (Identity,
// Payments) happen before any transaction.
import type { Db, Tx } from '@platform/outbox';
import type { CheckoutOptions } from '../financing';
import type { LevyCharge, LevyLineWire } from '../pricing';
import type { MilestoneStatus } from '@platform/contracts/statuses';
import type { OrderBreakdown, SellerTaxFacts } from './rules';
import type { Actor } from './store';

/** A site address as Identity keeps it; personal data, never logged. */
export interface SiteAddress {
  id: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  stateCode: string;
  pincode: string;
  contactName: string | null;
}

/** The facts of a project Commerce needs (projects.md): whose, where, and whether contracted. */
export interface ProjectFacts {
  id: string;
  customerId: string;
  status: string;
  addressId: string;
  city: string;
  pincode: string;
  /** The contracted vendor, once chosen. */
  vendorOrgId: string | null;
}

/** A contract's milestone as a job's purchase reads it (procurement.md Q3). */
export interface MilestoneFacts {
  id: string;
  position: number;
  title: string;
  /** `YYYY-MM-DD`. */
  dueOn: string;
  status: MilestoneStatus;
}

/** A catalogue variant as an order line needs it (catalogue.md). */
export interface VariantFacts {
  id: string;
  sku: string;
  /** Active variant of an active product. */
  sellable: boolean;
  productId: string;
  /** The product's page on the storefront (`/products/:slug`). */
  productSlug: string;
  title: string;
  /** The product's brand, for promotions scoped by brand (promotions.md §4). */
  brand: string;
  /** The variant's attribute values, for the line's description. */
  attributes: Record<string, unknown>;
  hsn: string;
  /** The catalogue's MRP (offers.md O10); null or absent when it has none. */
  mrpPaise?: bigint | null | undefined;
  categoryId: string;
  /** The category and its ancestors, nearest first (for commission, Q9). */
  categoryPath: string[];
  /** What one unit holds (catalogue.md I3), for an installation's quantity; null when unset. */
  netQuantity?: string | null | undefined;
  netQuantityUnit?: string | null | undefined;
  /** The nearest category's installation package (installation.md Q1); null when none. */
  installationPackageId?: string | null | undefined;
}

/** An interchangeable variant and what its product card shows (alternatives.md §3). */
export interface AlternativeVariant {
  variantId: string;
  productId: string;
  slug: string;
  title: string;
  brand: string;
  image: { url: string | null; variants: Record<string, string> } | null;
}

export interface Seller extends SellerTaxFacts {
  kind: 'vendor' | 'seller';
  eligible: boolean;
  /** Its own customer care, null when not given (consumer-protection-2026.md CP1). */
  carePhone: string | null;
  careEmail: string | null;
  /** Its Udyam registration number, null when not given (CP3). */
  udyamNumber: string | null;
}

export interface CommercePorts {
  /** Projects: the project, or undefined when there is none. */
  project(projectId: string): Promise<ProjectFacts | undefined>;
  /** Projects: the contract's live milestones in order (procurement.md §6). */
  milestones(projectId: string): Promise<MilestoneFacts[]>;
  /** Identity: the customer's own addresses among `ids`. */
  addresses(customerId: string, ids: readonly string[]): Promise<SiteAddress[]>;
  /**
   * Whose Identity address a checkout's site is when it need not be its payer's (rfqs.md R12): an
   * RFQ's checkout delivers to the address the RFQ was posted with, its maker's, also when an
   * owner orders a business's RFQ a purchaser made. Undefined for any other checkout.
   */
  checkoutSiteOwner?: ((checkoutId: string) => Promise<string | undefined>) | undefined;
  /**
   * Identity: the organisation's own addresses among `ids` (purchasing.md P6): a business's site.
   * Unset: no site can be given an address, and one that has it cannot be delivered to (503).
   */
  orgAddresses?(orgId: string, ids: readonly string[]): Promise<SiteAddress[]>;
  /** Cities (cities.md C4): refuses a checkout to a city that is planned or paused. */
  takesWork?: ((place: { city: string; pincode: string }) => Promise<void>) | undefined;
  /** Catalogue: these variants; unknown ids are left out. */
  variants(ids: readonly string[]): Promise<VariantFacts[]>;
  /** The variants of these products, by product (storefront-gaps.md §3). */
  variantIdsOf(productIds: readonly string[]): Promise<Map<string, string[]>>;
  /** The products of these variants, read on the caller's connection (its transaction). */
  productIdsOf(variantIds: readonly string[], exec: Db | Tx): Promise<string[]>;
  /** Catalogue: the variants interchangeable with this one (alternatives.md A1), with cards. */
  specAlternatives(variantId: string): Promise<AlternativeVariant[]>;
  /** Catalogue: which of these products exist (seller-analytics.md §4). */
  productIds(ids: readonly string[]): Promise<Set<string>>;
  /** Catalogue: the variant id of each known SKU (offers.md §4, the file sync). */
  variantIdsBySku(skus: readonly string[]): Promise<Map<string, string>>;
  /** Catalogue: a category and its ancestors, nearest first. */
  categoryPath(categoryId: string): Promise<string[]>;
  /** Pricing: the GST rate for an HSN at a time; undefined when there is none. */
  gstRateBps(hsn: string, at: Date): Promise<number | undefined>;
  /**
   * Pricing (adaptability.md §4.2; R3-15): the levies besides GST on an HSN sold in a UQC at a
   * time; [] when none (as shipped); undefined when one applies but has no rate for that unit, a
   * missing tax rate. Absent: no levies.
   */
  levyCharges?(hsn: string, uqc: string, at: Date): Promise<LevyCharge[] | undefined>;
  /** Pricing: the commission for these scopes, most specific first. */
  commissionBps(scopes: readonly string[], at: Date): Promise<bigint>;
  /** Network: a registered seller's tax facts and eligibility; undefined when not a party. */
  seller(orgId: string): Promise<Seller | undefined>;
  /**
   * Network (FG-06, seller-invoicing.md §2.3, §3): before a seller's goods invoice, refuses
   * without its written authority (`INVOICING_AUTHORITY_MISSING`), else says whether its
   * documents need an IRN now. Absent: nothing asked, no IRN.
   */
  supplierInvoicing?(sellerOrgId: string): Promise<{ einvoicing: boolean }>;
  /** Network: parties' names as customers see them. */
  names(orgIds: readonly string[]): Promise<Map<string, string>>;
  /**
   * Network: whether this seller may offer a variant in this category path, nearest first
   * (seller-hub.md S2): an approved category covers everything below it.
   */
  mayOffer(sellerOrgId: string, categoryPath: readonly string[]): Promise<boolean>;
  /**
   * The listing checks (listing-extraction.md §6): told of offers saved, synced, priced by Ops or
   * taken down, once committed. Optional; it reports its own failures and never fails the save.
   */
  offersChanged?(offerIds: readonly string[]): Promise<void>;
  /** Reviews: an organisation's rating from its published reviews (reviews.md R3). */
  rating(orgId: string): Promise<{ average: number | null; count: number }>;
  /** Media: which ids are proof photos of this organisation, or (staff, Q3) of the platform. */
  proofPhotos(
    owner: { kind: 'org'; id: string } | { kind: 'platform' },
    ids: readonly string[],
  ): Promise<Set<string>>;
  /** Media: which ids are this user's own site photos (claims). */
  sitePhotos(userId: string, ids: readonly string[]): Promise<Set<string>>;
  /** Media: signed links for files Commerce shows on its own routes. */
  fileUrls(ids: readonly string[]): Promise<Map<string, { status: string; url: string | null }>>;
  /**
   * Media (invoice-matching.md M6): which ids are this organisation's own supplier documents
   * (`supplier_invoice` uploads), taken by the record that names them. Absent: none are.
   */
  supplierFiles?(orgId: string, ids: readonly string[]): Promise<Set<string>>;
  /**
   * Media (material-proof.md P1): which ids are this organisation's own live certificate files
   * (`material_certificate` uploads), taken by the certificate that names them. Absent: none are.
   */
  certificateFiles?(orgId: string, ids: readonly string[]): Promise<Set<string>>;
  /**
   * Media (M9): one of them, its bytes and type, for the AI to read: a PDF as uploaded, a photo
   * as its EXIF-free variant (never the original), `processing` until that variant is made;
   * undefined when not its own.
   */
  supplierFile?(
    orgId: string,
    id: string,
  ): Promise<{ bytes: Uint8Array; contentType: string } | 'processing' | undefined>;
}

/** Where an offer ships from: a seller's location, or a city-wide offer's city as a whole. */
export interface DeliveryOrigin {
  /** The caller's key for the answer (the offer id). */
  key: string;
  city: string;
  /** Null for a city-wide offer (R1-11's price list), which has no location. */
  pincode: string | null;
}

export interface DeliveryDestination {
  city: string;
  pincode: string | null;
}

/**
 * Logistics (R1-09, offers.md §6): for each origin, the days in transit to the destination, or
 * null when it does not deliver there. Commerce is built with `cityServiceArea` until Logistics
 * passes its own in `CommerceDeps.delivery`.
 */
export interface DeliveryEstimates {
  transitDays(
    origins: readonly DeliveryOrigin[],
    to: DeliveryDestination,
  ): Promise<Map<string, number | null>>;
  /**
   * G4 (storefront-gaps.md): freight excluding GST for each origin's goods to a PIN code, by
   * key; null where it cannot be quoted. Absent without a carrier.
   */
  freight?(
    origins: readonly FreightOrigin[],
    toPincode: string,
  ): Promise<Map<string, bigint | null>>;
}

/** What a freight quote needs of one offer's goods (storefront-gaps.md G4). */
export interface FreightOrigin {
  key: string;
  sellerOrgId: string;
  pickupPincode: string;
  leadDays: number;
  variantId: string;
  quantity: number;
  declaredValuePaise: bigint;
}

const sameCity = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Q2: until Logistics, an origin delivers only within its own city, with no transit days. */
export const cityServiceArea: DeliveryEstimates = {
  async transitDays(origins, to) {
    return new Map(origins.map((o) => [o.key, sameCity(o.city, to.city) ? 0 : null]));
  },
};

/** An intent as Payments reports it; a replayed key returns the intent whatever its state. */
export interface OrderIntent {
  intentId: string;
  holdId: string;
  status: 'created' | 'captured' | 'expired';
  expiresAt: Date;
  checkout: Record<string, unknown>;
}

/** What a hold was released with, as Payments stored it, and the payouts it made. */
export interface ReleasedHold {
  breakdown: Record<string, string>;
  releasedAt: Date;
  /** pending, instructed, settled or failed (payments-ledger.md §6). */
  payouts: {
    id: string;
    amountPaise: bigint;
    status: string;
    settledAt: Date | null;
    /** TD-12 (payment-visibility.md Y2, Y3): when it was made and sent, its bank reference. */
    createdAt?: Date | null | undefined;
    instructedAt?: Date | null | undefined;
    transferRef?: string | null | undefined;
    /** FG-12 (M3): the bank's UTR of the credit, where reported. */
    utr?: string | null | undefined;
    /** It waits for its payee (an account to activate or replace). */
    waiting?: boolean | undefined;
  }[];
}

/**
 * A hold as Payments has it for TD-12's views and check (payment-visibility.md Y1 to Y4): its
 * state, its open disputes by reference and every refund of it. Read only.
 */
export interface OrderHold {
  id: string;
  status: 'requested' | 'held' | 'releasing' | 'released' | 'refunding' | 'refunded' | 'void';
  amountPaise: bigint;
  heldAt: Date | null;
  releasedAt: Date | null;
  disputes: { ref: string; openedAt: Date }[];
  refunds: {
    id: string;
    kind: 'hold' | 'excess_payment' | 'platform';
    amountPaise: bigint;
    contributionPaise: bigint;
    status: string;
    /** Why it was asked; an excess-payment refund's says why the payment came back (TD-13). */
    reason?: string | undefined;
    failureCode: string | null;
    createdAt: Date;
    completedAt: Date | null;
  }[];
  /**
   * partial-payments.md D11 (TD-16): the payments that funded it, oldest first: the first and
   * each captured top-up, with what was refunded to each. Absent where the reader does not say.
   */
  payments?:
    | {
        intentId: string;
        kind: 'first' | 'top_up';
        amountPaise: bigint;
        capturedAt: Date | null;
        refundedPaise: bigint;
      }[]
    | undefined;
}

/** A seller order paid out to its seller (growth.md G2), for referrals and trade points. */
export interface ReleasedSale {
  orderId: string;
  customerId: string;
  /** The business it was bought for (trade-accounts.md T1); null for a person. */
  buyerOrgId: string | null;
  /** The goods with GST the buyer paid for and kept: less refunds and {Brand}'s promotions. */
  paidGoodsPaise: bigint;
}

/** Payments' hold primitives as orders use them (payments-ledger.md §6), keys from the order. */
export interface OrderPayments {
  createIntent(
    input: { customerRef: string; purpose: 'order'; purposeRef: string; amountPaise: bigint },
    key: string,
  ): Promise<OrderIntent>;
  refund(holdId: string, amountPaise: bigint, reason: string, key: string): Promise<unknown>;
  heldPaise(holdId: string): Promise<bigint>;
  release(holdId: string, breakdown: OrderBreakdown): Promise<void>;
  scheduleAutoRelease(holdId: string, at: Date, breakdown: OrderBreakdown): Promise<void>;
  dispute(holdId: string, disputeRef: string): Promise<void>;
  /** Clears this order's own claim dispute; another party's stays (R1-52). */
  clearDispute(holdId: string, disputeRef: string): Promise<void>;
  grossThisYear(partyRef: string): Promise<bigint>;
  /** What the hold was released with and its payouts; null while it is not released. */
  releasedWith(holdId: string): Promise<ReleasedHold | null>;
  /**
   * FG-12 (money-edges.md M1): every payout of the hold, its part releases' among them, while
   * the hold is still held; absent where Payments is not wired.
   */
  payoutsOfHold?(holdId: string): Promise<ReleasedHold['payouts']>;
  /** TD-12: the hold, its disputes and refunds as Payments has them; absent, the views answer 503. */
  holdView?(holdId: string): Promise<OrderHold>;
}

/** A checkout's intent (marketplace-orders.md §6): one aggregator order, a hold per share. */
export interface SplitIntent {
  intentId: string;
  status: 'created' | 'captured' | 'expired';
  expiresAt: Date;
  checkout: Record<string, unknown>;
  /** Each share's hold, by the seller order it is for. */
  holds: { holdId: string; purposeRef: string }[];
}

/** Identity's members of organisations, by organisation (samples.md S9). */
export type SellerMembers = (orgIds: readonly string[]) => Promise<Map<string, readonly string[]>>;

/** A refund {Brand} funds (samples.md S6) as Payments holds it: what it took, and its state. */
export interface PlatformRefund {
  refundId: string;
  /** Payments' refund states: `requested`, `instructed`, `completed`, `failed`, … */
  status: string;
  amountPaise: bigint;
}

/** The aggregator's checkout options: the lenders' plans, shared with the EMI calculator. */
export type { CheckoutOptions };

/** What a business's credit line could pay when a checkout was priced (trade-credit.md TC5). */
export interface TradeCreditDraw {
  applicationId: string;
  partnerRef: string;
  availablePaise: bigint;
  /** The drawdowns the lender's figure already counted. */
  settledIds: readonly string[];
}

/**
 * Financing's trade credit as checkouts use it (trade-credit.md §6), wired in app.ts: the line
 * checked before the checkout, its drawdown recorded in the checkout's transaction, the lender
 * asked to pay after it commits, and the drawdown settled with the checkout.
 */
export interface TradeCreditPayments {
  /** For the checkout page: what the business's line can pay now, if it has one. */
  forCheckout(
    orgId: string,
  ): Promise<
    | { kind: 'none' }
    | { kind: 'unavailable' }
    | { kind: 'ready'; lender: string; availablePaise: bigint }
  >;
  /** The accepted line can pay this much now; refuses with Financing's codes otherwise. */
  prepareDraw(orgId: string, amountPaise: bigint): Promise<TradeCreditDraw>;
  /** The drawdown, under the line's lock, in the checkout's transaction. */
  draw(
    tx: Tx,
    prepared: TradeCreditDraw,
    input: { checkoutId: string; intentId: string; amountPaise: bigint; actor: Actor },
  ): Promise<unknown>;
  /** Asks the lender to pay the checkout's account (best effort; Financing's sweep retries). */
  requestPayment(
    checkoutId: string,
    intent: { checkout: Record<string, unknown>; status: string; expiresAt: Date },
  ): Promise<void>;
  onCheckoutPaid(tx: Tx, checkoutId: string): Promise<void>;
  onCheckoutLapsed(tx: Tx, checkoutId: string): Promise<void>;
}

/** Payments as checkouts use it, beside R1-11's primitives (`OrderPayments`). */
export interface CheckoutPayments {
  /** The aggregator's EMI plans, pay-later and bank offers (financing.md §5), kept briefly. */
  checkoutOptions(): Promise<CheckoutOptions>;
  /** One intent with a held share per seller order; the same key replays it. */
  createSplitIntent(
    input: {
      customerRef: string;
      purposeRef: string;
      /** A no-cost EMI checkout: the order is paid by this plan only (financing.md F3). */
      emi?: { tenureMonths: number; issuer: string } | undefined;
      /** When the time to pay ends (configuration.md S3); the register's window from now if left out. */
      expiresAt?: Date | undefined;
      /**
       * The business's lender pays it (trade-credit.md TC4): a bank transfer's account for the
       * lender instead of the aggregator's checkout, funding the same shares.
       */
      lender?: boolean | undefined;
      /**
       * The buyer pays it by bank transfer (material-bank-transfer.md T1): a virtual account for
       * the checkout instead of the aggregator's checkout, funding the same shares.
       */
      bankTransfer?: boolean | undefined;
      /**
       * The supplier lets the business pay it later (supplier-credit.md D1): the holds open in the
       * supplier's custody with no money in them, and are held by `settleSupplierCredit` once the
       * checkout commits.
       */
      supplierCredit?: boolean | undefined;
      /**
       * Each seller order's hold at its full price, with what {Brand} pays into it for a
       * promotion (promotions.md §5); the customer pays the rest.
       */
      shares: {
        purposeRef: string;
        amountPaise: bigint;
        contributionPaise?: bigint;
        /** An installation's hold is a quick job's (installation.md §6); else an order's. */
        purpose?: 'quick_job';
      }[];
    },
    key: string,
  ): Promise<SplitIntent>;
  /**
   * supplier-credit.md D1, SC1: the committed credit checkout's intent is settled: every hold is
   * held in the supplier's custody with nothing posted, collected or paid out. The same call again
   * changes nothing; an intent whose time ran out is refused (409 `INTENT_EXPIRED`).
   */
  settleSupplierCredit(intentId: string): Promise<void>;
  /**
   * A return's refund to source: Payments clears this order's own dispute `disputeRef` in the
   * refund's transaction; another party's dispute still refuses it. `contributionPaise` is
   * {Brand}'s share of the returned lines, going back to {Brand} (promotions.md P5).
   */
  refundOwnDispute(
    holdId: string,
    amountPaise: bigint,
    reason: string,
    key: string,
    disputeRef: string,
    contributionPaise?: bigint,
  ): Promise<{ refundId: string }>;
  /** A promoted order's cancellation: the customer's part to source, {Brand}'s back to it. */
  refundWithContribution(
    holdId: string,
    amountPaise: bigint,
    contributionPaise: bigint,
    reason: string,
    key: string,
    // FG-12: the refund's id where Payments gave it (a voided debit note records it).
  ): Promise<{ refundId: string } | void>;
  /**
   * samples.md S6: {Brand} refunds a sample's fee to the source of the hold's payment from its
   * own money; the hold is untouched. At most `amountPaise`: less when less is left of what the
   * customer paid (S7), `REFUND_NOTHING_LEFT` when nothing is. The same key replays the same
   * refund, answering what it became since (it may have completed, or failed).
   */
  platformRefund(
    holdId: string,
    amountPaise: bigint,
    reason: string,
    key: string,
  ): Promise<PlatformRefund>;
  /** One of those refunds as it stands now (samples.md §7: an answer that was lost). */
  refundOf(refundId: string): Promise<PlatformRefund>;
  /** R1-11's release and schedule, with the freight as the platform's fee and its SAC. */
  release(holdId: string, breakdown: OrderBreakdown): Promise<void>;
  scheduleAutoRelease(holdId: string, at: Date, breakdown: OrderBreakdown): Promise<void>;
  /**
   * marketplace-orders.md §11 (TD-07): what Payments says of a checkout's intent now, for a
   * checkout that heard nothing after its time to pay.
   */
  intentState(intentId: string): Promise<SplitIntent['status']>;
  /**
   * §11: the customer gives up an unpaid checkout: its intent expires as if its time had come
   * (every hold void), and a payment after this is late and refunded by Payments. 409
   * `INTENT_PAID` when it was just paid, `PAYMENT_PROCESSING` while a payment is being processed.
   */
  cancelIntent(intentId: string): Promise<void>;
  /**
   * material-bank-transfer.md T5, T12 (TD-13): a checkout's intent as Payments has it now, and the
   * credits its account received with what became of each. Read only; never kept.
   */
  transferOf(intentId: string): Promise<{ intent: TransferIntent; credits: TransferCredit[] }>;
  /**
   * partial-payments.md D4, D5 (TD-16): a second payment into an order's held hold (its balance),
   * for exactly this amount; the same key replays it. Payments opens one at a time for a hold:
   * 409 `TOP_UP_OPEN` under another key while one is open, `HOLD_INVALID_TRANSITION` when the
   * hold is no longer held.
   */
  topUp(
    holdId: string,
    input: { amountPaise: bigint; expiresAt: Date },
    key: string,
  ): Promise<Omit<SplitIntent, 'holds'>>;
  /**
   * FG-12 (money-edges.md M1): the accepted part of the order's hold paid out now; the rest stays
   * held under Commerce's own dispute `disputeRef`. The same key and body replay it; another body
   * under the key is 409 `IDEMPOTENCY_MISMATCH`. Optional where Payments is not wired.
   */
  releasePart?(
    holdId: string,
    /** The breakdown as sent (orderBreakdownWire), so a replay is the same body. */
    breakdown: Record<string, unknown>,
    disputeRef: string,
    key: string,
  ): Promise<{ part: number; releasedPaise: bigint }>;
  /**
   * FG-12 (money-edges.md M2): a return's refund after the supplier was paid out: the buyer
   * refunded from {Brand}'s money and the supplier's debt set off against its next payouts. By key.
   */
  openSetOff?(
    input: {
      holdId: string;
      payeeRef: string;
      amountPaise: bigint;
      reason: string;
      sourceRef: string;
    },
    key: string,
  ): Promise<{ setOffId: string; refundId: string; status: string }>;
  /** FG-12 (M2): a supplier's set-offs at Payments, newest first, and what it still owes. */
  setOffsOf?(payeeRef: string): Promise<{ setOffs: SupplierSetOff[]; outstandingPaise: bigint }>;
}

/** FG-12 (money-edges.md M2): a refund after payout the supplier owes back, as Payments has it. */
export interface SupplierSetOff {
  id: string;
  holdId: string;
  reason: string;
  amountPaise: bigint;
  recoveredPaise: bigint;
  writtenOffPaise: bigint;
  outstandingPaise: bigint;
  status: 'open' | 'recovered' | 'written_off' | 'cancelled';
  createdAt: Date;
}

/** TD-13: a checkout's intent at Payments, as its transfer page verifies it (T5). */
export interface TransferIntent {
  id: string;
  status: string;
  methodRequested: string;
  /** What the buyer pays: the holds less {Brand}'s contributions. */
  amountPaise: bigint;
  providerOrderRef: string;
  expiresAt: Date;
  /** The account's details as the aggregator gave them (`kind: 'bank_transfer'`). */
  checkout: Record<string, unknown>;
}

/** TD-13: what became of a credit to a checkout's account (Payments' outcome, T12). */
export const TRANSFER_CREDIT_OUTCOMES = [
  'funded',
  'excess',
  'short',
  'late',
  'duplicate',
  'returned',
] as const;

/** TD-13: a credit to a checkout's account and the return of what it did not apply, if any. */
export interface TransferCredit {
  id: string;
  amountPaise: bigint;
  appliedPaise: bigint;
  outcome: (typeof TRANSFER_CREDIT_OUTCOMES)[number];
  receivedAt: Date;
  /** The sending bank's reference (UTR), where Payments' aggregator gave one (FG-12, M3). */
  utr: string | null;
  refund: {
    id: string;
    status: string;
    amountPaise: bigint;
    failureCode: string | null;
    completedAt: Date | null;
  } | null;
}

/** A business a customer may buy for (trade-accounts.md T1), as Network vouches for it. */
export interface TradeBuyer {
  orgId: string;
  /** A seller only as a brand's authorised dealer (supply-chain.md S4). */
  kind: 'trade_buyer' | 'vendor' | 'seller';
  legalName: string;
  /** Null for a GST-unregistered business (T5). */
  gstin: string | null;
  /** The registered address on one line; null when none was given. */
  address: string | null;
  /** The tier Ops gave it; null buys at list prices (T2). */
  tier: string | null;
}

/** Trade accounts (trade-accounts.md §6, Q16): whom a customer may buy for, at what discount. */
export interface TradePricing {
  /** Network: which of these organisations are verified businesses to buy for (T1). */
  buyers(orgIds: readonly string[]): Promise<TradeBuyer[]>;
  /** Pricing: a tier's discount for these scopes, most specific first; 0 when none is in force. */
  tierDiscountBps(tier: string, scopes: readonly string[], at: Date): Promise<number>;
}

/**
 * Whose Identity address an order's site is: the project's customer when the order was bought for
 * a job (a contractor pays, the site stays the customer's: procurement.md V2); the RFQ's maker when
 * the order was bought from an RFQ (TD-03, rfqs.md R12: a business's RFQ is ordered by an owner and
 * delivered to the address its maker posted it with); else the buyer.
 */
export async function siteOwnerOf(
  ports: Pick<CommercePorts, 'project' | 'checkoutSiteOwner'>,
  order: { customerId: string; projectId: string | null; checkoutId?: string | null },
): Promise<string> {
  if (order.projectId) {
    return (await ports.project(order.projectId))?.customerId ?? order.customerId;
  }
  const maker = order.checkoutId ? await ports.checkoutSiteOwner?.(order.checkoutId) : undefined;
  return maker ?? order.customerId;
}

/**
 * An order's site as Identity keeps it now: the site owner's own address (above), or, for a
 * checkout delivered to a business's site (purchasing.md P6), that business's own address.
 * Undefined when it is no longer theirs.
 */
export async function siteAddressOf(
  ports: Pick<CommercePorts, 'project' | 'addresses' | 'orgAddresses' | 'checkoutSiteOwner'>,
  order: {
    customerId: string;
    projectId: string | null;
    addressId: string;
    checkoutId?: string | null;
  },
  checkout: { buyerOrgId: string | null; procurementContextId: string | null } | null,
): Promise<SiteAddress | undefined> {
  if (checkout && checkout.procurementContextId !== null && checkout.buyerOrgId !== null) {
    return (await ports.orgAddresses?.(checkout.buyerOrgId, [order.addressId]))?.[0];
  }
  return (await ports.addresses(await siteOwnerOf(ports, order), [order.addressId]))[0];
}

export const noTradeTiers: TradePricing = {
  buyers: async () => [],
  tierDiscountBps: async () => 0,
};

/** A line as the supply chain decides it (supply-chain.md S5, S6). */
export interface SupplyChainLine {
  sellerOrgId: string;
  productId: string;
  brand: string;
}
export interface SupplyChainTerms {
  /** One of the brand's restricted lines. */
  restricted: boolean;
  /** False: the buyer or seller lacks the brand's authorisation where it is delivered (S5). */
  allowed: boolean;
  /** The distributor's B2B discount for the dealer's tier; null keeps the trade tier's (S6). */
  discountBps: number | null;
}
/** A dealer's brand and the distributors authorised for it where it is (the upstream catalogue). */
export interface UpstreamBrand {
  brandId: string;
  brandName: string;
  tier: string | null;
  stateCodes: string[];
  restrictedProductIds: string[];
  distributors: { orgId: string; legalName: string; stateCodes: string[] }[];
}

/** Supply-chain roles (supply-chain.md §6): Network's authorisations and Pricing's B2B lists. */
export interface SupplyChain {
  /** Each line's restriction and B2B discount for this buyer, at the site's GST state (or any). */
  terms(
    buyerOrgId: string | null,
    siteStateCode: string | null,
    lines: readonly SupplyChainLine[],
  ): Promise<SupplyChainTerms[]>;
  /** The "authorised" badge of each of these sellers for the brand (S8); absent: none. */
  badges(
    brand: string,
    sellerOrgIds: readonly string[],
  ): Promise<Map<string, 'distributor' | 'dealer'>>;
  /** The dealer's brands and their distributors (S9). */
  upstream(dealerOrgId: string): Promise<UpstreamBrand[]>;
}

export const noSupplyChain: SupplyChain = {
  terms: async (_buyer, _state, lines) =>
    lines.map(() => ({ restricted: false, allowed: true, discountBps: null })),
  badges: async () => new Map(),
  upstream: async () => [],
};

export interface GoodsInvoiceLine {
  description: string;
  hsnCode: string;
  quantity: string;
  unit: string;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
  /**
   * The seller's own promotion's discount before GST, recorded on its invoice (s.15(3)(a),
   * seller-promotions.md S5); `taxablePaise` is already net of it. Left out without one.
   */
  discountPaise?: bigint | undefined;
  /** The line's levies besides GST as the order priced them (R3-16); left out without one. */
  levies?: readonly LevyLineWire[] | undefined;
}

export interface InvoiceRef {
  id: string;
  number: string;
}

/** An invoice of the order's hold, as the customer and the seller see it. */
export interface OrderInvoice {
  id: string;
  number: string;
  kind: string;
  totalPaise: string;
  issuedAt: string;
  documentMediaId: string | null;
  /** A credit note's invoice (invoice-matching.md M2); absent where the reader does not say. */
  originalInvoiceId?: string | null | undefined;
  /**
   * Its lines (M2): a goods invoice's by the order's line numbers, a credit note's by the line of
   * the invoice it credits (`originalLineNo`); absent where the reader does not say.
   */
  lines?:
    | readonly {
        lineNo: number;
        originalLineNo: number | null;
        quantity: string;
        taxablePaise: string;
        gstRateBps: number;
        gstPaise: string;
      }[]
    | undefined;
}

/** Payments' goods invoices and credit notes (materials-orders.md Q4, C7). */
export interface OrderInvoices {
  /** The seller's goods invoice for the hold; the same lines again return it. */
  issueGoods(
    holdId: string,
    input: {
      payeeRef: string;
      supplier: { gstin: string; name: string; address: string };
      /** A business buyer (trade-accounts.md T3); left out for a consumer. */
      buyer?: { name: string; gstin: string | null; address: string | null } | undefined;
      placeOfSupply: string;
      lines: GoodsInvoiceLine[];
      /**
       * FG-06: the seller's documents need an IRN (its turnover band over the threshold); Payments
       * registers this one at the IRP only when the buyer has a GSTIN. Left out otherwise.
       */
      supplierEinvoicing?: true | undefined;
    },
  ): Promise<InvoiceRef>;
  /** The seller's credit note for refunded lines; idempotent by key. */
  creditNote(
    invoiceId: string,
    input: {
      reason: string;
      lines: {
        lineNo: number;
        quantity: string;
        taxablePaise: bigint;
        gstPaise: bigint;
        /** The part's share of each of the line's levies (R3-16); left out without one. */
        levies?: readonly { code: string; amountPaise: string }[] | undefined;
      }[];
    },
    key: string,
  ): Promise<InvoiceRef>;
  /**
   * FG-05 (gst-documents.md §3): the seller's debit note for a price increase the buyer paid into
   * the hold; idempotent by key. Payments refuses one the hold does not cover (`DEBIT_EXCEEDS_HOLD`).
   */
  debitNote(
    invoiceId: string,
    input: {
      reason: string;
      lines: { lineNo: number; quantity: string; taxablePaise: bigint; gstPaise: bigint }[];
    },
    key: string,
  ): Promise<InvoiceRef>;
  /** The hold's invoices: the goods invoice, its notes and, after release, the commission. */
  forHold(holdId: string): Promise<OrderInvoice[]>;
  /**
   * Those of these invoices issued in [from, to), with their money, in any order (trade-extras.md
   * E2: a trade statement's month).
   */
  byIds(ids: readonly string[], issued: { from: Date; to: Date }): Promise<InvoiceMoney[]>;
}

/** An invoice's money as Payments issued it (trade-extras.md E2), in paise. */
export interface InvoiceMoney {
  id: string;
  number: string;
  kind: string;
  issuedAt: Date;
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  totalPaise: bigint;
  /**
   * The supplier the document is issued in the name of (gstr2b-reconciliation.md G-B1): its GSTIN
   * and name as printed; null where Payments does not say (an older answer).
   */
  issuerGstin?: string | null | undefined;
  issuerName?: string | null | undefined;
}
