// A business's purchase approvals on the web (docs/design/purchasing.md §8, P10 to P13; TD-05):
// the links that carry the business, a request's tone, what a member may do with one as it stands,
// which request speaks for a saved purchase's revision, and the forms read into core-api's bodies
// (rupees and percent as people write them, paise and basis points as the API takes them; all
// checked again there). Pure: unit-tested.
import { CONTEXT_ID, ORG_ID, type BuyingOrg } from './boq-owners';
import type { Tone } from './format';

export const APPROVAL_ID = /^pap_[0-9A-HJKMNP-TV-Z]{26}$/;
const USER_ID = /^usr_[0-9A-Z]{26}$/;
export const MAX_APPROVAL_NOTE = 300;

export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
  'stale',
  'expired',
  'used',
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** P10: roles that approve by themselves and keep the policy (`org:purchases:approve`). */
const APPROVING_ROLES = new Set(['owner']);
export const keepsPolicy = (org: Pick<BuyingOrg, 'role'>) => APPROVING_ROLES.has(org.role);

const forOrg = (orgId: string) => new URLSearchParams({ for: orgId }).toString();
/** The business's requests for approval, one of them, and its policy. */
export const approvalsHref = (orgId: string) => `/account/purchases/approvals?${forOrg(orgId)}`;
export const approvalHref = (orgId: string, approvalId: string) =>
  `/account/purchases/approvals/${approvalId}?${forOrg(orgId)}`;
export const policyHref = (orgId: string) => `/account/purchases/policy?${forOrg(orgId)}`;

/** A state's tone: waiting on an approver, agreed, refused or gone, done. */
export const APPROVAL_TONE: Readonly<Record<ApprovalStatus, Tone>> = {
  pending: 'waiting',
  approved: 'safe',
  rejected: 'problem',
  withdrawn: 'neutral',
  stale: 'problem',
  expired: 'problem',
  used: 'done',
};

export interface ApprovalFacts {
  status: ApprovalStatus;
  requestedBy: string;
  /** core-api's answer for the member reading it, under the policy in force. */
  mayDecide: boolean;
}

export interface ApprovalActions {
  decide: boolean;
  withdraw: boolean;
}

/**
 * P11: what the viewer may do with a request as it stands: decide it while it waits, when
 * core-api says they may; withdraw it while it waits or stands approved, when they asked for it
 * or keep the policy. core-api decides again; this only chooses the buttons.
 */
export function approvalActions(
  approval: ApprovalFacts,
  viewer: { userId: string; keepsPolicy: boolean },
): ApprovalActions {
  const live = approval.status === 'pending' || approval.status === 'approved';
  return {
    decide: approval.status === 'pending' && approval.mayDecide,
    withdraw: live && (approval.requestedBy === viewer.userId || viewer.keepsPolicy),
  };
}

export interface SubjectApproval {
  subjectKind: string;
  subjectId: string;
  subjectRevision: number | null;
  requestedAt: string;
}

/**
 * P13: the request that speaks for a saved purchase as it is now: the latest asked for this
 * revision; undefined when none was. One for an older revision says nothing of this one.
 */
export function approvalOfPurchase<A extends SubjectApproval>(
  approvals: readonly A[],
  purchase: { id: string; revision: number },
): A | undefined {
  return approvals
    .filter(
      (a) =>
        a.subjectKind === 'saved_purchase' &&
        a.subjectId === purchase.id &&
        a.subjectRevision === purchase.revision,
    )
    .reduce<A | undefined>(
      (latest, a) => (latest === undefined || a.requestedAt > latest.requestedAt ? a : latest),
      undefined,
    );
}

/** P11: whether a request can be made for a purchase: none in play, or the last one ended. */
export const mayAskAgain = (latest: { status: ApprovalStatus } | undefined): boolean =>
  latest === undefined || !(latest.status === 'pending' || latest.status === 'approved');

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** Rupees as written (`15000`, `15,000.50`) to whole paise as digits; null when not an amount. */
export function rupeesToPaise(written: string): string | null {
  const plain = written.replace(/[,\s]/g, '');
  const match = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(plain);
  if (!match) return null;
  const paise = BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0');
  return paise.toString();
}

