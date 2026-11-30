// The sharer's links (docs/design/shared-carts.md §3, H4): each shared cart with when it was made
// and until when it works, how often it was opened (never by whom), whether it was taken into a
// cart and bought, and a Revoke button while it works. Links are made from the cart. In the site's
// look (TF-UI-40).
import { Badge } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { revokeCartShare } from '../../../actions/shared-carts';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Notice,
  QUOTE,
} from '../../../../components/account/ds';
import { cta } from '../../../../components/ds/styles';
import type { Locale, TranslatorOf } from '../../../../i18n/catalogue';
import { shopSharedCart } from '../../../../i18n/messages/shop-shared-cart';
import { getLocale, getT } from '../../../../i18n/server';
import { moment, TONE_BADGE } from '../../../../lib/account/format';
import { requireCustomer } from '../../../../lib/account/session';
import { param, type Search } from '../../../../lib/site';
import { myCartShares, storefrontSettings } from '../../../../lib/storefront/data';
import { shareListNotice, shareRow, type CartShare } from '../../../../lib/storefront/shared-carts';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(shopSharedCart);
  return { title: t('metaTitle') };
}

/** One shared link: what it holds and when, its state, the facts about it, and Revoke. */
function ShareItem({
  share,
  now,
  locale,
  t,
}: {
  share: CartShare;
  now: Date;
  locale: Locale;
  t: TranslatorOf<typeof shopSharedCart>;
}) {
  const row = shareRow(share, now, locale);
  return (
    <li data-tone={row.status.tone} className="flex min-w-0 flex-col gap-3 px-5 py-4">
      <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <span className="min-w-0 font-semibold break-words text-ink">
          {row.things} · {row.created}
        </span>
        <Badge tone={TONE_BADGE[row.status.tone]} className="self-start sm:self-center">
          {row.status.label}
        </Badge>
      </div>
      {row.note ? <p className={QUOTE}>“{row.note}”</p> : null}
      <ul className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm text-ink-muted sm:grid-cols-2">
        <li>{row.expiry}</li>
        <li>{row.opened}</li>
        <li>{row.taken}</li>
        <li>{row.bought}</li>
      </ul>
      {row.canRevoke ? (
        <form action={revokeCartShare}>
          <input type="hidden" name="shareId" value={row.id} />
          <button
            type="submit"
            className={cta('outline', 'md')}
            aria-label={t('revokeLabel', { at: moment(share.createdAt) })}
          >
            {t('revoke')}
          </button>
        </form>
      ) : null}
    </li>
  );
}

export default async function SharedCartsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [locale, t] = await Promise.all([getLocale(), getT(shopSharedCart)]);
  const customer = await requireCustomer('/account/shared-carts');
  const [shares, query, settings] = await Promise.all([
    myCartShares(customer.token),
    searchParams,
    storefrontSettings(),
  ]);
  const notice = shareListNotice(param(query, 'share'), locale);
  const now = new Date();
  return (
    <AccountPage>
      <AccountHead
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { days: settings.shareDays })}
      />
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      {shares === null ? (
        <Notice tone="danger">{t('loadFailed')}</Notice>
      ) : shares.length === 0 ? (
        <EmptyState
          title={t('emptyTitle')}
          action={
            <Link href="/cart" className={cta('outline', 'md')}>
              {t('goToCart')}
            </Link>
          }
        >
          {t('emptyBody')}
        </EmptyState>
      ) : (
        <ul
          data-ds
          aria-label={t('listLabel')}
          className="flex min-w-0 flex-col divide-y divide-border rounded-container border border-border bg-surface"
        >
          {shares.map((share) => (
            <ShareItem key={share.id} share={share} now={now} locale={locale} t={t} />
          ))}
        </ul>
      )}
    </AccountPage>
  );
}
