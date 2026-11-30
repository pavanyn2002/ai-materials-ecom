// A supplier's performance from the records the platform holds (docs/design/
// supplier-statements.md S8 to S10; plan TD-18). Pure: each figure from its orders' evidence,
// with its numerator, denominator, sample and exclusions, never a bare score (I4). The service
// reads the evidence; nothing here knows a buyer.
import { istDate } from '@platform/kernel';

export const METRIC_KEYS = [
  'on_time',
  'in_full',
  'accept_response',
  'cancellations',
  'shortages',
  'quality_rejections',
  'dispute_resolution',
  'invoice_match',
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export const CORRECTION_STATUSES = ['open', 'accepted', 'rejected'] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

/** A figure is a share (basis points of its denominator) or a median time (hours). */
export type MetricUnit = 'share' | 'hours';

/** Why an order is not counted in a figure. */
export const EXCLUSIONS = [
  'no_promise',
  'promise_not_due',
  'awaiting_balance',
  'cancelled_by_buyer',
  'cancelled',
  'not_accepted',
  'no_receipt',
  'no_dispute',
  'still_open',
  'not_matched',
  'corrected',
] as const;
export type Exclusion = (typeof EXCLUSIONS)[number];

/** Ops' exceptions about the goods themselves (S8 g). */
export const GOODS_EXCEPTIONS: readonly string[] = [
  'shortage',
  'quality_hold',
  'damage',
  'handover_disputed',
];
/** A return's reasons that say the goods were at fault (S8 f). */
export const QUALITY_REASONS: readonly string[] = [
  'damaged',
  'defective',
  'wrong_item',
  'not_as_described',
];

export interface DisputeEvidence {
  /** The claim's or the exception's id. */
  ref: string;
  kind: string;
  openedAt: Date;
  resolvedAt: Date | null;
}

/** One order's facts, each from a record: the order, its receipts, returns, claim, exceptions. */
export interface OrderEvidence {
  orderId: string;
  locationId: string | null;
  categoryIds: readonly string[];
  paidAt: Date;
  cancelled: boolean;
  cancelledBy: 'customer' | 'seller' | 'staff' | 'system' | null;
  confirmedAt: Date | null;
  /** The original promise (I5): a delay reported later never moves it. */
  promisedDate: string | null;
  deliveredAt: Date | null;
  /**
   * A balance the buyer owes before dispatch (partial-payments.md D3) and when it was paid: the
   * supplier may not send the goods until then. Null or absent when the order has none.
   */
  balanceHeld?: { paidAt: Date | null } | null | undefined;
  ordered: number;
  /** A receipt of the buying side exists (TD-10). */
  hasReceipt: boolean;
  /** The supplier closed the rest unsent. */
  hasClosure: boolean;
  accepted: number;
  short: number;
  notShipped: number;
  damaged: number;
  rejected: number;
  /** Units returned for a fault of the goods, after they were accepted. */
  qualityReturned: number;
  disputes: readonly DisputeEvidence[];
  /** The invoice match (TD-15): it ran and agreed, ran with findings, or did not apply. */
  match: 'matched' | 'exceptions' | null;
}

/** What one order contributes to one figure, or why it is left out. */
export interface Contribution {
  orderId: string;
  excluded: Exclusion | null;
  /** Shares: the order's part of the numerator and denominator. Hours: each duration. */
  numerator: number;
  denominator: number;
  hours: readonly number[];
  /** The supplier asked for it to be left out; Ops have not decided (it still counts). */
  disputed: boolean;
}

const HOUR_MS = 3_600_000;
const hoursBetween = (from: Date, to: Date) =>
  Math.max(0, Math.round(((to.getTime() - from.getTime()) / HOUR_MS) * 10) / 10);

const out = (orderId: string, excluded: Exclusion): Contribution => ({
  orderId,
  excluded,
  numerator: 0,
  denominator: 0,
  hours: [],
  disputed: false,
});
const share = (orderId: string, numerator: number, denominator: number): Contribution => ({
  orderId,
  excluded: null,
  numerator,
  denominator,
  hours: [],
  disputed: false,
});

/** S8: one order in one figure. `today` is the IST day the figures are worked out on. */
export function contributionOf(metric: MetricKey, o: OrderEvidence, today: string): Contribution {
  const byBuyer = o.cancelled && (o.cancelledBy === 'customer' || o.cancelledBy === 'staff');
  switch (metric) {
    case 'on_time': {
      if (!o.promisedDate) return out(o.orderId, 'no_promise');
      // The buyer's balance held the dispatch until after the promise, or holds it still: the
      // delay is not the supplier's, so the order is left out, with its reason.
      const held = o.balanceHeld;
      if (held && (held.paidAt === null || istDate(held.paidAt) > o.promisedDate)) {
        return out(o.orderId, 'awaiting_balance');
      }
      if (o.deliveredAt) {
        return share(o.orderId, istDate(o.deliveredAt) <= o.promisedDate ? 1 : 0, 1);
      }
      if (byBuyer) return out(o.orderId, 'cancelled_by_buyer');
      // Past its promise and not delivered: late, whatever became of it since.
      return o.promisedDate < today ? share(o.orderId, 0, 1) : out(o.orderId, 'promise_not_due');
    }
    case 'in_full': {
      if (!o.hasReceipt) return out(o.orderId, 'no_receipt');
      return share(o.orderId, Math.min(o.accepted, o.ordered), o.ordered);
    }
    case 'accept_response': {
      if (o.confirmedAt) {
        return { ...share(o.orderId, 0, 0), hours: [hoursBetween(o.paidAt, o.confirmedAt)] };
      }
      // Never accepted in time (the system cancelled it) is counted, not timed.
      if (o.cancelled && o.cancelledBy === 'system') return share(o.orderId, 1, 0);
      return out(o.orderId, o.cancelled ? 'cancelled' : 'not_accepted');
    }
    case 'cancellations': {
      const theirs = o.cancelled && (o.cancelledBy === 'seller' || o.cancelledBy === 'system');
      return share(o.orderId, theirs ? 1 : 0, 1);
    }
    case 'shortages': {
      if (!o.hasReceipt && !o.hasClosure) return out(o.orderId, 'no_receipt');
      return share(o.orderId, Math.min(o.short + o.notShipped, o.ordered), o.ordered);
    }
    case 'quality_rejections': {
      if (!o.hasReceipt) return out(o.orderId, 'no_receipt');
      return share(
        o.orderId,
        Math.min(o.damaged + o.rejected + o.qualityReturned, o.ordered),
        o.ordered,
      );
    }
    case 'dispute_resolution': {
      if (o.disputes.length === 0) return out(o.orderId, 'no_dispute');
      const decided = o.disputes.filter((d) => d.resolvedAt !== null);
      const open = o.disputes.length - decided.length;
      if (decided.length === 0) return { ...out(o.orderId, 'still_open'), numerator: open };
      return {
        ...share(o.orderId, open, 0),
        hours: decided.map((d) => hoursBetween(d.openedAt, d.resolvedAt!)),
      };
    }
    case 'invoice_match': {
      if (!o.match) return out(o.orderId, 'not_matched');
      return share(o.orderId, o.match === 'exceptions' ? 1 : 0, 1);
    }
  }
}

export const METRIC_UNITS: Record<MetricKey, MetricUnit> = {
  on_time: 'share',
  in_full: 'share',
  accept_response: 'hours',
  cancellations: 'share',
  shortages: 'share',
  quality_rejections: 'share',
  dispute_resolution: 'hours',
  invoice_match: 'share',
};

/** What a share's numerator and denominator count: orders, or units. */
export const METRIC_COUNTS: Record<MetricKey, 'orders' | 'units' | 'disputes'> = {
  on_time: 'orders',
  in_full: 'units',
  accept_response: 'orders',
  cancellations: 'orders',
  shortages: 'units',
  quality_rejections: 'units',
  dispute_resolution: 'disputes',
  invoice_match: 'orders',
};

export interface Metric {
  key: MetricKey;
  unit: MetricUnit;
  counts: 'orders' | 'units' | 'disputes';
  /**
   * The rate in basis points of the denominator (a share), or the median in tenths of an hour
   * (hours); null without enough history (I4), or with nothing to divide by.
   */
  value: number | null;
  /**
   * A share's numerator and denominator. For hours: the numerator counts what was never answered
   * (orders never accepted in time, disputes still open) and the denominator what was timed.
   */
  numerator: number;
  denominator: number;
  /** Orders counted: the sample. */
  sample: number;
  insufficient: boolean;
  /** Orders left out, by why. */
  exclusions: { reason: Exclusion; orders: number }[];
  /** Orders counted whose correction is still open. */
  disputed: number;
}

/** The middle value; of two middles, their mean. Null for none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A correction as the figures need it. */
export interface CorrectionFact {
  orderId: string;
  metric: MetricKey;
  status: CorrectionStatus;
}

/** S8, S10: one figure's orders, each counted or left out; an accepted correction leaves it out. */
export function contributions(
  metric: MetricKey,
  orders: readonly OrderEvidence[],
  corrections: readonly CorrectionFact[],
  today: string,
): Contribution[] {
  // A rejected request no longer stands (S10) and may be followed by a new one for the same order:
  // only the standing one, at most one per order and figure, decides.
  const mine = new Map(
    corrections
      .filter((c) => c.metric === metric && c.status !== 'rejected')
      .map((c) => [c.orderId, c.status]),
  );
  return orders.map((o) => {
    const status = mine.get(o.orderId);
    if (status === 'accepted') return out(o.orderId, 'corrected');
    const c = contributionOf(metric, o, today);
    return status === 'open' && c.excluded === null ? { ...c, disputed: true } : c;
  });
}

/** S8: the figure from its contributions; no rate below `minSample` orders (I4). */
export function metricOf(
  metric: MetricKey,
  rows: readonly Contribution[],
  minSample: number,
): Metric {
  const counted = rows.filter((r) => r.excluded === null);
  const unit = METRIC_UNITS[metric];
  const numerator = rows.reduce((acc, r) => acc + r.numerator, 0);
  const hours = counted.flatMap((r) => r.hours);
  const denominator =
    unit === 'hours' ? hours.length : counted.reduce((acc, r) => acc + r.denominator, 0);
  // What is timed is the sample of a median: an order only counted as unanswered is not.
  const sample =
    unit === 'hours' ? counted.filter((r) => r.hours.length > 0).length : counted.length;
  const insufficient = sample < minSample;
  const mid = median(hours);
  const value = insufficient
    ? null
    : unit === 'hours'
      ? mid === null
        ? null
        : Math.round(mid * 10)
      : denominator > 0
        ? Math.round((numerator * 10_000) / denominator)
        : null;
  const exclusions = EXCLUSIONS.map((reason) => ({
    reason,
    orders: rows.filter((r) => r.excluded === reason).length,
  })).filter((e) => e.orders > 0);
  return {
    key: metric,
    unit,
    counts: METRIC_COUNTS[metric],
    value,
    numerator,
    denominator,
    sample,
    insufficient,
    exclusions,
    disputed: counted.filter((r) => r.disputed).length,
  };
}

/** S8: the origin and category filters; a category matches any of the order's lines. */
export function filterEvidence(
  orders: readonly OrderEvidence[],
  filter: { locationId?: string | undefined; categoryId?: string | undefined },
): OrderEvidence[] {
  return orders.filter(
    (o) =>
      (filter.locationId === undefined || o.locationId === filter.locationId) &&
      (filter.categoryId === undefined || o.categoryIds.includes(filter.categoryId)),
  );
}

/** Every figure over the evidence. */
export function performanceOf(
  orders: readonly OrderEvidence[],
  corrections: readonly CorrectionFact[],
  today: string,
  minSample: number,
): Metric[] {
  return METRIC_KEYS.map((key) =>
    metricOf(key, contributions(key, orders, corrections, today), minSample),
  );
}

/** The window (S8): `days` whole IST days ending today. */
export function windowOf(today: string, days: number): { from: string; to: string } {
  const DAY_MS = 86_400_000;
  const day = (n: number) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);
  return { from: day(days - 1), to: day(0) };
}
