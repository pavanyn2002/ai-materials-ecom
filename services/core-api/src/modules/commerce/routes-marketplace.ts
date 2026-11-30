// The customer's marketplace routes (docs/design/marketplace-orders.md §4): the cart, the
// checkout with its payment, and each seller's part of an order (cancel before dispatch, confirm
// receipt, claim, return). Signed-in users only: a guest signs in by OTP at checkout (Identity)
// and the storefront merges the browser's cart (Q3). The storefront (R1-16) builds on these. A cart
// may be bought for a verified business the customer belongs to (trade-accounts.md T1); a cart that
// carries that business's BOQ or site is placed by a member whose role places its purchases, and
// may be delivered to the site's address (purchasing.md P5, P6; TD-04).
import { refreshPrincipal, requirePrincipal } from '@platform/authz';
import { idempotent, storedResult } from '@platform/db-kit';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError, wallTime, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { z } from 'zod';
import { COUPON_CODE } from '../pricing';
import type { Cart } from './cart';
import type { CartBuyers } from './cart-buyer';
import type { CheckoutPricing } from './checkout-pricing';
import { EmiOptionsDto, emiOptionsFor, NO_OPTIONS, type NoCostPrice } from '../financing';
import type { CheckoutPayments, TradeCreditPayments } from './ports';
import {
  consignmentKey,
  MAX_CART_CONSIGNMENTS,
  MAX_CART_LINES,
  RETURN_OUTCOMES,
  RETURN_REASONS,
} from './checkout-rules';
import type { Checkouts } from './checkouts';
import type { Exceptions } from './exceptions';
import { actorOf, Id, Reason } from './dto';
import {
  CartBuyerDto,
  CartDto,
  CheckoutDto,
  PaymentDto,
  type MarketplaceViews,
} from './marketplace-dto';
import type { Orders } from './orders';
import type { TradeBuyer } from './ports';
import type { ProcurementContexts } from './procurement-contexts';
import type { CartPromotions } from './promotions';
import type { Returns } from './returns';
import type { OwnDeliveries } from './own-deliveries';
import type { CounterPickups } from './counter-pickups';
import type { Installations } from './installations';
import type { Samples } from './samples';
import type { SettingsReader } from '../settings';
import { HOME_CITY } from './city-settings';
import { LINE_QUANTITY_CEILING } from './rules';
import { PROOF_PHOTOS } from './settings';
import { ClaimBody, ClaimLines } from './routes-orders';
import type { SellerOrders } from './seller-orders';
import type { Work } from './work';
import type { Handovers } from './handovers';
import type { Vehicles } from './vehicles';
import { SharedTripChoice } from './shared-transport-dto';
import { TransportPicks, TransportQuery, type CartChoice } from './transport-dto';
import type { TransportChoice } from './transport-rules';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/**
 * R2-70 (SHOP-2): coupon codes are typed by hand and the answer names why one does not apply, so
 * a person tries at most 30 an hour: enough for typos, too few to guess codes.
 */
const COUPON_LIMIT = {
  max: 30,
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) => {
    const principal = request.principal as { userId?: string } | null;
    return principal?.userId ? `coupon:${principal.userId}` : request.ip;
  },
};
/**
 * R1-62 (SHOP-4): a checkout holds its lines' stock and opens an order at the aggregator for its
 * payment window, so a buyer starts at most 30 an hour, far above a shopper's few, too few to tie
 * up a seller's stock.
 */
export const CHECKOUTS_PER_HOUR = 30;
const checkoutLimit = (max = CHECKOUTS_PER_HOUR) => ({
  max,
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) => {
    const principal = request.principal as { userId?: string } | null;
    return principal?.userId ? `checkout:${principal.userId}` : request.ip;
  },
});
const tags = ['marketplace'];

const City = z.string().trim().min(2).max(100);
const Pincode = z.string().regex(/^[1-9]\d{5}$/, 'six digits');
const VariantParams = z.object({ variantId: Id('var') });
const CheckoutParams = z.object({ id: Id('chk') });
const OrderParams = CheckoutParams.extend({ orderId: Id('mto') });

/** E4: the sellers' locations the buyer collects from, at most one per consignment. */
export const PickupLocationIds = z.array(Id('slo')).max(MAX_CART_CONSIGNMENTS);
/** E1: a label in the buyer's words; null or empty clears it. */
export const Label = z.string().trim().max(60).nullable();

