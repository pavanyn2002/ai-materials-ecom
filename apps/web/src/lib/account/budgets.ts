// A business's budgets on the web (docs/design/purchasing.md §10, B1 to B6; TD-14): the links
// that carry the business, a budget's and an overspend request's tone, what a member may do with a
// request as it stands, how far over a budget is, and the forms read into core-api's bodies
// (rupees as people write them, paise as the API takes them; all checked again there); and the
// business's budget policy (§10.8): its choices, and its form read into core-api's body. Pure:
// unit-tested.
import { CONTEXT_ID, ORG_ID } from './boq-owners';
import type { Tone } from './format';
import { rupeesToPaise } from './purchase-approvals';

export const BUDGET_ID = /^bdg_[0-9A-HJKMNP-TV-Z]{26}$/;
export const OVERSPEND_ID = /^bos_[0-9A-HJKMNP-TV-Z]{26}$/;
const APPROVAL_ID = /^pap_[0-9A-HJKMNP-TV-Z]{26}$/;
const CATEGORY_ID = /^cat_[0-9A-HJKMNP-TV-Z]{26}$/;
/** core-api's bounds on a note and a reason (MAX_BUDGET_NOTE, MIN_OVERSPEND_REASON). */
export const MAX_BUDGET_NOTE = 300;
export const MIN_OVERSPEND_REASON = 3;

export const OVERSPEND_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
  'stale',
] as const;
export type OverspendStatus = (typeof OVERSPEND_STATUSES)[number];

const forOrg = (orgId: string) => new URLSearchParams({ for: orgId }).toString();
/** The business's budgets, and one of them. */
export const budgetsHref = (orgId: string) => `/account/purchases/budgets?${forOrg(orgId)}`;
export const budgetHref = (orgId: string, budgetId: string) =>
  `/account/purchases/budgets/${budgetId}?${forOrg(orgId)}`;

/** An overspend request's tone: waiting on an approver, agreed, refused, gone. */
export const OVERSPEND_TONE: Readonly<Record<OverspendStatus, Tone>> = {
  pending: 'waiting',
  approved: 'safe',
  rejected: 'problem',
  withdrawn: 'neutral',
  stale: 'neutral',
};

/** A budget's figures as core-api sends them (paise as digits; available may be negative). */
export interface BudgetFiguresView {
  ceilingPaise: string;
  approvedPaise: string;
  committedPaise: string;
  availablePaise: string;
}

/**
 * Q21: how far over the budget would go were every request waiting approved too, in paise as
 * digits; `0` while they would all fit (the approver's warning).
 */
export const waitingOverBy = (f: { afterWaitingPaise: string }): string => {
  const after = BigInt(f.afterWaitingPaise);
  return after < 0n ? String(-after) : '0';
};

/** §10.8: a business's budget policy's choices, as core-api names them. */
export const BUDGET_BASES = ['goods', 'delivered', 'delivered_with_gst'] as const;
export const WAITING_REQUESTS = ['shown', 'held'] as const;
export const OVERSPEND_SCOPES = ['request', 'version'] as const;
export const BUDGET_SETTERS = ['owners', 'approvers'] as const;
export const OVER_BUDGET = ['refuse', 'warn'] as const;

export interface BudgetPolicyChoices {
  basis: (typeof BUDGET_BASES)[number];
  waitingRequests: (typeof WAITING_REQUESTS)[number];
  overspendScope: (typeof OVERSPEND_SCOPES)[number];
  setBy: (typeof BUDGET_SETTERS)[number];
  overBudget: (typeof OVER_BUDGET)[number];
  receiversDecide: boolean;
}

const oneOf = <T extends string>(values: readonly T[], value: string): T | null =>
  (values as readonly string[]).includes(value) ? (value as T) : null;

/** §10.8: the budget policy's form: the business, the version the page showed, six choices. */
export function parseBudgetPolicy(
  form: FormData,
): { ok: true; value: BudgetPolicyChoices & { orgId: string; version: number } } | { ok: false } {
  const orgId = text(form, 'orgId');
  const version = Number(text(form, 'version'));
  if (!ORG_ID.test(orgId) || !Number.isInteger(version) || version < 0) return { ok: false };
  const basis = oneOf(BUDGET_BASES, text(form, 'basis'));
  const waitingRequests = oneOf(WAITING_REQUESTS, text(form, 'waitingRequests'));
  const overspendScope = oneOf(OVERSPEND_SCOPES, text(form, 'overspendScope'));
  const setBy = oneOf(BUDGET_SETTERS, text(form, 'setBy'));
  const overBudget = oneOf(OVER_BUDGET, text(form, 'overBudget'));
  const receivers = text(form, 'receiversDecide');
  if (!basis || !waitingRequests || !overspendScope || !setBy || !overBudget) return { ok: false };
  if (receivers !== 'yes' && receivers !== 'no') return { ok: false };
  return {
    ok: true,
    value: {
      orgId,
      version,
      basis,
      waitingRequests,
      overspendScope,
      setBy,
      overBudget,
      receiversDecide: receivers === 'yes',
    },
  };
}

/** B5: over (nothing more fits until an overspend or a revision) or within it. */
export type BudgetState = 'over' | 'within';

/** What part of the ceiling approved and committed purchases take, in whole percent. */
export function usedPercent(f: BudgetFiguresView): number {
  const ceiling = BigInt(f.ceilingPaise);
  const used = BigInt(f.approvedPaise) + BigInt(f.committedPaise);
  if (ceiling <= 0n) return used > 0n ? 100 : 0;
  return Number((used * 100n) / ceiling);
}

