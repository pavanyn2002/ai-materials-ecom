// Approvals in Ops (docs/design/adaptability.md §6.2, §6.2.2; R3-27): the steps waiting for the
// viewer, soonest due first, those past their SLA marked and those they decide for someone shown
// as "for Y"; an approval's request and steps in words, decisions as "X for Y"; and the decision
// and delegation forms read and checked before core-api checks them again. Pure: unit-tested.
import { istToIso } from './dispatch';
import { rupees } from './money';

/** As core-api's routes-approvals.ts answers them. */
export type ApproverOut = { permission: string; inRecordCity: boolean } | { staff: string[] };

export interface DecisionOut {
  by: string;
  /** Decided by delegation: "by for for". */
  for: string | null;
  at: string;
  note: string | null;
}

export type StepStatus = 'waiting' | 'open' | 'approved' | 'rejected' | 'cancelled';
export type ApprovalStatus =
  'open' | 'approved' | 'done' | 'rejected' | 'withdrawn' | 'stale' | 'failed';

export interface ApprovalStepOut {
  id: string;
  stage: number;
  label: string | null;
  status: StepStatus;
  need: number;
  approvers: ApproverOut[];
  constraints: string[];
  fallback: boolean;
  slaHours: number;
  onBreach: 'notify' | 'escalate_to';
  escalateTo: ApproverOut | null;
  openedAt: string | null;
  dueAt: string | null;
  breachedAt: string | null;
  escalatedAt: string | null;
  decidedAt: string | null;
  approvals: DecisionOut[];
}

export interface ApprovalOut {
  id: string;
  process: string;
  subjectType: string;
  subjectId: string;
  status: ApprovalStatus;
  payload: Record<string, unknown>;
  amountPaise: string | null;
  city: string | null;
  policyItemId: string | null;
  policyRevision: number | null;
  ruleLabel: string | null;
  stages: number;
  currentStage: number;
  requestedBy: string;
  requestedAt: string;
  closedAt: string | null;
  closedReason: string | null;
  steps: ApprovalStepOut[];
  /**
   * In the viewer's queue only: whom core-api would record the viewer's decision of the open step
   * for (a delegator), as `decideAs` chooses; null: the viewer decides it themselves.
   */
  decidesFor?: string | null;
}

export interface DelegationOut {
  id: string;
  delegatorId: string;
  delegateId: string;
  process: string | null;
  startsAt: string;
  endsAt: string;
  note: string | null;
  revokedAt: string | null;
}

export interface ProcessOut {
  process: string;
  label: string;
  help: string;
  subjectType: string;
  transition: string;
  codedApprover: string;
  floors: string[];
  facts: string[];
  policyItemId: string | null;
  policyRevision: number | null;
}

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const APPROVAL_ID = new RegExp(`^apr_${ULID}$`);
export const STEP_ID = new RegExp(`^aps_${ULID}$`);
export const DELEGATION_ID = new RegExp(`^apd_${ULID}$`);
export const USER_ID = new RegExp(`^usr_${ULID}$`);
/** `<module>.<record>.<transition>`, as core-api's PROCESS_PATTERN. */
export const PROCESS_NAME = /^[a-z]+(\.[a-z_]+){2,}$/;
/** core-api's bound: a delegation ends within 7 days of being made (§6.2.1). */
export const DELEGATION_DAYS = 7;
const DAY_MS = 86_400_000;
const MAX_NOTE = 500;

type Tone = 'warning' | 'success' | 'danger' | 'neutral' | 'info';

