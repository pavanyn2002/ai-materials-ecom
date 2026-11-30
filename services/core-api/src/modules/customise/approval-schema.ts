// Approvals' tables (docs/design/adaptability.md §6.2, D-ADAPT-10): an approval a policy opened
// in front of a transition, its steps (a snapshot of the policy's stages, so a later revision
// changes no approval already open, A3), and staff's delegations. No record's contents: the
// subject by id, the request's own values for carrying it out, and staff ids.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { Approver, ApprovalConstraint, OnBreach } from './approval-policy';
import type { InstanceStatus, StepDecision, StepStatus } from './approval-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** jsonb as the driver parses it (as `config_items.body`). */
const json = <T>(name: string) =>
  customType<{ data: T; driverData: unknown }>({
    dataType: () => 'jsonb',
    toDriver: (value) => JSON.stringify(value),
  })(name);

export const approvalInstances = pgTable(
  'approval_instances',
  {
    id: text('id').primaryKey(),
    /** The process (`projects.quote.review`, …), the policy's key. */
    process: text('process').notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    /** The request's digest: only a request with the same one is carried out. */
    stamp: text('stamp').notNull(),
    /** The request's values the transition needs again. */
    payload: json<Record<string, unknown>>('payload').notNull(),
    /** The facts the policy read (amount, place) as they were. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }),
    city: text('city'),
    pincode: text('pincode'),
    /** The policy revision in force when it opened (A3); null: the shipped one. */
    policyItemId: text('policy_item_id'),
    policyRevision: integer('policy_revision'),
    ruleIndex: integer('rule_index').notNull(),
    ruleLabel: text('rule_label'),
    stages: integer('stages').notNull(),
    currentStage: integer('current_stage').notNull(),
    status: text('status').$type<InstanceStatus>().notNull(),
    /** The staff member whose coded decision asked for it, or `system`. */
    requestedBy: text('requested_by').notNull(),
    requestedAt: ts('requested_at').notNull(),
    /** Coded floors (SVC-8): who decides no step. */
    excluded: text('excluded')
      .array()
      .notNull()
      .default(sql`'{}'`),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    /** A rejection's reason, or why carrying it out failed. */
    closedReason: text('closed_reason'),
  },
  (t) => [
    // One approval at a time per subject and process, until it is carried out or ends.
    uniqueIndex('approval_instances_live_uq')
      .on(t.process, t.subjectId)
      .where(sql`${t.status} in ('open', 'approved')`),
    index('approval_instances_subject_idx').on(t.subjectId, t.process),
    index('approval_instances_requested_idx').on(t.requestedBy, t.requestedAt),
    // The 30-day replay reads a process's approvals by when they were asked (R3-27).
    index('approval_instances_process_idx').on(t.process, t.requestedAt),
    check(
      'approval_instances_ck',
      sql`${t.status} in ('open', 'approved', 'done', 'rejected', 'withdrawn', 'stale', 'failed')
        and ${t.process} ~ '^[a-z]+(\\.[a-z_]+){2,}$'
        and ${t.subjectType} ~ '^[a-z][a-z0-9_]{1,39}$'
        and ${t.stamp} ~ '^[0-9a-f]{64}$'
        and jsonb_typeof(${t.payload}) = 'object' and octet_length(${t.payload}::text) <= 16384
        and (${t.amountPaise} is null or ${t.amountPaise} >= 0)
        and ((${t.policyItemId} is null) = (${t.policyRevision} is null))
        and ${t.ruleIndex} between 0 and 19
        and ${t.stages} between 1 and 6
        and ${t.currentStage} between 1 and ${t.stages}
        and ((${t.status} in ('open', 'approved')) = (${t.closedAt} is null))
        and ((${t.closedBy} is null) = (${t.closedAt} is null))
        and (${t.closedReason} is null or char_length(${t.closedReason}) between 1 and 500)
        and (${t.ruleLabel} is null or char_length(${t.ruleLabel}) <= 80)`,
    ),
  ],
);

