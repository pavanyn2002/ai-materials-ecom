// Warranty claims on the seller's goods (docs/design/warranties.md §3, §4, W6, Q3, Q4): each
// claim's state in the seller's words, its deadlines and whether one has passed, the queue's
// groups (those to answer first: 48 hours), what a claim offers the seller now, and the accept
// form's reader. Accepting opens a warranty return: a pickup and a replacement from the same
// listing, never a refund. core-api decides; these only decide what to show and offer.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { SellerOrder, Tone } from './orders';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type WarrantyClaim = Ok<'/v1/orgs/{orgId}/warranty-claims/{id}', 'get'>;
export type WarrantyClaimSummary = Ok<'/v1/orgs/{orgId}/warranty-claims', 'get'>['claims'][number];
export type ClaimStatus = WarrantyClaimSummary['status'];

export const CLAIM_ID = /^srq_[0-9A-HJKMNP-TV-Z]{26}$/;

export const CLAIM_STATUS: Record<ClaimStatus, { label: string; tone: Tone }> = {
  open: { label: 'New: accept or decline', tone: 'you' },
  in_progress: { label: 'Accepted: replacement under way', tone: 'safe' },
  declined: { label: 'Declined: our team may review it', tone: 'waiting' },
  // A vendor's revisit state; a seller's claim never stops here.
  done: { label: 'Done', tone: 'done' },
  resolved: { label: 'Replaced: resolved', tone: 'done' },
  closed: { label: 'Closed by our team', tone: 'done' },
  withdrawn: { label: 'Withdrawn by the customer', tone: 'done' },
};

/** The warranty return in Commerce as the seller reads it (marketplace-orders.md Q9; W6). */
export const WARRANTY_RETURN_TEXT: Record<string, string> = {
  requested: 'Waiting to be collected from the customer',
  picked_up: 'Collected from the customer, on its way back to you',
  received: 'Back with you; the replacement waits for stock',
  replacing: 'The replacement is on its way to the customer',
  replaced: 'Replacement delivered',
  settled: 'Replacement delivered',
  withdrawn: 'Withdrawn',
};

export const warrantyReturnText = (status: string | null): string | null =>
  status ? (WARRANTY_RETURN_TEXT[status] ?? status) : null;

export interface Deadline {
  key: 'respond' | 'resolve';
  label: string;
  at: string;
  /** Passed while it still counts: the answer while open, the replacement while under way. */
  overdue: boolean;
}

/**
 * The claim's two deadlines (W4: 48 hours to answer, 14 days to replace), each with whether it
 * has passed while it still applies. The answer stops counting once the seller answered; both
 * stop once the claim is with our team or ended.
 */
export function claimDeadlines(
  claim: Pick<WarrantyClaimSummary, 'status' | 'respondBy' | 'resolveBy'>,
  now: Date,
): Deadline[] {
  const passed = (at: string) => Date.parse(at) <= now.getTime();
  const out: Deadline[] = [];
  if (claim.respondBy) {
    out.push({
      key: 'respond',
      label: 'Answer by',
      at: claim.respondBy,
      overdue: claim.status === 'open' && passed(claim.respondBy),
    });
  }
  if (claim.resolveBy) {
    out.push({
      key: 'resolve',
      label: 'Replace by',
      at: claim.resolveBy,
      overdue:
        (claim.status === 'open' || claim.status === 'in_progress') && passed(claim.resolveBy),
    });
  }
  return out;
}

export const isOverdue = (
  claim: Pick<WarrantyClaimSummary, 'status' | 'respondBy' | 'resolveBy'>,
  now: Date,
) => claimDeadlines(claim, now).some((d) => d.overdue);

export const CLAIM_GROUPS = [
  { key: 'answer', label: 'To answer', statuses: ['open'] },
  { key: 'way', label: 'Replacement under way', statuses: ['in_progress'] },
  { key: 'declined', label: 'Declined', statuses: ['declined'] },
  { key: 'closed', label: 'Closed', statuses: ['done', 'resolved', 'closed', 'withdrawn'] },
] as const;

/** The deadline a group runs on: the answer's while open, the replacement's while under way. */
function dueOf(claim: Pick<WarrantyClaimSummary, 'status' | 'respondBy' | 'resolveBy'>) {
  const at = claim.status === 'open' ? claim.respondBy : claim.resolveBy;
  return at ? Date.parse(at) : Number.POSITIVE_INFINITY;
}

/**
 * The queue in its groups, open claims first: live ones by the deadline they run on (soonest
 * first), the rest newest first.
 */
export function groupClaims<T extends WarrantyClaimSummary>(claims: readonly T[]) {
  return CLAIM_GROUPS.map((group) => {
    const rows = claims.filter((c) => (group.statuses as readonly string[]).includes(c.status));
    const sorted =
      group.key === 'answer' || group.key === 'way'
        ? [...rows].sort((a, b) => dueOf(a) - dueOf(b))
        : [...rows].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return { key: group.key, label: group.label, claims: sorted };
  }).filter((group) => group.claims.length > 0);
}

/** Claims waiting for the seller's answer, for the index's count. */
export const toAnswer = (claims: readonly Pick<WarrantyClaimSummary, 'status'>[]) =>
  claims.filter((c) => c.status === 'open').length;

/** What the claim offers the seller now: owners answer an open one, members read (Q4). */
export function claimSteps(
  claim: Pick<WarrantyClaim, 'status'>,
  isOwner: boolean,
  /** Project orders are replaced through Ops, never a warranty return (W6). */
  shopOrder: boolean,
) {
  const open = isOwner && claim.status === 'open';
  return { accept: open && shopOrder, decline: open };
}

/**
 * The seller's own steps on an accepted claim's warranty return, through the order's existing
 * return steps: when it delivers itself or at its counter, it confirms the goods are back and
 * delivers the replacement with proof; whatever the delivery, a return waiting for stock may be
 * replaced by the seller's own unit (Q4).
 */
export function returnSteps(
  claim: Pick<WarrantyClaim, 'status' | 'returnStatus'>,
  deliveryMode: SellerOrder['deliveryMode'] | null,
  isOwner: boolean,
) {
  const live = isOwner && claim.status === 'in_progress' && deliveryMode !== null;
  const own = deliveryMode === 'seller' || deliveryMode === 'pickup';
  const r = claim.returnStatus;
  return {
    received: live && own && (r === 'requested' || r === 'picked_up'),
    replaced: live && own && r === 'replacing',
    ownUnit: live && r === 'received',
  };
}

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

/** The most a claim may replace when its line's quantity is unknown (the API's bound). */
const MAX_QUANTITY = 100_000;

/**
 * How many to replace: 1 to the quantity delivered on the line; empty means the whole line, which
 * the API takes as no quantity at all.
 */
export function quantityFrom(value: unknown, delivered: number | null): Read<number | undefined> {
  const text = String(value ?? '').trim();
  if (text === '') return { ok: true, value: undefined };
  const max = delivered ?? MAX_QUANTITY;
  if (!/^\d{1,6}$/.test(text)) return { ok: false, error: 'quantity' };
  const n = Number(text);
  if (n < 1 || n > max) return { ok: false, error: 'quantity' };
  return { ok: true, value: n === delivered ? undefined : n };
}

/** The site as one line for the seller: its address and who to ask for there. */
export function siteText(site: WarrantyClaim['site']): string | null {
  if (!site) return null;
  return [site.line1, site.line2, site.landmark, `${site.city} ${site.pincode}`]
    .filter((part): part is string => Boolean(part))
    .join(', ');
}