const CartQuery = z.object({
  /** With one of the customer's addresses: the freight and promise per seller (§4). */
  addressId: Id('adr').optional(),
  /**
   * purchasing.md P6: or with a site of the business the cart is bought for, priced for that
   * site's address. 422 `CONTEXT_INVALID`, `SITE_ADDRESS_REQUIRED`.
   */
  contextId: Id('pcx').optional(),
  /**
   * trade-extras.md E4: the locations the buyer would collect from, comma-separated: their
   * consignments are priced without freight, as the checkout with `pickupLocationIds` will be.
   */
  pickup: z
    .string()
    .transform((v) => [...new Set(v.split(',').filter(Boolean))])
    .pipe(PickupLocationIds)
    .optional(),
  /**
   * shared-transport.md S3, S10 (TD-24): `1` prices the cart with its shared trip, as the
   * checkout with `sharedTrip` will be; without it the trip on offer is shown apart.
   */
  shared: z.literal('1').optional(),
  /**
   * buyer-transport.md T10 (TD-30): the way chosen per consignment of a seller with a card,
   * comma-separated as `<seller org>~<location or city>~<seller|courier|truck>[~<truck class>]`;
   * a consignment not named, or named with a way not on offer, is priced with its default.
   */
  transport: TransportQuery.optional(),
});
const LineBody = z.object({
  quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING),
  /** Another seller's offer of the variant; the buy box winner for `city` by default. */
  offerId: Id('cpi').optional(),
  city: City.optional(),
  pincode: Pincode.optional(),
});
const MergeBody = z.object({
  lines: z
    .array(
      z.object({
        variantId: Id('var'),
        quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING),
        offerId: Id('cpi').optional(),
      }),
    )
    .min(1)
    .max(MAX_CART_LINES),
  city: City.optional(),
  pincode: Pincode.optional(),
});
/** How long the live no-cost plan lengths are kept. */
const TENURES_TTL_MS = 60_000;
/** The most no-cost evaluations one cart's options make (distinct length and rate pairs). */
const MAX_NO_COST_EVALUATIONS = 8;
const Skipped = z.array(z.object({ variantId: z.string(), code: z.string() }));
type Skipped = z.infer<typeof Skipped>;
const MergeResult = z.object({ cart: CartDto, skipped: Skipped });
const CheckoutBody = z.object({
  /** One of the customer's own addresses; or `procurementContextId`, never both (422). */
  addressId: Id('adr').optional(),
  /**
   * purchasing.md P6: a site of the business the cart is bought for: the checkout delivers to
   * its address. 422 `CONTEXT_INVALID`, `SITE_ADDRESS_REQUIRED`. P5: a cart that names a site or
   * carries a business's BOQ rows is bought for that business (422 `BUYER_ORG_REQUIRED`) by a
   * member who places its purchases (403 `PLACE_NOT_ALLOWED`).
   */
  procurementContextId: Id('pcx').optional(),
  /** PRD §5.2: who takes the goods at the site; the carrier calls this number. */
  contact: z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().regex(/^[6-9]\d{9}$/, 'a 10-digit mobile number'),
  }),
  floor: z.string().trim().max(100).optional(),
  /** Lift, gate, landmark: for the carrier and the seller. */
  note: z.string().trim().max(500).optional(),
  /**
   * What the checkout page showed the customer to pay (the cart's `payPaise`); when the price
   * has changed since (a promotion ended or ran out), 409 `PRICE_CHANGED` with the new one.
   */
  expectedPayPaise: z
    .string()
    .regex(/^[1-9]\d{0,14}$/)
    .optional(),
  /** trade-extras.md E1: whom and what it is bought for, in the buyer's words (≤ 60 each). */
  clientLabel: Label.optional(),
  projectLabel: Label.optional(),
  /**
   * E4: collect these consignments at their sellers' locations instead: no freight, no carrier.
   * Each must be the location of a consignment in the cart, else 422 `PICKUP_NOT_OFFERED`.
   */
  pickupLocationIds: PickupLocationIds.optional(),
  /**
   * financing.md §4: a no-cost EMI plan from the cart's EMI options; `expectedPayPaise` is then
   * its no-cost price. A plan not offered answers `EMI_PLAN_UNKNOWN`, one no promotion covers
   * `NO_COST_EMI_UNAVAILABLE`.
   */
  emiPlan: z
    .object({
      issuer: z.string().regex(/^[A-Z0-9_]{2,20}$/),
      tenureMonths: z.number().int().min(1).max(60),
    })
    .optional(),
  /**
   * trade-credit.md TC3: `trade_credit` has the business's lender pay it from the business's
   * accepted credit line (the cart bought for the business, by one of its owners; no EMI plan).
   * Refusals: `TRADE_CREDIT_BUSINESS` (422), `TRADE_CREDIT_OWNER` (403), `TRADE_CREDIT_EMI` (422),
   * `TRADE_CREDIT_NONE` and `FINANCING_INSUFFICIENT` (409), `FINANCING_UNAVAILABLE` (503).
   * material-bank-transfer.md T2: `bank_transfer` has the buyer send it into an account opened
   * for this checkout alone (the answer's `payment`). Refusals: `BANK_TRANSFER_UNAVAILABLE`,
   * `BANK_TRANSFER_BELOW_MIN` (with `minPaise`), `BANK_TRANSFER_EMI` (422).
   */
  payWith: z.enum(['checkout', 'trade_credit', 'bank_transfer', 'supplier_credit']).optional(),
  /**
   * supplier-credit.md D4 (TD-17): `supplier_credit` places the cart on its one supplier's credit for
   * the business it is bought for, by one who places its purchases: the supplier is paid directly,
   * and the platform collects nothing. Refusals: `SUPPLIER_CREDIT_UNAVAILABLE`,
   * `SUPPLIER_CREDIT_BUSINESS`, `SUPPLIER_CREDIT_ONE_SUPPLIER`, `SUPPLIER_CREDIT_NOT_WITH` (naming what
   * to take off) (422); `SUPPLIER_CREDIT_TERMS`, `SUPPLIER_CREDIT_OVERDUE` and
   * `SUPPLIER_CREDIT_OVER_LIMIT` (with `availablePaise` and `mayAsk`) (409). `overLimitId` names the
   * supplier's approval of this order above the limit (D7).
   */
  overLimitId: Id('cco').optional(),
  /**
   * shared-transport.md S3 (TD-24): one vehicle for the cart's suppliers that share it, at the
   * trip's freight the cart showed (`sharedTrip.tripFreightPaise`). Refusals:
   * `SHARED_TRIP_UNAVAILABLE`, `SHARED_TRIP_CHANGED` (409).
   */
  sharedTrip: SharedTripChoice.optional(),
  /**
   * buyer-transport.md T11 (TD-30): the way chosen per consignment of a seller with a card, with
   * the total (with GST) the cart showed for it. Refusals: `TRANSPORT_UNAVAILABLE`,
   * `TRANSPORT_CHANGED` (409); `TRANSPORT_INVALID`, `PICKUP_NOT_OFFERED` (422).
   */
  transport: TransportPicks.optional(),
  /**
   * partial-payments.md D1 (TD-16): a deposit now on each supplier order large enough for it and
   * its balance later, at `percentBps` or the default. Refusals (422): `DEPOSIT_UNAVAILABLE`,
   * `DEPOSIT_PERCENT` (with the floor and ceiling), `DEPOSIT_EMI`, `DEPOSIT_TRADE_CREDIT`,
   * `DEPOSIT_BANK_TRANSFER`, `DEPOSIT_NOTHING` (with `minOrderPaise`).
   */
  deposit: z.object({ percentBps: z.number().int().min(1).max(9_999).optional() }).optional(),
});

