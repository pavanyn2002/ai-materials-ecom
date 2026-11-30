// Sellers' category requests as Ops work them (seller-hub.md §3, S2, S3): states in words, the
// decisions the approval's state machine allows from each, and the queue's rows. An approval covers
// the category and every category below it. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { PARTY_STATUS } from './network';
import { age } from './orders';

type Queue =
  CoreApiPaths['/admin/network/categories']['get']['responses'][200]['content']['application/json'];
export type CategoryRequest = Queue['requests'][number];
export type CategoryStatus = CategoryRequest['status'];
export type CategoryDecision = 'approve' | 'reject' | 'revoke';

export const CATEGORY_STATUS: Record<CategoryStatus, { label: string; tone: Tone }> = {
  requested: { label: 'Asked', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  revoked: { label: 'Revoked', tone: 'danger' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

/** The queue's views, in order; the first (asked) is the default. */
export const CATEGORY_VIEWS: readonly { key: CategoryStatus; label: string }[] = [
  { key: 'requested', label: 'Asked' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'revoked', label: 'Revoked' },
  { key: 'withdrawn', label: 'Withdrawn' },
];

export const CATEGORY_DECISION: Record<CategoryDecision, { label: string; hint: string }> = {
  approve: {
    label: 'Approve',
    hint: 'The seller may list in this category and every category below it.',
  },
  reject: { label: 'Reject', hint: 'The seller may ask again later.' },
  revoke: {
    label: 'Revoke',
    hint: 'No new listings here; its existing offers stay until the seller changes them.',
  },
};

/** The decisions Ops may take from a status (seller-hub.md §3); asking and withdrawing are the seller's. */
export function allowedCategoryDecisions(status: CategoryStatus): CategoryDecision[] {
  switch (status) {
    case 'requested':
      return ['approve', 'reject'];
    case 'approved':
      return ['revoke'];
    default:
      return [];
  }
}

export const isCategoryDecision = (value: string): value is CategoryDecision =>
  Object.hasOwn(CATEGORY_DECISION, value);

/** The API's refusal in this queue's words. */
export function categoryError(code: string): string {
  if (code === 'INVALID_TRANSITION' || code === 'CONFLICT') return 'category_state';
  if (code === 'FORBIDDEN') return 'network_forbidden';
  return code;
}

export interface CategoryRow {
  /** The seller and the category: one request each. */
  id: string;
  orgId: string;
  categoryId: string;
  status: CategoryStatus;
  statusLabel: string;
  tone: Tone;
  seller: string;
  /** The category's name, or its id when it has left the catalogue. */
  category: string;
  /** The seller's words with the request. */
  note: string | null;
  /** Ops' note on the last decision. */
  decisionNote: string | null;
  party: string;
  waiting: string;
}

export function categoryRow(request: CategoryRequest, now: Date): CategoryRow {
  const status = CATEGORY_STATUS[request.status];
  return {
    id: `${request.orgId}:${request.categoryId}`,
    orgId: request.orgId,
    categoryId: request.categoryId,
    status: request.status,
    statusLabel: status.label,
    tone: status.tone,
    seller: request.legalName,
    category: request.name ?? request.categoryId,
    note: request.note,
    decisionNote: request.decisionNote,
    party: PARTY_STATUS[request.partyStatus].label,
    // Since the seller asked.
    waiting: age(request.requestedAt, now),
  };
}
