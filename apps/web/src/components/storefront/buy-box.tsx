// The buy box on the product page (docs/design/storefront.md §4, SF1, SF2; offers.md §1): the
// winning offer's price with GST against the MRP, who sells it, when it arrives at the visitor's
// PIN code, and the other sellers in the buy box's order. With a PIN code, each price delivered
// there per unit (storefront-gaps.md G4). The `buy` slot is where R1-13's button goes. The MRP
// is shown plainly as the statutory declaration, and a reference price is struck only as the
// basis in force says (consumer-protection-2026.md CP6). In the site's look (TF-UI-40): a white
// card, the price large in Poppins, the facts ticked, the forms on native controls;
// `data-slot="buy-amount"` and `"buy-delivered"` are the prices' stable hooks. Each offer's stock
// is said as Commerce judges the seller's count now (offers.md §3.1, TD-08b), never as a promise:
// ticked only when counted in time, otherwise a caution in words (`data-slot="buy-stock"`).
import type { BrandConfig } from '@brand/config';
import { policyPath } from '@platform/contracts/policies';
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { setPlace } from '../../app/actions/storefront';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { shopBuyBox } from '../../i18n/messages/shop-buy-box';
import { shopPlaceErrors } from '../../i18n/messages/shop-place-errors';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import { rupees } from '../../lib/account/format';
import { quantityText } from '../../lib/account/materials';
import {
  authorisedText,
  availabilityText,
  belowReferenceText,
  deliveredText,
  deliveryDaysText,
  gstRateText,
  limitsText,
  MAX_QUANTITY,
  unitPriceText,
  type OfferView,
  type Place,
} from '../../lib/storefront/buy-box';
import { SellerCard } from '../account/seller-card';
import { CONTROL, FIELD, FIELD_ERROR, TEXT_LINK, cta } from '../ds/styles';
import { NOTE, PANEL } from './shop-ds';

/** What the place form comes back with (`?place=`), in words; null for a code we did not write. */
export const placeError = (code: string | null | undefined, locale: Locale): string | null =>
  hasKey(shopPlaceErrors, code) ? translator(locale, shopPlaceErrors)(code) : null;

/** The support line as a link, for the messages that end with "call us on …". */
const callLink = (phone: string) => (chunks: ReactNode) => (
  <a href={`tel:${phone}`} className={TEXT_LINK}>
    {chunks}
  </a>
);

/** The price delivered to the PIN code, under the price itself. */
function Delivered({ children }: { children: ReactNode }) {
  return (
    <p data-slot="buy-delivered" className="text-sm font-medium text-ink">
      {children}
    </p>
  );
}

