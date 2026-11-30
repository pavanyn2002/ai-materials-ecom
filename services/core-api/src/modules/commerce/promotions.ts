// Promotions in the cart and the checkout (docs/design/promotions.md §4, §5): the coupon a customer
// typed, what Pricing's promotions give the cart as priced, and the port to reserve, confirm,
// release and give back what a checkout applied. Pricing decides; Commerce carries it into the
// intent's shares, the orders' lines and the refunds.
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq } from 'drizzle-orm';
import type { Evaluation, PromoLine, SellerEvaluation } from '../pricing';
import type { PricedCart, SellerDiscounts } from './checkout-pricing';
import {
  commerceCartCoupons,
  commerceCheckouts,
  type CheckoutPromotion,
} from './schema-marketplace';

/** Pricing's promotions, as Commerce uses them (wired in app.ts). */
export interface CheckoutPromotions {
  evaluate(input: {
    customerId: string;
    firstOrder: boolean;
    lines: readonly PromoLine[];
    coupon: string | null;
    /** The EMI plan picked at checkout, for no-cost EMI (financing.md §4). */
    emi?: { tenureMonths: number; annualRateBps: number } | undefined;
  }): Promise<Evaluation>;
  /** Sellers' own promotions on a cart's lines (seller-promotions.md §4); none when unset. */
  evaluateSellers?: SellerDiscounts;
  /** The plan lengths live no-cost EMI promotions cover, indicatively (financing.md §5). */
  noCostTenures?(): Promise<number[]>;
  reserve(
    checkoutId: string,
    customerId: string,
    applied: readonly { promotionId: string; amountPaise: bigint }[],
  ): Promise<void>;
  confirm(tx: Tx, checkoutId: string): Promise<number>;
  /** The coupon codes a paid checkout used, sellers' too (seller-promotions.md S4). */
  codesOf?(tx: Tx, checkoutId: string): Promise<string[]>;
  release(tx: Tx, checkoutId: string): Promise<number>;
  releaseNow(checkoutId: string): Promise<number>;
  giveBack(tx: Tx, checkoutId: string, promotionId: string, amountPaise: bigint): Promise<void>;
}

const NOTHING: Evaluation = {
  applied: [],
  lineDiscounts: new Map(),
  orderContributions: new Map(),
  discountPaise: 0n,
  couponRefusal: null,
};

/** Without Pricing's promotions (tests of other modules): nothing applies, nothing is kept. */
export const noPromotions: CheckoutPromotions = {
  evaluate: async () => NOTHING,
  reserve: async () => undefined,
  confirm: async () => 0,
  release: async () => 0,
  releaseNow: async () => 0,
  giveBack: async () => undefined,
};

/** A priced line's key: its seller order (consignment) and its variant. */
export const promoLineKey = (orderKey: string, variantId: string) => `${orderKey}|${variantId}`;

/** The cart's priced lines as promotions see them: gross with GST, category path, brand. */
export function promoLines(
  cart: Pick<PricedCart, 'lines' | 'priced'>,
  ownSellerOrgIds: readonly string[] = [],
): PromoLine[] {
  if (!cart.priced) return [];
  const facts = new Map(cart.lines.map((l) => [l.variantId, l.variant]));
  // Samples are at the seller's sample price, refunded later (samples.md Q6): no promotion.
  // R2-70 (SHOP-1): nor a seller's own goods bought by its member, which {Brand} would fund
  // into the seller's own hold (as samples.md S9 for samples).
  return cart.priced.orders
    .filter((order) => !order.sample && !ownSellerOrgIds.includes(order.sellerOrgId))
    .flatMap((order) =>
      order.priced.lines.map((line) => {
        const variant = facts.get(line.variantId);
        return {
          key: promoLineKey(order.key, line.variantId),
          orderKey: order.key,
          grossPaise: BigInt(line.totalPaise),
          categoryIds: variant?.categoryPath ?? [line.categoryId],
          brand: variant?.brand ?? '',
        };
      }),
    );
}

/** The seller order (consignment) a line key belongs to: everything before its variant. */
const orderKeyOf = (lineKey: string) => lineKey.slice(0, lineKey.lastIndexOf('|'));

/** What the checkout stores of the promotions applied, per seller order (promotions.md §2). */
export const checkoutPromotionsOf = (
  evaluation: Evaluation,
  orderIdOf: ReadonlyMap<string, string>,
): CheckoutPromotion[] =>
  evaluation.applied.map((a) => {
    const orders: Record<string, bigint> = {};
    for (const [lineKey, share] of a.lines) {
      const orderId = orderIdOf.get(orderKeyOf(lineKey));
      if (orderId && share > 0n) orders[orderId] = (orders[orderId] ?? 0n) + share;
    }
    return {
      promotionId: a.promotionId,
      name: a.name,
      code: a.code,
      amountPaise: String(a.amountPaise),
      orders: Object.fromEntries(Object.entries(orders).map(([k, v]) => [k, String(v)])),
    };
  });