export const APPROVAL_STATUS: Record<ApprovalStatus, { label: string; tone: Tone }> = {
  open: { label: 'Waiting for approval', tone: 'warning' },
  approved: { label: 'Approved, being carried out', tone: 'info' },
  done: { label: 'Approved and carried out', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
  stale: { label: 'Out of date: the record changed', tone: 'neutral' },
  failed: { label: 'Approved, but could not be carried out', tone: 'danger' },
};

export const STEP_STATUS: Record<StepStatus, string> = {
  waiting: 'Waits for the stage before',
  open: 'Open',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

/** The step open now, if any. */
export const openStep = (a: Pick<ApprovalOut, 'steps'>): ApprovalStepOut | null =>
  a.steps.find((s) => s.status === 'open') ?? null;

/** Past its SLA: the sweep marked it, or its due time has passed and the sweep has not run yet. */
export const isBreached = (step: Pick<ApprovalStepOut, 'breachedAt' | 'dueAt'>, now: Date) =>
  step.breachedAt !== null || (step.dueAt !== null && Date.parse(step.dueAt) <= now.getTime());

/** Whether a delegation decides now: started, not ended nor ended early. */
export const delegationRunning = (d: DelegationOut, now: Date) =>
  d.revokedAt === null &&
  Date.parse(d.startsAt) <= now.getTime() &&
  Date.parse(d.endsAt) > now.getTime();

export function delegationState(d: DelegationOut, now: Date): string {
  if (d.revokedAt !== null) return 'Ended early';
  if (Date.parse(d.endsAt) <= now.getTime()) return 'Ended';
  return Date.parse(d.startsAt) > now.getTime() ? 'Starts later' : 'Running';
}

interface Viewer {
  userId: string;
  permissions: readonly string[];
}

/** Whether an approver names the viewer (the city scope is core-api's to check). */
const names = (a: ApproverOut, viewer: Viewer) =>
  'staff' in a ? a.staff.includes(viewer.userId) : viewer.permissions.includes(a.permission);

/** Who may decide a step now: its approvers, and once escalated its escalation too. */
export const stepApprovers = (step: ApprovalStepOut): ApproverOut[] =>
  step.escalatedAt !== null && step.escalateTo
    ? [...step.approvers, step.escalateTo]
    : step.approvers;

/**
 * Whom the viewer would decide a step for: nobody when it is theirs to decide; otherwise the
 * delegators of their running delegations for the process (those the step names first). core-api
 * decides which, and records it.
 */
export function decidesFor(
  step: ApprovalStepOut,
  process: string,
  viewer: Viewer,
  received: readonly DelegationOut[],
  now: Date,
): string[] {
  const approvers = stepApprovers(step);
  if (approvers.some((a) => names(a, viewer))) return [];
  const running = received.filter(
    (d) =>
      d.delegateId === viewer.userId &&
      delegationRunning(d, now) &&
      (d.process === null || d.process === process),
  );
  const named = new Set(approvers.flatMap((a) => ('staff' in a ? a.staff : [])));
  const first = running.filter((d) => named.has(d.delegatorId));
  return [...new Set((first.length > 0 ? first : running).map((d) => d.delegatorId))];
}

/**
 * Whom the viewer decides an approval's open step for: core-api's answer on the queue when it
 * gives one (it knows the viewer's cities and each delegator's permissions), else `decidesFor`.
 */
export function queuedFor(
  approval: Pick<ApprovalOut, 'process' | 'decidesFor'>,
  step: ApprovalStepOut,
  viewer: Viewer,
  received: readonly DelegationOut[],
  now: Date,
): string[] {
  if (approval.decidesFor !== undefined) {
    return approval.decidesFor === null ? [] : [approval.decidesFor];
  }
  return decidesFor(step, approval.process, viewer, received, now);
}

export interface InboxRow {
  approval: ApprovalOut;
  step: ApprovalStepOut;
  breached: boolean;
  escalated: boolean;
  /** Decided as a delegate for these (empty: the viewer's own). */
  forWhom: string[];
}

/** The viewer's open steps, soonest due first (those with no due time last). */
export function inboxRows(
  approvals: readonly ApprovalOut[],
  viewer: Viewer,
  received: readonly DelegationOut[],
  now: Date,
): InboxRow[] {
  return approvals
    .flatMap((approval) => {
      const step = openStep(approval);
      if (!step) return [];
      return [
        {
          approval,
          step,
          breached: isBreached(step, now),
          escalated: step.escalatedAt !== null,
          forWhom: queuedFor(approval, step, viewer, received, now),
        },
      ];
    })
    .sort((a, b) => dueOf(a.step) - dueOf(b.step));
}

const dueOf = (step: ApprovalStepOut) =>
  step.dueAt === null ? Number.POSITIVE_INFINITY : Date.parse(step.dueAt);

/** A person in words: "You", the system, their name when the viewer may read it, else the id. */
export function personText(
  id: string,
  me: string,
  people: ReadonlyMap<string, string> = new Map(),
): string {
  if (id === me) return 'You';
  if (id === 'system') return 'The system';
  return people.get(id) ?? id;
}

/** One decision as recorded: "X" or, by delegation, "X for Y". */
export const decisionText = (
  d: Pick<DecisionOut, 'by' | 'for'>,
  me: string,
  people?: ReadonlyMap<string, string>,
) =>
  d.for === null
    ? personText(d.by, me, people)
    : `${personText(d.by, me, people)} for ${personText(d.for, me, people)}`;

/** An approver in words. */
export function approverText(
  a: ApproverOut,
  me: string,
  people?: ReadonlyMap<string, string>,
): string {
  if ('staff' in a) return a.staff.map((id) => personText(id, me, people)).join(', ');
  return `Holders of ${a.permission}${a.inRecordCity ? ' (in the record’s city)' : ''}`;
}

/** A step's progress: "Stage 1 of 2, Finance check: 0 of 1 approvals". */
export function stepText(step: ApprovalStepOut, stages: number): string {
  const name = `Stage ${step.stage} of ${stages}${step.label ? `, ${step.label}` : ''}`;
  const noun = step.need === 1 ? 'approval' : 'approvals';
  return `${name}: ${step.approvals.length} of ${step.need} ${noun}`;
}

/** Where an approval stands, in a line. */
export function progressText(a: ApprovalOut): string {
  if (a.status !== 'open') return APPROVAL_STATUS[a.status].label;
  const step = openStep(a);
  return step ? stepText(step, a.stages) : `Stage ${a.currentStage} of ${a.stages}`;
}

const MAX_LINES = 12;
const MAX_VALUE = 120;
const AMOUNT_KEY = /Paise$/;

const words = (key: string) =>
  key
    .replace(/Paise$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

function valueText(key: string, value: unknown): string {
  if (AMOUNT_KEY.test(key) && (typeof value === 'string' || typeof value === 'number')) {
    const digits = String(value);
    if (/^\d{1,15}$/.test(digits)) return rupees(digits);
  }
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.map((v) => valueText('', v)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * What was asked, as the transition needs it again, in at most twelve lines of label and value
 * (one level of nesting flattened; amounts in paise shown in rupees; long values cut).
 */
export function payloadLines(payload: Record<string, unknown>): { label: string; value: string }[] {
  const flat = Object.entries(payload).flatMap(([key, value]) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.entries(value as Record<string, unknown>).map(
          ([inner, v]) => [`${key}.${inner}`, inner, v] as const,
        )
      : [[key, key, value] as const],
  );
  return flat.slice(0, MAX_LINES).map(([path, key, value]) => {
    const text = valueText(key, value);
    const label = path.includes('.')
      ? `${words(path.split('.')[0]!)}: ${words(key).toLowerCase()}`
      : words(key);
    return { label, value: text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE - 1)}…` : text };
  });
}

const SAFE_ID = /^[a-z]{2,5}_[0-9A-HJKMNP-TV-Z]{26}$/;

/** The record waiting, in Ops, where the console has a page for it. */
export function subjectHref(a: Pick<ApprovalOut, 'subjectType' | 'subjectId' | 'payload'>) {
  const id = SAFE_ID.test(a.subjectId) ? a.subjectId : null;
  const project = a.payload.projectId;
  switch (a.subjectType) {
    case 'pricing_promotion':
      return id && `/admin/promotions/${id}`;
    case 'network_party':
      return id && `/queues/network/${id}`;
    case 'project':
      return id && `/projects/${id}`;
    case 'project_quote':
    case 'project_milestone':
      return typeof project === 'string' && SAFE_ID.test(project) ? `/projects/${project}` : null;
    default:
      return null;
  }
}

const textOf = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

export type DecisionRead =
  | { ok: true; stepId: string; body: { decision: 'approve' | 'reject'; note?: string } }
  | { ok: false; error: 'form' | 'approval_note' | 'approval_note_long' };

/** A decision from its form: the step, approve or reject, and the note a rejection needs. */
export function decisionFrom(form: FormData): DecisionRead {
  const stepId = textOf(form, 'stepId');
  const decision = textOf(form, 'decision');
  if (!STEP_ID.test(stepId) || (decision !== 'approve' && decision !== 'reject')) {
    return { ok: false, error: 'form' };
  }
  const note = textOf(form, 'note');
  if (note.length > MAX_NOTE) return { ok: false, error: 'approval_note_long' };
  if (decision === 'reject' && note === '') return { ok: false, error: 'approval_note' };
  return { ok: true, stepId, body: { decision, ...(note ? { note } : {}) } };
}

export type DelegationRead =
  | {
      ok: true;
      body: {
        delegateId: string;
        process: string | null;
        startsAt?: string;
        endsAt: string;
        note?: string;
      };
    }
  | {
      ok: false;
      error:
        | 'delegation_delegate'
        | 'delegation_self'
        | 'delegation_process'
        | 'delegation_dates'
        | 'delegation_too_long'
        | 'approval_note_long';
    };

/**
 * A delegation from its form: to whom (a staff user id, not oneself), one process or every one,
 * from now or a later moment, to an end within core-api's bound (7 days of now), times in India.
 */
export function delegationFrom(form: FormData, me: string, now: Date): DelegationRead {
  const delegateId = textOf(form, 'delegateId');
  if (!USER_ID.test(delegateId)) return { ok: false, error: 'delegation_delegate' };
  if (delegateId === me) return { ok: false, error: 'delegation_self' };
  const process = textOf(form, 'process');
  if (process !== '' && !PROCESS_NAME.test(process)) {
    return { ok: false, error: 'delegation_process' };
  }
  const startsText = textOf(form, 'startsAt');
  const startsAt = startsText === '' ? null : istToIso(startsText);
  const endsAt = istToIso(textOf(form, 'endsAt'));
  if (endsAt === null || (startsText !== '' && startsAt === null)) {
    return { ok: false, error: 'delegation_dates' };
  }
  const start = startsAt === null ? now.getTime() : Date.parse(startsAt);
  // A start typed for this minute is taken as now; core-api allows a minute's slack.
  if (start < now.getTime() - 60_000 || Date.parse(endsAt) <= Math.max(start, now.getTime())) {
    return { ok: false, error: 'delegation_dates' };
  }
  if (Date.parse(endsAt) > now.getTime() + DELEGATION_DAYS * DAY_MS) {
    return { ok: false, error: 'delegation_too_long' };
  }
  const note = textOf(form, 'note');
  if (note.length > MAX_NOTE) return { ok: false, error: 'approval_note_long' };
  return {
    ok: true,
    body: {
      delegateId,
      process: process === '' ? null : process,
      ...(startsAt !== null && start > now.getTime() ? { startsAt } : {}),
      endsAt,
      ...(note ? { note } : {}),
    },
  };
}

/** Where an approvals form returns: one of the approvals pages, never elsewhere. */
export function approvalsPath(value: unknown): string {
  return typeof value === 'string' &&
    (value === '/settings/approvals' ||
      value === '/settings/approvals/delegations' ||
      new RegExp(`^/settings/approvals/apr_${ULID}$`).test(value))
    ? value
    : '/settings/approvals';
}
