// The cart's promotions as the storefront shows them (docs/design/promotions.md §4, §6; R2-03): the
// coupon a customer typed and why it does not apply, each promotion with what it takes off, and
// what is left to pay. core-api evaluates every promotion on the server (P1); these rules only
// read its answer and say it in words. Pure, so they are unit-tested.
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopCouponRefusals } from '../../i18n/messages/lib-shop-coupon-refusals';
import { libShopPromotions } from '../../i18n/messages/lib-shop-promotions';
import type { CartView } from './cart-view';

export type AppliedPromotion = CartView['promotions'][number];
export type CouponRefusal = NonNullable<NonNullable<CartView['coupon']>['refusal']>;

/** A coupon code as core-api takes it (promotions.md §2): 4 to 20 letters and digits. */
const COUPON_CODE = /^[A-Z0-9]{4,20}$/;

/** The code from the coupon box, trimmed and in capitals, or null when it cannot be a code. */
export function couponCode(value: unknown): string | null {
  const code = String(value ?? '')
    .trim()
    .toUpperCase();
  return COUPON_CODE.test(code) ? code : null;
}

/** Why a coupon does not apply (promotions.md §4 step 3), in words a customer can act on. */
export const couponRefusalText = (refusal: CouponRefusal, locale: Locale): string =>
  translator(locale, libShopCouponRefusals)(refusal);

/** The coupon on the cart: none, taking its amount off, refused with a reason, or waiting. */
export type CouponState =
  | { kind: 'none' }
  | { kind: 'applied'; code: string; amountPaise: bigint }
  | { kind: 'refused'; code: string; reason: string }
  | { kind: 'waiting'; code: string; reason: string };

/**
 * Where the cart's coupon stands. A coupon core-api neither applied nor refused is kept for the
 * cart: it waits for every line to be priced, or gives nothing on the cart as it is.
 */
export function couponState(
  cart: Pick<CartView, 'coupon' | 'promotions' | 'lines'>,
  locale: Locale,
): CouponState {
  const coupon = cart.coupon;
  if (!coupon) return { kind: 'none' };
  if (coupon.refusal) {
    return {
      kind: 'refused',
      code: coupon.code,
      reason: couponRefusalText(coupon.refusal, locale),
    };
  }
  const applied = cart.promotions.find((p) => p.code === coupon.code);
  if (applied) {
    return { kind: 'applied', code: coupon.code, amountPaise: BigInt(applied.amountPaise) };
  }
  const blocked = cart.lines.some((l) => l.problems.length > 0 || l.totalPaise === null);
  return {
    kind: 'waiting',
    code: coupon.code,
    reason: translator(locale, libShopPromotions)(blocked ? 'waitingBlocked' : 'waitingNothing'),
  };
}

/** The notice after a coupon was set (W5: codes, never text), from where it stands now. */
export const couponNotice = (state: CouponState) =>
  state.kind === 'applied'
    ? 'coupon_applied'
    : state.kind === 'refused'
      ? 'coupon_refused'
      : 'coupon_saved';

/** "Festive offer (DIWALI10)" for a coupon; the name alone for an automatic discount. */
export const promotionLabel = (p: Pick<AppliedPromotion, 'name' | 'code'>) =>
  p.code ? `${p.name} (${p.code})` : p.name;

/** The goods with GST less the promotions' discount, or null while the goods have no total. */
export function goodsAfterDiscount(
  goodsPaise: bigint | null,
  discountPaise: string | bigint,
): bigint | null {
  return goodsPaise === null ? null : goodsPaise - BigInt(discountPaise);
}
