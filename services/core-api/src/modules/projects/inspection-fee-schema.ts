// A project's inspection fee (docs/design/inspection-fees.md §2; plan TF-13, Q-G8): one
// row per quote-path project whose request found a fee in force, its amount, split, words and rule
// pinned then and never changed (IF1, a database trigger), and columns mirroring where Payments
// has its money. No personal data: ids, amounts and Ops' waiver reason.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { CancellationRule } from '../enquiries';
import type { SettingRef } from '../settings';
import { projects } from './schema';

/**
 * §3: `unpaid` (fixed and shown; nothing asked of Payments), `paying` (an intent is out), `held`
 * (Payments holds it in escrow), `earned` ({Brand}'s once the inspection is done, or the share a
 * late cancellation lets it keep), `credited` (every paisa credited against milestones, IF5),
 * `refund_due` → `refunding` → `refunded` (IF4), `waived` (before payment) and `void` (the project
 * ended before payment).
 */
export const INSPECTION_FEE_STATUSES = [
  'unpaid',
  'paying',
  'held',
  'earned',
  'credited',
  'refund_due',
  'refunding',
  'refunded',
  'waived',
  'void',
] as const;
export type InspectionFeeStatus = (typeof INSPECTION_FEE_STATUSES)[number];

/** Whether the fee is credited against the project's milestones once earned (IF5). */
export const FEE_CREDITS = ['none', 'milestones'] as const;
export type FeeCredit = (typeof FEE_CREDITS)[number];

/** The pinned rule (§2): the cancellation window and late share, and the credit. */
export interface InspectionFeeRule extends CancellationRule {
  credit: FeeCredit;
}

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const projectInspectionFees = pgTable(
  'project_inspection_fees',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** GST included (IF2): `taxable + gst`, split at the pinned rate. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }).notNull(),
    gstPaise: bigint('gst_paise', { mode: 'bigint' }).notNull(),
    gstRateBps: integer('gst_rate_bps').notNull(),
    sacCode: text('sac_code').notNull(),
    /** The words shown for what the fee covers, as they were at the request. */
    covers: text('covers').notNull(),
    rule: jsonb('rule').$type<InspectionFeeRule>().notNull(),
    /** The register rows the terms came from (configuration.md C3). */
    settingRefs: jsonb('setting_refs').$type<SettingRef[]>().notNull(),
    /** The site's GST state code at the request: the place of supply on {Brand}'s invoice. */
    customerStateCode: text('customer_state_code'),
    status: text('status').$type<InspectionFeeStatus>().notNull(),
    /** The current payment: Payments' intent and hold, the attempt that asked, its checkout. */
    intentId: text('intent_id'),
    holdId: text('hold_id'),
    payAttempt: integer('pay_attempt').notNull().default(0),
    checkout: jsonb('checkout').$type<Record<string, unknown>>(),
    heldAt: ts('held_at'),
    /** When a complete inspection report was filed: a held fee is then earned (IF3). */
    inspectedAt: ts('inspected_at'),
    earnedAt: ts('earned_at'),
    endedAt: ts('ended_at'),
    /** The refund asked of Payments (the rule's, or all of what is held). */
    refundPaise: bigint('refund_paise', { mode: 'bigint' }),
    refundedPaise: bigint('refunded_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /**
     * The share a customer's late cancellation (before the visit started) lets {Brand} keep as its
     * cancellation charge, earned once the refund of the rest is done; null otherwise.
     */
    keepPaise: bigint('keep_paise', { mode: 'bigint' }),
    /** Credits funded milestones took so far (IF5). */
    creditedPaise: bigint('credited_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    waivedBy: text('waived_by'),
    waiveReason: text('waive_reason'),
    /** Why the last call to Payments failed; the sweep tries again with the same key. */
    moneyError: text('money_error'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    // IF7: one fee per project.
    uniqueIndex('project_inspection_fees_project_uq').on(t.projectId),
    index('project_inspection_fees_hold_idx').on(t.holdId),
    index('project_inspection_fees_due_idx').on(t.status, t.updatedAt),
    check(
      'project_inspection_fees_ck',
      sql`${t.status} in ('unpaid', 'paying', 'held', 'earned', 'credited', 'refund_due', 'refunding', 'refunded', 'waived', 'void')
        and ${t.amountPaise} > 0 and ${t.taxablePaise} > 0 and ${t.gstPaise} >= 0
        and ${t.taxablePaise} + ${t.gstPaise} = ${t.amountPaise}
        and ${t.gstRateBps} between 0 and 10000
        and ${t.sacCode} ~ '^[0-9]{4,8}$'
        and char_length(${t.covers}) between 1 and 300
        and (${t.customerStateCode} is null or ${t.customerStateCode} ~ '^[0-9]{2}$')
        and ${t.payAttempt} >= 0
        and ${t.creditedPaise} between 0 and ${t.amountPaise}
        and ${t.refundedPaise} between 0 and ${t.amountPaise}
        and (${t.refundPaise} is null or ${t.refundPaise} between 0 and ${t.amountPaise})
        and (${t.keepPaise} is null or ${t.keepPaise} between 0 and ${t.amountPaise})
        and (${t.status} <> 'paying' or ${t.intentId} is not null)
        and (${t.status} not in ('held', 'earned', 'credited', 'refund_due', 'refunding', 'refunded') or ${t.holdId} is not null)
        and (${t.status} <> 'waived' or ${t.waivedBy} is not null)
        and (${t.waiveReason} is null or char_length(${t.waiveReason}) between 3 and 500)`,
    ),
  ],
);

export type InspectionFee = typeof projectInspectionFees.$inferSelect;
