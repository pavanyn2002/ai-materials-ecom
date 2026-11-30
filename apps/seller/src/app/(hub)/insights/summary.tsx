// The insights page's summaries (seller-analytics.md §1): the period's controls, the headline
// figures (with the money for owners only, A2), the funnel from shelf to order (Q3) and how the
// seller kept the 24-hour acceptance and its promised dates. Server components; no script. In
// the app's look (TF-UI-40): the figures as the hub's tiles, the funnel's bars drawn in SVG.
import type { ReactNode } from 'react';
import {
  FIELD,
  Figures,
  FilterLinks,
  HUB_CONTROL,
  Panel,
  cn,
  hubCta,
  type Figure,
} from '../../../components/ds';
import { count, plural } from '../../../lib/format';
import {
  funnelRows,
  percentText,
  PRESET_DAYS,
  salesFigures,
  type Period,
} from '../../../lib/insights';
import type { InsightSalesView, InsightsView } from '../../../lib/types';

/** The money as the page has it: undefined for a member (never asked), null when it failed. */
export type Sales = InsightSalesView | null | undefined;

export const OWNERS_ONLY = 'Only the business’s owners see its money. Ask an owner for the sales.';

/** A section with nothing to show yet: what will show here, in words. */
export function Nothing({ children }: { children: ReactNode }) {
  return (
    <p
      data-ds
      className="rounded-container border border-dashed border-border bg-surface p-5 text-sm leading-relaxed text-ink-muted"
    >
      {children}
    </p>
  );
}

/** Presets a link away and any days by the form; checked on the server before core-api is asked. */
export function PeriodBar({
  period,
  typed,
  today,
}: {
  period: Period | null;
  typed: { from: string; to: string };
  today: string;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <FilterLinks
        label="Period"
        links={PRESET_DAYS.map((days) => ({
          key: String(days),
          href: `/insights?days=${days}`,
          label: `${days} days`,
          current: period?.preset === days,
        }))}
      />
      <form
        method="get"
        action="/insights"
        aria-label="Choose the days"
        className="flex min-w-0 flex-wrap items-end gap-3"
      >
        <label className={cn(FIELD, 'w-full sm:w-44')}>
          <span>From</span>
          <input
            type="date"
            name="from"
            defaultValue={typed.from}
            max={today}
            required
            className={HUB_CONTROL}
          />
        </label>
        <label className={cn(FIELD, 'w-full sm:w-44')}>
          <span>To</span>
          <input
            type="date"
            name="to"
            defaultValue={typed.to}
            max={today}
            required
            className={HUB_CONTROL}
          />
        </label>
        <button type="submit" className={hubCta('outline')}>
          Show these days
        </button>
      </form>
    </div>
  );
}

/** Net sales, with what was ordered, cancelled and refunded under it; or why it is missing. */
function moneyFigure(sales: InsightSalesView | null): Figure {
  if (!sales) {
    return {
      key: 'net',
      label: 'Net sales',
      value: '—',
      note: 'Sales are unavailable for a moment; refresh to try again.',
    };
  }
  const figures = salesFigures(sales.totals);
  return {
    key: 'net',
    label: 'Net sales',
    value: figures.net,
    note: figures.lines.map((line) => (
      <span key={line.label} className="block">
        <strong className="font-semibold text-ink">{line.value}</strong> {line.label}
      </span>
    )),
  };
}

/** The period's headline: orders, units and conversion; the money for owners. */
export function Glance({ counts, sales }: { counts: InsightsView; sales: Sales }) {
  const t = counts.totals;
  const conversion = percentText(t.conversionBps);
  const items: Figure[] = [
    ...(sales === undefined ? [] : [moneyFigure(sales)]),
    {
      key: 'orders',
      label: 'Orders',
      value: count(t.orders),
      note: `${plural(t.cancelled, 'cancelled', 'cancelled')} · ${plural(t.returns, 'return')}`,
    },
    {
      key: 'units',
      label: 'Units',
      value: count(t.units),
      note: `${plural(t.returnedUnits, 'unit')} sent back`,
    },
    {
      key: 'conversion',
      label: 'Conversion',
      value: conversion ?? '—',
      note: conversion
        ? 'Orders out of the views where your offer was shown first'
        : 'Shows once a shopper sees your offer on a product page',
    },
  ];
  return (
    <section data-ds aria-labelledby="glance-title" className="flex min-w-0 flex-col gap-2">
      <h2 id="glance-title" className="sr-only">
        At a glance
      </h2>
      <Figures label="At a glance" items={items} />
      {sales === undefined ? <p className="text-sm text-ink-muted">{OWNERS_ONLY}</p> : null}
    </section>
  );
}

