// A supplier's performance in Seller Hub (docs/design/supplier-statements.md S8 to S10; plan
// TD-18): each figure's name and formula as published, its value with its counts, why orders are
// left out, "not enough history" said plainly, and a correction's states. core-api works every
// figure out from the orders' records; these only choose the words. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { count } from './format';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type PerformanceView = Ok<'/v1/orgs/{orgId}/supplier-performance'>;
export type MetricView = PerformanceView['metrics'][number];
export type MetricKey = MetricView['key'];
export type EvidenceView = Ok<'/v1/orgs/{orgId}/supplier-performance/{metric}/evidence'>;
export type CorrectionView =
  Ok<'/v1/orgs/{orgId}/supplier-performance/corrections'>['corrections'][number];
type Exclusion = MetricView['exclusions'][number]['reason'];

export const METRIC_KEYS: readonly MetricKey[] = [
  'on_time',
  'in_full',
  'accept_response',
  'cancellations',
  'shortages',
  'quality_rejections',
  'dispute_resolution',
  'invoice_match',
];

export const isMetric = (value: unknown): value is MetricKey =>
  typeof value === 'string' && (METRIC_KEYS as readonly string[]).includes(value);

/** Each figure's name and its formula, as published to the supplier. */
export const METRIC_TEXT: Record<MetricKey, { title: string; formula: string }> = {
  on_time: {
    title: 'Delivered on time',
    formula:
      'Orders delivered on or before the date first promised, of orders with a promised date that were delivered or whose date has passed. A delay you report does not move the date.',
  },
  in_full: {
    title: 'Delivered in full',
    formula:
      'Units the buyer accepted, of units ordered, on orders the buyer recorded a receipt for.',
  },
  accept_response: {
    title: 'Time to accept an order',
    formula:
      'The middle time (median) from payment to your acceptance. Orders cancelled because nobody accepted in time are counted beside it.',
  },
  cancellations: {
    title: 'Orders you cancelled',
    formula:
      'Orders cancelled by you, or for want of your acceptance, of all paid orders. A buyer’s cancellation does not count.',
  },
  shortages: {
    title: 'Units short',
    formula:
      'Units the buyer found short, or you closed unsent, of units ordered, on orders with a receipt or a closure.',
  },
  quality_rejections: {
    title: 'Units rejected for quality',
    formula:
      'Units damaged or rejected at receipt or inspection, or returned as damaged, defective, wrong or not as described, of units ordered on orders with a receipt.',
  },
  dispute_resolution: {
    title: 'Time to settle a dispute',
    formula:
      'The middle time (median) from a claim, shortage, quality hold, damage or handover dispute being opened to its decision. Those still open are counted beside it.',
  },
  invoice_match: {
    title: 'Invoices that did not match',
    formula:
      'Orders whose invoice, purchase order and receipt disagree, of orders bought under a purchase order that were matched.',
  },
};

export const EXCLUSION_TEXT: Record<Exclusion, string> = {
  no_promise: 'no promised date',
  promise_not_due: 'promised date not yet reached',
  awaiting_balance: 'held for the buyer’s balance payment',
  cancelled_by_buyer: 'cancelled by the buyer',
  cancelled: 'cancelled before acceptance was due',
  not_accepted: 'not accepted yet',
  no_receipt: 'no receipt recorded by the buyer',
  no_dispute: 'no dispute',
  still_open: 'dispute still open',
  not_matched: 'not bought under a purchase order, or not matched yet',
  corrected: 'left out after your correction was accepted',
};

/** "97.5%", "3.5 hours", or null when there is not enough history. */
export function metricValue(m: Pick<MetricView, 'unit' | 'value'>): string | null {
  if (m.value === null) return null;
  if (m.unit === 'hours') {
    const hours = m.value / 10;
    return hours >= 48
      ? `${(hours / 24).toFixed(1).replace(/\.0$/, '')} days`
      : `${hours.toFixed(1).replace(/\.0$/, '')} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  return `${(m.value / 100).toFixed(1).replace(/\.0$/, '')}%`;
}

/** The value, or why there is none. */
export const metricHeadline = (m: MetricView, minSample: number): string =>
  metricValue(m) ??
  (m.insufficient
    ? `Not enough history yet (${count(m.sample)} of ${count(minSample)} orders needed)`
    : 'Nothing to measure yet');

/** The numbers behind the value: never a figure without them. */
export function metricCounts(m: MetricView): string {
  const orders = `${count(m.sample)} ${m.sample === 1 ? 'order' : 'orders'} counted`;
  if (m.unit === 'hours') {
    const waiting =
      m.key === 'accept_response'
        ? `${count(m.numerator)} never accepted in time`
        : `${count(m.numerator)} still open`;
    return `${orders}; ${count(m.denominator)} timed, ${waiting}`;
  }
  return `${count(m.numerator)} of ${count(m.denominator)} ${m.counts}; ${orders}`;
}

/** Orders left out, by why. */
export const exclusionsText = (m: Pick<MetricView, 'exclusions'>): string | null =>
  m.exclusions.length === 0
    ? null
    : `Left out: ${m.exclusions
        .map((e) => `${count(e.orders)} ${EXCLUSION_TEXT[e.reason]}`)
        .join('; ')}.`;

export const CORRECTION_STATUS_TEXT: Record<CorrectionView['status'], string> = {
  open: 'Waiting for our team; the order still counts meanwhile',
  accepted: 'Accepted: the order is left out of this figure',
  rejected: 'Not accepted: the order still counts',
};

/** A reason is 3 to 500 characters, as core-api keeps it. */
export const correctionReason = (value: unknown): string | null => {
  const reason = typeof value === 'string' ? value.trim() : '';
  return reason.length >= 3 && reason.length <= 500 ? reason : null;
};
