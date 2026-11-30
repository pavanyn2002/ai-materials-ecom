// Approval policies' rules (docs/design/adaptability.md §6.2, D-ADAPT-10): which rule a request
// matches, the steps it opens, and who may decide a step (constraints, the coded floors that no
// policy removes, delegations recorded as "X for Y"). Pure, so tested without a database.
import { createHash } from 'node:crypto';
import { AppError, stateMachine } from '@platform/kernel';
import type { ApprovalFacts } from './approval-process';
import type {
  ApprovalConstraint,
  ApprovalPolicyBody,
  ApprovalRule,
  Approver,
  OnBreach,
} from './approval-policy';
import { canonicalJson } from './kinds';

export const INSTANCE_STATUSES = [
  'open',
  'approved',
  'done',
  'rejected',
  'withdrawn',
  'stale',
  'failed',
] as const;
export type InstanceStatus = (typeof INSTANCE_STATUSES)[number];

/**
 * `open` → `approved` (its last step approved) → `done` (the transition made, in its own
 * transaction) or `failed` (the module refused it: the record moved on). `rejected` and
 * `withdrawn` leave the record where it was; `stale`: the record or the request changed since.
 */
export const APPROVAL = stateMachine<InstanceStatus>('approval', {
  open: ['approved', 'rejected', 'withdrawn', 'stale'],
  approved: ['done', 'failed', 'stale'],
  done: [],
  rejected: [],
  withdrawn: [],
  stale: [],
  failed: [],
});

