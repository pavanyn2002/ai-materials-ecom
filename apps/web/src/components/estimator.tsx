// The estimator (public-site.md §3, W2): a plain GET form, so it works before any script loads.
// The answer reads like a price tag: the amount, a sentence saying what it buys, the lines and
// GST on demand, then the next step (book it, or ask us to call). In the page's language; the
// package and service names are Catalogue's, as they come. In the site's look (TF-UI-40): a white
// card with the form beside the answer; the amount is `data-slot="estimate-amount"`.
import { cn, Disclosure, TABLE, TableBox } from '@brand/site-ui';
import Link from 'next/link';
import type { TranslatorOf } from '../i18n/catalogue';
import { publicEstimate } from '../i18n/messages/public-estimate';
import { requestLocale, serverHref, serverT } from '../i18n/server';
import { rupees } from '../lib/account/format';
import { unitLabel } from '../lib/catalogue';
import {
  amountOf,
  byService,
  duration,
  estimateError,
  estimateSentence,
  gstLine,
  priceLabel,
  type EstimateRequest,
  type Offer,
  type PreviewResult,
} from '../lib/estimate';
import { CONTROL, cta, FIELD, HINT, TEXT_LINK } from './ds/styles';
import { Eyebrow } from './public/sections';

export interface EstimatorProps {
  /** The page the form sends to (it answers itself). */
  path: string;
  city: string;
  /** Cities to choose from; the picker shows only when there is more than one. */
  cities: readonly string[];
  /** Null when Catalogue could not answer. */
  offers: readonly Offer[] | null;
  request: EstimateRequest | null;
  result: PreviewResult | null;
  serviceNames: ReadonlyMap<string, string>;
  title?: string;
  /** Where "ask us to call" goes: the page's own lead form. */
  leadHref?: string;
}

type EstimateT = TranslatorOf<typeof publicEstimate>;
type Preview = Extract<PreviewResult, { ok: true }>['preview'];

/** The answer's box, beside the form. */
// i18n-ignore: class names
const ANSWER = 'bg-surface-sunken flex min-w-0 flex-col gap-3 rounded-2xl p-5 sm:p-6';