/** trade-credit.md §5: whether the cart's business can pay with its trade credit now. */
const CartTradeCreditDto = z.object({
  /** The business the cart is bought for; null for the customer themselves. */
  orgId: z.string().nullable(),
  status: z.enum(['no_business', 'not_owner', 'none', 'unavailable', 'ready']),
  lender: z.string().nullable(),
  /** What the line can pay now, when `ready`. */
  availablePaise: z.string().nullable(),
});
export const ReturnBody = z.object({
  reason: z.enum(RETURN_REASONS),
  description: z.string().trim().min(10).max(2000),
  /** The customer's own `site_photo` uploads of the goods. */
  photoIds: z.array(Id('med')).min(1).max(PROOF_PHOTOS.type.max),
  lines: ClaimLines,
  outcome: z.enum(RETURN_OUTCOMES),
});

export interface MarketplaceRouteDeps {
  db: Db;
  clock: Clock;
  /** Checkouts a buyer may start an hour (SHOP-4); `CHECKOUTS_PER_HOUR` unset, raised by tests. */
  checkoutsPerHour?: number | undefined;
  /** The home city a cart is priced in before a site is chosen (S4). */
  settings: SettingsReader;
  orders: Orders;
  work: Work;
  cart: Cart;
  buyers: CartBuyers;
  pricing: CheckoutPricing;
  checkouts: Checkouts;
  /** The cart's coupon and promotions (promotions.md §4). */
  promotions: CartPromotions;
  sellerOrders: SellerOrders;
  returns: Returns;
  /** Ops' exceptions and notes (marketplace-operations.md §4.1). */
  exceptions: Exceptions;
  /** Sellers' names, for Ops' board. */
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
  views: MarketplaceViews;
  /** The cart's sample box (samples.md S2). */
  samples: Samples;
  /** The cart's installations (installation.md §4). */
  installations: Installations;
  /** Store pickup at the seller's counter (trade-extras.md E4). */
  pickups: CounterPickups;
  /** own-delivery.md D2 (FG-14): the buyer's delivery code on the seller's own delivery. */
  ownDeliveries?: Pick<OwnDeliveries, 'verify'> | undefined;
  /** handover.md V8, H3 (TD-19): the seller's vehicle checked, its handovers recorded. */
  vehicles?: Pick<Vehicles, 'beforeDispatch'> | undefined;
  handovers?: Pick<Handovers, 'proofExtras' | 'record'> | undefined;
  /** The aggregator's EMI plans, pay-later and offers (financing.md §5). */
  checkoutPayments: Pick<CheckoutPayments, 'checkoutOptions'>;
  /** Financing's trade credit, for the checkout page (trade-credit.md §5); none when unset. */
  tradeCredit?: Pick<TradeCreditPayments, 'forCheckout'> | undefined;
  /** A business's sites, for a cart delivered to one (purchasing.md P6); none when unset. */
  contexts?: Pick<ProcurementContexts, 'siteOf'> | undefined;
}

