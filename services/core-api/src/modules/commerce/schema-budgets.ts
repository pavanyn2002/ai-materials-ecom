// A business's budgets (docs/design/purchasing.md §10; plan TD-14): a budget for one of its
// sites (a procurement context) and, optionally, one catalogue category under it; its amounts, a
// version each, written once; every line a purchase for a site commits, written once when an
// approval is asked for it or its seller order is placed (its state is read from that source,
// never copied, so a cancellation or an approval running out frees it without a write); and the
// requests to spend over a budget, decided under TD-05's policy; and each business's budget
// policy (§10.8), one row a version. A line keeps its goods before GST and their tax; its order's
// freight and extras are read from TD-09's rows. Notes and reasons are members' own words, never
// logged (audit rows carry ids, amounts).
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { BudgetPolicyBody } from './budget-policy-rules';
import type { BudgetStatus, CommitmentSource, OverspendStatus } from './budget-rules';
import { commerceProcurementContexts } from './schema-procurement';
import { commercePurchaseApprovals } from './schema-purchase-approvals';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceBudgets = pgTable(
  'commerce_budgets',
  {
    id: text('id').primaryKey(),
    /** The business whose site it is (purchasing.md P1). */
    buyerOrgId: text('buyer_org_id').notNull(),
    procurementContextId: text('procurement_context_id').notNull(),
    /** The catalogue category it covers, with those below it; null: the whole site. */
    categoryId: text('category_id'),
    status: text('status').$type<BudgetStatus>().notNull(),
    /** The version in force (1, 2, …) and its amount, as `commerce_budget_versions` keeps it. */
    version: integer('version').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'commerce_budgets_context_fk',
      columns: [t.procurementContextId],
      foreignColumns: [commerceProcurementContexts.id],
    }),
    index('commerce_budgets_org_idx').on(t.buyerOrgId, t.procurementContextId, t.status),
    // One open budget for a site's category, and one for the whole site.
    uniqueIndex('commerce_budgets_category_uq')
      .on(t.procurementContextId, t.categoryId)
      .where(sql`${t.status} = 'open' and ${t.categoryId} is not null`),
    uniqueIndex('commerce_budgets_site_uq')
      .on(t.procurementContextId)
      .where(sql`${t.status} = 'open' and ${t.categoryId} is null`),
    check(
      'commerce_budgets_ck',
      sql`${t.status} in ('open', 'closed') and ${t.version} >= 1 and ${t.amountPaise} >= 0 and (${t.status} = 'closed') = (${t.closedAt} is not null) and ((${t.closedBy} is null) = (${t.closedAt} is null))`,
    ),
  ],
);

export type Budget = typeof commerceBudgets.$inferSelect;

export const commerceBudgetVersions = pgTable(
  'commerce_budget_versions',
  {
    budgetId: text('budget_id')
      .notNull()
      .references(() => commerceBudgets.id),
    version: integer('version').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** The member's words for the change. */
    note: text('note'),
    savedBy: text('saved_by').notNull(),
    savedAt: ts('saved_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.budgetId, t.version] }),
    check(
      'commerce_budget_versions_ck',
      sql`${t.version} >= 1 and ${t.amountPaise} >= 0 and (${t.note} is null or char_length(${t.note}) between 1 and 300)`,
    ),
  ],
);

export type BudgetVersion = typeof commerceBudgetVersions.$inferSelect;

export const commerceBudgetCommitments = pgTable(
  'commerce_budget_commitments',
  {
    /** A request for approval (`pap_`) or a seller order (`mto_`). */
    sourceKind: text('source_kind').$type<CommitmentSource>().notNull(),
    sourceId: text('source_id').notNull(),
    /** The order's line number; the request's line, in its placement's order. */
    lineNo: integer('line_no').notNull(),
    buyerOrgId: text('buyer_org_id').notNull(),
    procurementContextId: text('procurement_context_id').notNull(),
    variantId: text('variant_id').notNull(),
    /** The product's category and its ancestors, nearest first, when it was bought. */
    categoryPath: text('category_path').array().notNull(),
    quantity: integer('quantity').notNull(),
    /** Its goods before GST, net of the seller's and the tier's discounts. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** GST and levies on those goods (Q20); 0 for a line written before migration 0183. */
    taxPaise: bigint('tax_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sourceKind, t.sourceId, t.lineNo] }),
    index('commerce_budget_commitments_site_idx').on(t.buyerOrgId, t.procurementContextId),
    check(
      'commerce_budget_commitments_ck',
      sql`${t.sourceKind} in ('approval', 'order', 'outside') and ${t.lineNo} >= 1 and ${t.quantity} >= 1 and ${t.amountPaise} >= 0`,
    ),
    check('commerce_budget_commitments_tax_ck', sql`${t.taxPaise} >= 0`),
  ],
);

export type BudgetCommitment = typeof commerceBudgetCommitments.$inferSelect;

export const commerceBudgetOverspends = pgTable(
  'commerce_budget_overspends',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    budgetId: text('budget_id')
      .notNull()
      .references(() => commerceBudgets.id),
    /** The budget's version it was asked on: it adds to that version only. */
    budgetVersion: integer('budget_version').notNull(),
    /** Q22 `request`: the one request for approval it covers; null: the whole version. */
    approvalId: text('approval_id').references(() => commercePurchaseApprovals.id),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** Why, in the requester's words. */
    reason: text('reason').notNull(),
    status: text('status').$type<OverspendStatus>().notNull(),
    requestedBy: text('requested_by').notNull(),
    requestedAt: ts('requested_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** By what authority: an owner's role, or TD-05's policy naming them (purchasing.md P10). */
    decidedAs: text('decided_as').$type<'owner' | 'delegate'>(),
    decisionNote: text('decision_note'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_budget_overspends_budget_idx').on(t.budgetId, t.status),
    index('commerce_budget_overspends_org_idx').on(t.buyerOrgId, t.status, t.requestedAt),
    index('commerce_budget_overspends_approval_idx').on(t.approvalId),
    check(
      'commerce_budget_overspends_ck',
      sql`${t.status} in ('pending', 'approved', 'rejected', 'withdrawn', 'stale') and ${t.amountPaise} > 0 and ${t.budgetVersion} >= 1 and ${t.version} >= 1 and char_length(${t.reason}) between 3 and 300 and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 1 and 300) and ((${t.decidedBy} is null) = (${t.decidedAt} is null)) and ((${t.decidedBy} is null) = (${t.decidedAs} is null)) and (${t.decidedAs} is null or ${t.decidedAs} in ('owner', 'delegate')) and ((${t.status} in ('approved', 'rejected')) = (${t.decidedBy} is not null))`,
    ),
  ],
);

export type BudgetOverspend = typeof commerceBudgetOverspends.$inferSelect;

/** §10.8: a business's budget policy, one row a version, written once; the highest is in force. */
export const commerceBudgetPolicies = pgTable(
  'commerce_budget_policies',
  {
    buyerOrgId: text('buyer_org_id').notNull(),
    version: integer('version').notNull(),
    body: jsonb('body').$type<BudgetPolicyBody>().notNull(),
    savedBy: text('saved_by').notNull(),
    savedAt: ts('saved_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.buyerOrgId, t.version] }),
    check(
      'commerce_budget_policies_ck',
      sql`${t.version} >= 1 and jsonb_typeof(${t.body}) = 'object' and octet_length(${t.body}::text) <= 4096`,
    ),
  ],
);

export type BudgetPolicyRow = typeof commerceBudgetPolicies.$inferSelect;
