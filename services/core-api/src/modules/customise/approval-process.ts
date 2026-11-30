// Approval processes (docs/design/adaptability.md §6.2, D-ADAPT-10, A4): the transitions a policy
// may put more approvers in front of, each declared in code by the module that owns it with
// `defineApprovalProcess`. The owning module calls the gate where it would make the transition;
// the coded approver (the route's permission) and the coded two-person rules (SVC-8, …) stay the
// floor: a policy adds steps after them and never removes one. Types and the gate's errors; pure.
import type { Permission } from '@platform/authz';
import { AppError } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import type { Column, SQL } from 'drizzle-orm';

/** `<module>.<record>.<transition>`, as the policy's key. */
export const PROCESS_PATTERN = /^[a-z]+(\.[a-z_]+){2,}$/;

/** What a policy's conditions may read of a request (§6.2): its amount, service, place, trades. */
export const APPROVAL_FACTS = ['amount', 'service', 'city', 'trade', 'custom'] as const;
export type ApprovalFact = (typeof APPROVAL_FACTS)[number];

export interface ApprovalProcess {
  /** The policy's key: `projects.quote.review`, `pricing.promotion.activate`, … */
  process: string;
  /** The console's name for it and one line on what waits. */
  label: string;
  help: string;
  /** What waits (the audit's aggregate type and the event's `subjectType`). */
  subjectType: string;
  /** The transition it stands before, in words (`in_review → sent`). */
  transition: string;
  /**
   * Who makes the transition today: the route's permission. Their decision is always the first,
   * whatever the policy says (A4); the policy's stages are approvals after it.
   */
  codedApprover: Permission;
  /** Coded rules that hold whatever the policy says (SVC-8's second person, …), in words. */
  floors: readonly string[];
  /** The facts the owning module gives, so a policy's conditions can name only these. */
  facts: readonly ApprovalFact[];
  /** The record type whose custom fields `custom` conditions read (`projects`, …). */
  customRecordType?: string | undefined;
}

/** Declares a process; listed in app.ts's APPROVAL_PROCESSES. */
export const defineApprovalProcess = (process: ApprovalProcess): ApprovalProcess => process;

/** What a request is, as a policy's conditions read it. */
export interface ApprovalFacts {
  amountPaise?: bigint | null | undefined;
  serviceCode?: string | null | undefined;
  city?: string | null | undefined;
  pincode?: string | null | undefined;
  trades?: readonly string[] | undefined;
  /** The record's custom field values by field name (its `custom` column). */
  custom?: Readonly<Record<string, unknown>> | undefined;
}

/** One request to make a gated transition. */
export interface ApprovalRequest {
  process: ApprovalProcess;
  subjectId: string;
  /**
   * What exactly is asked, as a digest (`approvalStamp`): the record's version and the request's
   * own values. An approval carries out only a request with the same stamp; a record changed
   * since makes it stale.
   */
  stamp: string;
  /** The request's values the transition needs again when the last step approves (no secrets). */
  payload?: Readonly<Record<string, unknown>> | undefined;
  facts: ApprovalFacts;
  /**
   * The staff member making the coded transition (the first decision), or `system` where a
   * coded window stands in for them (a quote's review window).
   */
  requestedBy: string;
  /** Coded floors (SVC-8): people who decide no step, whatever the policy says. */
  excluded?: readonly string[] | undefined;
  requestId?: string | undefined;
}

/**
 * The gate, called in the owning module's transaction where the transition would be made. It
 * returns when the transition goes on: the policy adds no step for this request, or its approval
 * was given (and is used up now, in this transaction). Otherwise it refuses with
 * `APPROVAL_OPENED` (a new approval was opened and committed) or `APPROVAL_PENDING`.
 */
export interface ApprovalGate {
  gate(tx: Tx, request: ApprovalRequest): Promise<void>;
  /**
   * SQL true when the subject in `subject` waits on an open approval of the process, or one was
   * refused for it: a sweep that would make the transition by itself leaves such subjects alone.
   */
  held(process: ApprovalProcess, subject: Column | SQL): SQL;
  /**
   * How many stages the policy in force puts in front of a request with these facts; 0 when the
   * coded approver alone decides (no rule matches, or the band has no stage). Opens nothing: for a
   * module whose flow differs when a policy asks for approvers (a revision request's triage).
   */
  stages(process: ApprovalProcess, facts: ApprovalFacts): number;
}

export const approvalOpened = (details: Record<string, unknown>) =>
  new AppError(
    'APPROVAL_OPENED',
    409,
    'This needs approval first: it was sent to the approvers and goes ahead once they approve.',
    details,
  );

export const approvalPending = (details: Record<string, unknown>) =>
  new AppError(
    'APPROVAL_PENDING',
    409,
    'This waits for its approvers; it goes ahead once they approve.',
    details,
  );
