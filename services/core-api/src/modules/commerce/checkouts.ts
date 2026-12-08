// Checkouts (docs/design/marketplace-orders.md §1–§3, M1–M3): the cart priced again for a site,
// its stock held for the payment window, one payment intent with a held share per seller order,
// and the checkout and its seller orders committed together. Payments' events then pay or lapse
// every seller order: stock sold or released, the seller asked to accept, the cart emptied.
// Network calls (Identity, Logistics, Payments) come before the transaction that records them.
import {
  CheckoutLapsedV1,
  CheckoutPaidV2,
  SellerOrderPaidV1,
  type KnownEvent,
} from '@platform/contracts';
import type { IdempotencyTx } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, gt, gte, inArray, lt, sql, sum } from 'drizzle-orm';
import { paymentsKey } from '../payments-client';
import { PAYMENT_WINDOW, type SettingsReader } from '../settings';
import type {
  CheckoutPricing,
  ConsignmentQuote,
  ResolvedLine,
  Site,
  WantedLine,
} from './checkout-pricing';
import {
  acceptDeadline,
  assertPickupOffered,
  CHECKOUT,
  consignmentKey,
  lineKey,
  type PricedCheckout,
} from './checkout-rules';
import type { ShortLine } from './checkout-recovery-rules';
import { STOCK_HOLD_GRACE } from './checkout-recovery-settings';
import { assertTransferAllowed, transferTimes } from './checkout-transfer-rules';
import { assertCreditRequest, creditSupplierOf } from './supplier-credit-checkout';
import type { PreparedCredit, SupplierCredit } from './supplier-credit';
import { CREDIT_ENABLED } from './supplier-credit-settings';
import {
  TRANSFER_ENABLED,
  TRANSFER_HOLD_STOCK,
  TRANSFER_MIN,
  TRANSFER_WINDOW_HOURS,
} from './checkout-transfer-settings';
import type { RecoveryCases } from './checkout-recovery';
import { instalmentPaise, type Evaluation, type SellerEvaluation } from '../pricing';
import type { Cart } from './cart';
import type { CartBuyers } from './cart-buyer';
import {
  checkoutPromotionsOf,
  giveBackSplit,
  promoLineKey,
  type CartPromotions,
} from './promotions';
import type {
  CheckoutPayments,
  CommercePorts,
  SplitIntent,
  TradeBuyer,
  TradeCreditDraw,
  TradeCreditPayments,
} from './ports';
import { CLAIM_REFUNDED, RETURN_REFUNDED } from './procurement';
import type { OrderBalances, PreparedDeposit } from './order-balances';
import { contributionOf, sharesByPromotion, type RefundLine } from './rules';
import { ACCEPT_HOURS, SHARED_CART_BOUGHT_DAYS } from './settings';
import { materialsOrderClaims, materialsOrders, type MaterialsOrder } from './schema';
import {
  commerceCartCoupons,
  commerceCartLines,
  commerceCheckouts,
  commerceReturns,
  type Checkout,
  type CheckoutEmiPlan,
  type DeliveryContact,
} from './schema-marketplace';
import type { StockoutMiss } from './insights';
import type { CheckoutInstallation, Installations } from './installations';
import type { RfqCheckoutHooks } from './rfqs';
import type { CallOffCheckoutHooks } from './call-off-hooks';
import type { Samples } from './samples';
import type { Stock } from './stock';
import type { Actor, OrderStore } from './store';
import { markSharesBought } from './shared-carts';
import { lockCart, sourcesOfLines, stillCarted } from './boq-lineage';
import type { ProcurementContexts } from './procurement-contexts';
import { chargeOrdersOf, type BudgetLedger } from './budget-ledger';
import type { PurchaseApprovalGate } from './purchase-approvals';
import { assertBusinessPurchase, placementOfCheckout } from './purchase-checkout';
import type { PurchaseOrderHooks } from './purchase-orders';
import type { Fulfilment } from './fulfilment';
import type { Vehicles } from './vehicles';
import type { SharedTransport, SharedTripOffer } from './shared-transport';
import { transportOrders, type Transport } from './transport';
import {
  assertChoice,
  type DeliveredMode,
  type TransportChoice,
  type TruckClass,
} from './transport-rules';

export interface CheckoutRequest {
  /** One of the customer's own addresses; or `procurementContextId`, never both. */
  addressId?: string | undefined;
  /**
   * purchasing.md P6: a site of the business the cart is bought for; the checkout delivers to
   * that site's address, one of the business's own.
   */
  procurementContextId?: string | undefined;
  /** PRD §5.2: who takes the goods at the site. */
  contact: { name: string; phone: string };
  floor?: string | undefined;
  note?: string | undefined;
  /** What the customer was shown to pay (promotions.md P1); a different price is refused. */
  expectedPayPaise?: string | undefined;
  /** The buyer's own labels (trade-extras.md E1). */
  clientLabel?: string | null | undefined;
  projectLabel?: string | null | undefined;
  /** The sellers' locations the buyer collects from instead (E4). */
  pickupLocationIds?: readonly string[] | undefined;
  /** A no-cost EMI plan (financing.md §4): {Brand} pays its interest on the eligible goods. */
  emiPlan?: { issuer: string; tenureMonths: number } | undefined;
  /**
   * trade-credit.md TC3: the business's lender pays it from the business's credit line;
   * material-bank-transfer.md T1: the buyer pays it by bank transfer into its own account.
   * supplier-credit.md D4 (TD-17): the supplier lets the business pay it later, by its terms.
   */
  payWith?: 'checkout' | 'trade_credit' | 'bank_transfer' | 'supplier_credit' | undefined;
  /** supplier-credit.md D7: the supplier's approval of this checkout above the account's limit. */
  overLimitId?: string | undefined;
  /** shared-transport.md S3 (TD-24): one vehicle for its suppliers, at the freight shown. */
  sharedTrip?: { tripFreightPaise: string } | undefined;
  /**
   * partial-payments.md D1 (TD-16): a deposit now on each supplier order large enough for it, the
   * balance later; at this percentage, or the default.
   */
  deposit?: { percentBps?: number | undefined } | undefined;
  /** buyer-transport.md T11 (TD-30): the way chosen per consignment, at the total shown. */
  transport?: readonly TransportPickInput[] | undefined;
}

/** T11: a consignment's way as a checkout names it, with the total (with GST) it was shown. */
export interface TransportPickInput {
  sellerOrgId: string;
  locationId: string | null;
  mode: DeliveredMode;
  vehicleClass?: TruckClass | null | undefined;
  totalPaise: string;
}

/**
 * What a checkout buys, from the cart (marketplace-orders.md §4) or from a project's materials
 * list (procurement.md §4): whose it is, what, where, for whom and by when.
 */
export interface CheckoutSource {
  customerId: string;
  wanted: readonly WantedLine[];
  site: Site;
  /** The business bought for (trade-accounts.md T3); null for the customer themselves. */
  buyer: TradeBuyer | null;
  delivery: DeliveryContact;
  /** A vendor's purchase for a job (procurement.md V3), with the date the goods are wanted by. */
  projectId?: string | null | undefined;
  wantedBy?: string | null | undefined;
  /** The business's site it is bought for and delivered to (purchasing.md P6). */
  procurementContextId?: string | null | undefined;
  /** The cart's promotions apply (promotions.md §4); a job's purchase takes none. */
  applyPromotions?: boolean | undefined;
  /**
   * The buyer's organisations, whose own goods take no promotion (R2-70, SHOP-1) and are never
   * paid with trade credit (working-capital-credit.md WC4).
   */
  ownSellerOrgIds?: readonly string[] | undefined;
  /** What the customer was shown to pay; another price answers `PRICE_CHANGED` (P1). */
  expectedPayPaise?: bigint | undefined;
  /** The cart's ticked installations check out with it (installation.md N3). */
  withInstallations?: boolean | undefined;
  /** The RFQ it orders at its accepted bids' prices (rfqs.md R5). */
  rfqId?: string | undefined;
  /** The call-off it places at an agreement's rates (rate-agreements.md A6). */
  callOffId?: string | undefined;
  /** The buyer's labels (trade-extras.md E1) and the locations collected from (E4). */
  labels?: CheckoutLabels | undefined;
  pickupLocationIds?: readonly string[] | undefined;
  /** A no-cost EMI plan the customer picked (financing.md §4); the cart's checkout only. */
  emiPlan?: { issuer: string; tenureMonths: number } | undefined;
  /**
   * Paid from the business's credit line (trade-credit.md TC3): the cart's checkout, or a job's
   * purchase in Pro (working-capital-credit.md WC4). Or by the buyer's bank transfer, the cart's
   * checkout only (material-bank-transfer.md T1). Or on the supplier's credit, the cart's checkout
   * only (supplier-credit.md D4).
   */
  payWith?: 'checkout' | 'trade_credit' | 'bank_transfer' | 'supplier_credit' | undefined;
  /** The organisations the customer owns, from their session: who may draw on a line (TC3). */
  ownerOrgIds?: readonly string[] | undefined;
  /** supplier-credit.md D5: the businesses whose purchases the session may place. */
  placeOrgIds?: readonly string[] | undefined;
  /** supplier-credit.md D7: an over-limit approval the buyer names. */
  overLimitId?: string | undefined;
  /** partial-payments.md D1 (TD-16): a deposit now, the balance later; the cart's checkout only. */
  deposit?: { percentBps?: number | undefined } | undefined;
  /**
   * shared-transport.md S3 (TD-24): the buyer chose the cart's shared trip at this freight; the
   * cart's checkout only.
   */
  sharedTrip?: { tripFreightPaise: bigint } | undefined;
  /** buyer-transport.md T11 (TD-30): the way chosen per consignment; the cart's checkout only. */
  transport?: readonly TransportPickInput[] | undefined;
}

const transportInvalid = (message: string) => new AppError('TRANSPORT_INVALID', 422, message);

