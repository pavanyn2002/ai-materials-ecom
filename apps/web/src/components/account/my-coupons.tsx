// "Your coupons" (docs/design/growth.md G2, G4): the person's own coupons still to use, referral
// rewards and coupons made from trade points, each with what it takes off, the cart it needs and
// when it ends, and one tap to apply it through the cart's coupon box (where the edition has the
// shop). On Refer a friend, the
// Trade page and in the cart. In the site's look (TF-UI-40): a section of its own (a `data-ds`
// root), so it sits the same in a page or in the cart's summary; `data-slot="my-coupons"`.
import { cn } from '@brand/site-ui';
import { applyCartCoupon } from '../../editions';
import { ordersMyCoupons } from '../../i18n/messages/orders-my-coupons';
import { requestLocale, serverT } from '../../i18n/server';
import { couponTerms, type MyCoupon } from '../../lib/account/coupons';
import { cta } from '../ds/styles';

export function MyCoupons({
  coupons,
  level = 2,
  empty = null,
}: {
  coupons: readonly MyCoupon[];
  /** The heading's level where it sits: a page section (2), or the cart's summary (3). */
  level?: 2 | 3;
  /** What to say without any; nothing at all by default. */
  empty?: string | null;
}) {
  if (coupons.length === 0 && !empty) return null;
  const t = serverT(ordersMyCoupons);
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section
      data-ds
      data-slot="my-coupons"
      data-level={level}
      aria-labelledby="my-coupons-title"
      className={cn(
        'flex min-w-0 flex-col gap-3',
        level === 2 && 'rounded-container border border-border bg-surface p-5 sm:p-6',
      )}
    >
      <Heading
        id="my-coupons-title"
        className={cn(
          'font-heading leading-snug font-semibold text-ink',
          level === 2 ? 'text-lg sm:text-xl' : 'text-base',
        )}
      >
        {t('title')}
      </Heading>
      {coupons.length === 0 ? (
        <p className="text-sm text-ink-muted">{empty}</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-3">
          {coupons.map((c) => (
            <li
              key={c.code}
              className="flex min-w-0 flex-col gap-2 rounded-xl border border-dashed border-brand bg-brand-soft p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-ink">
                  {c.name} <strong className="font-mono break-all text-brand-ink">{c.code}</strong>
                </span>
                <span className="text-ink-muted">{couponTerms(c, requestLocale())}</span>
              </span>
              {applyCartCoupon ? (
                <form action={applyCartCoupon} className="shrink-0">
                  <input type="hidden" name="code" value={c.code} />
                  <button type="submit" className={cta('outline', 'md')}>
                    {t.rich('apply', {
                      code: c.code,
                      hidden: (chunks) => <span className="sr-only">{chunks}</span>,
                    })}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
