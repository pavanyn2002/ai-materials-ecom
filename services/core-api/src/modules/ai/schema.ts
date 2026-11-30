// The AI gateway's tables (docs/design/ai-gateway.md §2): Ops' settings per purpose, the daily
// quota counters and the call log. None holds a prompt's input or output (G4).
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** What Ops' AI page counts per purpose (its DTO); a `max_tokens` call counts as invalid output. */
export const AI_OUTCOMES = [
  'ok',
  'invalid_output',
  'refused',
  'failed',
  'quota',
  'disabled',
] as const;
/** What the call log records: the counted outcomes, and a draft cut short by its output ceiling. */
export const AI_LOGGED_OUTCOMES = [...AI_OUTCOMES, 'max_tokens'] as const;

export const aiPurposeSettings = pgTable(
  'ai_purpose_settings',
  {
    purpose: text('purpose').primaryKey(),
    enabled: boolean('enabled').notNull(),
    dailyQuota: integer('daily_quota').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    check(
      'ai_purpose_settings_ck',
      sql`${t.dailyQuota} between 0 and 100000 and ${t.version} >= 1`,
    ),
  ],
);

export const aiQuotaUsage = pgTable(
  'ai_quota_usage',
  {
    purpose: text('purpose').notNull(),
    /** An organisation id, `user:<id>`, or `staff`. */
    orgKey: text('org_key').notNull(),
    /** The IST day the calls were made. */
    day: date('day', { mode: 'string' }).notNull(),
    used: integer('used').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.purpose, t.orgKey, t.day] }),
    index('ai_quota_usage_day_idx').on(t.day),
    check('ai_quota_usage_ck', sql`${t.used} >= 1`),
  ],
);

export const aiCalls = pgTable(
  'ai_calls',
  {
    id: text('id').primaryKey(),
    purpose: text('purpose').notNull(),
    promptVersion: text('prompt_version').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    orgKey: text('org_key').notNull(),
    actorRef: text('actor_ref').notNull(),
    /** What the draft was about (a ticket id), for features that check where it is used. */
    subjectRef: text('subject_ref'),
    outcome: text('outcome', { enum: AI_LOGGED_OUTCOMES }).notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    latencyMs: integer('latency_ms').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('ai_calls_purpose_idx').on(t.purpose, t.createdAt),
    index('ai_calls_created_idx').on(t.createdAt),
    check(
      'ai_calls_ck',
      sql`${t.outcome} in ('ok', 'invalid_output', 'refused', 'failed', 'quota', 'disabled', 'max_tokens')
        and ${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.latencyMs} >= 0`,
    ),
  ],
);

export type AiPurposeSetting = typeof aiPurposeSettings.$inferSelect;