export const STEP_STATUSES = ['waiting', 'open', 'approved', 'rejected', 'cancelled'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

/** A step waits for the one before it, opens, then is approved, rejected or cancelled. */
export const STEP = stateMachine<StepStatus>('approval step', {
  waiting: ['open', 'cancelled'],
  open: ['approved', 'rejected', 'cancelled'],
  approved: [],
  rejected: [],
  cancelled: [],
});

/** Who decides when a policy names nobody who may (§6.2): admins, and the step is flagged. */
export const ADMIN_FALLBACK: Approver = {
  permission: 'approvals:policies:manage',
  inRecordCity: false,
};

/**
 * The request's digest: an approval carries out only the request it was given for. Parts as JSON
 * sends them (an instant as its ISO text, an amount in paise as digits), so the request made again
 * from the stored payload stamps the same.
 */
export const approvalStamp = (...parts: readonly unknown[]): string => {
  const plain: unknown = JSON.parse(
    JSON.stringify(parts, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    ),
  );
  return createHash('sha256').update(canonicalJson(plain)).digest('hex');
};

/** A city as records hold it, compared with staff's city slugs (cities.md C7). */
export const citySlug = (city: string): string =>
  city
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const sameCity = (a: string, b: string) => citySlug(a) === citySlug(b);

/**
 * Whether staff scoped to these cities may read an approval in `city` (cities.md C7): unscoped
 * staff read every city's; an approval with no city (a promotion) is no city's, so anyone's.
 */
export function approvalInCities(
  cities: readonly string[] | null | undefined,
  city: string | null,
): boolean {
  if (cities === null || cities === undefined || city === null) return true;
  return cities.includes(citySlug(city));
}

function holds(when: ApprovalRule['when'], facts: ApprovalFacts): boolean {
  const amount = facts.amountPaise ?? null;
  if (when.amountAtLeastPaise !== undefined) {
    if (amount === null || amount < BigInt(when.amountAtLeastPaise)) return false;
  }
  if (when.amountBelowPaise !== undefined) {
    if (amount === null || amount >= BigInt(when.amountBelowPaise)) return false;
  }
  if (when.serviceCodes && !when.serviceCodes.includes(facts.serviceCode ?? '')) return false;
  if (when.cities && !when.cities.some((c) => facts.city && sameCity(c, facts.city))) return false;
  if (when.trades && !when.trades.some((t) => facts.trades?.includes(t))) return false;
  if (when.custom) {
    return when.custom.every(({ field, equals }) => {
      const value = facts.custom?.[field];
      return Array.isArray(value) ? value.includes(equals) : value === equals;
    });
  }
  return true;
}

/** The first rule whose conditions hold; null when none does (the coded approver alone). */
export function matchRule(
  body: ApprovalPolicyBody,
  facts: ApprovalFacts,
): { index: number; rule: ApprovalRule } | null {
  const index = body.rules.findIndex((rule) => holds(rule.when, facts));
  return index < 0 ? null : { index, rule: body.rules[index]! };
}

/** A step as kept on the approval: a snapshot of its stage, so later revisions change nothing. */
export interface StepPlan {
  stage: number;
  label: string | null;
  need: number;
  of: Approver[];
  constraints: ApprovalConstraint[];
  slaHours: number;
  onBreach: OnBreach;
  escalateTo: Approver | null;
  /** The policy named nobody who may decide; admins do. */
  fallback: boolean;
}

/**
 * The steps a matched rule opens. A stage naming staff only, too few of whom may decide once the
 * floors and the requester are left out, falls to admins and is flagged (§6.2).
 */
export function planSteps(
  rule: ApprovalRule,
  ask: { requestedBy: string; excluded: readonly string[] },
): StepPlan[] {
  return rule.stages.map((stage, i) => {
    const group =
      'anyOf' in stage.approvers ? stage.approvers : { anyOf: 1, of: [stage.approvers] };
    // The floors and the requester never decide a step (see `barred`).
    const out = new Set([...ask.excluded, ask.requestedBy]);
    const staffOnly = group.of.every((a) => 'staff' in a);
    const people = new Set(group.of.flatMap((a) => ('staff' in a ? a.staff : [])));
    const left = [...people].filter((id) => !out.has(id)).length;
    const fallback = staffOnly && left < group.anyOf;
    return {
      stage: i + 1,
      label: stage.label ?? null,
      need: fallback ? 1 : group.anyOf,
      of: fallback ? [ADMIN_FALLBACK] : group.of,
      constraints: stage.constraints,
      slaHours: stage.slaHours,
      onBreach: stage.onBreach,
      escalateTo: stage.escalateTo ?? null,
      fallback,
    };
  });
}

/** A staff member as a route or a delegation knows them. */
export interface ApprovalPerson {
  id: string;
  permissions: readonly string[];
  /** City slugs for staff scoped to cities; undefined or null: every city. */
  cities?: readonly string[] | null | undefined;
}

/** One approval of a step, as kept: by whom, for whom (a delegation), when, with what note. */
export interface StepDecision {
  by: string;
  for: string | null;
  at: string;
  note: string | null;
}

/** What deciding a step reads of it and its approval. */
export interface StepToDecide {
  need: number;
  of: readonly Approver[];
  constraints: readonly ApprovalConstraint[];
  escalateTo: Approver | null;
  escalated: boolean;
  approvals: readonly StepDecision[];
}
export interface ApprovalToDecide {
  requestedBy: string;
  /** Coded floors (SVC-8). */
  excluded: readonly string[];
  /** Everyone who approved an earlier step, by themselves or for someone. */
  earlier: readonly string[];
  city: string | null;
}

/** A delegation in force to the decider: whose decisions, with what they could decide. */
export interface ActiveDelegation {
  delegatorId: string;
  permissions: readonly string[];
  cities: readonly string[] | null;
}

export const REFUSALS = {
  APPROVAL_FLOOR: 'A coded rule keeps you out of this approval (you created or submitted it).',
  APPROVAL_OWN_REQUEST: 'Someone other than the one who asked approves this.',
  APPROVAL_PREVIOUS_APPROVER: 'You decided an earlier step; someone else decides this one.',
  APPROVAL_ALREADY_APPROVED: 'You approved this step already; it needs someone else too.',
  APPROVAL_NOT_YOURS: 'This step is not yours to decide.',
} as const;
export type Refusal = keyof typeof REFUSALS;

export const refusalError = (refusal: Refusal) =>
  new AppError(refusal, refusal === 'APPROVAL_NOT_YOURS' ? 404 : 403, REFUSALS[refusal]);

/** Whether a person is one of an approver's. */
export function approverMatches(
  person: ApprovalPerson,
  approver: Approver,
  city: string | null,
): boolean {
  if ('staff' in approver) return approver.staff.includes(person.id);
  if (!person.permissions.includes(approver.permission)) return false;
  if (!approver.inRecordCity || !person.cities || city === null) return true;
  return person.cities.includes(citySlug(city));
}

/**
 * The floors and constraints, for the one deciding and the one they decide for. The requester is a
 * floor too, whatever the constraints say: their decision was the first (the coded approver's), so
 * a step they decided, by themselves or by delegation, would add no second person (CD-7).
 */
function barred(ids: readonly string[], step: StepToDecide, approval: ApprovalToDecide) {
  if (ids.some((id) => approval.excluded.includes(id))) return 'APPROVAL_FLOOR';
  if (ids.includes(approval.requestedBy)) return 'APPROVAL_OWN_REQUEST';
  if (step.constraints.includes('not_previous_approver')) {
    if (ids.some((id) => approval.earlier.includes(id))) return 'APPROVAL_PREVIOUS_APPROVER';
  }
  if (step.approvals.some((d) => ids.includes(d.by) || (d.for !== null && ids.includes(d.for)))) {
    return 'APPROVAL_ALREADY_APPROVED';
  }
  return null;
}

/**
 * Who the decider decides as: themselves, or for a delegator whose decision it would have been
 * (recorded as "X for Y"). The floors and constraints hold for both; a delegation never gets the
 * decider round their own exclusion.
 */
export function decideAs(
  decider: ApprovalPerson,
  step: StepToDecide,
  approval: ApprovalToDecide,
  delegations: readonly ActiveDelegation[],
): { by: string; for: string | null } | { refused: Refusal } {
  const own = barred([decider.id], step, approval);
  if (own) return { refused: own };
  const approvers = step.escalated && step.escalateTo ? [...step.of, step.escalateTo] : step.of;
  const may = (person: ApprovalPerson) =>
    approvers.some((a) => approverMatches(person, a, approval.city));
  if (may(decider)) return { by: decider.id, for: null };
  let refused: Refusal = 'APPROVAL_NOT_YOURS';
  for (const d of delegations) {
    if (d.delegatorId === decider.id) continue;
    const person = { id: d.delegatorId, permissions: d.permissions, cities: d.cities };
    if (!may(person)) continue;
    const bar = barred([decider.id, d.delegatorId], step, approval);
    if (!bar) return { by: decider.id, for: d.delegatorId };
    refused = bar;
  }
  return { refused };
}

/** When a step opened `at` passes its SLA. */
export const dueAfter = (at: Date, slaHours: number): Date =>
  new Date(at.getTime() + slaHours * 3_600_000);
