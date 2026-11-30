// A shared cart (docs/design/shared-carts.md §1, §3): the materials a contractor or designer put
// together, priced now at the visitor's place (H2), with "Approve and pay" to copy them into the
// visitor's own cart (H3). Never indexed, and the link's token never leaves in a Referer. An
// unknown, expired or revoked link shows "not available" (H1). In the site's look (TF-UI-40).
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setPlace } from '../../actions/storefront';
import { placeError as placeErrorText } from '../../../components/storefront/buy-box';
import { AccountHead, AccountPage, Notice } from '../../../components/account/ds';
import { CONTROL, cta, FIELD, FIELD_ERROR } from '../../../components/ds/styles';
import { SharedLines, SharedSummaryBox } from '../../../components/storefront/shared-cart';
import { CART_LAYOUT } from '../../../components/storefront/shop-ds';
import { ShopFrame } from '../../../components/storefront/shop-frame';
import { accountSharedCartLink } from '../../../i18n/messages/account-shared-cart-link';
import { getLocale, getT } from '../../../i18n/server';
import { siteUrl } from '../../../lib/content';
import { param, type Search } from '../../../lib/site';
import { openSharedCart, sessionCookie, visitorPlace } from '../../../lib/storefront/data';
import {
  placeText,
  SHARE_TOKEN,
  sharedCartPath,
  sharedCartSummary,
  sharedLineView,
  takeNotice,
} from '../../../lib/storefront/shared-carts';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountSharedCartLink);
  return {
    title: t('metaTitle'),
    robots: { index: false, follow: false },
    referrer: 'same-origin',
  };
}

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Search> };

export default async function SharedCartPage({ params, searchParams }: Props) {
  const [{ token }, query, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(accountSharedCartLink),
  ]);
  if (!SHARE_TOKEN.test(token)) notFound();
  const [{ place, cities }, session] = await Promise.all([visitorPlace(), sessionCookie()]);
  const shared = await openSharedCart(token, place);
  if (shared === 'gone') notFound();
  if (shared === null) throw new Error('shared cart unavailable');
  const lines = shared.lines.map((line) => sharedLineView(line, place, locale));
  const summary = sharedCartSummary(lines);
  const where = placeText(place);
  const path = sharedCartPath(token);
  const notice = takeNotice(param(query, 'take'), locale);
  const placeError = placeErrorText(param(query, 'place'), locale);

  return (
    <ShopFrame siteUrl={siteUrl()} crumbs={[]}>
      <AccountPage>
        <AccountHead eyebrow={t('eyebrow')} title={t('title')} lede={t('lede', { where })} />
        {shared.note ? (
          <figure
            data-ds
            className="flex flex-col gap-2 rounded-container border border-border bg-surface p-5"
          >
            <blockquote className="border-l-4 border-brand pl-4 text-base leading-relaxed break-words text-ink italic">
              <p>{shared.note}</p>
            </blockquote>
            <figcaption className="text-sm text-ink-muted">{t('noteCaption')}</figcaption>
          </figure>
        ) : null}
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        <form
          action={setPlace}
          id="buy"
          data-ds
          className="flex flex-wrap items-end gap-3 rounded-container border border-border bg-surface p-4 sm:p-5"
        >
          <input type="hidden" name="returnTo" value={path} />
          {cities.length > 1 ? (
            <label className={cn(FIELD, 'flex-1 basis-40')}>
              <span>{t('city')}</span>
              <select className={CONTROL} name="city" defaultValue={place.city}>
                {cities.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <input type="hidden" name="city" value={place.city} />
          )}
          <label className={cn(FIELD, 'flex-1 basis-40')}>
            <span>{t('pincode')}</span>
            <input
              className={CONTROL}
              name="pincode"
              inputMode="numeric"
              autoComplete="postal-code"
              pattern="[1-9][0-9]{5}"
              maxLength={6}
              defaultValue={place.pincode ?? ''}
              aria-describedby={placeError ? 'place-error' : undefined}
            />
          </label>
          <button type="submit" className={cta('outline', 'md')}>
            {t('priceHere')}
          </button>
          {placeError ? (
            <p id="place-error" className={cn(FIELD_ERROR, 'w-full')} role="alert">
              {placeError}
            </p>
          ) : null}
        </form>
        <div className={CART_LAYOUT}>
          <SharedLines lines={lines} />
          <SharedSummaryBox
            token={token}
            lines={lines}
            summary={summary}
            expiresAt={shared.expiresAt}
            where={where}
            signedIn={Boolean(session)}
          />
        </div>
      </AccountPage>
    </ShopFrame>
  );
}