/** T11: the choices by consignment key; one per consignment. */
function choicesOf(
  picks: readonly TransportPickInput[],
): Map<string, TransportChoice & { totalPaise: bigint }> {
  const out = new Map<string, TransportChoice & { totalPaise: bigint }>();
  for (const pick of picks) {
    const key = consignmentKey(pick.sellerOrgId, pick.locationId);
    if (out.has(key)) throw transportInvalid('Choose one way for each delivery.');
    out.set(key, {
      mode: pick.mode,
      vehicleClass: pick.mode === 'truck' ? (pick.vehicleClass ?? null) : null,
      totalPaise: BigInt(pick.totalPaise),
    });
  }
  return out;
}

/** E1: whom and what a checkout was bought for, in the buyer's words; null when not given. */
export interface CheckoutLabels {
  clientLabel: string | null;
  projectLabel: string | null;
}

/** A checkout priced, its stock held and its intent open, before its transaction. */
export interface PreparedCheckout {
  checkoutId: string;
  customerId: string;
  /** The business bought for (trade-accounts.md T3); null for the customer themselves. */
  buyer: TradeBuyer | null;
  /** The job it was bought for (procurement.md V3), and when its goods are wanted. */
  projectId: string | null;
  wantedBy: string | null;
  /** The business's site it is bought for (purchasing.md P6); null otherwise. */
  procurementContextId: string | null;
  site: Site;
  delivery: DeliveryContact;
  lines: ResolvedLine[];
  priced: PricedCheckout;
  quotes: Map<string, ConsignmentQuote>;
  /** Each consignment's seller order id, by its key. */
  orderIds: Map<string, string>;
  intent: SplitIntent;
  /** The stock reservations taken, released again if the checkout is not committed. */
  refs: string[];
  /** The promotions applied and reserved (promotions.md §5), or none. */
  promotion: Evaluation | null;
  /** The sellers' own discounts applied and reserved (seller-promotions.md S4), or none. */
  sellers: SellerEvaluation | null;
  /** Its installations' quick jobs, each with a hold of its own (installation.md N3). */
  installations: CheckoutInstallation[];
  /** The RFQ it orders (rfqs.md §2), or none. */
  rfqId: string | null;
  /** The call-off it places (rate-agreements.md A6), or none. */
  callOffId: string | null;
  labels: CheckoutLabels;
  pickupLocationIds: string[];
  /** The no-cost EMI plan, as chosen and priced (financing.md §2); null otherwise. */
  emiPlan: CheckoutEmiPlan | null;
  /** The trade credit line paying it and how much (trade-credit.md TC5); null otherwise. */
  credit: { draw: TradeCreditDraw; amountPaise: bigint } | null;
  /** Paid by the buyer's bank transfer into the checkout's own account (T1). */
  bankTransfer: boolean;
  /** The supplier's credit it is placed on (supplier-credit.md D4); null otherwise. */
  supplierCredit: PreparedCredit | null;
  /** The shared trip it is priced with (shared-transport.md S11); null otherwise. */
  sharedTrip: SharedTripOffer | null;
  /** Each supplier order's deposit and balance (partial-payments.md D2); null when paid whole. */
  deposit: PreparedDeposit | null;
  /**
   * The approval that lets a business's purchase through (purchasing.md P12), used up when the
   * checkout commits; null when its policy asks for none, or it is nobody's business.
   */
  approvalId: string | null;
  /**
   * An approval given for exactly this purchase that its policy no longer asks for (purchasing.md
   * B3): used up with the checkout if it still stands, so it holds no budget beside the order.
   */
  spareApprovalId: string | null;
}

const lineageInvalid = () =>
  new AppError(
    'CART_LINEAGE_INVALID',
    409,
    'Your cart changed while it was being read; open it again and check out.',
  );

/**
 * boq.md B8, B10: no line goes to checkout carrying more BOQ units than it holds; units above its
 * rows' sum are the buyer's own and carry no source.
 */
function assertLineage(
  lines: readonly { id: string; quantity: number }[],
  sources: ReadonlyMap<string, readonly { quantity: number }[]>,
): void {
  const drifted = lines.some(
    (l) => (sources.get(l.id) ?? []).reduce((sum, s) => sum + s.quantity, 0) > l.quantity,
  );
  if (drifted) throw lineageInvalid();
}

/** Why a checkout's order is cancelled unpaid: its time to pay lapsed, or its customer gave it up. */
export interface LapseCause {
  reason: string;
  by: 'customer' | 'system';
  actor: Actor | null;
}
const PAYMENT_LAPSED: LapseCause = { reason: 'payment_lapsed', by: 'system', actor: null };

/** A seller order line's stock hold: one per order and line, so a retry finds it (O6). */
export const reservationRef = (orderId: string, lineNo: number) => `${orderId}:${lineNo}`;

/**
 * How a committed checkout's intent was opened, as Payments hashes it (marketplace-orders.md §5:
 * `POST /v1/checkouts/:id/pay` replays the same intent): who pays it, and its EMI plan (financing.md
 * §4), so paying again opens the very request the checkout did and is never refused as another.
 */
export function payAgainTerms(checkout: Pick<Checkout, 'payWith' | 'emiPlan'>) {
  return {
    // A trade credit checkout's account for its lender (TC4), as it was opened; a bank transfer's
    // for its buyer (material-bank-transfer.md T1).
    ...(checkout.payWith === 'trade_credit' ? { lender: true } : {}),
    ...(checkout.payWith === 'bank_transfer' ? { bankTransfer: true } : {}),
    ...(checkout.payWith === 'supplier_credit' ? { supplierCredit: true } : {}),
    ...(checkout.emiPlan
      ? { emi: { tenureMonths: checkout.emiPlan.tenureMonths, issuer: checkout.emiPlan.issuer } }
      : {}),
  };
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such order.');
const emiPlanUnknown = () =>
  new AppError('EMI_PLAN_UNKNOWN', 422, 'That EMI plan is not offered for this amount now.');
const noCostUnavailable = () =>
  new AppError(
    'NO_COST_EMI_UNAVAILABLE',
    409,
    'No-cost EMI is not available on this plan now; pay in full or choose EMI at the payment page.',
  );
/** E1: a label trimmed (the route bounds it to 60); empty is none. */
export const label = (value: string | null | undefined): string | null => value?.trim() || null;
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);

/**
 * shared-transport.md S3: a checkout choosing the cart's shared trip gets it only as shown: none
 * on offer now is 409 `SHARED_TRIP_UNAVAILABLE`, another freight 409 `SHARED_TRIP_CHANGED`.
 */
function assertSharedTrip(
  trip: SharedTripOffer | null,
  chosen: { tripFreightPaise: bigint },
): SharedTripOffer {
  if (!trip || trip.status !== 'applied' || !trip.price) {
    throw new AppError(
      'SHARED_TRIP_UNAVAILABLE',
      409,
      'Sharing one vehicle is no longer on offer for this order; check out without it.',
      { reasons: trip?.reasons ?? [] },
    );
  }
  if (trip.price.freightPaise !== chosen.tripFreightPaise) {
    throw new AppError(
      'SHARED_TRIP_CHANGED',
      409,
      'The shared vehicle’s freight changed since you saw it; look at it again.',
      { tripFreightPaise: String(trip.price.freightPaise) },
    );
  }
  return trip;
}

