// Sellers' category approvals (docs/design/seller-hub.md §3, S2, S3): the state machine, who moves
// it, and whether an approval covers a variant's category. Pure, so tested without a database.
import { stateMachine } from '@platform/kernel';

export const CATEGORY_APPROVAL_STATUSES = [
  'requested',
  'approved',
  'rejected',
  'withdrawn',
  'revoked',
] as const;
export type CategoryApprovalStatus = (typeof CATEGORY_APPROVAL_STATUSES)[number];

/** §3: the seller asks and withdraws; Ops approve, reject and revoke. */
export const CATEGORY_APPROVAL = stateMachine<CategoryApprovalStatus>('seller category', {
  requested: ['approved', 'rejected', 'withdrawn'],
  approved: ['revoked', 'withdrawn'],
  rejected: ['requested'],
  withdrawn: ['requested'],
  revoked: ['requested'],
});

export const CATEGORY_DECISIONS = ['approve', 'reject', 'revoke'] as const;
export type CategoryDecision = (typeof CATEGORY_DECISIONS)[number];

/** Where each of Ops' decisions leads. */
export const DECISION_STATUS: Record<CategoryDecision, CategoryApprovalStatus> = {
  approve: 'approved',
  reject: 'rejected',
  revoke: 'revoked',
};

/** Asking again for these returns the row as it is: the seller already asked, or may sell. */
export const isOpenOrApproved = (status: CategoryApprovalStatus) =>
  status === 'requested' || status === 'approved';

/**
 * S2: an approval covers its category and every category below it. `categoryPath` is the
 * variant's category and its ancestors (nearest first, as Catalogue gives it).
 */
export function coversCategory(
  approved: ReadonlySet<string>,
  categoryPath: readonly string[],
): boolean {
  return categoryPath.some((id) => approved.has(id));
}

export const MAX_REQUEST_NOTE = 500;
export const MAX_DECISION_NOTE = 1000;
