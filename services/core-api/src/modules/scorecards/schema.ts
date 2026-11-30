// Vendor scorecards' tables (docs/design/vendor-scorecards.md §2): Ops' exclusions of a record
// from an indicator, kept with their reason and never deleted (revoked instead), and the monthly
// snapshots that let a trend be read and show what a period's figures were when they were taken.
// Neither holds personal data: records are named by their ids.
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
import { networkParties } from '../network';
import type { Calculation, ExclusionReason, IndicatorCode, RecordKind } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** V4: one record left out of one indicator, by Ops, with a reason; revoked, never deleted. */
export const vendorScorecardExclusions = pgTable(
  'vendor_scorecard_exclusions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    indicator: text('indicator').$type<IndicatorCode>().notNull(),
    recordKind: text('record_kind').$type<RecordKind>().notNull(),
    recordId: text('record_id').notNull(),
    reason: text('reason').$type<ExclusionReason>().notNull(),
    /** Ops' own words; shown to Ops only, never to the vendor. */
    note: text('note').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    revokedBy: text('revoked_by'),
    revokedAt: ts('revoked_at'),
    revokeNote: text('revoke_note'),
  },
  (t) => [
    // One exclusion in force per record and indicator.
    uniqueIndex('vendor_scorecard_exclusions_active_uq')
      .on(t.orgId, t.indicator, t.recordKind, t.recordId)
      .where(sql`${t.revokedAt} is null`),
    index('vendor_scorecard_exclusions_org_idx').on(t.orgId, t.createdAt),
    check(
      'vendor_scorecard_exclusions_ck',
      sql`${t.indicator} in ('projects_completed', 'milestones_on_time', 'issues_raised', 'issues_upheld', 'snags_per_handover', 'contracts_cancelled', 'invitations_accepted', 'quote_response_hours', 'review_average')
        and ${t.recordKind} in ('project', 'milestone', 'invitation', 'snag', 'review')
        and ${t.reason} in ('customer_caused', 'force_majeure', 'platform_caused', 'data_error', 'other')
        and char_length(${t.recordId}) between 1 and 40
        and char_length(${t.note}) between 10 and 500
        and (${t.revokedAt} is null) = (${t.revokedBy} is null)
        and (${t.revokedAt} is null) = (${t.revokeNote} is null)
        and (${t.revokeNote} is null or char_length(${t.revokeNote}) between 10 and 500)
        and (${t.revokedAt} is null or ${t.revokedAt} >= ${t.createdAt})`,
    ),
  ],
);

/**
 * V5: a vendor's figures for one closed IST month (the window ending with it), with the whole
 * calculation: every record counted and the exclusions applied then. Written once by the monthly
 * job; Ops' recompute replaces it only when the figures changed, numbering the revision.
 */
export const vendorScorecardSnapshots = pgTable(
  'vendor_scorecard_snapshots',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    /** The IST month, `YYYY-MM`. */
    period: text('period').notNull(),
    rulesVersion: integer('rules_version').notNull(),
    calculation: jsonb('calculation').$type<Calculation>().notNull(),
    revision: integer('revision').notNull(),
    /** `system` for the monthly job, else the staff member who recomputed it. */
    computedBy: text('computed_by').notNull(),
    computedAt: ts('computed_at').notNull(),
  },
  (t) => [
    uniqueIndex('vendor_scorecard_snapshots_period_uq').on(t.orgId, t.period),
    check(
      'vendor_scorecard_snapshots_ck',
      sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
        and ${t.rulesVersion} >= 1 and ${t.revision} >= 1
        and jsonb_typeof(${t.calculation}) = 'object'`,
    ),
  ],
);

export type ScorecardExclusion = typeof vendorScorecardExclusions.$inferSelect;
export type ScorecardSnapshot = typeof vendorScorecardSnapshots.$inferSelect;
