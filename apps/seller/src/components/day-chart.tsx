// The insights' daily chart (seller-analytics.md §1): orders per day above, views of the seller's
// product pages below, each row scaled to its own busiest day, since two measures never share an
// axis. Columns are drawn in percent of the width, so the chart fits a 360 px phone without
// scrolling and its text stays sharp. Each day's numbers are in its tooltip, and for screen
// readers in a table. In the app's look (TF-UI-40): a white surface, each series in the brand's
// blues, drawn in SVG with no inline styles.
import { count, plural } from '../lib/format';
import { chartSummary, dayBars, shortDay } from '../lib/insights';
import type { InsightsView } from '../lib/types';
import { HINT, Surface, cn } from './ds';

type Day = InsightsView['days'][number];

interface Row {
  series: 'orders' | 'views';
  label: string;
  /** Said in the screen readers' summary: "orders", "product page views". */
  noun: string;
  height: number;
  points: { day: string; value: number; tip: string }[];
}

/** Each series' colour: the key's swatch, the columns, and a day's band under the pointer. */
// i18n-ignore: class names
const SERIES: Record<Row['series'], { key: string; bar: string; hit: string }> = {
  orders: {
    key: 'bg-primary-700',
    bar: 'fill-primary-700 group-hover/day:fill-primary-900',
    hit: 'group-hover/day:fill-primary-700/10',
  },
  views: {
    key: 'bg-primary-500',
    bar: 'fill-primary-500 group-hover/day:fill-primary-700',
    hit: 'group-hover/day:fill-primary-500/10',
  },
};

function ChartRow({ row }: { row: Row }) {
  const { max, bars } = dayBars(row.points, row.height);
  const tone = SERIES[row.series];
  return (
    <div data-series={row.series} className="flex min-w-0 flex-col gap-1.5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-ink">
        <span className={cn('size-3 rounded-sm', tone.key)} aria-hidden="true" />
        <span>{row.label}</span>
        <span className="font-normal text-ink-muted">most in a day: {count(max)}</span>
      </p>
      <svg
        className="block w-full overflow-visible"
        width="100%"
        height={row.height}
        role="img"
        aria-label={chartSummary(row.points, row.noun)}
      >
        {bars.map((bar, i) => (
          <g key={bar.day} className="group/day">
            <title>{row.points[i]!.tip}</title>
            <rect
              className={cn('[fill:transparent]', tone.hit)}
              x={`${bar.slotX}%`}
              y={0}
              width={`${bar.slotWidth}%`}
              height={row.height}
            />
            {bar.height > 0 ? (
              <>
                <rect
                  className={tone.bar}
                  x={`${bar.x}%`}
                  y={row.height - bar.height}
                  width={`${bar.width}%`}
                  height={bar.height}
                  rx={bar.radius}
                />
                <rect
                  className={tone.bar}
                  x={`${bar.x}%`}
                  y={row.height - bar.radius}
                  width={`${bar.width}%`}
                  height={bar.radius}
                />
              </>
            ) : null}
          </g>
        ))}
        <line
          className="stroke-border-strong"
          strokeWidth={1}
          x1="0"
          x2="100%"
          y1={row.height - 0.5}
          y2={row.height - 0.5}
        />
      </svg>
    </div>
  );
}

/** Orders and product page views per day, with every day's figures in a table for screen readers. */
export function DayChart({ days }: { days: readonly Day[] }) {
  const rows: Row[] = [
    {
      series: 'orders',
      label: 'Orders',
      noun: 'orders',
      height: 112,
      points: days.map((d) => ({
        day: d.day,
        value: d.orders,
        tip: `${shortDay(d.day)}: ${plural(d.orders, 'order')}, ${plural(d.units, 'unit')}`,
      })),
    },
    {
      series: 'views',
      label: 'Product page views',
      noun: 'product page views',
      height: 64,
      points: days.map((d) => ({
        day: d.day,
        value: d.viewed,
        tip: `${shortDay(d.day)}: ${plural(d.viewed, 'page view')}, your offer shown ${plural(d.shown, 'time')}`,
      })),
    },
  ];
  const firstDay = days[0]?.day;
  const lastDay = days[days.length - 1]?.day;
  return (
    <Surface data-slot="day-chart" className="gap-5">
      {rows.map((row) => (
        <ChartRow key={row.series} row={row} />
      ))}
      {firstDay && lastDay ? (
        <p className={cn(HINT, '-mt-3 flex justify-between text-xs')} aria-hidden="true">
          <span>{shortDay(firstDay)}</span>
          {lastDay !== firstDay ? <span>{shortDay(lastDay)}</span> : null}
        </p>
      ) : null}
      {/* Clipped in a box, so its natural width never widens a phone's page. */}
      <div className="sr-only">
        <table>
          <caption>Each day’s views, adds to cart and orders</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Product page views</th>
              <th scope="col">Your offer shown</th>
              <th scope="col">Added to cart</th>
              <th scope="col">Orders</th>
              <th scope="col">Units</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <th scope="row">{shortDay(d.day)}</th>
                <td>{count(d.viewed)}</td>
                <td>{count(d.shown)}</td>
                <td>{count(d.carted)}</td>
                <td>{count(d.orders)}</td>
                <td>{count(d.units)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Surface>
  );
}
