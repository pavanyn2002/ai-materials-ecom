// A supplier's account, performance and corrections as Ops see them (docs/design/
// supplier-statements.md S5, S8, S10; plan TD-18): each figure in a line with its counts
// (never a bare rate), each break of the account in words, and a correction's decision read from
// its form only as core-api takes it. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';
import { noteOf } from './network';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type SupplierPerformance = Json<'/admin/suppliers/{orgId}/performance'>;
export type SupplierMetric = SupplierPerformance['metrics'][number];
export type SupplierStatement = Json<'/admin/suppliers/{orgId}/account/statement'>;
export type Correction = Json<'/admin/performance-corrections'>['corrections'][number];

export const METRIC_TITLE: Record<SupplierMetric['key'], string> = {
  on_time: 'Delivered on time (against the first promise)',
  in_full: 'Delivered in full (units accepted of units ordered)',
  accept_response: 'Time to accept an order (median)',
  cancellations: 'Orders the supplier cancelled',
  shortages: 'Units short or not sent',
  quality_rejections: 'Units rejected or returned for quality',
  dispute_resolution: 'Time to settle a dispute (median)',
  invoice_match: 'Invoices that did not match',
};

export const CORRECTION_STATUS: Record<Correction['status'], string> = {
  open: 'Waiting for a decision',
  accepted: 'Accepted: left out of the figure',
  rejected: 'Rejected: still counted',
};

export const BREAK_TEXT: Record<SupplierStatement['breaks'][number]['kind'], string> = {
  unexplained_balance: 'Settled order with a balance left',
  release_mismatch: 'Payouts do not add up to the release',
  refund_total: 'Commerce’s refunds differ from Payments’ completed refunds',
  payment_check: 'Payment check finding',
};

const value = (m: SupplierMetric): string => {
  if (m.value === null) return m.insufficient ? 'not enough history' : 'nothing to measure';
  return m.unit === 'hours' ? `${m.value / 10} h` : `${m.value / 100}%`;
};

/** One figure in a line: its value or why there is none, and always its counts. */
export function metricLine(m: SupplierMetric): string {
  const counts =
    m.unit === 'hours'
      ? `${m.denominator} timed, ${m.numerator} unanswered or open`
      : `${m.numerator} of ${m.denominator} ${m.counts}`;
  const left = m.exclusions.reduce((acc, e) => acc + e.orders, 0);
  return `${value(m)} (${counts}; ${m.sample} orders counted${left > 0 ? `, ${left} left out` : ''}${m.disputed > 0 ? `, ${m.disputed} disputed` : ''})`;
}

/** A break of the account in a line. */
export function breakText(b: SupplierStatement['breaks'][number]): string {
  const what = b.code ? `${BREAK_TEXT[b.kind]} (${b.code})` : BREAK_TEXT[b.kind];
  return b.amountPaise === null ? what : `${what}: ${rupees(b.amountPaise)}`;
}

export const CORRECTION_ID = /^pfc_[0-9A-HJKMNP-TV-Z]{26}$/;
export const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A decision as the form gives it; null when it is not one core-api takes. */
export function readDecision(form: FormData): {
  id: string;
  decision: 'accepted' | 'rejected';
  note: string;
} | null {
  const id = String(form.get('id') ?? '');
  const decision = form.get('decision');
  const note = noteOf(String(form.get('note') ?? ''), 500);
  if (!CORRECTION_ID.test(id) || (decision !== 'accepted' && decision !== 'rejected') || !note) {
    return null;
  }
  return { id, decision, note };
}
