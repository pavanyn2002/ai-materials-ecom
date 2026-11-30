// The prior ("was") price shown against an offer's price today
// (docs/design/consumer-protection-2026.md CP6): pure, from the offer's append-only price history
// (`commerce_offer_prices`). The basis and the window are settings (commerce.prior_price.*), each
// the lawyer's to confirm.

/** What a reference price is: the lowest in the window (shipped), the declared MRP, or none. */
export const PRIOR_PRICE_BASES = ['lowest_in_window', 'mrp', 'none'] as const;
export type PriorPriceBasis = (typeof PRIOR_PRICE_BASES)[number];

/** CP6: the window's shipped length, in days. */
export const PRIOR_PRICE_WINDOW_DAYS = 30;
export const PRIOR_PRICE_WINDOW_CEILING = 90;

const DAY_MS = 86_400_000;

/**
 * One row of an offer's price history: the price (excluding GST) from `recordedAt` on, and
 * whether anyone could buy at it then (on sale: active, not taken down, its location open).
 */
export interface PricePoint {
  pricePaise: bigint;
  recordedAt: Date;
  onSale: boolean;
}

/** What a history row records of an offer. */
export interface PriceState {
  pricePaise: bigint;
  mrpPaise: bigint | null;
  onSale: boolean;
}

/**
 * CP6: whether an offer's state needs a history row: when it has none yet, and whenever its
 * price, its MRP or whether it is on sale changes (a stock or lead-time change alone records none).
 */
export const historyChanged = (last: PriceState | undefined, next: PriceState): boolean =>
  last === undefined ||
  last.pricePaise !== next.pricePaise ||
  last.mrpPaise !== next.mrpPaise ||
  last.onSale !== next.onSale;

/**
 * CP6, `lowest_in_window`: the lowest price the offer was on sale at, at any moment in the last
 * `windowDays` days before today's price took effect, or null when there is none or it is not
 * above today's.
 *
 * The history is a step function: each row's price and on-sale state hold until the next row.
 * Today's price is excluded (counted, it would make the lowest never above today's), so the
 * reference is the lowest earlier price still inside the window: the rows recorded in it, and the
 * last row at or before its first instant (the price in force when the window began). A price
 * counts only while the offer was on sale: one set while it was withdrawn, taken down or its
 * location closed is a price nobody could buy at, so it is never a "was" price. An offer younger
 * than the window counts from its first row (design Q5). Once today's price has held for the
 * whole window, there is none; nor while the history says the offer is off sale now.
 */
export function lowestPriorPrice(
  history: readonly PricePoint[],
  today: { pricePaise: bigint; now: Date; windowDays: number },
): bigint | null {
  const rows = [...history]
    .filter((p) => p.recordedAt.getTime() <= today.now.getTime())
    .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  if (rows.at(-1)?.onSale === false) return null;
  // Today's price runs from the first of the trailing rows on sale at that price.
  const isToday = (p: PricePoint) => p.onSale && p.pricePaise === today.pricePaise;
  let firstToday = rows.length;
  while (firstToday > 0 && isToday(rows[firstToday - 1]!)) firstToday -= 1;
  const earlier = rows.slice(0, firstToday);
  if (earlier.length === 0) return null;
  const since = rows[firstToday]?.recordedAt.getTime() ?? today.now.getTime();
  const start = today.now.getTime() - today.windowDays * DAY_MS;
  if (since <= start) return null;
  // The price in force at the window's first instant is the last row at or before it.
  const inWindow = earlier.filter((p) => p.recordedAt.getTime() > start);
  const atStart = earlier.filter((p) => p.recordedAt.getTime() <= start).at(-1);
  // An off-sale row holds no price anyone could pay, the one in force at the start included.
  const counted = (atStart ? [atStart, ...inWindow] : inWindow).filter((p) => p.onSale);
  const lowest = counted.reduce<bigint | null>(
    (low, p) => (low === null || p.pricePaise < low ? p.pricePaise : low),
    null,
  );
  return lowest !== null && lowest > today.pricePaise ? lowest : null;
}

/** The offer's reference price as the storefront receives it (per unit, excluding GST). */
export interface PriorPrice {
  basis: PriorPriceBasis;
  windowDays: number;
  /** Only with `lowest_in_window`; null when there is none above today's price. */
  pricePaise: bigint | null;
}

/**
 * CP6: the reference price under the basis in force. With `mrp` the storefront strikes the
 * declared MRP as before, and with `none` shows it plainly, so neither carries a price here.
 */
export const priorPriceOf = (
  history: readonly PricePoint[],
  today: { pricePaise: bigint; now: Date },
  rule: { basis: PriorPriceBasis; windowDays: number },
): PriorPrice => ({
  basis: rule.basis,
  windowDays: rule.windowDays,
  pricePaise:
    rule.basis === 'lowest_in_window'
      ? lowestPriorPrice(history, { ...today, windowDays: rule.windowDays })
      : null,
});

/** The window's first instant: reads fetch the rows after it and the last one at or before it. */
export const priorWindowStart = (now: Date, windowDays: number): Date =>
  new Date(now.getTime() - windowDays * DAY_MS);
