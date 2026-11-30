// Per-project billing (docs/design/project-billing.md §2, TV-03): one billing per activated
// workspace with its terms frozen at activation (B2), the current round's Payments subscription,
// and the charges Payments told us of, each once (B4). No personal data: organisations and ids.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { BillingLevel, BillingStatus, CloseReason } from './billing-rules';
import type { WorkspaceSource } from './rules';
import { projects } from './schema';
import { projectWorkspaces } from './workspace-schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: 'bigint' });

export const projectBillings = pgTable(
  'project_billings',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => projectWorkspaces.id),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    source: text('source').$type<WorkspaceSource>().notNull(),
    level: text('level').$type<BillingLevel>().notNull(),
    /** What chose the standard band (D2). */
    contractPaise: money('contract_paise').notNull(),
    taxablePaise: money('taxable_paise').notNull(),
    gstRateBps: integer('gst_rate_bps').notNull(),
    gstPaise: money('gst_paise').notNull(),
    totalPaise: money('total_paise').notNull(),
    capMonths: integer('cap_months').notNull(),
    capPaise: money('cap_paise').notNull(),
    pauseMaxDays: integer('pause_max_days').notNull(),
    pauseMinDays: integer('pause_min_days').notNull(),
    pausedDays: integer('paused_days').notNull().default(0),
    status: text('status').$type<BillingStatus>().notNull(),
    /** Each Payments subscription is a round (B4, B5); the key is the billing's and the round's. */
    round: integer('round').notNull().default(1),
    /**
     * The charges the current round asks for, fixed when the round begins (B1: the cap's months
     * left then), so asking again with the round's key sends the same request (B4).
     */
    roundCharges: integer('round_charges').notNull(),
    paymentsSubscriptionId: text('payments_subscription_id'),
    /** Earlier rounds' subscriptions: a late charge of one still counts (the money arrived). */
    pastSubscriptionIds: text('past_subscription_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The aggregator's page where the vendor authorises the current round's mandate. */
    authUrl: text('auth_url'),
    /** The current round's first charge. */
    startsAt: ts('starts_at').notNull(),
    monthsCharged: integer('months_charged').notNull().default(0),
    /** What was charged, with GST. */
    chargedPaise: money('charged_paise')
      .notNull()
      .default(sql`0`),
    pausedUntil: ts('paused_until'),
    closedAt: ts('closed_at'),
    closeReason: text('close_reason').$type<CloseReason>(),
    /** When the last round was cancelled at Payments after closing (the sweep's mark, B6). */
    stoppedAt: ts('stopped_at'),
    acceptedBy: text('accepted_by').notNull(),
    acceptedAt: ts('accepted_at').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('project_billings_workspace_uq').on(t.workspaceId),
    uniqueIndex('project_billings_subscription_uq').on(t.paymentsSubscriptionId),
    index('project_billings_vendor_idx').on(t.vendorOrgId, t.status),
    index('project_billings_project_idx').on(t.projectId),
    check(
      'project_billings_status_ck',
      sql`${t.status} in ('starting', 'awaiting_mandate', 'active', 'halted', 'paused', 'closed')
        and ${t.level} in ('standard', 'premium', 'directory')
        and ${t.source} in ('vendor_brought', 'directory')
        and (${t.status} = 'closed') = (${t.closedAt} is not null)
        and (${t.closeReason} is null or ${t.closeReason} in ('completed', 'cancelled', 'capped'))`,
    ),
    // B1, B2: whole amounts, the total is the taxable plus GST, the cap is the fee times its months.
    check(
      'project_billings_amounts_ck',
      sql`${t.taxablePaise} > 0 and ${t.gstPaise} >= 0
        and ${t.totalPaise} = ${t.taxablePaise} + ${t.gstPaise}
        and ${t.capMonths} between 1 and 24
        and ${t.capPaise} = ${t.taxablePaise} * ${t.capMonths}
        and ${t.chargedPaise} >= 0 and ${t.monthsCharged} >= 0
        and ${t.pausedDays} between 0 and ${t.pauseMaxDays}
        and ${t.roundCharges} between 0 and ${t.capMonths}`,
    ),
  ],
);

export type ProjectBilling = typeof projectBillings.$inferSelect;

/** B4: each Payments charge once, the local copy Pro and Ops list. */
export const projectBillingCharges = pgTable(
  'project_billing_charges',
  {
    chargeId: text('charge_id').primaryKey(),
    billingId: text('billing_id')
      .notNull()
      .references(() => projectBillings.id),
    subscriptionId: text('subscription_id').notNull(),
    invoiceId: text('invoice_id').notNull(),
    amountPaise: money('amount_paise').notNull(),
    periodStart: ts('period_start').notNull(),
    periodEnd: ts('period_end').notNull(),
    chargedAt: ts('charged_at').notNull(),
  },
  (t) => [
    index('project_billing_charges_billing_idx').on(t.billingId, t.chargedAt),
    check('project_billing_charges_amount_ck', sql`${t.amountPaise} > 0`),
  ],
);

export type ProjectBillingCharge = typeof projectBillingCharges.$inferSelect;
