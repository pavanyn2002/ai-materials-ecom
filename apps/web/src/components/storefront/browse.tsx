// Finding things (docs/design/storefront.md §4, SF8) in the site's look (TF-UI-40): the search box,
// the category's filters as a plain GET form (works before scripts load), the applied filters as
// chips that remove themselves, the order as links, and the pages. Counts and typos are Search's;
// this only shows them. Price bands, stock and dispatch appear once Search lists offers
// (storefront-gaps.md §3). On a phone the filters fold into a disclosure
// (`data-slot="filters-phone"`); from `lg` they stand in a rail beside the results.
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { shopBrowse } from '../../i18n/messages/shop-browse';
import { requestLocale, serverHref, serverT } from '../../i18n/server';
import {
  appliedChips,
  bandChosen,
  bandRange,
  facetValueText,
  listsOffers,
  orderText,
  pageHref,
  pages,
  priceParam,
  priceRangeText,
  rangeText,
  shipsWithinText,
  sortChoice,
  sortLabel,
  sortOptions,
  sortShown,
  withoutFilters,
  type SearchRequest,
  type SearchResult,
} from '../../lib/storefront/search';
import { SHIPPED_DISPATCH_WINDOWS } from '../../lib/public-settings';
import { CONTROL, cta } from '../ds/styles';
import { CHECK_INPUT, CHECK_ROW, Count, FILTER_LEGEND, FILTER_SET, NOTE, PILL } from './shop-ds';

/** The results' layout: the filters' rail beside them from `lg`, when there are filters. */
// i18n-ignore: class names
export const RESULTS =
  'grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 lg:has-[>aside]:grid-cols-[16rem_minmax(0,1fr)]';

/** The results' own column: the head, the cards and the pages. */
// i18n-ignore: class names
export const RESULTS_MAIN = 'flex min-w-0 flex-col gap-5';

export function SearchBox({
  action = '/search',
  value = '',
  label,
  placeholder,
}: {
  action?: string;
  value?: string;
  label?: string;
  placeholder?: string;
}) {
  const t = serverT(shopBrowse);
  return (
    <form
      data-ds
      method="get"
      action={serverHref(action)}
      role="search"
      className="flex w-full max-w-2xl min-w-0 flex-col gap-1.5"
    >
      <label className="text-sm font-semibold text-ink" htmlFor={`q-${action}`}>
        {label ?? t('searchLabel')}
      </label>
      <span className="flex min-w-0 gap-2">
        <input
          className={cn(CONTROL, 'min-h-12 flex-1 rounded-full px-5 shadow-xs')}
          id={`q-${action}`}
          name="q"
          type="search"
          defaultValue={value}
          maxLength={100}
          placeholder={placeholder ?? t('searchPlaceholder')}
          autoComplete="off"
          enterKeyHint="search"
        />
        <button type="submit" className={cn(cta('signal'), 'min-h-12 shrink-0 rounded-full')}>
          {t('search')}
        </button>
      </span>
    </form>
  );
}

/** A filter's choice: the box first, then its words and its count. */
function Choice({ input, children }: { input: ReactNode; children: ReactNode }) {
  return (
    <label className={CHECK_ROW}>
      {input}
      {children}
    </label>
  );
}

/** The filters Search offers for the page, with their counts; several values of a key widen. */
export function Filters({
  path,
  request,
  result,
  dispatchWindows = SHIPPED_DISPATCH_WINDOWS,
}: {
  path: string;
  request: SearchRequest;
  result: SearchResult;
  /** The "ships within" choices in force (`search.offers.dispatch_windows_days`, R2-74). */
  dispatchWindows?: readonly number[];
}) {
  const t = serverT(shopBrowse);
  const groups = result.facets.filter((f) => f.values.length > 0);
  const chosen = appliedChips(path, request, result, requestLocale()).length;
  if (groups.length === 0 && result.brands.length === 0 && !listsOffers(result)) return null;
  const count =
    chosen > 0 ? (
      <span className="font-medium text-signal-ink"> {t('countOn', { n: chosen })}</span>
    ) : null;
  const form = (
    <FilterForm
      path={path}
      request={request}
      groups={groups}
      result={result}
      dispatchWindows={dispatchWindows}
    />
  );
  // A disclosure on a phone, so the results come first; an open rail beside them on a wide
  // screen. CSS shows one: the hidden one is out of the accessibility tree.
  return (
    <>
      <details
        data-ds
        data-slot="filters-phone"
        className="group min-w-0 rounded-2xl border border-border bg-surface shadow-xs lg:hidden"
        open={chosen > 0 || undefined}
      >
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-[inherit] px-4 text-sm font-semibold text-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring [&::-webkit-details-marker]:hidden">
          <span>
            {t('filters')}
            {count}
          </span>
          <span
            aria-hidden="true"
            className="text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
          >
            ▾
          </span>
        </summary>
        <div className="border-t border-border">{form}</div>
      </details>
      <aside
        data-ds
        data-slot="filters-wide"
        className="hidden rounded-2xl border border-border bg-surface shadow-xs lg:sticky lg:top-24 lg:block lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto"
        aria-labelledby="filters-title"
      >
        <h2
          id="filters-title"
          className="border-b border-border px-4 pt-4 pb-3 font-heading text-base font-semibold text-ink"
        >
          {t('filters')}
          {count}
        </h2>
        {form}
      </aside>
    </>
  );
}

