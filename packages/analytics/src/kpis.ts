// R1-46's KPIs and R2-69's (docs/design/kpis.md), computed from analytics events: the same
// definitions as the Athena queries in infra/athena/kpis.sql, for the local JSONL sink and for
// tests. Duplicate deliveries share an event id and are counted once.
import { istDate } from '@platform/kernel';
import type { AnalyticsEvent } from './index';
import { r2KpisOf, type KpiWindow, type R2Kpis } from './r2-kpis';

/** R1-46's KPIs and those added since, with R2-69's (docs/design/kpis.md §1.1). */
export interface Kpis extends R2Kpis {
  /** Money customers paid into holds (captures), in paise. */
  gmvPaise: number;
  /** Distinct customers with a capture. */
  transactingCustomers: number;
  /** Leads, then distinct projects requested, inspected (a complete report) and contracted. */
  funnel: { leads: number; requests: number; inspections: number; contracts: number };
  /** Share of milestones whose first completion fell on or before their due date (IST). */
  onTimeMilestoneRate: number | null;
  /** Minutes from Ops confirming a quick job to the vendor accepting it (median). */
  dispatchAcceptMinutes: number | null;
  /** Hours from a release to its payout settling (median). */
  payoutHours: number | null;
  /** Share of contracted projects with a paid materials order for the same project. */
  materialsAttachRate: number | null;
  /**
   * Support tickets opened per 100 orders served: quick jobs completed, project materials orders
   * and marketplace seller orders delivered (the latter since R2-69).
   */
  ticketsPer100: number | null;
  /**
   * Of the customers who viewed a product (consented events, SF9), the share who paid a
   * marketplace checkout (seller-analytics.md §4).
   */
  marketplaceConversion: number | null;
  /**
   * Of the seller orders whose acceptance fell due (accepted, or cancelled by the system for want
   * of it), the share accepted by their deadline.
   */
  acceptedOnTimeRate: number | null;
  /** Of the seller orders delivered with a promised date, the share on or before it (IST). */
  deliveredOnTimeRate: number | null;
  /** Seller orders the system cancelled before anyone accepted them, per 100 paid. */
  unacceptedPer100: number | null;
  /** Customers' average rating of the platform at a final release, 1–5 (two-way-feedback.md). */
  platformScoreCustomers: number | null;
  /** Vendors' average rating of the platform at a final release, 1–5. */
  platformScoreVendors: number | null;
  /** How many platform ratings both sides gave. */
  platformRatings: number;
  /** Sample lines delivered (samples.md §5). */
  samplesDelivered: number;
  /**
   * Sample → order conversion: of the samples delivered in the period, the share whose product
   * the same customer then ordered and received within the window (the conversion found in
   * `history`, whatever period it fell in).
   */
  sampleConversion: number | null;
}

/** The orders tickets are counted against (R2-69 added marketplace orders). */
const ORDERS_SERVED = [
  'quick_job_completed',
  'materials_order_delivered',
  'seller_order_delivered',
];

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const share = (part: number, whole: number) => (whole ? part / whole : null);

/** The distinct string values of one prop: projects, milestones. */
const distinct = (events: AnalyticsEvent[], key: string) =>
  new Set(events.map((e) => e.props[key]).filter((v): v is string => typeof v === 'string'));

/** Time from the first `from` event of each key to its first later `to` event. */
function gaps(events: AnalyticsEvent[], from: string, to: string, key: string, unitMs: number) {
  const starts = new Map<string, number>();
  for (const e of events) {
    const k = e.props[key];
    if (e.event === from && typeof k === 'string' && !starts.has(k))
      starts.set(k, Date.parse(e.at));
  }
  const ends = new Map<string, number>();
  for (const e of events) {
    const k = e.props[key];
    if (e.event === to && typeof k === 'string' && starts.has(k) && !ends.has(k)) {
      ends.set(k, Date.parse(e.at));
    }
  }
  return [...ends].map(([k, end]) => (end - starts.get(k)!) / unitMs);
}

/** Each milestone's first completion with a due date: on time when its IST day is not later. */
function onTimeRate(completions: AnalyticsEvent[]) {
  const first = new Map<string, { day: string; dueOn: string }>();
  for (const e of completions) {
    const { milestone_id: id, due_on: dueOn } = e.props;
    if (typeof id === 'string' && typeof dueOn === 'string' && !first.has(id)) {
      first.set(id, { day: istDate(new Date(e.at)), dueOn });
    }
  }
  const all = [...first.values()];
  return share(all.filter((m) => m.day <= m.dueOn).length, all.length);
}

/** The first event of each order, by its `order_id`. */
function firstByOrder(events: AnalyticsEvent[]) {
  const first = new Map<string, AnalyticsEvent>();
  for (const e of events) {
    const id = e.props['order_id'];
    if (typeof id === 'string' && !first.has(id)) first.set(id, e);
  }
  return first;
}

/**
 * The marketplace's fulfilment against its acceptance deadline and promised dates. Each order
 * counts in the period of its own step (acceptance, delivery, payment), and its other steps are
 * looked up in `history`, whatever period they fell in, as the Athena twins join across time.
 */