/** Where a cart is priced for: one of the customer's addresses, or a site of its business. */
interface SiteChoice {
  addressId?: string | undefined;
  contextId?: string | undefined;
  /** shared-transport.md S3: priced with the cart's shared trip. */
  shared?: '1' | undefined;
  /** buyer-transport.md T10: the ways chosen per consignment. */
  transport?: readonly CartChoice[] | undefined;
}

/** T10: the cart's choices by consignment key (the last named wins). */
const choicesOf = (picks: readonly CartChoice[] = []): Map<string, TransportChoice> =>
  new Map(
    picks.map((p) => [
      consignmentKey(p.sellerOrgId, p.locationId),
      { mode: p.mode, vehicleClass: p.vehicleClass },
    ]),
  );

/** The organisations the signed-in customer belongs to, from their session (Q3). */
export const memberOrgIds = (request: FastifyRequest): string[] => {
  const principal = requirePrincipal(request);
  return principal.kind === 'user' ? principal.memberships.map((m) => m.orgId) : [];
};

/** Those the customer owns: who may draw on a business's trade credit (trade-credit.md TC3). */
export const ownerOrgIds = (request: FastifyRequest): string[] => {
  const principal = requirePrincipal(request);
  return principal.kind === 'user'
    ? principal.memberships.filter((m) => m.role === 'owner').map((m) => m.orgId)
    : [];
};

/**
 * purchasing.md P5: the business whose purchases the session may place: its active organisation,
 * when its role there holds `org:purchases:place`.
 */
export const placeOrgIds = (request: FastifyRequest): string[] => {
  const principal = requirePrincipal(request);
  return principal.kind === 'user' &&
    principal.activeOrg &&
    principal.permissions.includes('org:purchases:place')
    ? [principal.activeOrg.id]
    : [];
};

