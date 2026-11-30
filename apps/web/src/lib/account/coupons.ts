// The person's own coupons still to use (docs/design/growth.md G2, G4; promotions.md, owned
// coupons): referral rewards and coupons made from trade points, soonest-ending first as core-api
// lists them, each with what it takes off, the cart it needs and when it ends. Pure.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountCoupons } from '../../i18n/messages/lib-account-coupons';
import { day, rupees } from './format';

type CouponsPath = CoreApiPaths['/v1/me/coupons']['get'];
export type MyCoupon =
  CouponsPath['responses'][200]['content']['application/json']['coupons'][number];

/** "₹250 off a cart of ₹2,000 or more, until 17 Nov 2026". */
export function couponTerms(
  c: Pick<MyCoupon, 'amountPaise' | 'minGoodsPaise' | 'endsAt'>,
  locale: Locale,
): string {
  const t = translator(locale, libAccountCoupons);
  const values = { amount: rupees(c.amountPaise), date: day(c.endsAt) };
  return BigInt(c.minGoodsPaise) > 0n
    ? t('termsWithMinimum', { ...values, minimum: rupees(c.minGoodsPaise) })
    : t('terms', values);
}

/** The coupons still to offer: not the one already on the cart, in core-api's order. */
export const couponsToOffer = (coupons: readonly MyCoupon[], onCart: string | null = null) =>
  coupons.filter((c) => c.code !== onCart);
