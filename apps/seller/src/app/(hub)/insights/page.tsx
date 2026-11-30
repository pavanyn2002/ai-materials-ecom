// Insights (seller-analytics.md, R1-31): for days the seller chooses, a week by default (Q8), how
// shoppers met its products and what came of it: the headline figures, each day, the funnel from
// shelf to order, each product, its prices against the other sellers of the item, the sales it
// lost for want of stock, where its orders went, and how it kept the 24-hour acceptance and its
// promised dates. Members see counts; owners also the money (A2), and a member's page never asks
// for it. The period is checked here first (A6), so core-api is only asked for a valid one.
// In the app's look (TF-UI-40): the period's controls under the head, then the figures, the chart,
// the funnel and the tables, each a panel or a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { DayChart } from '../../../components/day-chart';
import { HubHead, NotDone, Page, Panel, ROW_LINK } from '../../../components/ds';
import { insightSales, insights } from '../../../lib/api';
import { plural } from '../../../lib/format';
import { anyActivity, istToday, periodOf, periodText, type Period } from '../../../lib/insights';
import { requireSeller } from '../../../lib/session';
import type { InsightsView } from '../../../lib/types';
import { Fulfilment, Funnel, Glance, Nothing, PeriodBar, type Sales } from './summary';
import { Areas, LostSales, Prices, Products } from './tables';

export const metadata: Metadata = { title: 'Insights' };

type Search = Promise<Record<string, string | string[] | undefined>>;

const UNAVAILABLE = 'Insights are unavailable for a moment; refresh to try again.';

function Report({ counts, sales }: { counts: InsightsView; sales: Sales }) {
  const active = anyActivity(counts.totals);
  return (
    <>
      <Glance counts={counts} sales={sales} />
      <Panel
        id="days"
        title="Day by day"
        tone="plain"
        lede="Orders paid each day, and below them views of your products’ pages. Each row is scaled to its own busiest day; point at a day for its numbers."
      >
        {active ? (
          <DayChart days={counts.days} />
        ) : (
          <Nothing>
            Nothing to chart yet: no views or orders in these days. Each day’s product page views
            and orders show here as columns.
          </Nothing>
        )}
      </Panel>
      <Funnel totals={counts.totals} active={active} />
      <Products counts={counts} sales={sales} />
      <Prices prices={counts.prices} />
      <LostSales lost={counts.lostSales} sales={sales} />
      <Areas areas={counts.areas} sales={sales} />
      <Fulfilment fulfilment={counts.fulfilment} />
    </>
  );
}

export default async function InsightsPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/insights');
  const today = istToday();
  const choice = periodOf(params, today);
  const period: Period | null = 'period' in choice ? choice.period : null;
  const [counts, money] = period
    ? await Promise.all([
        insights(seller, period),
        seller.isOwner ? insightSales(seller, period) : Promise.resolve(undefined),
      ])
    : [undefined, undefined];
  const sales: Sales = money === undefined ? undefined : money.ok ? money.data : null;
  const problem =
    'error' in choice
      ? choice.error
      : counts && !counts.ok
        ? (counts.refused ?? UNAVAILABLE)
        : undefined;

  return (
    <Page>
      <HubHead
        title="Insights"
        lede="How shoppers meet your products and what came of it. Views and carts are counted on our storefront; orders, returns and money come from the orders themselves."
      >
        <PeriodBar
          period={period}
          typed={'period' in choice ? choice.period : choice}
          today={today}
        />
        {period ? (
          <p className="text-sm text-ink">
            <strong className="font-semibold">{periodText(period.from, period.to)}</strong> ·{' '}
            {plural(period.length, 'day')}, in India time
          </p>
        ) : null}
      </HubHead>
      <NotDone text={problem} />
      {seller.isOwner ? (
        <p className="text-sm">
          {/* TD-18 (supplier-statements.md S11). */}
          <Link href="/insights/branches" className={ROW_LINK}>
            By branch, repeat buyers, discounts and slow stock
          </Link>
        </p>
      ) : null}
      {counts?.ok ? <Report counts={counts.data} sales={sales} /> : null}
    </Page>
  );
}
