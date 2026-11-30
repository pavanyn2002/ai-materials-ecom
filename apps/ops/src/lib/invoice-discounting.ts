// A business's invoice discounting as Finance reads it (docs/design/lender-financing.md §6, §8;
// TX-05 screens): each request's and consent's state in words with a badge's tone, the lender's
// decline as the lender's, what a consent shares, and the business looked up by its ID. Read-only
// (`finance:reconciliation:read`): the lender decides, the owner consents, accepts and revokes in
// Seller Hub, and no money passes through the platform. Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type BusinessDiscounting = Json<'/admin/orgs/{orgId}/invoice-discounting'>;
export type StaffRequest = BusinessDiscounting['requests'][number];
export type StaffConsent = BusinessDiscounting['consents'][number];
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;
export const PAGE = '/finance/invoice-discounting';
export const pageFor = (orgId: string) => `${PAGE}?org=${orgId}`;

/** The business asked for: a well-formed ID, else none (the lookup form shows). */
export const orgOf = (value: string | undefined): string | null =>
  value && ORG_ID.test(value.trim()) ? value.trim() : null;

export const REQUEST_STATE: Record<StaffRequest['status'], { text: string; tone: Tone }> = {
  submitted: { text: 'Sent: the lender is deciding', tone: 'info' },
  approved: { text: 'Lender offered: owner to decide', tone: 'warning' },
  accepted: { text: 'Accepted: lender to pay', tone: 'info' },
  disbursed: { text: 'Paid by the lender', tone: 'success' },
  closed: { text: 'Settled with the lender', tone: 'neutral' },
  declined: { text: 'Declined', tone: 'danger' },
  withdrawn: { text: 'Withdrawn', tone: 'neutral' },
  expired: { text: 'Offer expired', tone: 'neutral' },
};

export const CONSENT_STATE: Record<StaffConsent['state'], { text: string; tone: Tone }> = {
  standing: { text: 'In force', tone: 'success' },
  revoked: { text: 'Revoked', tone: 'neutral' },
  ended: { text: 'Ended', tone: 'neutral' },
};

const FIELD: Record<StaffConsent['fields'][number], string> = {
  phone: 'phone',
  invoice: 'invoice',
  release: 'release day',
  business_tenure: 'tenure',
  status_updates: 'status updates',
};

/** What a consent shares, in a line. */
export const fieldsLine = (fields: readonly StaffConsent['fields'][number][]): string =>
  fields.map((f) => FIELD[f]).join(', ');

/** A decline in a line, always the lender's (or the platform's own when its KFS failed a check). */
export const declineLine = (r: Pick<StaffRequest, 'status' | 'declineReason' | 'lender'>) =>
  r.status === 'declined'
    ? `The lender (${r.lender}) declined${r.declineReason ? `: ${r.declineReason}` : '.'}`
    : null;

/** The open requests' invoices in all, in paise (submitted to disbursed). */
export function openPaise(requests: readonly Pick<StaffRequest, 'status' | 'invoicePaise'>[]) {
  return requests
    .filter((r) => ['submitted', 'approved', 'accepted', 'disbursed'].includes(r.status))
    .reduce((sum, r) => sum + BigInt(r.invoicePaise), 0n);
}

/** A consent the lender has not yet been told was revoked (the sweep retries it). */
export const lenderUntold = (c: Pick<StaffConsent, 'revokedAt' | 'lenderNotifiedAt'>) =>
  c.revokedAt !== null && c.lenderNotifiedAt === null;

// ---- FG-11: Finance's list across businesses, and one request in full ----

type Query<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { parameters: { query?: infer Q } };
}
  ? NonNullable<Q>
  : never;

export type AcrossList = Json<'/admin/invoice-discounting/requests'>;
export type AcrossRow = AcrossList['requests'][number];
export type AcrossDetail = Json<'/admin/invoice-discounting/requests/{requestId}'>;
export type AcrossFilter = Pick<Query<'/admin/invoice-discounting/requests'>, 'status' | 'kind'>;

export const REQUEST_ID = /^fir_[0-9A-HJKMNP-TV-Z]{26}$/;
export const requestPage = (id: string) => `${PAGE}/requests/${id}`;

const STATUSES = Object.keys(REQUEST_STATE) as AcrossRow['status'][];
export const KIND_LABEL: Record<AcrossRow['subjectKind'], string> = {
  order: 'Invoice',
  milestone: 'Milestone',
};

/** The filters read from the page's URL; anything else is no filter. */
export function filterOf(query: {
  status?: string | undefined;
  kind?: string | undefined;
}): AcrossFilter {
  const status = STATUSES.find((s) => s === query.status);
  const kind = query.kind === 'order' || query.kind === 'milestone' ? query.kind : undefined;
  return { ...(status ? { status } : {}), ...(kind ? { kind } : {}) };
}

/** The list's URL for a filter (and a page after a request), so every view can be linked. */
export function listHref(filter: AcrossFilter, before?: string): string {
  const params = new URLSearchParams();
  if (filter.status) params.set('status', filter.status);
  if (filter.kind) params.set('kind', filter.kind);
  if (before && REQUEST_ID.test(before)) params.set('before', before);
  const text = params.toString();
  return text ? `${PAGE}?${text}` : PAGE;
}

/** The state tabs: every state, then each one, keeping the kind chosen. */
export function stateTabs(filter: AcrossFilter) {
  return [
    { key: 'all', label: 'All', href: listHref({ kind: filter.kind }) },
    ...STATUSES.map((status) => ({
      key: status,
      label: REQUEST_STATE[status].text.split(':')[0]!,
      href: listHref({ ...filter, status }),
    })),
  ];
}

/** What a request is on: an invoice's order or a milestone, as an Ops link where one exists. */
export function subjectOf(r: Pick<AcrossRow, 'subjectKind' | 'orderId' | 'milestoneId'>) {
  return r.subjectKind === 'order'
    ? { label: KIND_LABEL.order, id: r.orderId ?? '', href: `/marketplace/orders/${r.orderId}` }
    : { label: KIND_LABEL.milestone, id: r.milestoneId ?? '', href: null };
}

/** A rate in basis points as a percentage a year, in words. */
export const aprText = (bps: number) => `${(bps / 100).toFixed(2)}% a year`;

/** The payment state last sent to the lender under the consent, and when; or that none was. */
export function sharedLine(
  r: Pick<AcrossDetail, 'sharedState' | 'sharedAt'>,
  at: (iso: string) => string,
): string {
  if (!r.sharedState) return 'Nothing sent yet';
  const state = r.sharedState.replaceAll('_', ' ');
  return r.sharedAt ? `${state}, ${at(r.sharedAt)}` : state;
}