export function createCheckouts(deps: {
  db: Db;
  clock: Clock;
  store: OrderStore;
  pricing: CheckoutPricing;
  cart: Cart;
  buyers: CartBuyers;
  stock: Stock;
  payments: CheckoutPayments;
  /** The cart's promotions (promotions.md §4, §5). */
  promotions: CartPromotions;
  /** Seller analytics (seller-analytics.md A5): the shoppers refused for want of stock. */
  onStockout?: ((customerId: string, misses: StockoutMiss[]) => Promise<void>) | undefined;
  /** The cart's sample box and sample stock (samples.md S2, S3). */
  samples: Samples;
  /** The cart's installations (installation.md N3). */
  installations: Installations;
  /** An RFQ's moves with its checkout (rfqs.md R6). */
  rfqs?: Pick<RfqCheckoutHooks, 'onPaid' | 'onLapsed'> | undefined;
  /** A call-off's moves with its checkout (rate-agreements.md A6, A7). */
  callOffs?: Pick<CallOffCheckoutHooks, 'onPaid' | 'onLapsed'> | undefined;
  /** Cities' launch gate on a new checkout (cities.md C4). */
  ports?: Pick<CommercePorts, 'takesWork'> | undefined;
  /** A business's sites (purchasing.md P6); unset, no checkout delivers to one. */
  contexts?: Pick<ProcurementContexts, 'siteOf'> | undefined;
  /** A business's approval policy (purchasing.md §8); unset, no checkout waits for approval. */
  purchaseApprovals?:
    | Pick<
        PurchaseApprovalGate,
        'check' | 'consume' | 'released' | 'unneeded' | 'consumeIfStanding'
      >
    | undefined;
  /** A business's budgets (purchasing.md §10, B5); unset, no checkout is counted against one. */
  budgets?: Pick<BudgetLedger, 'charge' | 'preflight' | 'placed'> | undefined;
  /** A business's purchase orders (purchasing.md P15); unset, no order gets one. */
  purchaseOrders?: Pick<PurchaseOrderHooks, 'placed' | 'paid' | 'lapsed'> | undefined;
  /**
   * Checkout recovery's cases (marketplace-orders.md §11); unset, a late payment's order is paid
   * as before, audited only.
   */
  recovery?: Pick<RecoveryCases, 'short' | 'unmatched'> | undefined;
  /** Each order's freight as explained, frozen with it (supplier-fulfilment.md F3); none unset. */
  fulfilment?: Pick<Fulfilment, 'placed'> | undefined;
  /** handover.md V7 (TD-19): a business that refuses misfits does not check out with one. */
  vehicles?: Pick<Vehicles, 'assertCheckout'> | undefined;
  /** shared-transport.md S11 (TD-24): the trip chosen, kept with the checkout; none unset. */
  sharedTransport?: Pick<SharedTransport, 'placed'> | undefined;
  /** buyer-transport.md T12 (TD-30): each order's way, kept with it; none unset. */
  transport?: Pick<Transport, 'placed'> | undefined;
  settings: SettingsReader;
  /** Financing's trade credit (trade-credit.md TC3); unset, no checkout is paid with it. */
  tradeCredit?: TradeCreditPayments | undefined;
  /** Deposits and balances (partial-payments.md, TD-16); unset, every checkout is paid whole. */
  deposits?: Pick<OrderBalances, 'choose' | 'allocate' | 'record' | 'ofOrders'> | undefined;
  /** A supplier's credit (supplier-credit.md, TD-17); unset, no checkout is placed on it. */
  supplierCredit?: Pick<SupplierCredit, 'preflight' | 'take' | 'lapsed'> | undefined;
}) {
  const { db, clock, store, pricing, cart, buyers, stock, payments, promotions, samples } = deps;
  const { installations } = deps;
  /**
   * P5: a refund returned part of {Brand}'s contribution to a seller order: the order keeps the
   * sum, and each promotion of its checkout gets back its part of it.
   */
  async function onContributionBack(
    tx: Tx,
    data: { purpose: string; purposeRef: string; holdId: string; contributionPaise?: string },
  ): Promise<void> {
    const back = BigInt(data.contributionPaise ?? '0');
    if (back <= 0n || data.purpose !== 'order' || !data.purposeRef.startsWith('mto_')) return;
    const [order] = await tx
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.id, data.purposeRef))
      .for('update');
    if (!order || order.kind !== 'marketplace' || order.holdId !== data.holdId) return;
    // Never more than {Brand} paid in, whatever arrives (the inbox applies each event once).
    const left = order.contributionPaise - order.contributionReturnedPaise;
    const taken = back < left ? back : left;
    if (taken <= 0n) return;
    await tx
      .update(materialsOrders)
      .set({ contributionReturnedPaise: order.contributionReturnedPaise + taken })
      .where(eq(materialsOrders.id, order.id));
    const checkout = order.checkoutId ? await get(order.checkoutId, tx) : undefined;
    if (!checkout) return;
    const parts = await partsOf(tx, order, taken, checkout.promotions);
    // Row locks in promotion order, as reservations take them.
    for (const [promotionId, amount] of [...parts].sort(([a], [b]) => a.localeCompare(b))) {
      await promotions.promotions.giveBack(tx, checkout.id, promotionId, amount);
    }
  }

  /**
   * Each promotion's part of a refund's contribution: from the refunded lines' shares (the
   * return's or the claim's with this contribution, or every line for a cancellation), else in
   * proportion to the promotions' amounts in the order.
   */
  async function partsOf(
    tx: Tx,
    order: MaterialsOrder,
    back: bigint,
    applied: Checkout['promotions'],
  ): Promise<Map<string, bigint>> {
    // TD-11: several returns and credits; the one whose contribution this is.
    const returned = await tx
      .select({ lines: commerceReturns.refundLines })
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.orderId, order.id),
          inArray(commerceReturns.kind, ['return', 'shortfall']),
        ),
      )
      .orderBy(desc(commerceReturns.createdAt));
    const [claimed] = await tx
      .select({ lines: materialsOrderClaims.refundLines })
      .from(materialsOrderClaims)
      .where(eq(materialsOrderClaims.orderId, order.id));
    for (const lines of [...returned.map((r) => r.lines), claimed?.lines, order.lines]) {
      if (!lines || contributionOf(lines as RefundLine[]) !== back) continue;
      const parts = sharesByPromotion(lines);
      if (!parts.has('')) return parts;
    }
    return giveBackSplit(applied, order.id, back);
  }

  /** A checkout that did not commit gives back what it reserved (best effort; Pricing sweeps). */
  const releasePromotions = (checkoutId: string) =>
    promotions.promotions.releaseNow(checkoutId).catch(() => 0);

  /** A5: counted where the refusal happens; a failure to count never costs the shopper. */
  const stockout = async (customerId: string, misses: StockoutMiss[]) => {
    if (misses.length === 0 || !deps.onStockout) return;
    await deps.onStockout(customerId, misses).catch(() => undefined);
  };
  const { audit, move, publish } = store;

  async function get(id: string, exec: Db | Tx = db): Promise<Checkout> {
    const [row] = await exec.select().from(commerceCheckouts).where(eq(commerceCheckouts.id, id));
    if (!row) throw notFound();
    return row;
  }

  async function lockCheckout(tx: Tx, id: string): Promise<Checkout> {
    const [row] = await tx
      .select()
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, id))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  const ordersOf = (checkoutId: string, exec: Db | Tx = db): Promise<MaterialsOrder[]> =>
    exec
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.checkoutId, checkoutId))
      .orderBy(materialsOrders.sellerOrgId, materialsOrders.id);

  /** Releases what a checkout that never committed holds (best effort; the sweep finishes). */
  async function releaseAll(refs: readonly string[]) {
    for (const ref of refs) {
      try {
        await stock.release(ref, null);
      } catch {
        // Expired or released already: the stock sweep covers the rest.
      }
    }
  }

  async function patchCheckout(tx: Tx, row: Checkout, set: Partial<Checkout>, action: string) {
    if (set.status && set.status !== row.status) CHECKOUT.assert(row.status, set.status);
    const [updated] = await tx
      .update(commerceCheckouts)
      .set({ ...set, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(commerceCheckouts.id, row.id))
      .returning();
    await audit(tx, null, action, { type: 'checkout', id: row.id }, { from: row.status });
    return updated!;
  }

  /** M2, M3: the share is held: its stock is sold, the seller is asked to accept (M4). */
  async function onHeld(tx: Tx, order: MaterialsOrder, holdId: string) {
    const aggregate = { type: 'materials_order', id: order.id };
    if (order.status !== 'pending_payment' || order.holdId !== holdId) {
      if (order.status === 'cancelled' || order.holdId !== holdId) {
        // Paid after the window closed, or a hold it never asked for: Finance refunds it (§7).
        await audit(tx, null, 'commerce.seller_order.hold_unmatched', aggregate, { holdId });
        // §11: nothing is sold for it; Ops see it beside Finance's break.
        await deps.recovery?.unmatched(
          tx,
          order,
          holdId,
          order.holdId !== holdId ? 'other_hold' : 'order_cancelled',
        );
      }
      return;
    }
    // A sample's stock was taken at checkout (samples.md S3); goods were reserved.
    const short: ShortLine[] = [];
    for (const line of order.lines.filter((l) => !l.sample)) {
      const ref = reservationRef(order.id, line.lineNo);
      try {
        await stock.sellIn(tx, ref, null);
      } catch (error) {
        if (!isCode(error, 'RESERVATION_RELEASED', 'NOT_FOUND')) throw error;
        // §11: the hold lapsed before the capture's event. Its stock is sold only if it can be
        // taken again under the offer's lock; else the line is short, and nothing of another
        // checkout's is touched.
        const retaken = await stock.retakeIn(tx, ref, null).then(
          () => true,
          (again: unknown) => {
            if (!isCode(again, 'OUT_OF_STOCK', 'OFFER_WITHDRAWN', 'NOT_FOUND')) throw again;
            return false;
          },
        );
        if (!retaken) short.push({ lineNo: line.lineNo, quantity: line.quantity });
        await audit(
          tx,
          null,
          retaken ? 'commerce.seller_order.stock_retaken' : 'commerce.seller_order.stock_short',
          aggregate,
          { lineNo: line.lineNo },
        );
      }
    }
    // §11: a short order is paid (its hold is held) and waits for the system's refund: its
    // seller is not asked to accept what it cannot supply.
    const refunded = short.length > 0 && deps.recovery !== undefined;
    const now = clock.now();
    // C3: the window in force at the payment.
    const acceptBy = acceptDeadline(now, deps.settings.at(ACCEPT_HOURS, now) * 3_600_000);
    const row = await move(tx, order, 'paid', null, { acceptBy });
    if (refunded) await deps.recovery!.short(tx, row, short);
    else {
      await publish(tx, SellerOrderPaidV1, {
        orderId: row.id,
        checkoutId: row.checkoutId!,
        customerId: row.customerId,
        sellerOrgId: row.sellerOrgId,
        acceptBy: acceptBy.toISOString(),
      });
    }
    const checkout = await lockCheckout(tx, order.checkoutId!);
    // purchasing.md P15: a business's order, paid, has its numbered purchase order.
    await deps.purchaseOrders?.paid(tx, row, checkout);
    if (checkout.status !== 'pending_payment') return;
    const paid = await patchCheckout(
      tx,
      checkout,
      { status: 'paid', paidAt: now },
      'commerce.checkout.paid',
    );
    // A shared cart its customer took is bought (shared-carts.md §3).
    await markSharesBought(tx, paid.customerId, now, deps.settings.at(SHARED_CART_BOUGHT_DAYS));
    // An RFQ's checkout orders it (rfqs.md R6).
    await deps.rfqs?.onPaid(tx, paid);
    // The lender's drawdown that paid it is paid (trade-credit.md TC4).
    if (paid.payWith === 'trade_credit') await deps.tradeCredit?.onCheckoutPaid(tx, paid.id);
    // Its promotions' reservations become spend (promotions.md P4); a coupon used is done with,
    // so the next cart starts without it.
    await promotions.promotions.confirm(tx, paid.id);
    // A seller's coupon is no {Brand} promotion of the checkout: Pricing names it (S4).
    const used = [
      ...paid.promotions.flatMap((p) => (p.code ? [p.code] : [])),
      ...((await promotions.promotions.codesOf?.(tx, paid.id)) ?? []),
    ];
    if (used.length > 0) {
      await tx
        .delete(commerceCartCoupons)
        .where(
          and(
            eq(commerceCartCoupons.customerId, paid.customerId),
            inArray(commerceCartCoupons.code, used),
          ),
        );
    }
    const orders = await ordersOf(paid.id, tx);
    // M3: what this checkout bought leaves the cart; lines added since stay. A job's purchase
    // was never in the cart (procurement.md §4).
    const bought = orders.flatMap((o) => o.lines.filter((l) => !l.sample).map((l) => l.variantId));
    // Nor was an RFQ's order or a call-off (rate-agreements.md A6).
    await deps.callOffs?.onPaid(tx, paid);
    const fromCart = paid.rfqId === null && paid.callOffId === null;
    if (paid.projectId === null && fromCart && bought.length > 0) {
      await tx
        .delete(commerceCartLines)
        .where(
          and(
            eq(commerceCartLines.customerId, paid.customerId),
            inArray(commerceCartLines.variantId, bought),
          ),
        );
    }
    // And the samples it bought leave the sample box (samples.md S2).
    await samples.bought(
      tx,
      paid.customerId,
      orders.flatMap((o) => o.lines.filter((l) => l.sample).map((l) => l.variantId)),
    );
    // v2 names {Brand}'s contribution for the promotion KPIs (kpis.md §1.1).
    await publish(tx, CheckoutPaidV2, {
      checkoutId: paid.id,
      customerId: paid.customerId,
      orderIds: orders.map((o) => o.id),
      totalPaise: String(paid.totalPaise),
      payPaise: String(paid.totalPaise - paid.discountPaise + paid.installationPaise),
      discountPaise: String(paid.discountPaise),
    });
  }

  /** M3: the window closed unpaid: the order cancelled, its stock released, the checkout lapsed. */
  async function onExpired(
    tx: Tx,
    order: MaterialsOrder,
    intentId: string,
    cause: LapseCause = PAYMENT_LAPSED,
  ) {
    if (order.status !== 'pending_payment' || order.intentId !== intentId) return;
    await move(tx, order, 'cancelled', cause.actor, {
      cancelReason: cause.reason,
      cancelledBy: cause.by,
    });
    for (const line of order.lines.filter((l) => !l.sample)) {
      try {
        await stock.releaseIn(tx, reservationRef(order.id, line.lineNo), null, 'expiry');
      } catch (error) {
        if (!isCode(error, 'NOT_FOUND', 'RESERVATION_SOLD')) throw error;
      }
    }
    await samples.giveBack(tx, order);
    // Its purchase order's draft never took a number (purchasing.md P15).
    await deps.purchaseOrders?.lapsed(tx, order.id);
    const checkout = await lockCheckout(tx, order.checkoutId!);
    if (checkout.status !== 'pending_payment') return;
    const lapsed = await patchCheckout(
      tx,
      checkout,
      { status: 'lapsed', lapsedAt: clock.now() },
      'commerce.checkout.lapsed',
    );
    await promotions.promotions.release(tx, lapsed.id);
    // Its drawdown lapses with it: nothing was taken from the line (trade-credit.md TC5).
    if (lapsed.payWith === 'trade_credit') {
      await deps.tradeCredit?.onCheckoutLapsed(tx, lapsed.id);
    }
    // Its orders' exposure on the supplier's credit is given back, and the approval it used (SC3).
    if (lapsed.payWith === 'supplier_credit') await deps.supplierCredit?.lapsed(tx, lapsed.id);
    // An RFQ's checkout lapsed: the RFQ takes orders again (rfqs.md R6).
    await deps.rfqs?.onLapsed(tx, lapsed);
    // A call-off's checkout lapsed: a draft again, its agreed units free (rate-agreements.md A7).
    await deps.callOffs?.onLapsed(tx, lapsed);
    // The approval it used stands again while its days last (purchasing.md P11).
    await deps.purchaseApprovals?.released(tx, lapsed.id);
    await publish(tx, CheckoutLapsedV1, {
      checkoutId: lapsed.id,
      customerId: lapsed.customerId,
    });
  }

  /** financing.md §5: the aggregator's plan for this issuer and length, with its rate now. */
  async function emiPlanOf(chosen: { issuer: string; tenureMonths: number }) {
    const options = await payments.checkoutOptions();
    const plan = options.emiPlans.find(
      (p) => p.issuer === chosen.issuer && p.tenureMonths === chosen.tenureMonths,
    );
    if (!plan || plan.annualRateBps === 0) throw emiPlanUnknown();
    return plan;
  }

  /**
   * TC3: a checkout paid by trade credit is the business's (bought for it, by one of its owners),
   * never with a no-cost EMI plan, and its accepted line can pay it now (TC5). WC4: never for
   * goods of a seller the customer belongs to, so a line is not drawn to pay oneself.
   */
  async function creditFor(
    source: CheckoutSource,
    sellerOrgIds: ReadonlySet<string>,
    payPaise: bigint,
    emi: boolean,
  ): Promise<TradeCreditDraw> {
    if (!deps.tradeCredit) {
      throw new AppError('FINANCING_UNAVAILABLE', 503, 'Trade credit is unavailable just now.');
    }
    if (!source.buyer) {
      throw new AppError(
        'TRADE_CREDIT_BUSINESS',
        422,
        'Choose your business in the cart to pay with its trade credit.',
      );
    }
    if (!(source.ownerOrgIds ?? []).includes(source.buyer.orgId)) {
      throw new AppError(
        'TRADE_CREDIT_OWNER',
        403,
        'Only the business’s owners pay with its trade credit.',
      );
    }
    if (emi) {
      throw new AppError('TRADE_CREDIT_EMI', 422, 'Trade credit is not paid with an EMI plan.');
    }
    if ((source.ownSellerOrgIds ?? []).some((orgId) => sellerOrgIds.has(orgId))) {
      throw new AppError(
        'TRADE_CREDIT_OWN_GOODS',
        422,
        'Trade credit does not pay for goods your own organisations sell.',
      );
    }
    return deps.tradeCredit.prepareDraw(source.buyer.orgId, payPaise);
  }

  /**
   * The network half of a checkout (ADR-0023), from the cart or a project's list: the lines priced
   * again for the site (M1), their stock held (M3), the intent opened with a share per seller order
   * (M2). Whatever fails after a reservation releases the reservations taken.
   */
  async function prepareFrom(source: CheckoutSource, actor: Actor): Promise<PreparedCheckout> {
    const { customerId, site, buyer } = source;
    // material-bank-transfer.md T2: switched on for this buyer, and never with an EMI plan, asked
    // before anything is priced or held; its minimum once the amount is known, below.
    const transfer = source.payWith === 'bank_transfer';
    const transferScope = buyer ? `party:${buyer.orgId}` : undefined;
    const transferRule = (payPaise: bigint) =>
      assertTransferAllowed({
        enabled: deps.settings.at(TRANSFER_ENABLED, clock.now(), transferScope),
        minPaise: BigInt(deps.settings.at(TRANSFER_MIN, clock.now(), transferScope)),
        payPaise,
        emi: source.emiPlan !== undefined,
      });
    if (transfer) transferRule(BigInt(deps.settings.at(TRANSFER_MIN, clock.now(), transferScope)));
    // supplier-credit.md D5: the switch, the business, who places it and what it is not paid with,
    // asked before anything is priced or held.
    const onCredit = source.payWith === 'supplier_credit';
    if (onCredit) {
      assertCreditRequest({
        enabled: deps.supplierCredit !== undefined && deps.settings.at(CREDIT_ENABLED, clock.now()),
        buyerOrgId: buyer?.orgId ?? null,
        placeOrgIds: source.placeOrgIds ?? [],
        emi: source.emiPlan !== undefined,
        deposit: source.deposit !== undefined,
        sharedTrip: source.sharedTrip !== undefined,
      });
    }
    // shared-transport.md §7 item 10: a shared trip's day is fixed at checkout and a transfer may
    // arrive up to three days later, when no stop could be ready for it; never the two together.
    if (transfer && source.sharedTrip) {
      throw new AppError(
        'SHARED_TRIP_UNAVAILABLE',
        409,
        'Sharing one vehicle is not on offer for an order paid by bank transfer; check out without it.',
        { reasons: [] },
      );
    }
    // partial-payments.md D1: a deposit is asked of this buyer, at a percentage on offer, and
    // never beside another way to pay: refused before anything is priced or held.
    if (source.deposit && !deps.deposits) {
      throw new AppError('DEPOSIT_UNAVAILABLE', 422, 'Paying a deposit is not on offer.');
    }
    const depositChoice =
      source.deposit && deps.deposits
        ? deps.deposits.choose({
            buyerOrgId: buyer?.orgId ?? null,
            percentBps: source.deposit.percentBps,
            emi: source.emiPlan !== undefined,
            tradeCredit: source.payWith === 'trade_credit',
            bankTransfer: transfer,
          })
        : null;
    const pickup = [...new Set(source.pickupLocationIds ?? [])].sort();
    // buyer-transport.md T11: the ways chosen, one per consignment, refused before pricing.
    const choices = choicesOf(source.transport ?? []);
    // seller-promotions.md S4: the sellers' own discounts come off the lines first, with the
    // code in the cart; {Brand}'s promotions below see the discounted lines.
    const { lines, quotes, priced, sellers, sharedTrip } = await pricing.price(
      buyer,
      source.wanted,
      site,
      new Set(pickup),
      source.applyPromotions
        ? { customerId, coupon: await promotions.coupon(customerId) }
        : undefined,
      source.sharedTrip ? 'apply' : undefined,
      choices,
      // price-levels.md L5: the buyer's spend with each seller, as the cart read it.
      customerId,
    );
    // E4: collected only from a location the cart's goods ship from, and (T10) whose seller's
    // card offers a pickup.
    assertPickupOffered(
      pickup,
      lines.map((l) => ({ locationId: l.location?.id ?? null, sample: l.sample })),
    );
    const refusedPickups = pickup.filter((id) =>
      [...quotes.values()].some((q) => q.locationId === id && q.pickupOffered === false),
    );
    if (refusedPickups.length > 0) {
      throw new AppError('PICKUP_NOT_OFFERED', 422, 'This seller does not offer a store pickup.', {
        locationIds: refusedPickups,
      });
    }
    if (!priced) {
      await stockout(
        customerId,
        lines.flatMap((l) =>
          l.offer && l.problems.length === 1 && l.problems[0] === 'out_of_stock'
            ? [{ offerId: l.offer.id, sellerOrgId: l.offer.sellerOrgId, units: l.quantity }]
            : [],
        ),
      );
      throw new AppError('CART_INVALID', 422, 'Some items cannot be bought now; see the cart.', {
        lines: lines
          .filter((l) => l.problems.length > 0)
          .map((l) => ({ variantId: l.variantId, problems: l.problems })),
      });
    }
    // T11: each way chosen is on offer at the total shown, for a carded seller's consignment.
    for (const [key, choice] of choices) {
      const quote = quotes.get(key);
      if (!quote?.transport) {
        throw transportInvalid('Choose a way only for a delivery whose seller offers a choice.');
      }
      assertChoice(quote.transport.options, choice);
    }
    deps.vehicles?.assertCheckout(buyer?.orgId ?? null, quotes);
    // shared-transport.md S3: the trip chosen is the one shown, before anything is held.
    const trip = source.sharedTrip ? assertSharedTrip(sharedTrip ?? null, source.sharedTrip) : null;
    // N1–N3: the ticked installations, priced again for the site, each a quick job of its own.
    // By job id, the order `pay` opens the shares in again so Payments replays the intent.
    const installs = (
      source.withInstallations ? await installations.prepare(customerId, lines, site, buyer) : []
    ).sort((a, b) => a.job.jobId.localeCompare(b.job.jobId));
    // purchasing.md P6: an installation is a quick job at one of the customer's own addresses; a
    // business's site is not one, so its purchase takes none (refused before anything is held).
    if (installs.length > 0 && source.procurementContextId) {
      throw new AppError(
        'INSTALLATION_NOT_AT_SITE',
        422,
        'Installation cannot be bought with a purchase for a business’s site; take it off first.',
      );
    }
    // purchasing.md P12, P13: whatever path it came by (the cart, an RFQ's order, a job's
    // purchase; a reorder and an order bought again end in the cart's), a purchase for a business
    // whose policy asks for approval is placed only as it was approved: asked here, of what was
    // just priced, before any stock is held, a promotion reserved or an intent opened.
    // Batch 10 review M2: a call-off is placed with its own approval only.
    const subject = source.callOffId
      ? { kind: 'call_off' as const, id: source.callOffId, revision: null }
      : undefined;
    const approvalId =
      buyer && deps.purchaseApprovals
        ? await deps.purchaseApprovals.check(
            buyer.orgId,
            placementOfCheckout(source, priced),
            subject,
          )
        : null;
    // purchasing.md B3: an approval given for exactly this, which the policy no longer asks for,
    // is used up with it all the same.
    const spareApprovalId =
      buyer && approvalId === null && deps.budgets && deps.purchaseApprovals
        ? await deps.purchaseApprovals.unneeded(
            buyer.orgId,
            placementOfCheckout(source, priced),
            subject,
          )
        : null;
    // purchasing.md B5: and it fits its site's budgets, the approval it uses set aside; asked
    // again under the site's lock when it commits.
    if (buyer && deps.budgets) {
      const paths = new Map(lines.map((l) => [l.variantId, l.variant?.categoryPath ?? []]));
      const orders = priced.orders.map((o) => ({ ...o, lines: o.priced.lines }));
      await deps.budgets.preflight(
        buyer.orgId,
        { procurementContextId: source.procurementContextId ?? null, rfqId: source.rfqId ?? null },
        chargeOrdersOf(orders, paths),
        approvalId ?? spareApprovalId,
      );
    }
    const installPaise = installs.reduce((sum, i) => sum + i.job.holdPaise, 0n);
    const checkoutId = newId('chk');
    const orderIds = new Map(priced.orders.map((o) => [o.key, newId('mto')]));
    // Q4: the time to pay (`checkout.payment.window_minutes`, configuration.md S3) and the stock
    // hold read at one instant, so the stock never lapses before the payment can.
    const opened = clock.now();
    const windowMinutes = deps.settings.at(PAYMENT_WINDOW, opened);
    const graceMinutes = deps.settings.at(STOCK_HOLD_GRACE, opened);
    // material-bank-transfer.md T3, T4: a transfer's account stays open its own window, and its
    // stock is held for all of it (or only the card's time to pay) and the grace.
    const { holdMinutes, payBy } = transfer
      ? transferTimes({
          opened,
          windowHours: deps.settings.at(TRANSFER_WINDOW_HOURS, opened, transferScope),
          holdStock: deps.settings.at(TRANSFER_HOLD_STOCK, opened, transferScope),
          cardWindowMinutes: windowMinutes,
          graceMinutes,
        })
      : {
          holdMinutes: windowMinutes + graceMinutes,
          payBy: new Date(opened.getTime() + windowMinutes * 60_000),
        };
    const refs: string[] = [];
    // financing.md §4: the no-cost EMI plan, at the aggregator's rate now.
    const plan = source.emiPlan ? await emiPlanOf(source.emiPlan) : null;
    if (plan && !source.applyPromotions) throw noCostUnavailable();
    // P4: what the cart's promotions give is reserved before anything else is held; a promotion
    // gone or used up since the cart was shown refuses the checkout, and the cart shows why.
    const promotion = source.applyPromotions
      ? (
          await promotions.forCart(
            customerId,
            { lines, priced, sellers },
            plan
              ? { tenureMonths: plan.tenureMonths, annualRateBps: plan.annualRateBps }
              : undefined,
            source.ownSellerOrgIds,
          )
        ).evaluation
      : null;
    if (plan && !promotion?.applied.some((a) => a.kind === 'no_cost_emi')) {
      throw noCostUnavailable();
    }
    // P1: the customer pays what they were shown, or is shown the new price first.
    const payPaise = priced.totals.totalPaise - (promotion?.discountPaise ?? 0n) + installPaise;
    if (plan && payPaise < plan.minAmountPaise) throw emiPlanUnknown();
    const emiPlan: CheckoutEmiPlan | null = plan
      ? {
          issuer: plan.issuer,
          tenureMonths: plan.tenureMonths,
          annualRateBps: plan.annualRateBps,
          monthlyPaise: String(instalmentPaise(payPaise, plan)),
        }
      : null;
    if (transfer) transferRule(payPaise);
    if (source.expectedPayPaise !== undefined && source.expectedPayPaise !== payPaise) {
      throw new AppError('PRICE_CHANGED', 409, 'The price changed since you saw it.', {
        payPaise: String(payPaise),
        discountPaise: String(promotion?.discountPaise ?? 0n),
      });
    }
    // supplier-credit.md D5, D6, D9: one supplier's goods with nothing credit cannot pay for, on an
    // account that takes the amount; asked before anything is held or opened at Payments.
    const supplierCredit =
      onCredit && buyer && deps.supplierCredit
        ? await deps.supplierCredit.preflight({
            buyerOrgId: buyer.orgId,
            supplierOrgId: creditSupplierOf({
              orders: priced.orders.map((o) => ({ sellerOrgId: o.sellerOrgId, sample: o.sample })),
              installations: installs.length,
              promotionsApplied: (promotion?.applied.length ?? 0) > 0,
            }),
            amountPaise: payPaise,
            overLimitId: source.overLimitId ?? null,
          })
        : null;
    // trade-credit.md TC3, TC5: the business's line, checked for this amount before anything is
    // held; the lender pays the intent instead of the customer.
    const credit =
      source.payWith === 'trade_credit'
        ? {
            draw: await creditFor(
              source,
              new Set(lines.flatMap((l) => (l.offer ? [l.offer.sellerOrgId] : []))),
              payPaise,
              plan !== null,
            ),
            amountPaise: payPaise,
          }
        : null;
    // partial-payments.md D2: each supplier order's deposit and balance, of what it costs the
    // buyer after {Brand}'s promotion; none large enough refuses before anything is held.
    const deposit =
      depositChoice && deps.deposits
        ? deps.deposits.allocate(
            depositChoice,
            priced.orders.map((o) => ({
              orderId: orderIds.get(o.key)!,
              holdPaise: o.holdPaise,
              contributionPaise: promotion?.orderContributions.get(o.key) ?? 0n,
              sample: o.sample,
              deliveryMode: o.deliveryMode,
            })),
          )
        : null;
    // The sellers' discounts are reserved with {Brand}'s, under the same row locks (P4, S6).
    const applied = [...(sellers?.applied ?? []), ...(promotion?.applied ?? [])].map((a) => ({
      promotionId: a.promotionId,
      amountPaise: a.amountPaise,
    }));
    await promotions.promotions.reserve(checkoutId, customerId, applied);
    // An accepted bid's lines were bid for their quantity (rfqs.md Q6).
    const bidOffers = new Set(
      lines.filter((l) => l.unitPricePaise !== undefined).map((l) => l.offerId),
    );
    try {
      for (const order of priced.orders) {
        const orderId = orderIds.get(order.key)!;
        // Samples come from their own stock, taken when the checkout commits (samples.md S3).
        for (const line of order.priced.lines.filter((l) => !l.sample)) {
          const ref = reservationRef(orderId, line.lineNo);
          await stock
            .reserve(
              {
                offerId: line.priceItemId,
                quantity: line.quantity,
                ref,
                holdMinutes,
                anyQuantity: bidOffers.has(line.priceItemId),
                ...(transfer ? { transfer: true } : {}),
              },
              actor,
            )
            .catch(async (error: unknown) => {
              // Another shopper took the stock after the cart was priced (A5).
              const offer = lines.find((l) => l.offer?.id === line.priceItemId)?.offer;
              if (offer && isCode(error, 'OUT_OF_STOCK')) {
                const miss = { offerId: offer.id, sellerOrgId: offer.sellerOrgId };
                await stockout(customerId, [{ ...miss, units: line.quantity }]);
              }
              throw error;
            });
          refs.push(ref);
        }
      }
      const intent = await payments.createSplitIntent(
        {
          customerRef: customerId,
          purposeRef: checkoutId,
          expiresAt: payBy,
          ...(plan ? { emi: { tenureMonths: plan.tenureMonths, issuer: plan.issuer } } : {}),
          ...(credit ? { lender: true } : {}),
          ...(transfer ? { bankTransfer: true } : {}),
          ...(supplierCredit ? { supplierCredit: true } : {}),
          shares: [
            ...priced.orders.map((o) => ({
              purposeRef: orderIds.get(o.key)!,
              // D2: an order on deposit opens its hold with the deposit (and {Brand}'s whole
              // contribution); its balance tops the same hold up later (D4).
              amountPaise:
                o.holdPaise - (deposit?.orders.get(orderIds.get(o.key)!)?.balancePaise ?? 0n),
              contributionPaise: promotion?.orderContributions.get(o.key) ?? 0n,
            })),
            // An installation's hold is a quick job's (installation.md §6).
            ...installs.map((i) => ({
              purposeRef: i.job.jobId,
              amountPaise: i.job.holdPaise,
              purpose: 'quick_job' as const,
            })),
          ],
        },
        paymentsKey(checkoutId, 'pay'),
      );
      return {
        checkoutId,
        customerId,
        buyer,
        projectId: source.projectId ?? null,
        wantedBy: source.wantedBy ?? null,
        procurementContextId: source.procurementContextId ?? null,
        site,
        delivery: source.delivery,
        lines,
        priced,
        quotes,
        orderIds,
        intent,
        refs,
        promotion,
        sellers: sellers ?? null,
        installations: installs,
        rfqId: source.rfqId ?? null,
        callOffId: source.callOffId ?? null,
        labels: source.labels ?? { clientLabel: null, projectLabel: null },
        pickupLocationIds: pickup,
        emiPlan,
        credit,
        bankTransfer: transfer,
        supplierCredit,
        approvalId,
        spareApprovalId,
        sharedTrip: trip,
        deposit,
      };
    } catch (error) {
      await releaseAll(refs);
      if (applied.length > 0) await releasePromotions(checkoutId);
      throw error;
    }
  }

  /**
   * The cart's site: one of the customer's own addresses, or (purchasing.md P6) a site of the
   * business the cart is bought for, which must be that business's open site with an address.
   */
  async function siteFor(
    customerId: string,
    buyer: TradeBuyer | null,
    input: Pick<CheckoutRequest, 'addressId' | 'procurementContextId'>,
  ): Promise<Site> {
    const { addressId, procurementContextId } = input;
    if ((addressId === undefined) === (procurementContextId === undefined)) {
      throw new AppError(
        'SITE_NOT_FOUND',
        422,
        'Choose one of your own addresses, or a site of the business you buy for.',
      );
    }
    if (addressId !== undefined) return pricing.site(customerId, addressId);
    if (!buyer || !deps.contexts) {
      throw new AppError('CONTEXT_INVALID', 422, 'Choose an open site of the business.');
    }
    const { address } = await deps.contexts.siteOf(buyer.orgId, procurementContextId!);
    return pricing.siteAt(address);
  }

  /**
   * §11: Payments' word on an order's hold, applied as its event would have been, in a
   * transaction of its own under the order's lock: asked by the recovery sweep for a checkout
   * that heard nothing, when its customer gives the checkout up, and after a credit checkout
   * commits. Idempotent by state, so the event arriving later changes nothing.
   */
  const confirmOrder = (
    orderId: string,
    /** `not_held`: the intent was captured, yet this order's hold holds nothing now. */
    outcome: 'held' | 'expired' | 'not_held',
    cause?: LapseCause,
  ): Promise<void> =>
    db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(materialsOrders)
        .where(eq(materialsOrders.id, orderId))
        .for('update');
      if (!order || order.kind !== 'marketplace') return;
      if (outcome === 'held') return onHeld(tx, order, order.holdId);
      const waiting = order.status === 'pending_payment';
      await onExpired(tx, order, order.intentId, cause);
      // Cancelled like a lapse, and Ops see why, in the one transaction.
      if (outcome === 'not_held' && waiting) {
        await deps.recovery?.unmatched(tx, order, order.holdId, 'not_held');
      }
    });

  return {
    get,
    ordersOf,

    /** The customer's own checkout; another's looks absent. */
    async ofCustomer(customerId: string, id: string): Promise<Checkout> {
      const row = await get(id);
      if (row.customerId !== customerId) throw notFound();
      return row;
    },

    /** The customer's checkouts, newest first; by their labels when asked (trade-extras.md E1). */
    listForCustomer: (
      customerId: string,
      filter: { client?: string | undefined; project?: string | undefined } = {},
    ) =>
      db
        .select()
        .from(commerceCheckouts)
        .where(
          and(
            eq(commerceCheckouts.customerId, customerId),
            filter.client ? eq(commerceCheckouts.clientLabel, filter.client) : undefined,
            filter.project ? eq(commerceCheckouts.projectLabel, filter.project) : undefined,
          ),
        )
        .orderBy(desc(commerceCheckouts.createdAt))
        .limit(100),

    /** What the paid checkouts bought for a business since then came to (trade-accounts.md Q2). */
    async tradeSpend(orgId: string, since: Date): Promise<bigint> {
      const [row] = await db
        .select({ paise: sum(commerceCheckouts.goodsPaise) })
        .from(commerceCheckouts)
        .where(
          and(
            eq(commerceCheckouts.buyerOrgId, orgId),
            eq(commerceCheckouts.status, 'paid'),
            gte(commerceCheckouts.paidAt, since),
          ),
        );
      return BigInt(row?.paise ?? 0);
    },

    /**
     * E5: what those checkouts bought in goods that stuck: released seller orders only, less their
     * refunded claims and returns (as V5 counts them); a cancelled or refunded order counts nothing.
     */
    async releasedTradeSpend(orgId: string, since: Date): Promise<bigint> {
      const [row] = await db
        .select({
          paise: sql<
            string | null
          >`sum(greatest(${materialsOrders.amountPaise} - coalesce(${materialsOrderClaims.refundPaise}, 0) - coalesce(${commerceReturns.refundPaise}, 0), 0))`,
        })
        .from(materialsOrders)
        .innerJoin(commerceCheckouts, eq(materialsOrders.checkoutId, commerceCheckouts.id))
        // One claim and one return at most per order: both are unique on it.
        .leftJoin(
          materialsOrderClaims,
          and(
            eq(materialsOrderClaims.orderId, materialsOrders.id),
            inArray(materialsOrderClaims.status, [...CLAIM_REFUNDED]),
          ),
        )
        .leftJoin(
          commerceReturns,
          and(
            eq(commerceReturns.orderId, materialsOrders.id),
            eq(commerceReturns.outcome, 'refund'),
            inArray(commerceReturns.status, [...RETURN_REFUNDED]),
          ),
        )
        .where(
          and(
            eq(commerceCheckouts.buyerOrgId, orgId),
            eq(commerceCheckouts.status, 'paid'),
            gte(commerceCheckouts.paidAt, since),
            eq(materialsOrders.status, 'released'),
          ),
        );
      return BigInt(row?.paise ?? 0);
    },

    /**
     * The cart's checkout: its lines, to one of the customer's addresses or a site of the business
     * it is bought for (purchasing.md P6), for whom the cart is bought, checked against the
     * customer's memberships now (trade-accounts.md T1). A cart that carries a business's BOQ rows
     * or names its site is bought for that business by one who may place its purchases (P5).
     */
    async prepare(
      customerId: string,
      input: CheckoutRequest,
      actor: Actor,
      memberOrgIds: readonly string[] = [],
      ownerOrgIds: readonly string[] = [],
      /** The businesses whose purchases the session may place (`org:purchases:place`). */
      placeOrgIds: readonly string[] = [],
    ): Promise<PreparedCheckout> {
      const lines = await cart.lines(customerId);
      // boq.md B8: each line's BOQ rows, frozen into its order line as `sources`. A line holds at
      // least its rows' units (the cart keeps it so, B10); one that does not is never frozen.
      const sources = await sourcesOfLines(
        db,
        lines.map((l) => l.id),
      );
      assertLineage(lines, sources);
      const wanted = [
        ...lines.map((l) => ({
          variantId: l.variantId,
          offerId: l.offerId,
          quantity: l.quantity,
          ...(sources.has(l.id) ? { sources: sources.get(l.id) } : {}),
        })),
        // The sample box (samples.md S2): bought with the goods, in seller orders of its own.
        ...(await samples.wanted(customerId)),
      ];
      if (wanted.length === 0) throw new AppError('CART_EMPTY', 422, 'The cart is empty.');
      // samples.md S9: no sample of a seller the customer belongs to.
      await samples.assertNotOwn(customerId, memberOrgIds);
      const buyer = await buyers.forCheckout(customerId, memberOrgIds);
      // P5: asked before anything is priced or held, so a refusal leaves the cart as it was.
      await assertBusinessPurchase(db, {
        boqIds: [...sources.values()].flatMap((rows) => rows.map((r) => r.boqId)),
        buyerOrgId: buyer?.orgId ?? null,
        forSite: input.procurementContextId !== undefined,
        placeOrgIds,
      });
      const site = await siteFor(customerId, buyer, input);
      // cities.md C4: no new checkout to a city that is planned or paused.
      await deps.ports?.takesWork?.(site);
      return prepareFrom(
        {
          customerId,
          wanted,
          site,
          buyer,
          procurementContextId: input.procurementContextId ?? null,
          labels: {
            clientLabel: label(input.clientLabel),
            projectLabel: label(input.projectLabel),
          },
          pickupLocationIds: input.pickupLocationIds,
          applyPromotions: true,
          ownSellerOrgIds: memberOrgIds,
          withInstallations: true,
          expectedPayPaise:
            input.expectedPayPaise === undefined ? undefined : BigInt(input.expectedPayPaise),
          ...(input.emiPlan ? { emiPlan: input.emiPlan } : {}),
          ...(input.payWith === 'trade_credit'
            ? { payWith: 'trade_credit' as const, ownerOrgIds }
            : input.payWith === 'bank_transfer'
              ? { payWith: 'bank_transfer' as const }
              : input.payWith === 'supplier_credit'
                ? {
                    payWith: 'supplier_credit' as const,
                    placeOrgIds,
                    overLimitId: input.overLimitId,
                  }
                : {}),
          ...(input.sharedTrip
            ? { sharedTrip: { tripFreightPaise: BigInt(input.sharedTrip.tripFreightPaise) } }
            : {}),
          ...(input.transport ? { transport: input.transport } : {}),
          ...(input.deposit ? { deposit: input.deposit } : {}),
          delivery: {
            contactName: input.contact.name.trim(),
            contactPhone: input.contact.phone,
            floor: input.floor?.trim() || null,
            note: input.note?.trim() || null,
          },
        },
        actor,
      );
    },

    prepareFrom,

    /**
     * FG-13 (buyer-extras.md DL3): an unpaid personal checkout's lines after an edit, priced,
     * held and opened again as a new checkout to the same address, contact and labels, exactly as
     * a checkout from the cart is (its promotions, freight and stock). The caller gave the old one
     * up first.
     */
    async prepareEdited(
      checkout: Checkout,
      wanted: readonly WantedLine[],
      actor: Actor,
      memberOrgIds: readonly string[] = [],
    ): Promise<PreparedCheckout> {
      const site = await pricing.site(checkout.customerId, checkout.addressId);
      await deps.ports?.takesWork?.(site);
      return prepareFrom(
        {
          customerId: checkout.customerId,
          wanted,
          site,
          buyer: null,
          delivery: checkout.delivery,
          labels: { clientLabel: checkout.clientLabel, projectLabel: checkout.projectLabel },
          pickupLocationIds: checkout.pickupLocationIds,
          applyPromotions: true,
          ownSellerOrgIds: memberOrgIds,
          withInstallations: false,
        },
        actor,
      );
    },

    /** A prepared checkout that did not commit lets its stock and promotions go at once. */
    async abandon(prepared: PreparedCheckout) {
      await releaseAll(prepared.refs);
      if (prepared.promotion?.applied.length || prepared.sellers?.applied.length) {
        await releasePromotions(prepared.checkoutId);
      }
    },

    /** The checkout's commit: it and its seller orders, frozen, waiting for payment (M1). */
    async commit(tx: Tx | IdempotencyTx, prepared: PreparedCheckout, actor: Actor) {
      const t = tx as Tx;
      const now = clock.now();
      const { priced, site, buyer } = prepared;
      const holdOf = new Map(prepared.intent.holds.map((h) => [h.purposeRef, h.holdId]));
      // boq.md B8, purchasing.md P9: the cart's BOQ rows frozen below are still on the buyer's
      // cart, asked under its lock: a take of a saved purchase, or a BOQ's add, may have moved
      // one since the cart was read, and a row is never bought from two carts. An RFQ's rows
      // were never in the cart (rfqs.md §10).
      const frozen =
        prepared.rfqId === null
          ? priced.orders.flatMap((o) => o.priced.lines.flatMap((l) => l.sources ?? []))
          : [];
      if (frozen.length > 0) {
        await lockCart(t, prepared.customerId);
        if (!(await stillCarted(t, prepared.customerId, frozen))) throw lineageInvalid();
      }
      // purchasing.md P12: the approval is used up with the checkout it lets through, under its
      // lock: withdrawn, expired or used by another checkout since it was read refuses this one.
      if (prepared.approvalId !== null) {
        const gate = deps.purchaseApprovals;
        await gate?.consume(t, prepared.approvalId, prepared.checkoutId, actor);
      }
      const [checkout] = await t
        .insert(commerceCheckouts)
        .values({
          id: prepared.checkoutId,
          customerId: prepared.customerId,
          addressId: site.id,
          city: site.city,
          pincode: site.pincode,
          siteStateCode: site.siteStateCode,
          delivery: prepared.delivery,
          buyerOrgId: buyer?.orgId ?? null,
          projectId: prepared.projectId,
          procurementContextId: prepared.procurementContextId,
          buyer: buyer && {
            legalName: buyer.legalName,
            gstin: buyer.gstin,
            address: buyer.address,
            tier: buyer.tier,
          },
          taxablePaise: priced.totals.taxablePaise,
          gstPaise: priced.totals.gstPaise,
          // §4.2 (R3-16): the goods' levies besides GST, in `goodsPaise`; 0 without one.
          levyPaise: priced.totals.levyPaise ?? 0n,
          goodsPaise: priced.totals.goodsPaise,
          freightPaise: priced.totals.freightPaise,
          freightGstPaise: priced.totals.freightGstPaise,
          totalPaise: priced.totals.totalPaise,
          discountPaise: prepared.promotion?.discountPaise ?? 0n,
          installationPaise: prepared.installations.reduce((sum, i) => sum + i.job.holdPaise, 0n),
          rfqId: prepared.rfqId,
          callOffId: prepared.callOffId,
          clientLabel: prepared.labels.clientLabel,
          projectLabel: prepared.labels.projectLabel,
          pickupLocationIds: prepared.pickupLocationIds,
          promotions: prepared.promotion
            ? checkoutPromotionsOf(prepared.promotion, prepared.orderIds)
            : [],
          emiPlan: prepared.emiPlan,
          payWith: prepared.credit
            ? 'trade_credit'
            : prepared.supplierCredit
              ? 'supplier_credit'
              : prepared.bankTransfer
                ? 'bank_transfer'
                : 'checkout',
          intentId: prepared.intent.intentId,
          status: 'pending_payment',
          expiresAt: prepared.intent.expiresAt,
          pricingVersion: priced.orders[0]!.priced.pricingVersion,
          pricedAt: now,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      const sellerState = new Map(
        prepared.lines.map((l) => [l.offer!.sellerOrgId, l.seller!.gstStateCode]),
      );
      const sampleLines = priced.orders.filter((o) => o.sample).flatMap((o) => o.priced.lines);
      // S2: none already in another checkout of the customer's waiting for payment.
      await samples.assertNotPending(
        t,
        prepared.customerId,
        sampleLines.map((l) => l.variantId),
      );
      // S3: one of each sample from its seller's sample stock, or the checkout does not commit.
      await samples.take(
        t,
        sampleLines.map((l) => l.priceItemId),
      );
      const rows: MaterialsOrder[] = [];
      for (const order of priced.orders) {
        const id = prepared.orderIds.get(order.key)!;
        const holdId = holdOf.get(id);
        // Each line keeps its share of the promotions, by promotion; the order, their sum
        // (promotions.md §2), so a refund gives each promotion back its own part (P5).
        const shares = prepared.promotion?.lineDiscounts;
        const lines = order.priced.lines.map((line) => {
          const key = promoLineKey(order.key, line.variantId);
          const share = shares?.get(key) ?? 0n;
          if (share <= 0n) return line;
          const byPromotion = (prepared.promotion?.applied ?? []).flatMap((a) => {
            const part = a.lines.get(key) ?? 0n;
            return part > 0n ? [[a.promotionId, String(part)] as const] : [];
          });
          return {
            ...line,
            discountPaise: String(share),
            promotionShares: Object.fromEntries(byPromotion),
          };
        });
        if (!holdId) throw new Error(`Payments opened no hold for ${id}`);
        const [row] = await t
          .insert(materialsOrders)
          .values({
            id,
            kind: 'marketplace',
            // A vendor's purchase for a job (procurement.md V3); a shop purchase has none.
            projectId: prepared.projectId,
            checkoutId: prepared.checkoutId,
            deliveryMode: order.deliveryMode,
            locationId: order.locationId,
            sample: order.sample,
            freightPaise: order.freightPaise,
            freightGstRateBps: order.freightGstRateBps,
            freightGstPaise: order.freightGstPaise,
            customerId: prepared.customerId,
            sellerOrgId: order.sellerOrgId,
            addressId: site.id,
            city: site.city,
            pincode: site.pincode,
            siteStateCode: site.siteStateCode,
            siteNote: prepared.delivery.note,
            wantedBy: prepared.wantedBy,
            lines,
            contributionPaise: prepared.promotion?.orderContributions.get(order.key) ?? 0n,
            taxablePaise: order.priced.taxablePaise,
            gstPaise: order.priced.gstPaise,
            levyPaise: order.priced.levyPaise ?? 0n,
            amountPaise: order.priced.amountPaise,
            sellerStateCode: sellerState.get(order.sellerOrgId)!,
            interstate: order.interstate,
            pricingVersion: order.priced.pricingVersion,
            pricedAt: now,
            intentId: prepared.intent.intentId,
            holdId,
            status: 'pending_payment',
            // The promise per item (PRD §5.2): its consignment's, as quoted.
            promisedDate: prepared.quotes.get(order.key)?.promisedDate ?? null,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        rows.push(row!);
        await audit(
          t,
          actor,
          'commerce.seller_order.placed',
          { type: 'materials_order', id },
          {
            checkoutId: prepared.checkoutId,
            sellerOrgId: order.sellerOrgId,
            lines: order.priced.lines.length,
            amountPaise: String(order.priced.amountPaise),
            freightPaise: String(order.freightPaise + order.freightGstPaise),
          },
        );
      }
      // supplier-fulfilment.md F3: each order keeps the freight it was explained and the site's
      // facts it was quoted for.
      await deps.fulfilment?.placed(t, rows, prepared.orderIds, prepared.quotes);
      // buyer-transport.md T12: each carded order keeps the way chosen and the options shown.
      await deps.transport?.placed(
        t,
        {
          checkoutId: prepared.checkoutId,
          customerId: prepared.customerId,
          orders: transportOrders(
            priced.orders.map((o) => ({
              id: prepared.orderIds.get(o.key)!,
              sellerOrgId: o.sellerOrgId,
              key: o.key,
            })),
            prepared.quotes,
          ),
        },
        actor,
      );
      // shared-transport.md S11: the trip as chosen, each order's stop with its share.
      if (prepared.sharedTrip) {
        await deps.sharedTransport?.placed(
          t,
          {
            checkoutId: prepared.checkoutId,
            customerId: prepared.customerId,
            buyerOrgId: buyer?.orgId ?? null,
            city: site.city,
            offer: prepared.sharedTrip,
            orderIds: prepared.orderIds,
          },
          actor,
        );
      }
      // purchasing.md P15: a business's seller orders each get their purchase order's draft,
      // with the supplier as it was named when the cart was priced.
      if (buyer) {
        await deps.purchaseOrders?.placed(
          t,
          {
            buyerOrgId: buyer.orgId,
            checkoutId: prepared.checkoutId,
            approvalId: prepared.approvalId,
            orders: rows,
            lines: prepared.lines,
          },
          actor,
        );
        // purchasing.md B2, B5: its orders commit their lines to the site's budgets, under the
        // site's lock, or the checkout does not commit (409 `BUDGET_EXCEEDED`).
        if (prepared.spareApprovalId !== null) {
          const gate = deps.purchaseApprovals;
          await gate?.consumeIfStanding(t, prepared.spareApprovalId, prepared.checkoutId, actor);
        }
        await deps.budgets?.placed(
          t,
          {
            buyerOrgId: buyer.orgId,
            checkoutId: prepared.checkoutId,
            procurementContextId: prepared.procurementContextId,
            rfqId: prepared.rfqId,
            approvalId: prepared.approvalId ?? prepared.spareApprovalId,
            orders: rows,
            categoryPaths: new Map(
              prepared.lines.map((l) => [l.variantId, l.variant?.categoryPath ?? []]),
            ),
          },
          actor,
        );
      }
      // N2, N6: each installation's quote frozen and its job written beside its goods.
      await installations.commit(
        tx,
        prepared.installations,
        {
          customerId: prepared.customerId,
          intentId: prepared.intent.intentId,
          orderIdOf: (key) => prepared.orderIds.get(key)!,
          holdOf: (jobId) => holdOf.get(jobId),
        },
        actor,
      );
      // TC5: the drawdown from the business's line, under its lock, with the checkout.
      // partial-payments.md D2: the deposit's terms frozen on each order that took one.
      if (prepared.deposit) {
        if (!deps.deposits) throw new Error('A deposit checkout without deposits');
        await deps.deposits.record(t, prepared.checkoutId, prepared.deposit);
      }
      if (prepared.credit) {
        if (!deps.tradeCredit) throw new Error('A trade credit checkout without trade credit');
        await deps.tradeCredit.draw(t, prepared.credit.draw, {
          checkoutId: prepared.checkoutId,
          intentId: prepared.intent.intentId,
          amountPaise: prepared.credit.amountPaise,
          actor,
        });
      }
      // supplier-credit.md SC2: the orders' exposure, under the account's lock, with the checkout.
      if (prepared.supplierCredit) {
        if (!deps.supplierCredit) throw new Error('A credit checkout without supplier credit');
        await deps.supplierCredit.take(t, prepared.supplierCredit, {
          checkoutId: prepared.checkoutId,
          orders: rows.map((r) => ({
            orderId: r.id,
            holdId: r.holdId,
            amountPaise: r.amountPaise + r.freightPaise + r.freightGstPaise,
          })),
          actor,
        });
      }
      await audit(
        t,
        actor,
        'commerce.checkout.placed',
        { type: 'checkout', id: prepared.checkoutId },
        {
          orders: rows.length,
          totalPaise: String(priced.totals.totalPaise),
          buyerOrgId: buyer?.orgId ?? null,
          // E1, E4: whether it was labelled and how many stores it is collected from; no text.
          labelled: prepared.labels.clientLabel !== null || prepared.labels.projectLabel !== null,
          pickups: prepared.pickupLocationIds.length,
          ...(prepared.credit ? { payWith: 'trade_credit' } : {}),
          ...(prepared.bankTransfer ? { payWith: 'bank_transfer' } : {}),
          ...(prepared.supplierCredit ? { payWith: 'supplier_credit' } : {}),
          ...(prepared.deposit
            ? {
                deposit: {
                  percentBps: prepared.deposit.percentBps,
                  dueRule: prepared.deposit.dueRule,
                  orders: [...prepared.deposit.orders].map(([orderId, d]) => ({
                    orderId,
                    depositPaise: String(d.depositPaise),
                    balancePaise: String(d.balancePaise),
                  })),
                },
              }
            : {}),
        },
      );
      return { checkout: checkout!, orders: rows };
    },

    /**
     * After a trade credit checkout commits: the lender is asked to pay its account (TC4); a
     * failure waits for Financing's sweep, which asks again while the window is open.
     */
    async requestCredit(prepared: PreparedCheckout): Promise<void> {
      if (!prepared.credit || !deps.tradeCredit) return;
      await deps.tradeCredit
        .requestPayment(prepared.checkoutId, prepared.intent)
        .catch(() => undefined);
    },

    /**
     * supplier-credit.md D1: after a credit checkout commits, Payments holds its orders in the
     * supplier's custody with no money in them, and each order is paid as its hold's event would
     * have it (idempotent by state). A failure waits for the sweeps: the intent stays open for the
     * checkout's window, and Payments' word is read again by the recovery sweep.
     */
    async settleCredit(prepared: PreparedCheckout): Promise<void> {
      if (!prepared.supplierCredit) return;
      try {
        await payments.settleSupplierCredit(prepared.intent.intentId);
      } catch {
        return;
      }
      for (const orderId of prepared.orderIds.values()) {
        // Committed already: a failure here is Payments' event's or the recovery sweep's to finish.
        await confirmOrder(orderId, 'held').catch(() => undefined);
      }
    },

    /**
     * supplier-credit.md D1: credit checkouts whose settling failed after their commit are settled
     * again while their time lasts (Payments answers a settled intent as it stands), so a blip at
     * Payments does not lapse an order whose exposure is already counted. Returns how many.
     */
    async settleStaleCredit(batch = 50): Promise<number> {
      const now = clock.now();
      const rows = await db
        .select()
        .from(commerceCheckouts)
        .where(
          and(
            eq(commerceCheckouts.payWith, 'supplier_credit'),
            eq(commerceCheckouts.status, 'pending_payment'),
            gt(commerceCheckouts.expiresAt, now),
            lt(commerceCheckouts.createdAt, new Date(now.getTime() - 60_000)),
          ),
        )
        .limit(batch);
      let settled = 0;
      for (const checkout of rows) {
        try {
          await payments.settleSupplierCredit(checkout.intentId);
        } catch {
          continue;
        }
        for (const order of await ordersOf(checkout.id)) {
          if (order.status === 'pending_payment')
            await confirmOrder(order.id, 'held').catch(() => undefined);
        }
        settled += 1;
      }
      return settled;
    },

    /** The open checkout's payment again (Payments replays the intent by its key). */
    async pay(checkout: Checkout): Promise<SplitIntent> {
      if (checkout.status !== 'pending_payment') {
        throw new AppError('ORDER_NOT_PAYABLE', 409, 'This order is not waiting for payment.');
      }
      // The shares in the order the checkout opened them (by consignment), so Payments replays.
      const orders = (await ordersOf(checkout.id)).sort((a, b) =>
        lineKey(a).localeCompare(lineKey(b)),
      );
      // Its installations after the orders, by job id, as the checkout opened them.
      const jobs = (await installations.jobsOf(orders.map((o) => o.id))).sort((a, b) =>
        a.id.localeCompare(b.id),
      );
      // partial-payments.md D2: an order on deposit opened its hold less its balance.
      const balances = await deps.deposits?.ofOrders(orders.map((o) => o.id));
      const intent = await payments.createSplitIntent(
        {
          customerRef: checkout.customerId,
          purposeRef: checkout.id,
          ...payAgainTerms(checkout),
          shares: [
            ...orders.map((o) => ({
              purposeRef: o.id,
              amountPaise:
                o.amountPaise +
                o.freightPaise +
                o.freightGstPaise -
                (balances?.get(o.id)?.balancePaise ?? 0n),
              contributionPaise: o.contributionPaise,
            })),
            ...jobs.map((j) => ({
              purposeRef: j.id,
              amountPaise: j.amountPaise,
              purpose: 'quick_job' as const,
            })),
          ],
        },
        paymentsKey(checkout.id, 'pay'),
      );
      if (intent.status !== 'created' || intent.expiresAt <= clock.now()) {
        throw new AppError('PAYMENT_LAPSED', 409, 'The payment window closed; check out again.');
      }
      return intent;
    },

    /** §11: Payments' word on an order's hold, applied as its event would have been (above). */
    confirm: confirmOrder,

    /** Payments' events for marketplace orders' holds, in the consumer's transaction (§5). */
    async applyPaymentEvent(tx: Tx, event: KnownEvent): Promise<void> {
      if (event.type === 'payments.hold.refunded.v1') return onContributionBack(tx, event.data);
      if (event.type !== 'payments.hold.held.v1' && event.type !== 'payments.intent.expired.v1') {
        return;
      }
      const data = event.data;
      if (data.purpose !== 'order' || !data.purposeRef.startsWith('mto_')) return;
      const [order] = await tx
        .select()
        .from(materialsOrders)
        .where(eq(materialsOrders.id, data.purposeRef))
        .for('update');
      if (!order || order.kind !== 'marketplace') return;
      if (event.type === 'payments.hold.held.v1') await onHeld(tx, order, event.data.holdId);
      else await onExpired(tx, order, event.data.intentId);
    },
  };
}

export type Checkouts = ReturnType<typeof createCheckouts>;