export const budgetState = (f: Pick<BudgetFiguresView, 'availablePaise'>): BudgetState =>
  BigInt(f.availablePaise) < 0n ? 'over' : 'within';

export const BUDGET_TONE: Readonly<Record<BudgetState, Tone>> = {
  over: 'problem',
  within: 'safe',
};

/** How far over a budget is, in paise as digits; `0` while within it. */
export const overBy = (f: Pick<BudgetFiguresView, 'availablePaise'>): string => {
  const available = BigInt(f.availablePaise);
  return available < 0n ? String(-available) : '0';
};

export interface OverspendFacts {
  status: OverspendStatus;
  requestedBy: string;
  /** core-api's answer for the member reading it, under the policy in force. */
  mayDecide: boolean;
}

/**
 * B6: what the viewer may do with an overspend request as it stands: decide it while it waits,
 * when core-api says they may; withdraw it while it waits, when they asked for it or keep the
 * policy. core-api decides again; this only chooses the buttons.
 */
export function overspendActions(
  overspend: OverspendFacts,
  viewer: { userId: string; keepsPolicy: boolean },
): { decide: boolean; withdraw: boolean } {
  const waiting = overspend.status === 'pending';
  return {
    decide: waiting && overspend.mayDecide,
    withdraw: waiting && (overspend.requestedBy === viewer.userId || viewer.keepsPolicy),
  };
}

export type BudgetFormError = 'form' | 'budget_amount' | 'budget_note' | 'overspend_reason';
type Parsed<T> = { ok: true; value: T } | { ok: false; error: BudgetFormError };

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

function noteOf(form: FormData): Parsed<string | undefined> {
  const note = text(form, 'note');
  return note.length > MAX_BUDGET_NOTE
    ? { ok: false, error: 'budget_note' }
    : { ok: true, value: note || undefined };
}

/** B1: a new budget: the business, the site, the category (empty: the whole site), rupees. */
export function parseNewBudget(form: FormData): Parsed<{
  orgId: string;
  contextId: string;
  categoryId: string | null;
  amountPaise: string;
  note: string | undefined;
}> {
  const orgId = text(form, 'orgId');
  const contextId = text(form, 'contextId');
  const category = text(form, 'categoryId');
  if (!ORG_ID.test(orgId) || !CONTEXT_ID.test(contextId)) return { ok: false, error: 'form' };
  if (category && !CATEGORY_ID.test(category)) return { ok: false, error: 'form' };
  const amountPaise = rupeesToPaise(text(form, 'amount'));
  if (amountPaise === null) return { ok: false, error: 'budget_amount' };
  const note = noteOf(form);
  if (!note.ok) return note;
  return {
    ok: true,
    value: { orgId, contextId, categoryId: category || null, amountPaise, note: note.value },
  };
}

/** A budget's form: the business, the budget and the version the page showed. */
export function parseBudgetStep(
  form: FormData,
): { ok: true; value: { orgId: string; budgetId: string; version: number } } | { ok: false } {
  const orgId = text(form, 'orgId');
  const budgetId = text(form, 'budgetId');
  const version = Number(text(form, 'version'));
  if (!ORG_ID.test(orgId) || !BUDGET_ID.test(budgetId)) return { ok: false };
  if (!Number.isInteger(version) || version < 1) return { ok: false };
  return { ok: true, value: { orgId, budgetId, version } };
}

/** B1: the budget's next amount, in rupees, with a note. */
export function parseRevision(
  form: FormData,
): Parsed<{ amountPaise: string; note: string | undefined }> {
  const amountPaise = rupeesToPaise(text(form, 'amount'));
  if (amountPaise === null) return { ok: false, error: 'budget_amount' };
  const note = noteOf(form);
  if (!note.ok) return note;
  return { ok: true, value: { amountPaise, note: note.value } };
}

/**
 * B6: how much over the budget, in rupees (more than nothing), why, and, where an overspend
 * covers one request (Q22), the request for approval it is for.
 */
export function parseOverspend(
  form: FormData,
): Parsed<{ amountPaise: string; reason: string; approvalId?: string }> {
  const amountPaise = rupeesToPaise(text(form, 'amount'));
  if (amountPaise === null || BigInt(amountPaise) === 0n) {
    return { ok: false, error: 'budget_amount' };
  }
  const reason = text(form, 'reason');
  if (reason.length < MIN_OVERSPEND_REASON || reason.length > MAX_BUDGET_NOTE) {
    return { ok: false, error: 'overspend_reason' };
  }
  const approvalId = text(form, 'approvalId');
  if (approvalId && !APPROVAL_ID.test(approvalId)) return { ok: false, error: 'form' };
  return { ok: true, value: { amountPaise, reason, ...(approvalId ? { approvalId } : {}) } };
}

/** An overspend request's form: the business, the request and the budget page it came from. */
export function parseOverspendStep(
  form: FormData,
): { ok: true; value: { orgId: string; overspendId: string; budgetId: string } } | { ok: false } {
  const orgId = text(form, 'orgId');
  const overspendId = text(form, 'overspendId');
  const budgetId = text(form, 'budgetId');
  if (!ORG_ID.test(orgId) || !OVERSPEND_ID.test(overspendId) || !BUDGET_ID.test(budgetId)) {
    return { ok: false };
  }
  return { ok: true, value: { orgId, overspendId, budgetId } };
}
