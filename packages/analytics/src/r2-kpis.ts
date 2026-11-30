// R2-69's KPIs (docs/design/kpis.md §1.1): repeat purchase, weekly active Pro accounts, promotion
// cost and uplift, AMC renewals and POS adoption, from analytics events. `kpisOf` spreads them
// into its result; infra/athena/kpis.sql holds their Athena twins. Every list is unique by event
// id and in time order when it arrives here.
import { istDate } from '@platform/kernel';
import type { AnalyticsEvent } from './index';

/** IST dates, `until` exclusive: the period a KPI over dates (plans ending) reads. */
export interface KpiWindow {
  from: string;
  until: string;
}

export interface R2Kpis {
  /**
   * Of the customers who paid a marketplace checkout in the period, the share for whom one of
   * those checkouts was not their first ever.
   */
  repeatPurchaseRate: number | null;
  /** Vendor organisations with a vendor action in the period (the `week` row is the KPI). */
  activeProAccounts: number;
  /** {Brand}'s contribution on the period's checkouts less what refunds gave back, in paise. */
  promotionCostPaise: number;
  /** The share of the period's checkouts (with a known discount) that carried a promotion. */
  promotedCheckoutShare: number | null;
  /** Promoted checkouts' average order value over the others', less 1. */
  promotionUplift: number | null;
  /** AMC plans activated in the period that renew another. */
  amcRenewals: number;
  /** AMC plans whose last day falls in the window, cancelled ones left out. */
  amcPlansEnded: number;
  /** Of those, the share renewed (a renewal activated at any time). */
  amcRenewalRate: number | null;
  /** Counter bills billed in the period. */
  posBills: number;
  /** Sellers with a counter bill in the period. */
  posSellers: number;
  /** Sellers billing on the POS over the sellers active (a marketplace order or a bill). */
  posAdoption: number | null;
}

/** The analytics events a vendor's own action in Pro produces; each carries the vendor as org. */
const PRO_ACTIONS = new Set(['quote_sent', 'quick_job_accepted', 'quick_job_completed']);

const DAY_MS = 86_400_000;

const share = (part: number, whole: number) => (whole ? part / whole : null);

const text = (value: unknown) => (typeof value === 'string' ? value : null);

/** The distinct organisations of some events. */
const orgsOf = (events: AnalyticsEvent[]) => new Set(events.flatMap((e) => (e.org ? [e.org] : [])));

/** An IST date `days` later (or earlier): calendar arithmetic on the date alone. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday that starts an IST date's week. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00.000Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/** The IST days a list of events spans, as a window; null for none. */
function spanOf(events: readonly AnalyticsEvent[]): KpiWindow | null {
  if (events.length === 0) return null;
  const days = events.map((e) => istDate(new Date(e.at))).sort();
  return { from: days[0]!, until: addDays(days[days.length - 1]!, 1) };
}

/** Each customer's checkouts by id, and which checkout was their first ever. */
function repeatPurchase(period: AnalyticsEvent[], history: AnalyticsEvent[]) {
  const first = new Map<string, string>();
  for (const e of history) {
    const [customer, checkout] = [e.actor.id, text(e.props['checkout_id'])];
    if (e.event === 'marketplace_checkout_paid' && customer && checkout && !first.has(customer))
      first.set(customer, checkout);
  }
  const buyers = new Map<string, boolean>();
  for (const e of period.filter((x) => x.event === 'marketplace_checkout_paid')) {
    const customer = e.actor.id;
    if (!customer) continue;
    const repeat = first.get(customer) !== text(e.props['checkout_id']);
    buyers.set(customer, (buyers.get(customer) ?? false) || repeat);
  }
  return share([...buyers.values()].filter(Boolean).length, buyers.size);
}