/** Each step's bar: shared demand lighter, the seller's own offer darker, the order darkest. */
// i18n-ignore: class names
const STEP_FILL: Record<ReturnType<typeof funnelRows>[number]['key'], string> = {
  listed: 'fill-primary-300',
  searched: 'fill-primary-300',
  viewed: 'fill-primary-300',
  shown: 'fill-primary-600',
  carted: 'fill-primary-600',
  orders: 'fill-primary-800',
};

/** Listed → in searches → page views → your offer shown → carted → ordered, with each share. */
export function Funnel({ totals, active }: { totals: InsightsView['totals']; active: boolean }) {
  return (
    <Panel id="funnel" title="From shelf to order" tone="plain">
      {!active ? (
        <Nothing>
          No shopper met your products in these days. Each step shows here once they do: how often
          your products were listed and searched, their page views, your offer shown first, carts
          and orders.
        </Nothing>
      ) : (
        <ol className="flex min-w-0 flex-col divide-y divide-border rounded-container border border-border bg-surface px-5">
          {funnelRows(totals).map((row) => (
            <li
              key={row.key}
              data-step={row.key}
              className="grid min-w-0 grid-cols-1 gap-2 py-3 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_7rem] sm:items-center sm:gap-4"
            >
              <p className="flex min-w-0 flex-col">
                <span className="text-sm font-semibold text-ink">{row.label}</span>
                <span className="text-xs text-ink-muted">{row.note}</span>
              </p>
              {/* Decoration: the count is always in words beside it. */}
              <svg
                aria-hidden="true"
                viewBox="0 0 100 4"
                preserveAspectRatio="none"
                className="block h-2.5 w-full overflow-hidden rounded-full bg-surface-sunken"
              >
                {row.width > 0 ? (
                  <rect x={0} y={0} width={row.width} height={4} className={STEP_FILL[row.key]} />
                ) : null}
              </svg>
              <p className="flex flex-col sm:items-end">
                <strong className="font-heading text-lg font-semibold text-ink tabular-nums">
                  {count(row.count)}
                </strong>
                {row.share ? <span className="text-xs text-ink-muted">{row.share}</span> : null}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

/** Accepted within 24 hours, delivered by the promised day, and the period's cancellations. */
export function Fulfilment({ fulfilment: f }: { fulfilment: InsightsView['fulfilment'] }) {
  const any =
    f.accepted + f.delivered + f.cancelledUnaccepted + f.cancelledBySeller + f.cancelledByCustomer >
    0;
  const unpromised = f.delivered - f.deliveredPromised;
  return (
    <Panel id="fulfilment" title="Accepting and delivering on time" tone="plain">
      {!any ? (
        <Nothing>
          None of these days’ orders has been accepted, delivered or cancelled yet. How many you
          accept within 24 hours and deliver by the day you promised shows here.
        </Nothing>
      ) : (
        <Figures
          label="Accepting and delivering on time"
          items={[
            {
              key: 'accepted',
              label: 'Accepted on time',
              value: percentText(f.acceptedOnTimeBps) ?? '—',
              note:
                f.acceptDue > 0
                  ? `${count(f.acceptedOnTime)} of ${count(f.acceptDue)} accepted within 24 hours of payment`
                  : 'None due for acceptance yet',
            },
            {
              key: 'delivered',
              label: 'Delivered on time',
              value: percentText(f.deliveredOnTimeBps) ?? '—',
              note:
                f.deliveredPromised > 0
                  ? `${count(f.deliveredOnTime)} of ${count(f.deliveredPromised)} delivered by the promised day${
                      unpromised > 0 ? `; ${count(unpromised)} more had no promised day` : ''
                    }`
                  : 'None delivered against a promised day yet',
            },
            {
              key: 'unaccepted',
              label: 'Never accepted',
              value: count(f.cancelledUnaccepted),
              note: 'Cancelled by us after 24 hours unaccepted; refunded',
            },
            {
              key: 'by-seller',
              label: 'Cancelled by you',
              value: count(f.cancelledBySeller),
              note: 'Declined, or cancelled before dispatch',
            },
            {
              key: 'by-customer',
              label: 'Cancelled by the customer',
              value: count(f.cancelledByCustomer),
              note: 'Orders the buyer called off',
            },
          ]}
        />
      )}
    </Panel>
  );
}
