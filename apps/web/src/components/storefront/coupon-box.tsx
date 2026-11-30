// The cart's coupon box (docs/design/promotions.md §4, §6; R2-03): a code to apply, or the one on
// the cart with what it takes off, or why it takes nothing off, and a way to remove it. core-api
// keeps the coupon on the account's cart and evaluates it on every read (P1). In the site's look
// (TF-UI-40); `data-slot="coupon-box"` is its stable hook.
import { cn } from '@brand/site-ui';
import { applyCartCoupon, removeCartCoupon } from '../../app/actions/cart';
import { shopCart } from '../../i18n/messages/shop-cart';
import { serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import type { CouponState } from '../../lib/storefront/promotions';
import { CONTROL, cta, FIELD } from '../ds/styles';

function RemoveCoupon({ code }: { code: string }) {
  const t = serverT(shopCart);
  return (
    <form action={removeCartCoupon}>
      <button type="submit" className={cta('ghost', 'md')} aria-label={t('removeCoupon', { code })}>
        {t('remove')}
      </button>
    </form>
  );
}

/** The signed-in cart's coupon: a code to apply, or the one applied, refused or waiting. */
export function CouponBox({ state }: { state: CouponState }) {
  const t = serverT(shopCart);
  return (
    <section
      data-ds
      data-slot="coupon-box"
      aria-labelledby="coupon-title"
      className="flex min-w-0 flex-col gap-3"
    >
      <h3 id="coupon-title" className="font-heading text-base font-semibold text-ink">
        {t('coupon')}
      </h3>
      {state.kind === 'none' ? null : (
        <div
          data-state={state.kind}
          className={cn(
            'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-sm',
            state.kind === 'applied'
              ? 'border-success-border bg-success-bg text-success-fg'
              : 'border-warning-border bg-warning-bg text-warning-fg',
          )}
        >
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="break-all">
              <strong>{state.code}</strong>
              {state.kind === 'applied'
                ? t('amountOff', { amount: rupees(state.amountPaise) })
                : null}
            </p>
            {state.kind === 'applied' ? null : (
              <p role={state.kind === 'refused' ? 'alert' : undefined}>{state.reason}</p>
            )}
          </div>
          <RemoveCoupon code={state.code} />
        </div>
      )}
      {state.kind === 'applied' ? null : (
        <form action={applyCartCoupon} className="flex flex-wrap items-end gap-3">
          <label className={cn(FIELD, 'flex-1 basis-40')}>
            <span>{state.kind === 'none' ? t('couponCode') : t('anotherCouponCode')}</span>
            <input
              className={CONTROL}
              name="code"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={20}
              required
            />
          </label>
          <button type="submit" className={cta('outline', 'md')}>
            {t('apply')}
          </button>
        </form>
      )}
    </section>
  );
}