/** What the price is made of: each line, then GST and the total. */
function Lines({ preview, t }: { preview: Preview; t: EstimateT }) {
  const locale = requestLocale();
  return (
    <TableBox label={t('linesCaption')}>
      <table className={TABLE.table}>
        <caption className={TABLE.caption}>{t('linesCaption')}</caption>
        <thead>
          <tr>
            <th scope="col" className={TABLE.th}>
              {t('colWork')}
            </th>
            <th scope="col" className={TABLE.th}>
              {t('colQuantity')}
            </th>
            <th scope="col" className={cn(TABLE.th, 'text-right')}>
              {t('colAmount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {preview.lines.map((line, index) => (
            <tr key={index}>
              <th scope="row" className={TABLE.rowHead}>
                {line.name ?? t('workItem')}
              </th>
              <td className={TABLE.td}>
                {t('lineQuantity', {
                  quantity: line.unit ? amountOf(line.quantity, line.unit, locale) : line.quantity,
                  rate: rupees(line.ratePaise),
                })}
              </td>
              <td className={cn(TABLE.td, TABLE.num)}>{rupees(line.amountPaise)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={2} className={cn(TABLE.foot, 'text-left')}>
              {gstLine(preview, locale)}
            </th>
            <td className={cn(TABLE.foot, TABLE.num)}>{rupees(preview.totals.gstPaise)}</td>
          </tr>
          <tr>
            <th scope="row" colSpan={2} className={cn(TABLE.foot, 'text-left')}>
              {t('total')}
            </th>
            <td className={cn(TABLE.foot, TABLE.num)}>{rupees(preview.totals.totalPaise)}</td>
          </tr>
        </tfoot>
      </table>
    </TableBox>
  );
}

function Answer({
  request,
  result,
  leadHref,
  t,
}: {
  request: EstimateRequest;
  result: PreviewResult;
  leadHref: string;
  t: EstimateT;
}) {
  const locale = requestLocale();
  if (!result.ok) {
    return (
      <div className={ANSWER} role="status">
        <p className="text-sm leading-relaxed text-ink">{estimateError(result.error, locale)}</p>
        <Link href={leadHref} className={TEXT_LINK}>
          {t('askInstead')}
        </Link>
      </div>
    );
  }
  const { preview } = result;
  const { offer } = request;
  const query = new URLSearchParams({
    city: preview.city,
    ...(offer.kind === 'measured' ? { quantity: preview.quantity } : {}),
  });
  const book = serverHref(`/quick-jobs/${offer.slug}?${query.toString()}`);
  return (
    <div className={ANSWER} role="status" aria-live="polite">
      <p
        data-slot="estimate-amount"
        className="font-heading text-4xl font-extrabold tracking-tight text-ink tabular-nums"
      >
        {rupees(preview.totals.totalPaise)}
      </p>
      <p className="text-base leading-relaxed text-ink">
        {t('sentenceEnd', { sentence: estimateSentence(preview, offer, locale) })}
      </p>
      <p className="text-sm text-ink-muted">{t('fixedNote', { city: preview.city })}</p>
      <Disclosure summary={t('linesSummary')}>
        <Lines preview={preview} t={t} />
      </Disclosure>
      <div className="flex flex-wrap gap-3 pt-1">
        {offer.jobMinutes ? (
          <Link href={book} className={cta('signal', 'md')}>
            {t('bookIt', { duration: duration(offer.jobMinutes, locale) })}
          </Link>
        ) : null}
        <Link href={leadHref} className={cta(offer.jobMinutes ? 'outline' : 'signal', 'md')}>
          {t('askToCall')}
        </Link>
      </div>
    </div>
  );
}

/** The question: the city when there is a choice, the work, how much, and the button. */
function Question({
  path,
  city,
  cities,
  offers,
  request,
  serviceNames,
  t,
}: Pick<EstimatorProps, 'path' | 'city' | 'cities' | 'request' | 'serviceNames'> & {
  offers: readonly Offer[];
  t: EstimateT;
}) {
  const locale = requestLocale();
  const groups = byService(offers);
  const chosen = request?.offer;
  return (
    <form
      method="get"
      action={serverHref(`${path}#estimate`)}
      className="flex min-w-0 flex-col gap-4"
    >
      {cities.length > 1 ? (
        <label className={FIELD}>
          <span>{t('city')}</span>
          <select className={CONTROL} name="city" defaultValue={city}>
            {cities.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className={FIELD}>
        <span>{t('theWork')}</span>
        <select
          className={CONTROL}
          name="package"
          defaultValue={chosen?.slug ?? groups[0]?.[1][0]?.slug}
          required
        >
          {groups.map(([code, list]) => (
            <optgroup key={code} label={serviceNames.get(code) ?? code}>
              {list.map((offer) => (
                <option key={offer.slug} value={offer.slug}>
                  {offer.name} · {priceLabel(offer, locale)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className={FIELD}>
        <span>
          {chosen && chosen.kind === 'measured'
            ? t('howMuchUnit', { unit: unitLabel(chosen.unit, locale) })
            : t('howMuch')}
        </span>
        <input
          className={CONTROL}
          name="quantity"
          inputMode="decimal"
          defaultValue={request?.quantity ?? ''}
          placeholder={t('quantityPlaceholder')}
          pattern="[0-9]{1,6}([.][0-9]{1,2})?"
          aria-describedby="estimate-quantity-hint"
        />
      </label>
      <p id="estimate-quantity-hint" className={HINT}>
        {t('quantityHint')}
      </p>
      <div>
        <button type="submit" className={cta('signal', 'lg')}>
          {t('showPrice')}
        </button>
      </div>
    </form>
  );
}

export function Estimator({
  path,
  city,
  cities,
  offers,
  request,
  result,
  serviceNames,
  title,
  leadHref = '#lead',
}: EstimatorProps) {
  const t = serverT(publicEstimate);
  const locale = requestLocale();
  return (
    <section
      data-ds
      id="estimate"
      aria-labelledby="estimate-title"
      className="mt-12 flex scroll-mt-24 flex-col gap-6 rounded-3xl border border-border bg-surface p-5 shadow-sm sm:p-8"
    >
      <header className="flex flex-col items-start gap-3">
        <Eyebrow>{t('fixedPricesIn', { city })}</Eyebrow>
        <h2
          id="estimate-title"
          className="font-heading text-2xl font-bold tracking-tight text-balance text-ink sm:text-3xl"
        >
          {title ?? t('whatItCosts')}
        </h2>
      </header>
      {offers === null ? (
        <p className="text-sm text-ink-muted" role="status">
          {estimateError('UNAVAILABLE', locale)}
        </p>
      ) : offers.length === 0 ? (
        <p className="text-sm text-ink-muted">
          {t.rich('noPackages', {
            link: (chunks) => (
              <Link href={leadHref} className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:items-start">
          <Question
            path={path}
            city={city}
            cities={cities}
            offers={offers}
            request={request}
            serviceNames={serviceNames}
            t={t}
          />
          {request && result ? (
            <Answer request={request} result={result} leadHref={leadHref} t={t} />
          ) : (
            <ul
              aria-label={t('pricesIn', { city })}
              className={cn(ANSWER, 'gap-0 divide-y divide-border py-2 text-sm sm:py-2')}
            >
              {offers.slice(0, 8).map((offer) => (
                <li key={offer.slug} className="flex items-baseline justify-between gap-4 py-2.5">
                  <span className="min-w-0 text-ink">{offer.name}</span>
                  <span className="shrink-0 text-right font-semibold text-ink tabular-nums">
                    {priceLabel(offer, locale)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