export function registerMarketplaceRoutes(app: ZodApp, deps: MarketplaceRouteDeps): void {
  const { db, clock, cart, buyers, pricing, checkouts, promotions, views, samples } = deps;
  const { installations } = deps;

  /** P6: the cart's site: the customer's own address, or a site of the business bought for. */
  async function siteOf(customerId: string, buyer: TradeBuyer | null, at: SiteChoice) {
    if (at.addressId) return pricing.site(customerId, at.addressId);
    if (!at.contextId) return null;
    if (!buyer || !deps.contexts) {
      throw new AppError('CONTEXT_INVALID', 422, 'Choose an open site of the business.');
    }
    return pricing.siteAt((await deps.contexts.siteOf(buyer.orgId, at.contextId)).address);
  }

  /** The cart priced, with its installations, for whom it is bought for now (T1). */
  async function pricedCart(
    request: FastifyRequest,
    at: SiteChoice = {},
    pickup: readonly string[] = [],
  ) {
    const customerId = actorOf(request).id;
    const buyer = await buyers.current(customerId, memberOrgIds(request));
    const site = await siteOf(customerId, buyer.buyer, at);
    const wanted = [
      ...(await cart.lines(customerId)).map((l) => ({
        variantId: l.variantId,
        offerId: l.offerId,
        quantity: l.quantity,
      })),
      // The sample box (samples.md S2), priced with the goods.
      ...(await samples.wanted(customerId)),
    ];
    // The sellers' own discounts come off first (seller-promotions.md S4), with the code typed.
    const priced = await pricing.price(
      buyer.buyer,
      wanted,
      site,
      new Set(pickup),
      { customerId, coupon: await promotions.coupon(customerId) },
      // S10: the trip on offer is weighed for the cart; `shared=1` prices with it.
      at.shared === '1' ? 'apply' : 'offer',
      choicesOf(at.transport),
    );
    // installation.md N1: priced for the site's city, or the home city before one is chosen.
    const installs = await installations.forCart(
      customerId,
      priced.lines,
      site?.city ?? deps.settings.at(HOME_CITY),
      buyer.buyer,
    );
    return { customerId, buyer, priced, installs };
  }

  /**
   * financing.md §5: the cart's EMI options at the price the checkout would charge, and what
   * each plan comes to under a no-cost promotion covering it (Pricing evaluates it as the
   * checkout will). No options while Payments cannot be reached.
   */
  async function cartEmiOptions(request: FastifyRequest, at?: SiteChoice, pickup?: string[]) {
    const { customerId, priced, installs } = await pricedCart(request, at, pickup);
    if (!priced.priced) return NO_OPTIONS;
    const options = await deps.checkoutPayments.checkoutOptions().catch(() => null);
    if (!options) return NO_OPTIONS;
    const own = memberOrgIds(request);
    const base = (await promotions.forCart(customerId, priced, undefined, own)).evaluation;
    const installPaise = [...installs.values()].reduce(
      (sum, i) => (i.selected && i.unavailable === null ? sum + (i.amountPaise ?? 0n) : sum),
      0n,
    );
    const total = priced.priced.totals.totalPaise + installPaise;
    const payPaise = total - base.discountPaise;
    const tenures = await noCostTenures();
    // M3: one evaluation per length and rate (issuers often share a rate), at most a bound.
    const byRate = new Map<string, NoCostPrice | null>();
    for (const plan of options.emiPlans) {
      if (!tenures.includes(plan.tenureMonths) || plan.annualRateBps === 0) continue;
      if (plan.minAmountPaise > payPaise) continue;
      const key = `${plan.tenureMonths}|${plan.annualRateBps}`;
      if (byRate.has(key) || byRate.size >= MAX_NO_COST_EVALUATIONS) continue;
      const evaluation = (
        await promotions.forCart(
          customerId,
          priced,
          { tenureMonths: plan.tenureMonths, annualRateBps: plan.annualRateBps },
          own,
        )
      ).evaluation;
      const applied = evaluation.applied.find((a) => a.kind === 'no_cost_emi');
      byRate.set(
        key,
        applied
          ? { discountPaise: applied.amountPaise, payPaise: total - evaluation.discountPaise }
          : null,
      );
    }
    return emiOptionsFor(
      payPaise,
      options,
      clock.now(),
      (plan) => byRate.get(`${plan.tenureMonths}|${plan.annualRateBps}`) ?? null,
    );
  }

  /**
   * The plan lengths live no-cost promotions cover (financing.md §5), kept a minute (M3): every
   * product page asks, and a read that fails answers none.
   */
  let tenuresKept: { at: number; value: number[] } | undefined;
  async function noCostTenures(): Promise<number[]> {
    // Kept for every request: the real time, never a moved staging request's (ADR-0021).
    const now = wallTime(clock).getTime();
    if (tenuresKept && now - tenuresKept.at < TENURES_TTL_MS) return tenuresKept.value;
    const value = (await promotions.promotions.noCostTenures?.().catch(() => [])) ?? [];
    tenuresKept = { at: now, value };
    return value;
  }

  /** The cart priced for whom it is bought for now (T1), at a site when one is given. */
  async function cartView(
    request: FastifyRequest,
    at: SiteChoice = {},
    pickup: readonly string[] = [],
  ) {
    const { customerId, buyer, priced, installs } = await pricedCart(request, at, pickup);
    // What the checkout will take off now (promotions.md §4); a job's purchase takes none.
    return views.cartOut(
      priced,
      buyer.notice,
      await promotions.forCart(customerId, priced, undefined, memberOrgIds(request)),
      installs,
    );
  }

  async function buyerView(request: FastifyRequest) {
    const members = memberOrgIds(request);
    const [current, options] = await Promise.all([
      buyers.current(actorOf(request).id, members),
      buyers.options(members),
    ]);
    return views.cartBuyerOut(current, options);
  }

  async function checkoutView(customerId: string, id: string) {
    const checkout = await checkouts.ofCustomer(customerId, id);
    return views.checkoutOut(checkout, await checkouts.ordersOf(id), true);
  }

  /** A seller's part of the customer's own checkout; another's looks absent. */
  async function orderOf(customerId: string, params: { id: string; orderId: string }) {
    await checkouts.ofCustomer(customerId, params.id);
    const order = await deps.orders.ofCustomer(customerId, params.orderId, 'marketplace');
    if (order.checkoutId !== params.id) throw new AppError('NOT_FOUND', 404, 'No such order.');
    return order;
  }

  const place = (body: { city?: string | undefined; pincode?: string | undefined }) =>
    body.city ? { city: body.city, pincode: body.pincode ?? null } : null;

  app.get(
    '/v1/cart',
    {
      config: USER,
      schema: { operationId: 'myCart', tags, querystring: CartQuery, response: { 200: CartDto } },
    },
    async (request) => cartView(request, request.query, request.query.pickup),
  );

  app.get(
    '/v1/cart/emi-options',
    {
      config: USER,
      schema: {
        operationId: 'myCartEmiOptions',
        tags,
        querystring: CartQuery,
        response: { 200: EmiOptionsDto },
      },
    },
    async (request) => cartEmiOptions(request, request.query, request.query.pickup),
  );

  app.get(
    '/v1/cart/buyer',
    {
      config: USER,
      schema: { operationId: 'myCartBuyer', tags, response: { 200: CartBuyerDto } },
    },
    async (request) => buyerView(request),
  );

  app.put(
    '/v1/cart/buyer',
    {
      config: USER,
      schema: {
        operationId: 'setMyCartBuyer',
        tags,
        /** A business the customer belongs to, or null to buy for themselves (T1). */
        body: z.object({ orgId: Id('org').nullable() }),
        response: { 200: CartBuyerDto },
      },
    },
    async (request) => {
      await buyers.choose(actorOf(request).id, request.body.orgId, memberOrgIds(request));
      return buyerView(request);
    },
  );

  app.put(
    '/v1/cart/coupon',
    {
      config: { ...USER, rateLimit: COUPON_LIMIT },
      schema: {
        operationId: 'setMyCartCoupon',
        tags,
        /** The cart shows whether it applies, and why not when it does not. */
        body: z.object({
          code: z.string().trim().toUpperCase().regex(COUPON_CODE, 'a coupon code'),
        }),
        response: { 200: CartDto },
      },
    },
    async (request) => {
      await promotions.setCoupon(actorOf(request).id, request.body.code);
      return cartView(request);
    },
  );

  app.delete(
    '/v1/cart/coupon',
    {
      config: USER,
      schema: { operationId: 'removeMyCartCoupon', tags, response: { 200: CartDto } },
    },
    async (request) => {
      await promotions.clearCoupon(actorOf(request).id);
      return cartView(request);
    },
  );

  app.put(
    '/v1/cart/lines/:variantId',
    {
      config: USER,
      schema: {
        operationId: 'setMyCartLine',
        tags,
        params: VariantParams,
        body: LineBody,
        response: { 200: CartDto },
      },
    },
    async (request) => {
      const customerId = actorOf(request).id;
      await cart.set(
        customerId,
        {
          variantId: request.params.variantId,
          quantity: request.body.quantity,
          offerId: request.body.offerId,
        },
        place(request.body),
      );
      return cartView(request);
    },
  );

  app.delete(
    '/v1/cart/lines/:variantId',
    {
      config: USER,
      schema: {
        operationId: 'removeMyCartLine',
        tags,
        params: VariantParams,
        response: { 200: CartDto },
      },
    },
    async (request) => {
      const customerId = actorOf(request).id;
      await cart.remove(customerId, request.params.variantId);
      // The line's installation goes with it (installation.md §2).
      await installations.unselect(customerId, request.params.variantId);
      return cartView(request);
    },
  );

  app.put(
    '/v1/cart/samples/:variantId',
    {
      config: USER,
      schema: {
        operationId: 'addMyCartSample',
        tags,
        params: VariantParams,
        /**
         * samples.md S2: a seller's sample of the variant into the sample box: the offer named,
         * or the cheapest reaching `city`. 409 `SAMPLE_LIMIT` past five; 422 `SAMPLE_NOT_OFFERED`;
         * 409 `SAMPLE_OWN_SELLER` for a seller the customer belongs to (S9).
         */
        body: z.object({ offerId: Id('cpi').optional(), city: City.optional() }),
        response: { 200: CartDto },
      },
    },
    async (request) => {
      await samples.addToCart(
        actorOf(request).id,
        request.params.variantId,
        request.body,
        memberOrgIds(request),
      );
      return cartView(request);
    },
  );

  app.delete(
    '/v1/cart/samples/:variantId',
    {
      config: USER,
      schema: {
        operationId: 'removeMyCartSample',
        tags,
        params: VariantParams,
        response: { 200: CartDto },
      },
    },
    async (request) => {
      await samples.removeFromCart(actorOf(request).id, request.params.variantId);
      return cartView(request);
    },
  );

  app.put(
    '/v1/cart/installations/:variantId',
    {
      config: USER,
      schema: {
        operationId: 'addMyCartInstallation',
        tags,
        params: VariantParams,
        /** installation.md N1: 422 `INSTALLATION_NOT_OFFERED` for a line that takes none. */
        response: { 200: CartDto },
      },
    },
    async (request) => {
      await installations.select(actorOf(request).id, request.params.variantId);
      return cartView(request);
    },
  );

  app.delete(
    '/v1/cart/installations/:variantId',
    {
      config: USER,
      schema: {
        operationId: 'removeMyCartInstallation',
        tags,
        params: VariantParams,
        response: { 200: CartDto },
      },
    },
    async (request) => {
      await installations.unselect(actorOf(request).id, request.params.variantId);
      return cartView(request);
    },
  );

  app.post(
    '/v1/cart/merge',
    {
      config: USER,
      schema: {
        operationId: 'mergeMyCart',
        tags,
        headers: IdempotencyHeaders,
        body: MergeBody,
        response: { 200: MergeResult },
      },
    },
    async (request) => {
      const customerId = actorOf(request).id;
      // The storefront's guest cart carries its own reference as the key (storefront.md SF11): a
      // retry after a lost answer replays, and never adds the quantities twice.
      const scope = `mergeMyCart:${customerId}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<{ skipped: Skipped }>(db, {
        scope,
        key,
        request: request.body,
      });
      const { body } =
        replayed ??
        (await idempotent(db, { scope, key, request: request.body, clock }, async (tx) => ({
          status: 200,
          body: await cart.merge(customerId, request.body.lines, place(request.body), tx as Tx),
        })));
      return { cart: await cartView(request), skipped: body.skipped };
    },
  );

  app.post(
    '/v1/checkouts',
    {
      config: { ...USER, rateLimit: checkoutLimit(deps.checkoutsPerHour) },
      schema: {
        operationId: 'checkOut',
        tags,
        headers: IdempotencyHeaders,
        body: CheckoutBody,
        response: { 201: PaymentDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const scope = `checkOut:${actor.id}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof PaymentDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const prepare = () =>
        checkouts.prepare(
          actor.id,
          request.body,
          actor,
          memberOrgIds(request),
          ownerOrgIds(request),
          placeOrgIds(request),
        );
      // P5: a cached session may predate its switch to the business (boq.md B11), so a refusal to
      // place is looked at once more past the cache; it comes before anything is priced or held.
      const prepared = await prepare().catch(async (error: unknown) => {
        const refused = error instanceof AppError && error.code === 'PLACE_NOT_ALLOWED';
        if (!refused || !(await refreshPrincipal(request))) throw error;
        return prepare();
      });
      try {
        const result = await idempotent(
          db,
          { scope, key, request: request.body, clock },
          async (tx) => {
            const { checkout, orders } = await checkouts.commit(tx, prepared, actor);
            // partial-payments.md D2: the deposit as just allocated (its rows are in `tx`).
            const deposit = prepared.deposit
              ? new Map(
                  [...prepared.deposit.orders].map(([orderId, d]) => [
                    orderId,
                    { ...d, percentBps: prepared.deposit!.percentBps },
                  ]),
                )
              : new Map();
            return {
              status: 201,
              body: {
                checkout: await views.checkoutOut(checkout, orders, false, deposit),
                intentId: prepared.intent.intentId,
                expiresAt: prepared.intent.expiresAt.toISOString(),
                payment: prepared.intent.checkout,
              },
            };
          },
        );
        // A duplicate request replays the first checkout: its own holds are let go.
        if (result.replayed) await checkouts.abandon(prepared);
        // A trade credit checkout's lender is asked to pay its account (TC4).
        else {
          await checkouts.requestCredit(prepared);
          // The supplier's credit: its orders held in its custody with no money in them (D1).
          await checkouts.settleCredit(prepared);
        }
        return reply.code(201).send(result.body);
      } catch (error) {
        await checkouts.abandon(prepared);
        throw error;
      }
    },
  );

  app.get(
    '/v1/cart/trade-credit',
    {
      config: USER,
      schema: { operationId: 'myCartTradeCredit', tags, response: { 200: CartTradeCreditDto } },
    },
    async (request) => {
      const customerId = actorOf(request).id;
      const { buyer } = await buyers.current(customerId, memberOrgIds(request));
      const none = { lender: null, availablePaise: null };
      if (!buyer) return { orgId: null, status: 'no_business' as const, ...none };
      if (!ownerOrgIds(request).includes(buyer.orgId)) {
        return { orgId: buyer.orgId, status: 'not_owner' as const, ...none };
      }
      const credit = deps.tradeCredit
        ? await deps.tradeCredit.forCheckout(buyer.orgId)
        : { kind: 'none' as const };
      if (credit.kind !== 'ready') return { orgId: buyer.orgId, status: credit.kind, ...none };
      return {
        orgId: buyer.orgId,
        status: 'ready' as const,
        lender: credit.lender,
        availablePaise: credit.availablePaise.toString(),
      };
    },
  );

  app.get(
    '/v1/checkouts',
    {
      config: USER,
      schema: {
        operationId: 'myCheckouts',
        tags,
        /** trade-extras.md E1: only those with this client or project label (exactly). */
        querystring: z.object({
          client: z.string().trim().min(1).max(60).optional(),
          project: z.string().trim().min(1).max(60).optional(),
        }),
        response: { 200: z.object({ checkouts: z.array(CheckoutDto) }) },
      },
    },
    async (request) => {
      const rows = await checkouts.listForCustomer(actorOf(request).id, request.query);
      return {
        checkouts: await Promise.all(
          rows.map(async (c) => views.checkoutOut(c, await checkouts.ordersOf(c.id))),
        ),
      };
    },
  );

  app.get(
    '/v1/checkouts/:id',
    {
      config: USER,
      schema: {
        operationId: 'myCheckout',
        tags,
        params: CheckoutParams,
        response: { 200: CheckoutDto },
      },
    },
    async (request) => checkoutView(actorOf(request).id, request.params.id),
  );

  app.post(
    '/v1/checkouts/:id/pay',
    {
      config: USER,
      schema: {
        operationId: 'payMyCheckout',
        tags,
        params: CheckoutParams,
        response: { 200: PaymentDto },
      },
    },
    async (request) => {
      const customerId = actorOf(request).id;
      const checkout = await checkouts.ofCustomer(customerId, request.params.id);
      const intent = await checkouts.pay(checkout);
      return {
        checkout: await views.checkoutOut(checkout, await checkouts.ordersOf(checkout.id)),
        intentId: intent.intentId,
        expiresAt: intent.expiresAt.toISOString(),
        payment: intent.checkout,
      };
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/cancel',
    {
      config: USER,
      schema: {
        operationId: 'cancelMyCheckoutOrder',
        tags,
        params: OrderParams,
        body: z.object({ reason: Reason }),
        response: { 200: CheckoutDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const order = await orderOf(actor.id, request.params);
      await deps.sellerOrders.cancel(order, 'customer', request.body.reason, actor);
      return checkoutView(actor.id, request.params.id);
    },
  );

  // R1-11's acknowledgement (SVC-5): the 48 hours to claim damage start now.
  app.post(
    '/v1/checkouts/:id/orders/:orderId/received',
    {
      config: USER,
      schema: {
        operationId: 'acknowledgeMyCheckoutOrder',
        tags,
        params: OrderParams,
        response: { 200: CheckoutDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      await deps.work.acknowledge(await orderOf(actor.id, request.params), actor);
      return checkoutView(actor.id, request.params.id);
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/claim',
    {
      config: USER,
      schema: {
        operationId: 'claimMyCheckoutOrder',
        tags,
        params: OrderParams,
        body: ClaimBody,
        response: { 200: CheckoutDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      await deps.work.claim(await orderOf(actor.id, request.params), request.body, actor);
      return checkoutView(actor.id, request.params.id);
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/return',
    {
      config: USER,
      schema: {
        operationId: 'returnMyCheckoutOrder',
        tags,
        params: OrderParams,
        body: ReturnBody,
        response: { 200: CheckoutDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      await deps.returns.request(await orderOf(actor.id, request.params), request.body, actor);
      return checkoutView(actor.id, request.params.id);
    },
  );

  app.post(
    '/v1/checkouts/:id/orders/:orderId/return/withdraw',
    {
      config: USER,
      schema: {
        operationId: 'withdrawMyCheckoutReturn',
        tags,
        params: OrderParams,
        response: { 200: CheckoutDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      await deps.returns.withdraw(await orderOf(actor.id, request.params), actor);
      return checkoutView(actor.id, request.params.id);
    },
  );
}
