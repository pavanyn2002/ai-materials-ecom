// A business's budget policy (docs/design/purchasing.md §10.8; plan TD-14, the owner's answers
// to Q20 to Q25, 2026-11-13: "just make it customisable"): what its budgets count, whether a
// request waiting for approval holds budget, what an overspend covers, who sets budgets, whether a
// purchase over a budget is refused or only warned of, and whether a receiver may decide an
// overspend. Each business keeps its own in versions; one that never saved any has the platform's
// settings (`commerce.budgets.*`). Pure: the service, the routes and the tests share it.
import { BUDGET_BASES, type BudgetBasis } from './budget-rules';
import {
  authorityOf,
  type ApprovalMember,
  type AuthorityAsk,
  type AuthorityRefusal,
  type PurchasePolicyBody,
} from './purchase-approval-rules';

/** Q21: a request waiting for approval is only shown (with a warning), or holds budget. */
export const WAITING_REQUESTS = ['shown', 'held'] as const;
export type WaitingRequests = (typeof WAITING_REQUESTS)[number];
/** Q22: an overspend covers one named request with its amount, or the budget's version. */
export const OVERSPEND_SCOPES = ['request', 'version'] as const;
export type OverspendScope = (typeof OVERSPEND_SCOPES)[number];
/** Q23: owners only set budgets, or also the approvers the approval policy names. */
export const BUDGET_SETTERS = ['owners', 'approvers'] as const;
export type BudgetSetters = (typeof BUDGET_SETTERS)[number];
/** Q24: a purchase over a budget is refused, or goes ahead with the overspend recorded. */
export const OVER_BUDGET = ['refuse', 'warn'] as const;
export type OverBudget = (typeof OVER_BUDGET)[number];

/** One version of a business's budget policy. */
export interface BudgetPolicyBody {
  basis: BudgetBasis;
  waitingRequests: WaitingRequests;
  overspendScope: OverspendScope;
  setBy: BudgetSetters;
  overBudget: OverBudget;
  /** Q25: whether a member whose role is receiver decides an overspend (or sets a budget). */
  receiversDecide: boolean;
}

/** The choices the owner accepted as defaults (2026-11-13); the platform settings start here. */
export const BUDGET_POLICY_DEFAULTS: BudgetPolicyBody = {
  basis: 'delivered',
  waitingRequests: 'shown',
  overspendScope: 'request',
  setBy: 'owners',
  overBudget: 'refuse',
  receiversDecide: false,
};

/** Identity's role of a business's member who receives goods (TD-10). */
export const RECEIVER_ROLE = 'receiver';

const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (values as readonly string[]).includes(value);

/** What is wrong with a policy's body, in words; none when it may be saved. */
export function budgetPolicyProblems(body: BudgetPolicyBody): string[] {
  const problems: string[] = [];
  if (!oneOf(BUDGET_BASES, body.basis)) problems.push(`basis is one of ${BUDGET_BASES.join(', ')}`);
  if (!oneOf(WAITING_REQUESTS, body.waitingRequests)) problems.push('waitingRequests is unknown');
  if (!oneOf(OVERSPEND_SCOPES, body.overspendScope)) problems.push('overspendScope is unknown');
  if (!oneOf(BUDGET_SETTERS, body.setBy)) problems.push('setBy is unknown');
  if (!oneOf(OVER_BUDGET, body.overBudget)) problems.push('overBudget is unknown');
  if (typeof body.receiversDecide !== 'boolean') problems.push('receiversDecide is yes or no');
  return problems;
}

/** Why a member may not set a budget or decide an overspend: TD-05's reasons, or their role. */
export type BudgetRefusal = AuthorityRefusal | 'receiver';

/** A member as budgets read them: TD-05's, with their role in the business. */
export interface BudgetMember extends ApprovalMember {
  /** Their role in the active organisation; null when the session does not say. */
  role: string | null;
}

/** A receiver kept out unless the business lets receivers decide (Q25); an owner never is. */
const keptOut = (policy: BudgetPolicyBody, member: BudgetMember) =>
  !member.owner && member.role === RECEIVER_ROLE && !policy.receiversDecide;

/**
 * B6, Q25: as whom a member may decide an overspend, or why not: TD-05's authority (P10), and a
 * receiver only when the business lets receivers decide.
 */
export function overspendAuthority(
  policy: BudgetPolicyBody,
  approvals: PurchasePolicyBody,
  member: BudgetMember,
  ask: AuthorityAsk,
): { as: 'owner' | 'delegate' } | { refused: BudgetRefusal } {
  const authority = authorityOf(approvals, member, ask);
  if ('as' in authority && keptOut(policy, member)) return { refused: 'receiver' };
  return authority;
}

/**
 * B1, Q23: as whom a member may set, revise or close a budget, or why not. An owner always; when
 * the business lets approvers set budgets, a member its approval policy names, for their own
 * sites, with every amount the change touches (the budget's amount now and the new one) within
 * their limit; a receiver only when the business lets receivers decide.
 */
export function budgetSetterAuthority(
  policy: BudgetPolicyBody,
  approvals: PurchasePolicyBody,
  member: BudgetMember,
  ask: { contextId: string; amountsPaise: readonly bigint[] },
): { as: 'owner' | 'delegate' } | { refused: BudgetRefusal } {
  if (member.owner) return { as: 'owner' };
  if (policy.setBy !== 'approvers') return { refused: 'not_approver' };
  if (keptOut(policy, member)) return { refused: 'receiver' };
  const named = approvals.approvers.find((a) => a.userId === member.userId);
  if (!named) return { refused: 'not_approver' };
  if (named.contextIds !== null && !named.contextIds.includes(ask.contextId)) {
    return { refused: 'other_site' };
  }
  const limit = named.limitPaise === null ? null : BigInt(named.limitPaise);
  if (limit !== null && ask.amountsPaise.some((amount) => amount > limit)) {
    return { refused: 'over_limit' };
  }
  return { as: 'delegate' };
}