/** Price bands, "In stock only" and "Ships within", once Search lists offers. */
function OfferFilters({
  request,
  result,
  dispatchWindows,
}: {
  request: SearchRequest;
  result: SearchResult;
  dispatchWindows: readonly number[];
}) {
  if (!result.price) return null;
  const t = serverT(shopBrowse);
  const locale = requestLocale();
  // A window not offered (one no longer in force) reads as any time.
  const anyWindow =
    request.dispatchWithin === null || !dispatchWindows.includes(request.dispatchWithin);
  const bands = result.price.filter((band) => band.count > 0 || bandChosen(request, band));
  const anyBand = !bands.some((band) => bandChosen(request, band));
  return (
    <>
      {bands.length > 0 ? (
        <fieldset className={FILTER_SET}>
          <legend className={FILTER_LEGEND}>{t('priceLegend')}</legend>
          <Choice
            input={
              <input
                className={CHECK_INPUT}
                type="radio"
                name="price"
                value=""
                defaultChecked={anyBand}
              />
            }
          >
            <span className="min-w-0">{t('anyPrice')}</span>
          </Choice>
          {bands.map((band) => (
            <Choice
              key={`${band.from}-${band.to}`}
              input={
                <input
                  className={CHECK_INPUT}
                  type="radio"
                  name="price"
                  value={priceParam(bandRange(band))}
                  defaultChecked={bandChosen(request, band)}
                />
              }
            >
              <span className="min-w-0">{priceRangeText(bandRange(band), locale)}</span>
              <Count>{band.count}</Count>
            </Choice>
          ))}
        </fieldset>
      ) : null}
      <fieldset className={FILTER_SET}>
        <legend className={FILTER_LEGEND}>{t('availability')}</legend>
        <Choice
          input={
            <input
              className={CHECK_INPUT}
              type="checkbox"
              name="inStock"
              value="true"
              defaultChecked={request.inStock}
            />
          }
        >
          <span className="min-w-0">{t('inStockOnly')}</span>
          {result.inStock !== undefined ? <Count>{result.inStock}</Count> : null}
        </Choice>
      </fieldset>
      <fieldset className={FILTER_SET}>
        <legend className={FILTER_LEGEND}>{t('dispatch')}</legend>
        <Choice
          input={
            <input
              className={CHECK_INPUT}
              type="radio"
              name="dispatchWithin"
              value=""
              defaultChecked={anyWindow}
            />
          }
        >
          <span className="min-w-0">{t('anyTime')}</span>
        </Choice>
        {dispatchWindows.map((days) => (
          <Choice
            key={days}
            input={
              <input
                className={CHECK_INPUT}
                type="radio"
                name="dispatchWithin"
                value={days}
                defaultChecked={request.dispatchWithin === days}
              />
            }
          >
            <span className="min-w-0">{shipsWithinText(days, locale)}</span>
          </Choice>
        ))}
      </fieldset>
    </>
  );
}

function FilterForm({
  path,
  request,
  groups,
  result,
  dispatchWindows,
}: {
  path: string;
  request: SearchRequest;
  groups: SearchResult['facets'];
  result: SearchResult;
  dispatchWindows: readonly number[];
}) {
  const t = serverT(shopBrowse);
  const locale = requestLocale();
  const { brands } = result;
  return (
    <form
      method="get"
      action={serverHref(path)}
      className="flex min-w-0 flex-col gap-5 px-2 pt-4 pb-4"
    >
      {request.q ? <input type="hidden" name="q" value={request.q} /> : null}
      {request.sort ? <input type="hidden" name="sort" value={request.sort} /> : null}
      <OfferFilters request={request} result={result} dispatchWindows={dispatchWindows} />
      {groups.map((facet) => (
        <fieldset key={facet.key} className={FILTER_SET}>
          <legend className={FILTER_LEGEND}>{facet.label}</legend>
          {facet.values.map((v) => (
            <Choice
              key={v.value}
              input={
                <input
                  className={CHECK_INPUT}
                  type="checkbox"
                  name={`f.${facet.key}`}
                  value={v.value}
                  defaultChecked={v.selected}
                />
              }
            >
              <span className="min-w-0 break-words">{facetValueText(facet, v.value, locale)}</span>
              <Count>{v.count}</Count>
            </Choice>
          ))}
        </fieldset>
      ))}
      {brands.length > 0 ? (
        <fieldset className={FILTER_SET}>
          <legend className={FILTER_LEGEND}>{t('brand')}</legend>
          {brands.map((b) => (
            <Choice
              key={b.value}
              input={
                <input
                  className={CHECK_INPUT}
                  type="checkbox"
                  name="brand"
                  value={b.value}
                  defaultChecked={b.selected}
                />
              }
            >
              <span className="min-w-0 break-words">{b.value}</span>
              <Count>{b.count}</Count>
            </Choice>
          ))}
        </fieldset>
      ) : null}
      <button type="submit" className={cn(cta('brand', 'md'), 'mx-2')}>
        {t('showResults')}
      </button>
    </form>
  );
}