/** A fact about the offer, ticked; `strong` for the delivery promise. */
function Fact({ strong = false, children }: { strong?: boolean; children: ReactNode }) {
  return (
    <li className={cn('flex items-start gap-2', strong && 'font-semibold text-success-fg')}>
      <span aria-hidden="true" className="text-success-fg">
        ✓
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** A stock line ticked like a fact: counted in time. */
// i18n-ignore: class names
const STOCK_COUNTED = 'flex items-start gap-2';

/** A stock line to rely on less: stale, or not counted; a caution mark and the words say so. */
// i18n-ignore: class names
const STOCK_CAUTION = 'text-warning-fg flex items-start gap-2';

/**
 * TD-08b: the seller's stock count, counted or not and when. A stale or uncounted one says the
 * seller confirms it on accepting, so no buyer reads a count as goods held for them.
 */
function StockLine({ view, as: Tag }: { view: OfferView; as: 'li' | 'p' }) {
  const text = availabilityText(view.availability, requestLocale());
  if (!text || !view.availability) return null;
  const counted = view.availability.state === 'confirmed';
  return (
    <Tag
      data-slot="buy-stock"
      data-state={view.availability.state}
      className={counted ? STOCK_COUNTED : cn(STOCK_CAUTION, Tag === 'p' && 'text-sm')}
    >
      <span aria-hidden="true" className={counted ? 'text-success-fg' : undefined}>
        {counted ? '✓' : '!'}
      </span>
      <span className="min-w-0">{text}</span>
    </Tag>
  );
}

function Price({
  view,
  quantity,
  pincode,
  brand,
}: {
  view: OfferView;
  quantity: number;
  pincode: string | null;
  brand: BrandConfig;
}) {
  const t = serverT(shopBuyBox);
  const locale = requestLocale();
  const unit = unitPriceText(view, locale);
  if (!unit || view.gstRateBps === null) {
    const phone = brand.support.phone;
    return <p className={NOTE}>{t.rich('notOnline', { phone, call: callLink(phone) })}</p>;
  }
  const below = belowReferenceText(view, locale);
  const delivered = deliveredText(view, pincode, locale);
  const reference = view.reference;
  return (
    <div className="flex flex-col gap-1">
      <p
        data-slot="buy-amount"
        className="font-heading text-3xl font-bold tracking-tight text-ink tabular-nums"
      >
        {unit}
      </p>
      {delivered ? <Delivered>{delivered}</Delivered> : null}
      {reference?.basis === 'lowest_in_window' ? (
        <p className="text-sm text-ink-muted">
          {t.rich('priorLowest', {
            days: reference.windowDays,
            price: rupees(reference.paise),
            s: (chunks) => <s>{chunks}</s>,
          })}
          {below ? ` · ${below}` : null}
        </p>
      ) : null}
      <p className="text-sm text-ink-muted">
        {t('inclusive', { rate: gstRateText(view.gstRateBps, locale) })}
        {reference?.basis === 'mrp' ? (
          <>
            {' · '}
            <span>
              {t.rich('mrp', {
                mrp: rupees(reference.paise),
                s: (chunks) => <s>{chunks}</s>,
              })}
            </span>
            {below ? ` · ${below}` : null}
          </>
        ) : view.mrpPaise !== null ? (
          <>
            {' · '}
            <span>{t('mrpDeclared', { mrp: rupees(view.mrpPaise) })}</span>
          </>
        ) : null}
      </p>
      {view.line && quantity > 1 ? (
        <p className="mt-1 rounded-xl bg-surface-sunken px-3 py-2 text-sm text-ink">
          {t.rich('lineTotal', {
            quantity: quantityText(quantity, view.unit, locale),
            total: rupees(view.line.totalPaise),
            gst: rupees(view.line.gstPaise),
            b: (chunks) => <strong>{chunks}</strong>,
          })}
        </p>
      ) : null}
    </div>
  );
}

/** The brand's authorisation of the seller (supply-chain.md S8), in words beside a mark. */
function AuthorisedBadge({ view }: { view: OfferView }) {
  if (!view.authorised) return null;
  return (
    <p className="inline-flex items-center gap-1.5 self-start rounded-full border border-success-border bg-success-bg px-3 py-1 text-xs font-semibold text-success-fg">
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        width="16"
        height="16"
        className="shrink-0 fill-current"
      >
        <path d="M8 1 2 3.5V8c0 3.3 2.5 6.1 6 7 3.5-.9 6-3.7 6-7V3.5L8 1Zm-1 10L4.5 8.5l1-1L7 9l3.5-3.5 1 1L7 11Z" />
      </svg>
      {authorisedText(view.authorised, requestLocale())}
    </p>
  );
}

/** The quantity to price, by GET: the page comes back priced at it. */
function QuantityForm({
  path,
  sku,
  quantity,
  unit,
}: {
  path: string;
  sku: string;
  quantity: number;
  /** The winner's unit; null without one. */
  unit: string | null;
}) {
  const t = serverT(shopBuyBox);
  const locale = requestLocale();
  return (
    <form
      method="get"
      action={serverHref(path.split('?')[0]!)}
      className="flex min-w-0 items-end gap-2 border-t border-border pt-4"
    >
      <input type="hidden" name="sku" value={sku} />
      <label className={cn(FIELD, 'flex-1')}>
        <span>
          {unit !== null
            ? t('quantityUnit', { unit: quantityText(2, unit, locale).replace(/^2 /, '') })
            : t('quantity')}
        </span>
        <input
          className={CONTROL}
          name="quantity"
          type="number"
          inputMode="numeric"
          min={1}
          max={MAX_QUANTITY}
          defaultValue={quantity}
        />
      </label>
      <button type="submit" className={cn(cta('outline', 'md'), 'min-h-11')}>
        {t('update')}
      </button>
    </form>
  );
}

/** The city and PIN code to deliver to: the prices and the promise follow them. */
function PlaceForm({
  path,
  place,
  cities,
  placeError,
}: {
  path: string;
  place: Place;
  cities: readonly string[];
  placeError: string | null;
}) {
  const t = serverT(shopBuyBox);
  // i18n-ignore: class names
  const wide = 'sm:col-span-2 lg:col-span-1 xl:col-span-2';
  return (
    <form
      action={setPlace}
      className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-1 xl:grid-cols-[minmax(0,1fr)_auto]"
    >
      <input type="hidden" name="returnTo" value={path} />
      {cities.length > 1 ? (
        <label className={cn(FIELD, wide)}>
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
      <label className={FIELD}>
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
      {placeError ? (
        <p id="place-error" className={cn(FIELD_ERROR, wide)} role="alert">
          {placeError}
        </p>
      ) : null}
      <button type="submit" className={cn(cta('outline', 'md'), 'min-h-11')}>
        {t('checkDelivery')}
      </button>
    </form>
  );
}

/** The other sellers, folded away, in the buy box's order, and how that order is made. */
function OtherSellers({
  others,
  place,
  brand,
}: {
  others: readonly OfferView[];
  place: Place;
  brand: BrandConfig;
}) {
  const t = serverT(shopBuyBox);
  const locale = requestLocale();
  return (
    <details className="group rounded-xl border border-border">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-[inherit] px-4 text-sm font-semibold text-ink outline-none hover:bg-surface-sunken focus-visible:ring-3 focus-visible:ring-focus-ring [&::-webkit-details-marker]:hidden">
        {t('moreSellers', { n: others.length })}
        <span
          aria-hidden="true"
          className="text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
        >
          ▾
        </span>
      </summary>
      <ol className="flex flex-col divide-y divide-border border-t border-border">
        {others.map((view) => {
          const delivered = deliveredText(view, place.pincode, locale);
          return (
            <li key={view.offerId} className="flex min-w-0 flex-col gap-2 px-4 py-3">
              <p className="text-sm font-semibold text-ink tabular-nums">
                {unitPriceText(view, locale) ?? t('notOnlineShort')} ·{' '}
                {deliveryDaysText(view.deliveryDays, locale)}
              </p>
              {delivered ? <Delivered>{delivered}</Delivered> : null}
              <StockLine view={view} as="p" />
              {view.authorised ? <AuthorisedBadge view={view} /> : null}
              {view.seller ? <SellerCard seller={view.seller} brand={brand} /> : null}
            </li>
          );
        })}
      </ol>
      <p className={cn(NOTE, 'border-t border-border px-4 py-3')}>
        {t.rich('rank', {
          link: (chunks) => (
            <Link href={serverHref(policyPath('ranking'))} className={TEXT_LINK}>
              {chunks}
            </Link>
          ),
        })}
      </p>
    </details>
  );
}

export function BuyBox({
  path,
  sku,
  place,
  cities,
  quantity,
  views,
  promise,
  placeError,
  buy,
  brand,
}: {
  /** The brand in force (R2-75). */
  brand: BrandConfig;
  /** The product page as it is now, to return to after choosing the place. */
  path: string;
  sku: string;
  place: Place;
  cities: readonly string[];
  quantity: number;
  /** The winner first; null when Commerce could not answer. */
  views: readonly OfferView[] | null;
  promise: string | null;
  placeError: string | null;
  buy?: ReactNode;
}) {
  const t = serverT(shopBuyBox);
  const locale = requestLocale();
  const phone = brand.support.phone;
  const [winner, ...others] = views ?? [];
  const where = place.pincode ? `${place.pincode}, ${place.city}` : place.city;
  const limits = winner ? limitsText(winner, locale) : null;
  return (
    <section
      data-ds
      id="buy"
      className={cn(PANEL, 'scroll-mt-24 border-t-4 border-t-brand')}
      aria-labelledby="buy-title"
    >
      <h2 id="buy-title" className="sr-only">
        {t('priceAndDelivery')}
      </h2>
      {views === null ? (
        <p className={NOTE} role="status">
          {t.rich('unavailable', { phone, call: callLink(phone) })}
        </p>
      ) : !winner ? (
        <p className={NOTE} role="status">
          {t('notSoldThere', { where })}
        </p>
      ) : (
        <>
          <Price view={winner} quantity={quantity} pincode={place.pincode} brand={brand} />
          <ul className="flex flex-col gap-1.5 text-sm text-ink">
            {limits ? <Fact>{limits}</Fact> : null}
            <Fact>{deliveryDaysText(winner.deliveryDays, locale)}</Fact>
            <StockLine view={winner} as="li" />
            {promise ? <Fact strong>{promise}</Fact> : null}
          </ul>
          {winner.authorised ? <AuthorisedBadge view={winner} /> : null}
          {winner.seller ? <SellerCard seller={winner.seller} brand={brand} /> : null}
          <div className="flex min-w-0 flex-col gap-2">
            {buy ?? <p className={NOTE}>{t.rich('opensSoon', { phone, call: callLink(phone) })}</p>}
          </div>
        </>
      )}
      <QuantityForm path={path} sku={sku} quantity={quantity} unit={winner ? winner.unit : null} />
      <PlaceForm path={path} place={place} cities={cities} placeError={placeError} />
      {others.length > 0 ? <OtherSellers others={others} place={place} brand={brand} /> : null}
    </section>
  );
}
