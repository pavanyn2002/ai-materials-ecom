// The defect-liability holdback (docs/design/defect-holdback.md §3, FN TP-08): a share of the
// handover's payment paid into a hold of its own, kept for a period after handover, then released
// to the vendor unless a warranty claim is open, or partly refunded to the customer for defects
// the vendor did not fix (two staff members). One per handover milestone; its id is the
// milestone's (`pdh_` + the milestone's ULID), so the payment can name it before it exists.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { DeductionStatus, HoldbackStatus } from './holdback-rules';
import { projectContracts, projectMilestones, projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const projectHoldbacks = pgTable(
  'project_holdbacks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => projectMilestones.id),
    contractId: text('contract_id')
      .notNull()
      .references(() => projectContracts.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    customerId: text('customer_id').notNull(),
    status: text('status').$type<HoldbackStatus>().notNull(),
    /** H1: the contract's term, as it was drawn up. */
    shareBps: integer('share_bps').notNull(),
    months: integer('months').notNull(),
    /** H2, H3: what the hold takes in, by part (the handover's taxable value and GST). */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }).notNull(),
    gstPaise: bigint('gst_paise', { mode: 'bigint' }).notNull(),
    intentId: text('intent_id').notNull(),
    holdId: text('hold_id').notNull(),
    /** H4: when the handover was released (the project completed), and the period's last day. */
    handoverAt: ts('handover_at'),
    endsOn: date('ends_on'),
    /** H5: a deduction for defects the vendor did not fix; one person asks, another approves. */
    deductionStatus: text('deduction_status').$type<DeductionStatus>(),
    deductPaise: bigint('deduct_paise', { mode: 'bigint' }),
    /** Staff's words on the defects; may name people: never audited, logged or published. */
    deductReason: text('deduct_reason'),
    deductAskedBy: text('deduct_asked_by'),
    deductAskedAt: ts('deduct_asked_at'),
    deductDecidedBy: text('deduct_decided_by'),
    deductDecidedAt: ts('deduct_decided_at'),
    /** When Payments confirmed the deduction's refund: the rest may be released. */
    deductRefundedAt: ts('deduct_refunded_at'),
    /** When the sweep last asked Payments to release or refund it: next asked 15 minutes on. */
    triedAt: ts('tried_at'),
    releasedAt: ts('released_at'),
    refundedAt: ts('refunded_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_holdbacks_milestone_uq').on(t.milestoneId),
    index('project_holdbacks_project_idx').on(t.projectId),
    index('project_holdbacks_hold_idx').on(t.holdId),
    // The sweep's work: held ones past their period, and those on their way.
    index('project_holdbacks_due_idx').on(t.status, t.endsOn),
    check(
      'project_holdbacks_status_ck',
      sql`${t.status} in ('funding', 'held', 'deducting', 'releasing', 'released', 'refunding', 'refunded', 'void')`,
    ),
    // H1, H2, H3: the term's bounds; the parts add up to the amount.
    check(
      'project_holdbacks_money_ck',
      sql`${t.shareBps} between 200 and 500 and ${t.months} between 6 and 12 and ${t.amountPaise} > 0 and ${t.taxablePaise} >= 0 and ${t.gstPaise} >= 0 and ${t.amountPaise} = ${t.taxablePaise} + ${t.gstPaise} and ${t.version} >= 1`,
    ),
    check('project_holdbacks_ends_ck', sql`(${t.handoverAt} is null) = (${t.endsOn} is null)`),
    // H5: a deduction asked has its amount (within the holdback), reason and asker; a decided one
    // its decider, never its asker.
    check(
      'project_holdbacks_deduction_ck',
      sql`(${t.deductionStatus} is null and ${t.deductPaise} is null and ${t.deductAskedBy} is null) or (${t.deductionStatus} in ('pending', 'approved', 'declined') and ${t.deductPaise} > 0 and ${t.deductPaise} <= ${t.amountPaise} and char_length(${t.deductReason}) between 10 and 1000 and ${t.deductAskedBy} is not null and ${t.deductAskedAt} is not null and (${t.deductionStatus} = 'pending') = (${t.deductDecidedBy} is null) and (${t.deductDecidedBy} is null or ${t.deductDecidedBy} <> ${t.deductAskedBy}))`,
    ),
  ],
);

export type Holdback = typeof projectHoldbacks.$inferSelect;