function fulfilment(period: AnalyticsEvent[], history: AnalyticsEvent[]) {
  const inPeriod = new Set(period.map((e) => e.id));
  const ever = (name: string) => firstByOrder(history.filter((e) => e.event === name));
  const now = (steps: Map<string, AnalyticsEvent>) =>
    [...steps].filter(([, e]) => inPeriod.has(e.id));
  const paid = ever('seller_order_paid');
  const accepted = ever('seller_order_accepted');
  const lapsed = [...ever('seller_order_cancelled')].filter(
    ([id, e]) => e.props['by'] === 'system' && !accepted.has(id),
  );
  const timed = now(accepted).flatMap(([id, e]) => {
    const by = paid.get(id)?.props['accept_by'];
    return typeof by === 'string' ? [Date.parse(e.at) <= Date.parse(by)] : [];
  });
  const promised = now(ever('seller_order_delivered')).flatMap(([id, e]) => {
    const date = accepted.get(id)?.props['promised_date'];
    return typeof date === 'string' ? [istDate(new Date(e.at)) <= date] : [];
  });
  const paidNow = new Set(now(paid).map(([id]) => id));
  const lapsedNow = lapsed.filter(([, e]) => inPeriod.has(e.id)).length;
  return {
    acceptedOnTimeRate: share(timed.filter(Boolean).length, timed.length + lapsedNow),
    deliveredOnTimeRate: share(promised.filter(Boolean).length, promised.length),
    unacceptedPer100: paidNow.size
      ? (lapsed.filter(([id]) => paidNow.has(id)).length / paidNow.size) * 100
      : null,
  };
}

/** A side's average platform rating, to two decimals; one per side per job (F3), first kept. */
function platformScore(ratings: AnalyticsEvent[], side: 'customer' | 'vendor') {
  const first = new Map<string, number>();
  for (const e of ratings) {
    const { side: s, subject_id: subject, rating } = e.props;
    if (
      s === side &&
      typeof subject === 'string' &&
      typeof rating === 'number' &&
      !first.has(subject)
    )
      first.set(subject, rating);
  }
  const all = [...first.values()];
  return all.length ? Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 100) / 100 : null;
}

/** S5, S6: of the samples delivered in the period, the share converted at any time. */
function sampleConversion(period: AnalyticsEvent[], history: AnalyticsEvent[]) {
  const delivered = distinct(
    period.filter((e) => e.event === 'sample_delivered'),
    'sample_id',
  );
  const converted = distinct(
    history.filter((e) => e.event === 'sample_converted'),
    'sample_id',
  );
  return {
    samplesDelivered: delivered.size,
    sampleConversion: share(
      [...delivered].filter((id) => converted.has(id)).length,
      delivered.size,
    ),
  };
}

/** Each event once (by id), in time order. */
const unique = (events: readonly AnalyticsEvent[]) =>
  [...new Map(events.map((e) => [e.id, e])).values()].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at),
  );

/**
 * The KPIs over a set of events (one day's, week's or month's). `history` (all events, by default
 * the set itself) is where the marketplace's fulfilment finds an order's steps in other periods.
 * `window` is the period's IST dates, for the KPIs over dates (AMC plans ending); by default the
 * days the events span.
 */
export function kpisOf(
  all: readonly AnalyticsEvent[],
  history: readonly AnalyticsEvent[] = all,
  window?: KpiWindow,
): Kpis {
  const events = unique(all);
  const everything = unique([...history, ...all]);
  const of = (name: string) => events.filter((e) => e.event === name);
  const captures = of('payment_captured');
  const contracted = distinct(of('contract_signed'), 'project_id');
  const supplied = distinct(of('materials_order_paid'), 'project_id');
  const served = ORDERS_SERVED.reduce((sum, name) => sum + of(name).length, 0);
  const actors = (name: string) =>
    new Set(of(name).flatMap((e) => (e.actor.id === null ? [] : [e.actor.id])));
  const viewers = actors('product_viewed');
  const buyers = actors('marketplace_checkout_paid');
  return {
    gmvPaise: captures.reduce((sum, e) => sum + Number(e.props['amount_paise'] ?? 0), 0),
    transactingCustomers: new Set(captures.map((e) => e.actor.id)).size,
    funnel: {
      leads: of('lead_created').length,
      requests: distinct(of('project_requested'), 'project_id').size,
      inspections: distinct(of('inspection_completed'), 'project_id').size,
      contracts: contracted.size,
    },
    onTimeMilestoneRate: onTimeRate(of('milestone_completed')),
    dispatchAcceptMinutes: median(
      gaps(events, 'quick_job_assigned', 'quick_job_accepted', 'job_id', 60_000),
    ),
    payoutHours: median(gaps(events, 'hold_released', 'payout_settled', 'hold_id', 3_600_000)),
    materialsAttachRate: share(
      [...contracted].filter((id) => supplied.has(id)).length,
      contracted.size,
    ),
    ticketsPer100: served ? (of('support_ticket_opened').length / served) * 100 : null,
    marketplaceConversion: share([...viewers].filter((id) => buyers.has(id)).length, viewers.size),
    ...fulfilment(events, everything),
    platformScoreCustomers: platformScore(of('platform_rated'), 'customer'),
    platformScoreVendors: platformScore(of('platform_rated'), 'vendor'),
    platformRatings: of('platform_rated').length,
    ...sampleConversion(events, everything),
    ...r2KpisOf(events, everything, window),
  };
}