/**
 * P5: what goes back to each promotion when `amountPaise` of an order's contribution returns:
 * in proportion to the promotions' amounts in that order, to the paisa (largest remainder).
 */
export function giveBackSplit(
  promotions: readonly CheckoutPromotion[],
  orderId: string,
  amountPaise: bigint,
): Map<string, bigint> {
  const parts = promotions
    .map((p) => ({ id: p.promotionId, in: BigInt(p.orders[orderId] ?? '0') }))
    .filter((p) => p.in > 0n);
  const total = parts.reduce((sum, p) => sum + p.in, 0n);
  const out = new Map<string, bigint>();
  if (amountPaise <= 0n || total === 0n) return out;
  const take = amountPaise < total ? amountPaise : total;
  const shares = parts.map((p) => ({
    id: p.id,
    floor: (take * p.in) / total,
    remainder: (take * p.in) % total,
  }));
  let left = take - shares.reduce((sum, s) => sum + s.floor, 0n);
  for (const s of [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1,
  )) {
    const extra = left > 0n ? 1n : 0n;
    left -= extra;
    out.set(s.id, s.floor + extra);
  }
  return out;
}

export function createCartPromotions(deps: {
  db: Db;
  clock: Clock;
  promotions: CheckoutPromotions;
}) {
  const { db, clock, promotions } = deps;

  async function coupon(customerId: string): Promise<string | null> {
    const [row] = await db
      .select({ code: commerceCartCoupons.code })
      .from(commerceCartCoupons)
      .where(eq(commerceCartCoupons.customerId, customerId));
    return row?.code ?? null;
  }

  /** A first order is the customer's first paid marketplace checkout. */
  async function firstOrder(customerId: string): Promise<boolean> {
    const [paid] = await db
      .select({ id: commerceCheckouts.id })
      .from(commerceCheckouts)
      .where(
        and(eq(commerceCheckouts.customerId, customerId), eq(commerceCheckouts.status, 'paid')),
      )
      .limit(1);
    return paid === undefined;
  }

  return {
    promotions,
    coupon,

    async setCoupon(customerId: string, code: string): Promise<void> {
      const now = clock.now();
      const value = code.trim().toUpperCase();
      await db
        .insert(commerceCartCoupons)
        .values({ customerId, code: value, updatedAt: now })
        .onConflictDoUpdate({
          target: commerceCartCoupons.customerId,
          set: { code: value, updatedAt: now },
        });
    },

    async clearCoupon(customerId: string): Promise<void> {
      await db.delete(commerceCartCoupons).where(eq(commerceCartCoupons.customerId, customerId));
    },

    /**
     * What the cart gets now from {Brand}'s promotions, with the coupon typed; nothing while the
     * cart cannot be priced. The sellers' own discounts are already in `cart.priced` (S4): a code
     * that is a seller's coupon is theirs, so {Brand}'s evaluation leaves it, and its refusal is
     * the seller evaluation's.
     */
    async forCart(
      customerId: string,
      cart: Pick<PricedCart, 'lines' | 'priced' | 'sellers'>,
      /** A no-cost EMI plan the customer picked (financing.md §4). */
      emi?: { tenureMonths: number; annualRateBps: number } | undefined,
      /** The organisations the customer belongs to: their own goods take no promotion. */
      ownSellerOrgIds: readonly string[] = [],
    ): Promise<{
      evaluation: Evaluation;
      coupon: string | null;
      sellers: SellerEvaluation | null;
    }> {
      const code = await coupon(customerId);
      const sellers: SellerEvaluation | null = cart.sellers ?? null;
      if (!cart.priced) return { evaluation: NOTHING, coupon: code, sellers: null };
      const sellersCoupon = sellers?.couponIsSellers === true;
      const evaluation = await promotions.evaluate({
        customerId,
        firstOrder: await firstOrder(customerId),
        lines: promoLines(cart, ownSellerOrgIds),
        coupon: sellersCoupon ? null : code,
        ...(emi ? { emi } : {}),
      });
      return {
        evaluation:
          sellersCoupon && sellers
            ? { ...evaluation, couponRefusal: sellers.couponRefusal }
            : evaluation,
        coupon: code,
        sellers,
      };
    },
  };
}

export type CartPromotions = ReturnType<typeof createCartPromotions>;
