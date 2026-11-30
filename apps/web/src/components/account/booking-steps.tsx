// Booking a quick job in three steps (public-site.md §3): hold the price, choose the site, choose
// a time. Each step is a plain form; the page above it shows where the booking is on the rail.
// Once the price is held, every amount the booking charges shows line by line before payment
// (consumer-protection-2026.md CP7), as core-api prices it. In the site's look (TF-UI-40): each
// step is a panel, the free times are pills by day (`data-slot` `booking-day`, `booking-time`).
import type { BrandConfig } from '@brand/config';
import { cn } from '@brand/site-ui';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { bookJob, chooseSite, holdPrice } from '../../app/actions/jobs';
import { projectsBookingSteps } from '../../i18n/messages/projects-booking-steps';
import { requestLocale, serverT } from '../../i18n/server';
import { day, rupees } from '../../lib/account/format';
import { unitLabel } from '../../lib/catalogue';
import { commonStates } from '../../lib/account/forms';
import type { BookingCharge, QuoteSnapshot, SlotDay } from '../../lib/account/jobs';
import { CONTROL, cta, FIELD, FIELDSET, LEGEND, TEXT_LINK } from '../ds/styles';
import { ChargeLines } from './charge-lines';
import { Choice, DayTimes, Muted, Notice, Panel } from './ds';
import {
  amountOf,
  duration,
  type Offer,
  type PreviewResult,
  estimateError,
} from '../../lib/estimate';

/** A rail step's pill and its mark, by where the step is. */
// i18n-ignore: class names
const RAIL = {
  current: ['border-brand bg-brand-soft text-brand-ink font-semibold', 'bg-brand text-on-brand'],
  done: ['border-success-border bg-success-bg text-success-fg', 'bg-success-fg text-surface'],
  later: ['border-border bg-surface text-ink-muted', 'bg-surface-sunken text-ink-muted'],
} as const;

/**
 * Where the booking (or the shop's checkout) is: done steps ticked, the current one marked for
 * screen readers too. Without `steps` and `label`, the job booking's own, in the reader's language.
 */
export function BookingRail({
  current,
  steps,
  label,
}: {
  current: number;
  steps?: readonly string[];
  label?: string;
}) {
  const t = serverT(projectsBookingSteps);
  const shown = steps ?? [t('railPrice'), t('railSite'), t('railTime')];
  return (
    <ol data-ds aria-label={label ?? t('railLabel')} className="flex flex-wrap gap-2">
      {shown.map((step, index) => {
        const place = index < current ? 'done' : index === current ? 'current' : undefined;
        const [pill, mark] = RAIL[place ?? 'later'];
        return (
          <li
            key={step}
            data-state={place}
            aria-current={place === 'current' ? 'step' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-full border py-1.5 pr-4 pl-1.5 text-sm',
              pill,
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'grid size-6 place-items-center rounded-full text-xs font-bold tabular-nums',
                mark,
              )}
            >
              {index < current ? '✓' : index + 1}
            </span>
            {step}
          </li>
        );
      })}
    </ol>
  );
}

export function PriceStep({
  offer,
  city,
  quantity,
  preview,
}: {
  offer: Offer;
  city: string;
  quantity: string;
  preview: PreviewResult;
}) {
  const t = serverT(projectsBookingSteps);
  const locale = requestLocale();
  const figure = (chunks: React.ReactNode) => (
    <span className="font-heading text-2xl font-bold text-ink tabular-nums">{chunks}</span>
  );
  return (
    <Panel id="price" title={offer.name} lede={offer.summary}>
      {preview.ok ? (
        <p className="text-base leading-relaxed text-ink">
          {offer.kind === 'measured'
            ? t.rich('priceMeasured', {
                price: rupees(preview.preview.totals.totalPaise),
                amount: amountOf(quantity, offer.unit, locale),
                city,
                duration: duration(offer.jobMinutes ?? 60, locale),
                figure,
              })
            : t.rich('priceFixed', {
                price: rupees(preview.preview.totals.totalPaise),
                city,
                duration: duration(offer.jobMinutes ?? 60, locale),
                figure,
              })}
        </p>
      ) : (
        <Notice tone="danger">{estimateError(preview.error, locale)}</Notice>
      )}
      <form action={holdPrice} className="flex flex-col items-start gap-4">
        <input type="hidden" name="slug" value={offer.slug} />
        <input type="hidden" name="city" value={city} />
        <input type="hidden" name="attempt" value={randomUUID()} />
        {offer.kind === 'measured' ? (
          <label className={cn(FIELD, 'w-full sm:max-w-xs')}>
            <span>{t('howMuch', { unit: unitLabel(offer.unit, locale) })}</span>
            <input
              className={CONTROL}
              name="quantity"
              inputMode="decimal"
              defaultValue={quantity}
              required
              pattern="[0-9]{1,6}([.][0-9]{1,2})?"
            />
          </label>
        ) : (
          <input type="hidden" name="quantity" value={quantity} />
        )}
        <Muted>{t('priceHeld')}</Muted>
        <Muted>{t('feeShownBeforePay')}</Muted>
        <button type="submit" className={cta('signal', 'md')}>
          {t('holdPrice')}
        </button>
      </form>
    </Panel>
  );
}

/**
 * The held quote in one line and, with the booking's charge (CP7), every amount it charges: the
 * work with GST, the platform fee with its GST and the total.
 */