/** The orders to choose, as links that keep the filters (no script needed). */
export function SortLinks({
  path,
  request,
  result,
}: {
  path: string;
  request: SearchRequest;
  result: SearchResult;
}) {
  const options = sortOptions(request, result);
  if (options.length < 2) return null;
  const t = serverT(shopBrowse);
  const locale = requestLocale();
  const shown = sortShown(request, result);
  return (
    <nav aria-label={t('sort')} className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-ink-muted" aria-hidden="true">
        {t('sortLabel')}
      </span>
      <ul className="flex flex-wrap gap-2">
        {options.map((sort) => (
          <li key={sort}>
            <Link
              href={serverHref(
                pageHref(path, { ...request, sort: sortChoice(request, sort), page: 1 }),
              )}
              className={cn(PILL, 'min-h-10 px-3')}
              aria-current={sort === shown ? 'true' : undefined}
            >
              {sortLabel(sort, locale)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The applied filters, each removable, the count of results and their order in words. */
export function ResultHead({
  path,
  request,
  result,
}: {
  path: string;
  request: SearchRequest;
  result: SearchResult;
}) {
  const t = serverT(shopBrowse);
  const locale = requestLocale();
  const chips = appliedChips(path, request, result, locale);
  const range = rangeText(result, locale);
  return (
    <div data-ds className="flex min-w-0 flex-col gap-3">
      <p className="text-sm font-medium text-ink" role="status">
        {range
          ? `${range} · ${orderText(sortShown(request, result), locale)}`
          : t('nothingMatches')}
      </p>
      {range ? <SortLinks path={path} request={request} result={result} /> : null}
      {chips.length > 0 ? (
        <ul className="flex flex-wrap items-center gap-2" aria-label={t('filtersOn')}>
          {chips.map((chip) => (
            <li key={chip.href}>
              {/* Named whole: a hidden span after the label reads as "Polished , remove". */}
              <Link
                href={serverHref(chip.href)}
                className="inline-flex min-h-10 items-center gap-1 rounded-full bg-brand-soft px-3 text-sm font-medium text-brand-ink outline-none hover:bg-brand hover:text-on-brand focus-visible:ring-3 focus-visible:ring-focus-ring"
                aria-label={t('removeChip', { label: chip.label })}
              >
                {chip.label}
                <span aria-hidden="true"> ×</span>
              </Link>
            </li>
          ))}
          <li>
            <Link
              href={serverHref(pageHref(path, withoutFilters(request)))}
              className="inline-flex min-h-10 items-center rounded-sm px-2 text-sm font-semibold text-brand-ink underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-3 focus-visible:ring-focus-ring"
            >
              {t('clearAll')}
            </Link>
          </li>
        </ul>
      ) : null}
    </div>
  );
}

/** The pages' row: back on the left, where we are in the middle, on to the right. */
export function PagerNav({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav
      data-ds
      aria-label={label}
      className="flex min-w-0 items-center justify-between gap-4 border-t border-border pt-5"
    >
      {children}
    </nav>
  );
}

export function Pager({
  path,
  request,
  result,
}: {
  path: string;
  request: SearchRequest;
  result: SearchResult;
}) {
  const { previous, next, last } = pages(result);
  if (!previous && !next) return null;
  const t = serverT(shopBrowse);
  return (
    <PagerNav label={t('pages')}>
      {previous ? (
        <Link
          href={serverHref(pageHref(path, { ...request, page: previous }))}
          rel="prev"
          className={cta('outline', 'md')}
        >
          {t('previous')}
        </Link>
      ) : (
        <span />
      )}
      <span className={NOTE}>{t('pageOf', { page: result.page, last })}</span>
      {next ? (
        <Link
          href={serverHref(pageHref(path, { ...request, page: next }))}
          rel="next"
          className={cta('outline', 'md')}
        >
          {t('next')}
        </Link>
      ) : (
        <span />
      )}
    </PagerNav>
  );
}
