// A supplier's performance over a business's own orders (docs/design/supplier-statements.md S8,
// S9; plan TD-18): the view core-api answers and the message keys the page picks for it.
// core-api works every figure out; these only choose keys and format a value. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { ORG_ID } from './receiving';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type SupplierPerformanceView = Ok<'/v1/orgs/{orgId}/suppliers/{sellerOrgId}/performance'>;
export type SupplierMetricView = SupplierPerformanceView['metrics'][number];

export { ORG_ID };

export const supplierPerformanceHref = (orgId: string, sellerOrgId: string) =>
  `/account/purchases/suppliers/${sellerOrgId}?${new URLSearchParams({ for: orgId }).toString()}`;

/** Each figure's title and formula. */
export const METRIC_KEYS = {
  on_time: { title: 'metricOnTime', formula: 'formulaOnTime' },
  in_full: { title: 'metricInFull', formula: 'formulaInFull' },
  accept_response: { title: 'metricAcceptResponse', formula: 'formulaAcceptResponse' },
  cancellations: { title: 'metricCancellations', formula: 'formulaCancellations' },
  shortages: { title: 'metricShortages', formula: 'formulaShortages' },
  quality_rejections: { title: 'metricQualityRejections', formula: 'formulaQualityRejections' },
  dispute_resolution: { title: 'metricDisputeResolution', formula: 'formulaDisputeResolution' },
  invoice_match: { title: 'metricInvoiceMatch', formula: 'formulaInvoiceMatch' },
} as const satisfies Record<SupplierMetricView['key'], { title: string; formula: string }>;

/** Why orders are left out of a figure. */
export const EXCLUSION_KEYS = {
  no_promise: 'whyNoPromise',
  promise_not_due: 'whyPromiseNotDue',
  awaiting_balance: 'whyAwaitingBalance',
  cancelled_by_buyer: 'whyCancelledByBuyer',
  cancelled: 'whyCancelled',
  not_accepted: 'whyNotAccepted',
  no_receipt: 'whyNoReceipt',
  no_dispute: 'whyNoDispute',
  still_open: 'whyStillOpen',
  not_matched: 'whyNotMatched',
  corrected: 'whyCorrected',
} as const satisfies Record<SupplierMetricView['exclusions'][number]['reason'], string>;

const trimmed = (n: number) => n.toFixed(1).replace(/\.0$/, '');

/**
 * A figure's value as a message key with its number: a share in percent, a median in hours or
 * (from two days) days; `notEnough` or `nothing` when there is no rate to show.
 */
export function metricValue(
  m: Pick<SupplierMetricView, 'unit' | 'value' | 'insufficient' | 'sample'>,
  minSample: number,
):
  | { key: 'valueShare' | 'valueHours' | 'valueDays'; values: { value: string } }
  | { key: 'notEnough'; values: { have: number; need: number } }
  | { key: 'nothing'; values: Record<string, never> } {
  if (m.value === null) {
    return m.insufficient
      ? { key: 'notEnough', values: { have: m.sample, need: minSample } }
      : { key: 'nothing', values: {} };
  }
  if (m.unit === 'share') return { key: 'valueShare', values: { value: trimmed(m.value / 100) } };
  const hours = m.value / 10;
  return hours >= 48
    ? { key: 'valueDays', values: { value: trimmed(hours / 24) } }
    : { key: 'valueHours', values: { value: trimmed(hours) } };
}

/** The counts behind a figure as a message key with its numbers. */
export function metricCounts(
  m: Pick<SupplierMetricView, 'unit' | 'counts' | 'numerator' | 'denominator' | 'sample'>,
):
  | {
      key: 'countsOrders' | 'countsUnits';
      values: { numerator: number; denominator: number; sample: number };
    }
  | { key: 'countsHours'; values: { sample: number; timed: number; waiting: number } } {
  if (m.unit === 'hours') {
    return {
      key: 'countsHours',
      values: { sample: m.sample, timed: m.denominator, waiting: m.numerator },
    };
  }
  return {
    key: m.counts === 'units' ? 'countsUnits' : 'countsOrders',
    values: { numerator: m.numerator, denominator: m.denominator, sample: m.sample },
  };
}
