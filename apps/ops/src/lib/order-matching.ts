// A marketplace order's invoice matching as Ops see it (docs/design/invoice-matching.md M2 to M12;
// plan TD-15): the match's state and remedy in words, each finding with its figures, and an
// override read from its form only as core-api takes it. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';
import { noteOf } from './network';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type OrderMatching = Json<'/admin/seller-orders/{id}/matching'>;
export type MatchFinding = OrderMatching['findings'][number];

export const MATCH_STATUS: Record<OrderMatching['status'], string> = {
  not_applicable: 'Not matched: no purchase order, or the business switched matching off',
  awaiting_documents: 'Waiting for an invoice',
  awaiting_receipt: 'Invoiced; waiting for delivery and the site’s receipt',
  matched: 'Invoices, purchase order and receipts agree',
  exceptions: 'Invoices disagree with the purchase order or what the site received',
};

export const REMEDY: Record<OrderMatching['remedy'], string> = {
  none: '',
  hold_payout: 'The supplier’s payout is held until the findings are put right or overridden.',
  refund_investigation:
    'The supplier was paid already: investigate a refund to the buyer (a shortfall credit or return) or a recovery from the supplier.',
};

/** Which documents a finding is about. */
export const SET_NAME: Record<NonNullable<MatchFinding['set']>, string> = {
  issued: 'The platform’s invoice',
  supplier: 'The supplier’s own invoices',
};

const figure = (f: Pick<MatchFinding, 'unit'>, value: string) =>
  f.unit === 'paise' ? rupees(value) : f.unit === 'bps' ? `${Number(value) / 100}%` : value;

/** One finding in words, with its figures and tolerance (M3, M4). */
export function findingText(f: MatchFinding): string {
  const set = f.set ? SET_NAME[f.set] : '';
  const tolerance =
    f.tolerance && f.tolerance !== '0' && f.unit !== 'text'
      ? ` (allowed ${figure(f, f.tolerance)} more)`
      : '';
  switch (f.code) {
    case 'qty_over_ordered':
      return `${set} bill ${f.actual} of line ${f.lineNo}; the purchase order has ${f.expected}${tolerance}.`;
    case 'qty_over_received':
      return `${set} bill ${f.actual} of line ${f.lineNo}; the site received ${f.expected}${tolerance}.`;
    case 'price':
      return `Line ${f.lineNo} is billed at ${figure(f, f.actual)}; the order’s rate makes it ${figure(f, f.expected)}${tolerance}.`;
    case 'tax':
      return f.unit === 'bps'
        ? `Line ${f.lineNo} carries GST at ${figure(f, f.actual)}; the order’s rate is ${figure(f, f.expected)}.`
        : `Line ${f.lineNo} carries GST of ${figure(f, f.actual)}; ${figure(f, f.expected)} at the order’s rate${tolerance}.`;
    case 'freight':
      return `The supplier bills freight with GST of ${figure(f, f.actual)}; the order’s is ${figure(f, f.expected)}${tolerance}.`;
    case 'duplicate_invoice':
      return `Invoice number ${f.actual} is also on the supplier’s order(s) ${f.otherOrderIds.join(', ')}.`;
    case 'issued_conflict':
      return `The supplier’s invoice ${f.actual} is a second tax invoice: the platform issued ${f.expected} for this supply.`;
    case 'receipt_missing':
      return `Delivered over ${f.tolerance} days ago and nothing recorded as received.`;
  }
}

/** An override as the form gives it; null when it is not one core-api takes. */
export function readOverride(form: FormData): {
  findingKey: string;
  fingerprint: string;
  reason: string;
} | null {
  const findingKey = String(form.get('findingKey') ?? '').trim();
  const fingerprint = String(form.get('fingerprint') ?? '').trim();
  const reason = noteOf(String(form.get('reason') ?? ''), 500);
  if (!findingKey || findingKey.length > 200 || !/^[0-9a-f]{1,64}$/.test(fingerprint) || !reason) {
    return null;
  }
  return { findingKey, fingerprint, reason };
}