/** Distinct vendor organisations that acted in Pro in the period. */
function activeProAccounts(period: AnalyticsEvent[]) {
  const vendorAction = (e: AnalyticsEvent) =>
    PRO_ACTIONS.has(e.event) ||
    e.event === 'milestone_completed' ||
    (e.event === 'platform_rated' && e.props['side'] === 'vendor');
  return orgsOf(period.filter(vendorAction)).size;
}

const average = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

/** Promotion cost net of refunds, the promoted share and the basket-size uplift. */
function promotions(period: AnalyticsEvent[]) {
  const known = period.filter(
    (e) => e.event === 'marketplace_checkout_paid' && typeof e.props['discount_paise'] === 'number',
  );
  const discount = (e: AnalyticsEvent) => e.props['discount_paise'] as number;
  const total = (e: AnalyticsEvent) => Number(e.props['total_paise'] ?? 0);
  const given = known.reduce((sum, e) => sum + discount(e), 0);
  const returned = period
    .filter((e) => e.event === 'hold_refunded')
    .reduce((sum, e) => sum + Number(e.props['contribution_paise'] ?? 0), 0);
  const promoted = known.filter((e) => discount(e) > 0);
  const promotedAov = average(promoted.map(total));
  const otherAov = average(known.filter((e) => discount(e) === 0).map(total));
  return {
    promotionCostPaise: given - returned,
    promotedCheckoutShare: share(promoted.length, known.length),
    promotionUplift: promotedAov !== null && otherAov ? promotedAov / otherAov - 1 : null,
  };
}

/** Plans ending in the window (not cancelled) and the share renewed, at any time. */
function amcRenewals(period: AnalyticsEvent[], history: AnalyticsEvent[], window: KpiWindow) {
  const activations = history.filter((e) => e.event === 'amc_activated');
  const cancelled = new Set(
    history.filter((e) => e.event === 'amc_cancelled').map((e) => e.props['subscription_id']),
  );
  const renewed = new Set(activations.map((e) => text(e.props['renewed_from'])));
  const ending = new Set(
    activations.flatMap((e) => {
      const [id, endsOn] = [text(e.props['subscription_id']), text(e.props['ends_on'])];
      const inWindow = endsOn !== null && endsOn >= window.from && endsOn < window.until;
      return id && inWindow && !cancelled.has(id) ? [id] : [];
    }),
  );
  const renewalsNow = period.filter(
    (e) => e.event === 'amc_activated' && text(e.props['renewed_from']) !== null,
  );
  return {
    amcRenewals: new Set(renewalsNow.map((e) => e.props['subscription_id'])).size,
    amcPlansEnded: ending.size,
    amcRenewalRate: share([...ending].filter((id) => renewed.has(id)).length, ending.size),
  };
}

/** Counter bills and the sellers billing, over the sellers active in the period. */
function posAdoption(period: AnalyticsEvent[]) {
  const bills = period.filter((e) => e.event === 'pos_bill_recorded');
  const billing = orgsOf(bills);
  const selling = orgsOf(period.filter((e) => e.event === 'seller_order_paid'));
  const active = new Set([...selling, ...billing]);
  return {
    posBills: new Set(bills.map((e) => e.props['bill_id'])).size,
    posSellers: billing.size,
    posAdoption: share(billing.size, active.size),
  };
}

/**
 * The R2 KPIs over a period's events. `history` (all events) is where a buyer's earlier checkout
 * and a plan's activation or renewal in another period are found; `window` bounds the plans
 * ending in the period, by default the days the period's events span.
 */
export function r2KpisOf(
  period: AnalyticsEvent[],
  history: AnalyticsEvent[],
  window: KpiWindow | null = spanOf(period),
): R2Kpis {
  const amc = window
    ? amcRenewals(period, history, window)
    : { amcRenewals: 0, amcPlansEnded: 0, amcRenewalRate: null };
  return {
    repeatPurchaseRate: repeatPurchase(period, history),
    activeProAccounts: activeProAccounts(period),
    ...promotions(period),
    ...amc,
    ...posAdoption(period),
  };
}
