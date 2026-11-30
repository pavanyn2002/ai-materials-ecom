// Seller analytics' pure rules (docs/design/seller-analytics.md): the period (A6), and what a
// period's seller orders came to (A4), per day, product and area, with their fulfilment. The
// queries in insights.ts read the rows; everything counted is decided here.
import { AppError, istDate } from '@platform/kernel';

export const MAX_PERIOD_DAYS = 92;
/** Q8: the week ending today. */
export const DEFAULT_PERIOD_DAYS = 7;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export interface Period {
  from: string;
  to: string;
  /** Every IST day from `from` to `to`, in order. */
  days: string[];
}

export const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The instant an IST day begins. */
export const istStart = (day: string): Date => new Date(`${day}T00:00:00+05:30`);

const validDay = (day: string) => DAY.test(day) && addDays(day, 0) === day;

const invalid = (message: string) => new AppError('PERIOD_INVALID', 422, message);

/** A6: whole IST days, at most 92, ending today at the latest; the week ending today by default. */
export function periodOf(
  input: { from?: string | undefined; to?: string | undefined },
  today: string,
) {
  if (input.from !== undefined && !validDay(input.from))
    throw invalid('Give the days as YYYY-MM-DD.');
  const week = input.from ? addDays(input.from, DEFAULT_PERIOD_DAYS - 1) : today;
  const to = input.to ?? (week > today ? today : week);
  const from = input.from ?? addDays(to, -(DEFAULT_PERIOD_DAYS - 1));
  if (!validDay(from) || !validDay(to)) throw invalid('Give the days as YYYY-MM-DD.');
  if (from > to) throw invalid('The period starts after it ends.');
  if (to > today) throw invalid('The period cannot end after today.');
  const length = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
  if (length > MAX_PERIOD_DAYS) {
    throw invalid(`Choose at most ${MAX_PERIOD_DAYS} days.`);
  }
  const days = Array.from({ length }, (_, i) => addDays(from, i));
  return { from, to, days } satisfies Period;
}

/** A share in basis points, or null when there is nothing to divide by. */
export const bps = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part * 10_000) / whole) : null;

/** A seller order as the roll-ups need it: paid in the period (A4). */
export interface OrderFacts {
  id: string;
  paidAt: Date;
  status: string;
  cancelReason: string | null;
  cancelledBy: string | null;
  acceptBy: Date | null;
  confirmedAt: Date | null;
  promisedDate: string | null;
  deliveredAt: Date | null;
  city: string;
  stateCode: string;
  lines: readonly {
    lineNo: number;
    variantId: string;
    quantity: number;
    totalPaise: string;
  }[];
}

/** A return's or claim's refund (or the goods asked back), line by line. */
export interface RefundFacts {
  orderId: string;
  /** The goods asked back (returns only); a claim returns nothing. */
  returned: readonly { lineNo: number; quantity: number }[];
  /** Refunded or on its way: its lines' goods with GST. */
  refunded: readonly { lineNo: number; totalPaise: string }[];
}

export interface OrderRollup {
  orders: number;
  units: number;
  cancelled: number;
  returns: number;
  returnedUnits: number;
  grossPaise: bigint;
  cancelledPaise: bigint;
  refundedPaise: bigint;
}

const emptyRollup = (): OrderRollup => ({
  orders: 0,
  units: 0,
  cancelled: 0,
  returns: 0,
  returnedUnits: 0,
  grossPaise: 0n,
  cancelledPaise: 0n,
  refundedPaise: 0n,
});

export interface Fulfilment {
  /**
   * Orders whose acceptance fell due: accepted, or cancelled by the system for want of it. An
   * order cannot be accepted after its deadline (ACCEPT_WINDOW_CLOSED), so "on time" is the share
   * of these accepted within the 24 hours.
   */
  acceptDue: number;
  accepted: number;
  acceptedOnTime: number;
  delivered: number;
  /** Delivered with a promised date: the base of "delivered on time". */
  deliveredPromised: number;
  deliveredOnTime: number;
  cancelledUnaccepted: number;
  cancelledBySeller: number;
  cancelledByCustomer: number;
}

export interface Rollups {
  totals: OrderRollup;
  byDay: Map<string, OrderRollup>;
  /** By variant: insights.ts maps variants to products. */
  byVariant: Map<string, OrderRollup>;
  /** By `stateCode|city`. */
  byArea: Map<string, OrderRollup & { stateCode: string; city: string }>;
  fulfilment: Fulfilment;
}

const isCancelled = (order: OrderFacts) => order.cancelReason !== null;

function add(target: OrderRollup, part: Partial<OrderRollup>) {
  for (const key of Object.keys(part) as (keyof OrderRollup)[]) {
    (target[key] as number | bigint) = (target[key] as never) + (part[key] as never);
  }
}