export const approvalSteps = pgTable(
  'approval_steps',
  {
    id: text('id').primaryKey(),
    instanceId: text('instance_id')
      .notNull()
      .references(() => approvalInstances.id),
    stage: integer('stage').notNull(),
    status: text('status').$type<StepStatus>().notNull(),
    label: text('label'),
    /** How many different people approve it, each one of `approvers`. */
    need: integer('need').notNull(),
    approvers: json<Approver[]>('approvers').notNull(),
    constraints: text('constraints').array().$type<ApprovalConstraint[]>().notNull(),
    slaHours: integer('sla_hours').notNull(),
    onBreach: text('on_breach').$type<OnBreach>().notNull(),
    escalateTo: json<Approver>('escalate_to'),
    /** The policy named nobody who may decide; admins do. */
    fallback: boolean('fallback').notNull(),
    /** The approvals given so far, "X for Y" when by delegation. */
    approvals: json<StepDecision[]>('approvals').notNull(),
    openedAt: ts('opened_at'),
    dueAt: ts('due_at'),
    breachedAt: ts('breached_at'),
    escalatedAt: ts('escalated_at'),
    decidedAt: ts('decided_at'),
    /** Who approved it last or rejected it. */
    decidedBy: text('decided_by'),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('approval_steps_stage_uq').on(t.instanceId, t.stage),
    index('approval_steps_open_idx')
      .on(t.dueAt)
      .where(sql`${t.status} = 'open'`),
    check(
      'approval_steps_ck',
      sql`${t.status} in ('waiting', 'open', 'approved', 'rejected', 'cancelled')
        and ${t.stage} between 1 and 6
        and ${t.need} between 1 and 5
        and ${t.slaHours} between 1 and 720
        and ${t.onBreach} in ('notify', 'escalate_to')
        and ((${t.onBreach} = 'escalate_to') = (${t.escalateTo} is not null))
        and jsonb_typeof(${t.approvers}) = 'array' and jsonb_typeof(${t.approvals}) = 'array'
        and ((${t.openedAt} is null) = (${t.dueAt} is null))
        and (${t.status} <> 'waiting' or ${t.openedAt} is null)
        and (${t.status} not in ('open', 'approved', 'rejected') or ${t.openedAt} is not null)
        and (${t.breachedAt} is null or ${t.openedAt} is not null)
        and (${t.escalatedAt} is null or ${t.breachedAt} is not null)
        and ((${t.status} in ('approved', 'rejected')) = (${t.decidedAt} is not null))
        and ((${t.decidedBy} is null) = (${t.decidedAt} is null))
        and (${t.note} is null or char_length(${t.note}) <= 500)
        and (${t.label} is null or char_length(${t.label}) <= 80)`,
    ),
  ],
);

export const approvalDelegations = pgTable(
  'approval_delegations',
  {
    id: text('id').primaryKey(),
    delegatorId: text('delegator_id').notNull(),
    delegateId: text('delegate_id').notNull(),
    /** One process, or null for all. */
    process: text('process'),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    /** What the delegator could decide when delegating: their permissions and city slugs. */
    permissions: text('permissions').array().notNull(),
    cities: text('cities').array(),
    note: text('note'),
    createdAt: ts('created_at').notNull(),
    revokedBy: text('revoked_by'),
    revokedAt: ts('revoked_at'),
  },
  (t) => [
    index('approval_delegations_delegate_idx').on(t.delegateId, t.endsAt),
    index('approval_delegations_delegator_idx').on(t.delegatorId, t.endsAt),
    check(
      'approval_delegations_ck',
      sql`${t.delegatorId} <> ${t.delegateId}
        and ${t.delegatorId} ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'
        and ${t.delegateId} ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'
        and (${t.process} is null or ${t.process} ~ '^[a-z]+(\\.[a-z_]+){2,}$')
        and ${t.endsAt} > ${t.startsAt}
        and ${t.endsAt} <= ${t.startsAt} + interval '90 days'
        and (${t.note} is null or char_length(${t.note}) <= 500)
        and ((${t.revokedBy} is null) = (${t.revokedAt} is null))`,
    ),
  ],
);

export type ApprovalInstance = typeof approvalInstances.$inferSelect;
export type ApprovalStep = typeof approvalSteps.$inferSelect;
export type ApprovalDelegation = typeof approvalDelegations.$inferSelect;
