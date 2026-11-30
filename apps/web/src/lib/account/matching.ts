// A business's order matched with its invoices and receipts (docs/design/invoice-matching.md M2 to
// M13; plan TD-15): the view core-api answers and the words the page picks for it. core-api
// works out every finding and figure; these only choose message keys, format figures and read the
// override form. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { ORDER_ID } from './receiving';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type OrderMatchView = Ok<'/v1/orgs/{orgId}/matching/{orderId}'>;
export type MatchFindingView = OrderMatchView['findings'][number];

export { ORDER_ID };

export const matchingHref = (orgId: string, orderId: string) =>
  `/account/purchases/matching/${orderId}?${new URLSearchParams({ for: orgId }).toString()}`;

/** The message key of each state of the match. */
export const STATUS_KEYS = {
  not_applicable: 'statusNotApplicable',
  awaiting_documents: 'statusAwaitingDocuments',
  awaiting_receipt: 'statusAwaitingReceipt',
  matched: 'statusMatched',
  exceptions: 'statusExceptions',
} as const satisfies Record<OrderMatchView['status'], string>;

/** The message key of each remedy; none says nothing. */
export const REMEDY_KEYS = {
  none: null,
  hold_payout: 'remedyHold',
  refund_investigation: 'remedyRefund',
} as const satisfies Record<OrderMatchView['remedy'], string | null>;

/** The message key of each finding, as the business reads it. */
export const FINDING_KEYS = {
  qty_over_ordered: 'findingOverOrdered',
  qty_over_received: 'findingOverReceived',
  price: 'findingPrice',
  tax: 'findingTax',
  freight: 'findingFreight',
  duplicate_invoice: 'findingDuplicate',
  issued_conflict: 'findingIssuedConflict',
  receipt_missing: 'findingReceiptMissing',
} as const satisfies Record<MatchFindingView['code'], string>;

/** Whose documents a finding is about. */
export const SET_KEYS = {
  issued: 'setIssued',
  supplier: 'setSupplier',
} as const satisfies Record<NonNullable<MatchFindingView['set']>, string>;

/** A figure as the page shows it: rupees from paise, a GST rate in per cent, else as it is. */
export function figureOf(
  unit: MatchFindingView['unit'],
  value: string,
  rupees: (paise: string) => string,
): string {
  if (unit === 'paise') return rupees(value);
  if (unit === 'bps') return `${Number(value) / 100}%`;
  return value;
}

/** A finding's message values: its line, figures and tolerance as shown. */
export function findingValues(f: MatchFindingView, rupees: (paise: string) => string) {
  return {
    line: String(f.lineNo ?? ''),
    expected: figureOf(f.unit, f.expected, rupees),
    actual: figureOf(f.unit, f.actual, rupees),
    tolerance: f.unit === 'text' ? f.tolerance : figureOf(f.unit, f.tolerance || '0', rupees),
  };
}

/** What the page just did, from its address. */
export const MATCHING_NOTICES = ['overridden'] as const;
export type MatchingNotice = (typeof MATCHING_NOTICES)[number];
export const matchingNotice = (value: string | undefined): MatchingNotice | null =>
  (MATCHING_NOTICES as readonly string[]).includes(value ?? '') ? (value as MatchingNotice) : null;

/** The refusals the page has its own words for (else the general error words). */
export const MATCHING_ERROR_KEYS: Readonly<
  Record<string, 'errorChanged' | 'errorDecided' | 'errorNotAllowed' | 'errorForm'>
> = {
  FINDING_CHANGED: 'errorChanged',
  OVERRIDE_DECIDED: 'errorDecided',
  OVERRIDE_NOT_ALLOWED: 'errorNotAllowed',
  override_form: 'errorForm',
};

/** An override as the form gives it; null when it is not one core-api takes. */
export function readOverride(form: FormData): {
  orgId: string;
  orderId: string;
  findingKey: string;
  fingerprint: string;
  reason: string;
} | null {
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const orgId = text('orgId');
  const orderId = text('orderId');
  const findingKey = text('findingKey');
  const fingerprint = text('fingerprint');
  const reason = text('reason');
  if (!/^org_[0-9A-HJKMNP-TV-Z]{26}$/.test(orgId) || !ORDER_ID.test(orderId)) return null;
  if (!findingKey || findingKey.length > 200 || !/^[0-9a-f]{1,64}$/.test(fingerprint)) return null;
  if (reason.length < 3 || reason.length > 500) return null;
  return { orgId, orderId, findingKey, fingerprint, reason };
}
