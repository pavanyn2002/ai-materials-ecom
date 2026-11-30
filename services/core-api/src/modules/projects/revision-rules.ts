// Customer-requested revisions (docs/design/projects.md §14; TP-08):
// a request's phases, reasons and states, who sees it, and whether the approval policy holds it
// for Ops' triage. Pure: unit-tested in projects-revision-rules.test.ts.
import { stateMachine } from '@platform/kernel';
import { matchRule, type ApprovalFacts, type ApprovalPolicyBody } from '../customise';

/** Before the contract it asks a vendor for a revised quote; after it, the vendor for a change. */
export const REVISION_PHASES = ['pre_contract', 'post_contract'] as const;
export type RevisionPhase = (typeof REVISION_PHASES)[number];

/** What the customer wants revised, as a code the vendor and Ops can count. */
export const REVISION_REASONS = [
  'price',
  'scope',
  'materials',
  'timeline',
  'terms',
  'other',
] as const;
export type RevisionReason = (typeof REVISION_REASONS)[number];

/**
 * `open`: waiting for Ops' triage (only when the policy holds it); `forwarded`: with the vendor;
 * `declined_by_ops`: Ops did not pass it on, with a note to the customer; `answered`: the vendor's
 * next released version, or a change it proposed, answers it; `withdrawn` by the customer;
 * `lapsed`: the vendor left the shortlist, a contract was made, or the project closed.
 */
export const REVISION_STATUSES = [
  'open',
  'forwarded',
  'declined_by_ops',
  'answered',
  'withdrawn',
  'lapsed',
] as const;
export type RevisionStatus = (typeof REVISION_STATUSES)[number];

/** Statuses still waiting on someone: at most one per project and vendor. */
export const LIVE_REVISION_STATUSES = ['open', 'forwarded'] as const satisfies RevisionStatus[];

/** Why a request lapsed. */
export const LAPSE_CAUSES = ['vendor_left', 'contracted', 'closed'] as const;
export type LapseCause = (typeof LAPSE_CAUSES)[number];

export const REVISION = stateMachine<RevisionStatus>('revision_request', {
  open: ['forwarded', 'declined_by_ops', 'answered', 'withdrawn', 'lapsed'],
  forwarded: ['answered', 'withdrawn', 'lapsed'],
  declined_by_ops: [],
  answered: [],
  withdrawn: [],
  lapsed: [],
});

/** The customer's words: at least a few characters, at most a page. */
export const MESSAGE_MIN = 3;
export const MESSAGE_MAX = 2000;
/** Ops' note when declining, and the customer's on a rejected change. */
export const NOTE_MIN = 3;
export const NOTE_MAX = 2000;

export const isLive = (status: RevisionStatus): boolean =>
  (LIVE_REVISION_STATUSES as readonly RevisionStatus[]).includes(status);

/**
 * Whether the vendor sees a request: only once it reached them (`forwardedAt`), straight away
 * without triage or when Ops forwarded it. One Ops declined, or that lapsed or was withdrawn while
 * still with Ops, the vendor never sees.
 */
export const vendorSees = (request: { forwardedAt: Date | null }): boolean =>
  request.forwardedAt !== null;

/**
 * Triage is on for a request when the approval policy in force for `projects.revision.forward`
 * puts at least one stage in front of it (Q1.1). The seed (`{rules: []}`) puts none: the request
 * goes straight to the vendor, as it would without the feature.
 */
export function needsTriage(policy: ApprovalPolicyBody, facts: ApprovalFacts): boolean {
  const matched = matchRule(policy, facts);
  return matched !== null && matched.rule.stages.length > 0;
}

/** The terminal status a closing event names, for `projects.revision.decided.v1`. */
export type RevisionOutcome = Exclude<RevisionStatus, 'open'>;
