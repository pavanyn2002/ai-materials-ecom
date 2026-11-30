// Automations' tables (docs/design/adaptability.md §6.3, D-ADAPT-11): the run log (one run per
// rule and trigger, so a rule acts once per event or slot), Ops' tasks that rules create, the
// outbound calls (webhooks and notifications) with their retries and dead letters, and webhook
// endpoints' sealed secrets. Run logs and finished calls are kept 30 days.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const RUN_STATUSES = ['running', 'done', 'partial', 'failed', 'budget_exceeded'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const TASK_STATUSES = ['open', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const CALL_STATUSES = ['pending', 'delivered', 'dead'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** What one action of a run did; never a value or a person's data, only codes. */
export interface ActionOutcome {
  type: string;
  outcome: 'done' | 'queued' | 'skipped' | 'failed';
  /** An error or skip code (`no_record`, `CUSTOM_FIELD_INVALID`, …). */
  code?: string | undefined;
}

export const automationRuns = pgTable(
  'automation_runs',
  {
    id: text('id').primaryKey(),
    ruleKey: text('rule_key').notNull(),
    ruleItemId: text('rule_item_id').notNull(),
    ruleRevision: integer('rule_revision').notNull(),
    trigger: text('trigger').$type<'event' | 'schedule'>().notNull(),
    /** The event's id, or `schedule:<slot>`: unique per rule, so a rule acts once on each. */
    triggerId: text('trigger_id').notNull(),
    eventType: text('event_type'),
    recordType: text('record_type'),
    recordId: text('record_id'),
    status: text('status').$type<RunStatus>().notNull(),
    actions: jsonb('actions').$type<ActionOutcome[]>().notNull(),
    createdAt: ts('created_at').notNull(),
    finishedAt: ts('finished_at'),
  },
  (t) => [
    uniqueIndex('automation_runs_once_uq').on(t.ruleKey, t.triggerId),
    index('automation_runs_rule_idx').on(t.ruleKey, t.createdAt),
    index('automation_runs_created_idx').on(t.createdAt),
    check(
      'automation_runs_ck',
      sql`${t.status} in ('running', 'done', 'partial', 'failed', 'budget_exceeded') and ${t.trigger} in ('event', 'schedule') and (${t.status} = 'running') = (${t.finishedAt} is null)`,
    ),
  ],
);

/** Ops' queue: a task a rule made (`create_task`), for a person or a permission's holders. */
export const opsTasks = pgTable(
  'ops_tasks',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    recordType: text('record_type'),
    recordId: text('record_id'),
    assigneeUserId: text('assignee_user_id'),
    assigneePermission: text('assignee_permission'),
    city: text('city'),
    dueAt: ts('due_at').notNull(),
    status: text('status').$type<TaskStatus>().notNull(),
    ruleKey: text('rule_key').notNull(),
    runId: text('run_id').notNull(),
    createdAt: ts('created_at').notNull(),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
  },
  (t) => [
    index('ops_tasks_queue_idx').on(t.status, t.dueAt),
    index('ops_tasks_assignee_idx').on(t.assigneeUserId, t.status),
    check(
      'ops_tasks_ck',
      sql`${t.status} in ('open', 'done', 'cancelled') and (${t.assigneeUserId} is null) <> (${t.assigneePermission} is null) and char_length(${t.title}) between 1 and 120 and (${t.status} = 'open') = (${t.closedAt} is null) and (${t.closedBy} is null) = (${t.closedAt} is null)`,
    ),
  ],
);

/** An action's call outside the transaction: a webhook or a notification, retried, then dead. */
export const automationDeliveries = pgTable(
  'automation_deliveries',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => automationRuns.id, { onDelete: 'cascade' }),
    ruleKey: text('rule_key').notNull(),
    actionIndex: integer('action_index').notNull(),
    kind: text('kind').$type<'webhook' | 'notify'>().notNull(),
    /** The endpoint's key, or the message template's. */
    target: text('target').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<CallStatus>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: ts('next_attempt_at').notNull(),
    lastAttemptAt: ts('last_attempt_at'),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    deliveredAt: ts('delivered_at'),
    deadAt: ts('dead_at'),
    replays: integer('replays').notNull().default(0),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('automation_deliveries_action_uq').on(t.runId, t.actionIndex),
    index('automation_deliveries_due_idx').on(t.status, t.nextAttemptAt),
    check(
      'automation_deliveries_ck',
      sql`${t.status} in ('pending', 'delivered', 'dead') and ${t.kind} in ('webhook', 'notify') and ${t.attempts} >= 0 and (${t.status} = 'delivered') = (${t.deliveredAt} is not null) and (${t.status} = 'dead') = (${t.deadAt} is not null)`,
    ),
  ],
);

/** A webhook endpoint's signing secret, sealed under core-api's data key (W2); never in a body. */
export const automationWebhookSecrets = pgTable('automation_webhook_secrets', {
  endpointKey: text('endpoint_key').primaryKey(),
  secretSealed: text('secret_sealed').notNull(),
  previousSecretSealed: text('previous_secret_sealed'),
  previousSecretUntil: ts('previous_secret_until'),
  rotatedBy: text('rotated_by').notNull(),
  rotatedAt: ts('rotated_at').notNull(),
});

export type AutomationRun = typeof automationRuns.$inferSelect;
export type OpsTask = typeof opsTasks.$inferSelect;
export type AutomationDelivery = typeof automationDeliveries.$inferSelect;
