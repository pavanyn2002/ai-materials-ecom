// Price watch's rules (docs/design/price-watch.md §3, W1, W3; TP-07). Pure: the index points of a
// variant in a city from its paid orders' unit prices, withheld below the sample floors so no point
// is one sale; and when a watch's baseline has moved enough to alert. Money in integer paise.

/** One paid order's line of the variant: its unit price before GST, who bought and who sold. */
export interface Observation {
  /** `YYYY-Www`, the ISO week in IST of the payment. */
  week: string;
  unitPaise: bigint;
  buyerKey: string;
  sellerOrgId: string;
}

export interface SampleFloors {
  minOrders: number;
  minBuyers: number;
  minSellers: number;
}

export type IndexPoint =
  | { week: string; shown: true; medianPaise: bigint; orders: number }
  | { week: string; shown: false; orders: number };

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** The ISO week (`YYYY-Www`) of an instant, read in IST. */
export function isoWeekIst(at: Date): string {
  const local = new Date(at.getTime() + IST_MS);
  const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  // Thursday decides the ISO year.
  const weekday = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - weekday);
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / DAY_MS + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Half-up division of non-negative paise. */
const divHalfUp = (n: bigint, d: bigint): bigint => (n * 2n + d) / (2n * d);

/** A line's unit price before GST: taxable value ÷ quantity, half-up to the paisa. */
export function unitPricePaise(line: { taxablePaise: bigint; quantity: number }): bigint {
  if (line.quantity <= 0) throw new RangeError('quantity must be positive');
  return divHalfUp(line.taxablePaise, BigInt(line.quantity));
}

/** The median of prices; an even count averages the middle two, half-up. */
export function median(values: readonly bigint[]): bigint {
  if (values.length === 0) throw new RangeError('no values');
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : divHalfUp(sorted[mid - 1]! + sorted[mid]!, 2n);
}

/** W1: each week's point, oldest first; withheld (no price) below any of the floors. */
export function indexPoints(
  observations: readonly Observation[],
  floors: SampleFloors,
): IndexPoint[] {
  const byWeek = new Map<string, Observation[]>();
  for (const o of observations) byWeek.set(o.week, [...(byWeek.get(o.week) ?? []), o]);
  return [...byWeek.keys()].sort().map((week) => {
    const rows = byWeek.get(week)!;
    const enough =
      rows.length >= floors.minOrders &&
      new Set(rows.map((r) => r.buyerKey)).size >= floors.minBuyers &&
      new Set(rows.map((r) => r.sellerOrgId)).size >= floors.minSellers;
    return enough
      ? {
          week,
          shown: true,
          medianPaise: median(rows.map((r) => r.unitPaise)),
          orders: rows.length,
        }
      : { week, shown: false, orders: rows.length };
  });
}

/** The latest shown point, if any. */
export const latestShown = (points: readonly IndexPoint[]) =>
  [...points].reverse().find((p): p is Extract<IndexPoint, { shown: true }> => p.shown);

/** The change from `from` to `to` in basis points, signed, rounded toward zero. */
export const changeBps = (from: bigint, to: bigint): number =>
  from === 0n ? 0 : Number(((to - from) * 10_000n) / from);

/**
 * W3: whether a watch alerts: a baseline exists, the latest point is of a later week, and it moved
 * by at least the threshold either way.
 */
export function watchMove(
  baseline: { paise: bigint; week: string } | null,
  latest: { paise: bigint; week: string },
  thresholdBps: number,
): { alert: true; changeBps: number } | { alert: false } {
  if (!baseline || latest.week <= baseline.week) return { alert: false };
  const change = changeBps(baseline.paise, latest.paise);
  return Math.abs(change) >= thresholdBps ? { alert: true, changeBps: change } : { alert: false };
}