export function QuoteSummary({
  quote,
  validUntil,
  charge,
  brand,
}: {
  quote: QuoteSnapshot;
  validUntil: string;
  charge?: BookingCharge | null;
  brand?: BrandConfig;
}) {
  const t = serverT(projectsBookingSteps);
  const locale = requestLocale();
  const values = {
    name: quote.packageName,
    total: rupees(quote.totals.totalPaise),
    date: day(validUntil),
    b: (chunks: React.ReactNode) => <strong className="font-semibold">{chunks}</strong>,
  };
  return (
    <>
      <p data-ds className="text-sm leading-relaxed text-ink">
        {quote.unit !== 'nos' || Number(quote.quantity) !== 1
          ? t.rich('summaryQuantity', {
              ...values,
              amount: amountOf(quote.quantity, quote.unit, locale),
            })
          : t.rich('summary', values)}
      </p>
      {charge && brand ? (
        <ChargeLines
          rows={[
            { kind: 'work', paise: charge.amountPaise },
            { kind: 'platformFee', paise: charge.feePaise },
            { kind: 'platformFeeGst', paise: charge.feeGstPaise },
          ]}
          totalPaise={charge.totalPaise}
          brand={brand}
        />
      ) : null}
    </>
  );
}

export function SiteStep({
  quoteId,
  addresses,
}: {
  quoteId: string;
  addresses: { id: string; line1: string; city: string; pincode: string }[];
}) {
  const t = serverT(projectsBookingSteps);
  const locale = requestLocale();
  return (
    <Panel id="site" title={t('siteTitle')}>
      <form action={chooseSite} className="flex flex-col items-start gap-5">
        <input type="hidden" name="quote" value={quoteId} />
        {addresses.length > 0 ? (
          <fieldset className={cn(FIELDSET, 'w-full')}>
            <legend className={LEGEND}>{t('yourAddresses')}</legend>
            {addresses.map((a, index) => (
              <Choice key={a.id} name="addressId" value={a.id} defaultChecked={index === 0}>
                {a.line1}, {a.city} {a.pincode}
              </Choice>
            ))}
            <Choice name="addressId" value="new">
              {t('newAddressBelow')}
            </Choice>
          </fieldset>
        ) : (
          <input type="hidden" name="addressId" value="new" />
        )}
        <fieldset className={cn(FIELDSET, 'w-full')}>
          <legend className={LEGEND}>
            {addresses.length > 0 ? t('orNewAddress') : t('theAddress')}
          </legend>
          <label className={FIELD}>
            <span>{t('address')}</span>
            <input className={CONTROL} name="line1" autoComplete="address-line1" maxLength={200} />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className={FIELD}>
              <span>{t('city')}</span>
              <input className={CONTROL} name="city" autoComplete="address-level2" maxLength={80} />
            </label>
            <label className={FIELD}>
              <span>{t('state')}</span>
              <select className={CONTROL} name="stateCode" defaultValue="KA">
                {commonStates(locale).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className={FIELD}>
              <span>{t('pincode')}</span>
              <input
                className={CONTROL}
                name="pincode"
                inputMode="numeric"
                autoComplete="postal-code"
                pattern="[1-9][0-9]{5}"
              />
            </label>
          </div>
          <label className={FIELD}>
            <span>{t('contactName')}</span>
            <input className={CONTROL} name="contactName" autoComplete="name" maxLength={80} />
          </label>
        </fieldset>
        <button type="submit" className={cta('signal', 'md')}>
          {t('useSite')}
        </button>
      </form>
    </Panel>
  );
}

/** The free times by day as pills, the first chosen, and a note for the professional. */
export function SlotChoices({ days }: { days: SlotDay[] }) {
  const t = serverT(projectsBookingSteps);
  return (
    <>
      <DayTimes days={days} required firstChecked />
      <label className={cn(FIELD, 'w-full')}>
        <span>{t('note')}</span>
        <textarea
          className={CONTROL}
          name="notes"
          rows={2}
          maxLength={1000}
          placeholder={t('notePlaceholder')}
        />
      </label>
    </>
  );
}

export function TimeStep({
  quoteId,
  addressId,
  days,
  minutes,
  totalPaise,
}: {
  quoteId: string;
  addressId: string;
  days: SlotDay[];
  minutes: number;
  /** CP7: what booking charges in all, as the lines above show it. */
  totalPaise?: string | undefined;
}) {
  const t = serverT(projectsBookingSteps);
  if (days.length === 0) {
    return (
      <Panel id="time" title={t('noTimesTitle')}>
        <Muted>
          {t.rich('noTimes', {
            link: (chunks) => (
              <Link href="/#lead" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </Muted>
      </Panel>
    );
  }
  return (
    <Panel
      id="time"
      title={t('timeTitle')}
      lede={t('takesAbout', { duration: duration(minutes, requestLocale()) })}
    >
      <form action={bookJob} className="flex flex-col items-start gap-4">
        <input type="hidden" name="quote" value={quoteId} />
        <input type="hidden" name="address" value={addressId} />
        <input type="hidden" name="attempt" value={randomUUID()} />
        <SlotChoices days={days} />
        <Muted>{totalPaise ? t('payNote', { total: rupees(totalPaise) }) : t('payNoteHeld')}</Muted>
        <button type="submit" className={cta('signal', 'md')}>
          {t('bookAndPay')}
        </button>
      </form>
    </Panel>
  );
}