/** Paise to rupees as a form shows them again: no separators, paise only when there are some. */
export function paiseToRupees(paise: string): string {
  const value = BigInt(paise);
  const rest = value % 100n;
  return rest === 0n ? `${value / 100n}` : `${value / 100n}.${rest.toString().padStart(2, '0')}`;
}

/** Percent as written (`5`, `2.5`) to basis points; null when not between 0 and 100. */
export function percentToBps(written: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(written.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
  return bps <= 10_000 ? bps : null;
}

export const bpsToPercent = (bps: number): string =>
  bps % 100 === 0 ? `${bps / 100}` : (bps / 100).toFixed(2);

export interface PolicyBody {
  version: number;
  enabled: boolean;
  approvalFromPaise: string;
  selfApproval: boolean;
  priceToleranceBps: number;
  approvers: { userId: string; limitPaise: string | null; contextIds: string[] | null }[];
}

export type PolicyError = 'form' | 'policy_amount' | 'policy_tolerance' | 'policy_limit';

/**
 * P10: the policy's form. `members` lists the member ids its rows are for; a member is an
 * approver when `approver:<id>` is ticked, up to `limit:<id>` rupees (blank: any amount), for the
 * sites chosen in `sites:<id>` (none chosen: every site).
 */
export function parsePolicy(
  form: FormData,
): { ok: true; value: { orgId: string; body: PolicyBody } } | { ok: false; error: PolicyError } {
  const orgId = text(form, 'orgId');
  const version = Number(text(form, 'version'));
  if (!ORG_ID.test(orgId) || !Number.isInteger(version) || version < 0) {
    return { ok: false, error: 'form' };
  }
  const approvalFromPaise = rupeesToPaise(text(form, 'approvalFrom') || '0');
  if (approvalFromPaise === null) return { ok: false, error: 'policy_amount' };
  const priceToleranceBps = percentToBps(text(form, 'priceTolerance') || '0');
  if (priceToleranceBps === null) return { ok: false, error: 'policy_tolerance' };
  const approvers: PolicyBody['approvers'] = [];
  for (const userId of form.getAll('members').map(String)) {
    if (!USER_ID.test(userId)) return { ok: false, error: 'form' };
    if (form.get(`approver:${userId}`) !== 'on') continue;
    const limit = text(form, `limit:${userId}`);
    const limitPaise = limit ? rupeesToPaise(limit) : null;
    if (limit && limitPaise === null) return { ok: false, error: 'policy_limit' };
    const sites = form.getAll(`sites:${userId}`).map(String).filter(Boolean);
    if (sites.some((id) => !CONTEXT_ID.test(id))) return { ok: false, error: 'form' };
    approvers.push({ userId, limitPaise, contextIds: sites.length > 0 ? sites : null });
  }
  return {
    ok: true,
    value: {
      orgId,
      body: {
        version,
        enabled: form.get('enabled') === 'on',
        approvalFromPaise,
        selfApproval: form.get('selfApproval') === 'on',
        priceToleranceBps,
        approvers,
      },
    },
  };
}

/** A request's form: the business and the request. */
export function parseApprovalStep(
  form: FormData,
): { ok: true; value: { orgId: string; approvalId: string } } | { ok: false } {
  const orgId = text(form, 'orgId');
  const approvalId = text(form, 'approvalId');
  if (!ORG_ID.test(orgId) || !APPROVAL_ID.test(approvalId)) return { ok: false };
  return { ok: true, value: { orgId, approvalId } };
}

/** How the purchase will be paid, as the request's form says: at checkout unless trade credit. */
export const parsePayWith = (form: FormData): 'checkout' | 'trade_credit' =>
  text(form, 'payWith') === 'trade_credit' ? 'trade_credit' : 'checkout';

/** A decision's form: approve or reject; undefined for anything else. */
export function parseDecision(form: FormData): 'approve' | 'reject' | undefined {
  const decision = text(form, 'decision');
  return decision === 'approve' || decision === 'reject' ? decision : undefined;
}