function at<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  const found = map.get(key);
  if (found) return found;
  const made = make();
  map.set(key, made);
  return made;
}

/**
 * A4: the period's orders and what became of them. A cancelled order counts its goods as
 * cancelled (its money went back whole); any other order counts its refunded claim and return
 * lines. Units, gross and refunds fall to each line's variant; the day is the checkout's IST day.
 */
export function rollUp(orders: readonly OrderFacts[], refunds: readonly RefundFacts[]): Rollups {
  const totals = emptyRollup();
  const byDay = new Map<string, OrderRollup>();
  const byVariant = new Map<string, OrderRollup>();
  const byArea = new Map<string, OrderRollup & { stateCode: string; city: string }>();
  const fulfilment: Fulfilment = {
    acceptDue: 0,
    accepted: 0,
    acceptedOnTime: 0,
    delivered: 0,
    deliveredPromised: 0,
    deliveredOnTime: 0,
    cancelledUnaccepted: 0,
    cancelledBySeller: 0,
    cancelledByCustomer: 0,
  };
  const refundsOf = new Map<string, RefundFacts[]>();
  for (const r of refunds) at(refundsOf, r.orderId, () => []).push(r);

  for (const order of orders) {
    const cancelled = isCancelled(order);
    const day = at(byDay, istDate(order.paidAt), emptyRollup);
    const area = at(byArea, `${order.stateCode}|${order.city}`, () => ({
      ...emptyRollup(),
      stateCode: order.stateCode,
      city: order.city,
    }));
    const variantOf = new Map(order.lines.map((l) => [l.lineNo, l.variantId]));
    const theirs = cancelled ? [] : (refundsOf.get(order.id) ?? []);
    const whole: Partial<OrderRollup> = { orders: 1, cancelled: cancelled ? 1 : 0, units: 0 };
    whole.returns = theirs.filter((r) => r.returned.length > 0).length;
    for (const target of [totals, day, area]) add(target, whole);

    for (const line of order.lines) {
      const value = BigInt(line.totalPaise);
      const part: Partial<OrderRollup> = {
        units: line.quantity,
        grossPaise: value,
        cancelledPaise: cancelled ? value : 0n,
      };
      for (const target of [totals, day, area]) add(target, part);
      add(at(byVariant, line.variantId, emptyRollup), {
        ...part,
        orders: 1,
        cancelled: cancelled ? 1 : 0,
      });
    }
    for (const refund of theirs) {
      for (const back of refund.returned) {
        const variant = variantOf.get(back.lineNo);
        for (const target of [totals, day, area]) add(target, { returnedUnits: back.quantity });
        if (variant) add(at(byVariant, variant, emptyRollup), { returnedUnits: back.quantity });
      }
      for (const line of refund.refunded) {
        const value = BigInt(line.totalPaise);
        const variant = variantOf.get(line.lineNo);
        for (const target of [totals, day, area]) add(target, { refundedPaise: value });
        if (variant) add(at(byVariant, variant, emptyRollup), { refundedPaise: value });
      }
      const variants = new Set(refund.returned.map((b) => variantOf.get(b.lineNo)));
      for (const variant of variants) {
        if (variant) add(at(byVariant, variant, emptyRollup), { returns: 1 });
      }
    }

    if (order.confirmedAt) {
      fulfilment.acceptDue += 1;
      fulfilment.accepted += 1;
      if (order.acceptBy && order.confirmedAt <= order.acceptBy) fulfilment.acceptedOnTime += 1;
    }
    if (order.deliveredAt) {
      fulfilment.delivered += 1;
      if (order.promisedDate) {
        fulfilment.deliveredPromised += 1;
        if (istDate(order.deliveredAt) <= order.promisedDate) fulfilment.deliveredOnTime += 1;
      }
    }
    if (cancelled && order.cancelledBy === 'system' && !order.confirmedAt) {
      fulfilment.acceptDue += 1;
      fulfilment.cancelledUnaccepted += 1;
    }
    if (cancelled && order.cancelledBy === 'seller') fulfilment.cancelledBySeller += 1;
    if (cancelled && order.cancelledBy === 'customer') fulfilment.cancelledByCustomer += 1;
  }
  return { totals, byDay, byVariant, byArea, fulfilment };
}

/** Q4: how an offer's price stands against the others for its item in its city. */
export function priceStanding(pricePaise: bigint, others: readonly bigint[]) {
  const lowest = others.length > 0 ? others.reduce((a, b) => (b < a ? b : a)) : null;
  return {
    lowestOtherPaise: lowest,
    otherSellers: others.length,
    cheapest: lowest === null || pricePaise <= lowest,
    /** How far above (positive) or below the lowest other, in basis points of it. */
    gapBps:
      lowest === null || lowest === 0n ? null : Number(((pricePaise - lowest) * 10_000n) / lowest),
  };
}
