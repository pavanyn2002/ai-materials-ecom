// Job costing's tables (docs/design/job-costing.md §3, FG-21): only what no other module knows:
// a project's budget by head (versioned), costs entered by hand (plant hired off the platform and
// overheads) and the contractor's own estimate to complete a head. Every other figure is read from
// its owner on each request (J1). The project is named by its id; its row is Projects'.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { BudgetSource, BudgetStatus, CostStatus, Head, ManualHead } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

const HEAD_LIST = sql.raw(`'materials', 'labour', 'plant', 'subcontracts', 'overheads'`);

/** J5: one version of a project's budget; one draft and one active at a time. */
export const costingBudgets = pgTable(
  'costing_budgets',
  {
    id: text('id').primaryKey(),
    /** The vendor organisation whose job it is. */
    orgId: text('org_id').notNull(),
    projectId: text('project_id').notNull(),
    revision: integer('revision').notNull(),
    status: text('status').$type<BudgetStatus>().notNull(),
    source: text('source').$type<BudgetSource>().notNull(),
    /** The revenue the budget expects (before GST): revenue at completion while active. */
    revenuePaise: paise('revenue_paise').notNull(),
    /** The contractor's own words; never audited. */
    note: text('note'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    activatedBy: text('activated_by'),
    activatedAt: ts('activated_at'),
    supersededAt: ts('superseded_at'),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('costing_budgets_revision_uq').on(t.projectId, t.revision),
    uniqueIndex('costing_budgets_draft_uq')
      .on(t.projectId)
      .where(sql`${t.status} = 'draft'`),
    uniqueIndex('costing_budgets_active_uq')
      .on(t.projectId)
      .where(sql`${t.status} = 'active'`),
    index('costing_budgets_org_idx').on(t.orgId, t.status),
    check(
      'costing_budgets_ck',
      sql`${t.status} in ('draft', 'active', 'superseded') and ${t.source} in ('schedule', 'quote', 'manual') and ${t.revision} >= 1 and ${t.revenuePaise} >= 0 and (${t.note} is null or char_length(${t.note}) <= 500) and (${t.status} = 'draft') = (${t.activatedAt} is null) and (${t.activatedAt} is null) = (${t.activatedBy} is null) and (${t.status} = 'superseded') = (${t.supersededAt} is not null) and ${t.version} >= 1`,
    ),
  ],
);

/** A budget version's line: a head's amount, for a schedule or quote item or the head alone. */
export const costingBudgetLines = pgTable(
  'costing_budget_lines',
  {
    id: text('id').primaryKey(),
    budgetId: text('budget_id')
      .notNull()
      .references(() => costingBudgets.id),
    position: integer('position').notNull(),
    head: text('head').$type<Head>().notNull(),
    itemCode: text('item_code'),
    description: text('description').notNull(),
    amountPaise: paise('amount_paise').notNull(),
  },
  (t) => [
    uniqueIndex('costing_budget_lines_position_uq').on(t.budgetId, t.position),
    check(
      'costing_budget_lines_ck',
      sql`${t.head} in (${HEAD_LIST}) and ${t.position} >= 1 and ${t.amountPaise} >= 0 and char_length(${t.description}) between 1 and 300 and (${t.itemCode} is null or char_length(${t.itemCode}) between 1 and 20)`,
    ),
  ],
);

/** D8: a cost entered by hand: plant hired off the platform, or an overhead. */
export const costingManualCosts = pgTable(
  'costing_manual_costs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    projectId: text('project_id').notNull(),
    head: text('head').$type<ManualHead>().notNull(),
    incurredOn: date('incurred_on').notNull(),
    /** The contractor's own words; never audited. */
    description: text('description').notNull(),
    amountPaise: paise('amount_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    /** Paid when recorded; otherwise forecast on `due_on`. */
    paid: boolean('paid').notNull(),
    dueOn: date('due_on'),
    status: text('status').$type<CostStatus>().notNull(),
    voidReason: text('void_reason'),
    voidedBy: text('voided_by'),
    voidedAt: ts('voided_at'),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('costing_manual_costs_key_uq').on(t.orgId, t.requestKey),
    index('costing_manual_costs_project_idx').on(t.projectId, t.status),
    check(
      'costing_manual_costs_ck',
      sql`${t.head} in ('plant', 'overheads') and ${t.status} in ('recorded', 'voided') and ${t.amountPaise} > 0 and ${t.gstPaise} >= 0 and char_length(${t.description}) between 3 and 300 and (${t.paid} or ${t.dueOn} is not null) and (not ${t.paid} or ${t.dueOn} is null) and (${t.status} = 'voided') = (${t.voidedAt} is not null) and (${t.voidedAt} is null) = (${t.voidedBy} is null) and (${t.voidedAt} is null) = (${t.voidReason} is null) and (${t.voidReason} is null or char_length(${t.voidReason}) between 3 and 300)`,
    ),
  ],
);

/** J6: the contractor's estimate to complete a head; none means the computed one. */
export const costingEstimates = pgTable(
  'costing_estimates',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    projectId: text('project_id').notNull(),
    head: text('head').$type<Head>().notNull(),
    amountPaise: paise('amount_paise').notNull(),
    note: text('note'),
    setBy: text('set_by').notNull(),
    setAt: ts('set_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('costing_estimates_head_uq').on(t.projectId, t.head),
    check(
      'costing_estimates_ck',
      sql`${t.head} in (${HEAD_LIST}) and ${t.amountPaise} >= 0 and (${t.note} is null or char_length(${t.note}) <= 300) and ${t.version} >= 1`,
    ),
  ],
);

export type CostingBudget = typeof costingBudgets.$inferSelect;
export type CostingBudgetLine = typeof costingBudgetLines.$inferSelect;
export type CostingManualCost = typeof costingManualCosts.$inferSelect;
export type CostingEstimate = typeof costingEstimates.$inferSelect;
