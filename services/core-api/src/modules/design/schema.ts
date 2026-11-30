// Design and architecture's tables (docs/design/design-architecture.md §2; TX-01). Migrations 0200
// (profiles, portfolio, engagements, briefs, deliverables, versions) and 0201 (fees, quantity
// schedules, hand-offs). Briefs' and decisions' words are personal data: masked in audit and logs
// (DA9). Money is integer paise.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  Brief,
  DeliverableKind,
  EngagementStatus,
  FeeStatus,
  PortfolioStatus,
  ProfileStatus,
  QuantityRow,
  QuantityStatus,
  VersionFile,
  VersionStatus,
} from './rules';
import type { ReviewerStatus, ReviewNoteStatus } from './fee-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const designProfiles = pgTable(
  'design_profiles',
  {
    orgId: text('org_id').primaryKey(),
    status: text('status').$type<ProfileStatus>().notNull(),
    headline: text('headline').notNull(),
    about: text('about').notNull(),
    cities: text('cities').array().notNull(),
    specialities: text('specialities').array().notNull(),
    /** The designer's own words on how it charges; never read as a price. */
    feeNote: text('fee_note'),
    listedAt: ts('listed_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('design_profiles_listed_idx').on(t.status, t.listedAt),
    check(
      'design_profiles_ck',
      sql`${t.status} in ('draft', 'listed', 'unlisted') and char_length(${t.headline}) between 1 and 120 and char_length(${t.about}) <= 2000 and cardinality(${t.cities}) <= 10 and cardinality(${t.specialities}) <= 10 and (${t.feeNote} is null or char_length(${t.feeNote}) between 1 and 200) and (${t.status} <> 'listed' or ${t.listedAt} is not null) and ${t.version} >= 1`,
    ),
  ],
);

export const designPortfolioItems = pgTable(
  'design_portfolio_items',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    workKind: text('work_kind').notNull(),
    city: text('city'),
    year: smallint('year'),
    areaSqft: integer('area_sqft'),
    /** The business's own `portfolio_photo` uploads, shown through their EXIF-free variants. */
    mediaIds: text('media_ids').array().notNull(),
    status: text('status').$type<PortfolioStatus>().notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('design_portfolio_items_org_idx').on(t.orgId, t.status, t.createdAt),
    check(
      'design_portfolio_items_ck',
      sql`${t.status} in ('published', 'hidden') and char_length(${t.title}) between 1 and 120 and char_length(${t.summary}) <= 1000 and char_length(${t.workKind}) between 1 and 40 and (${t.city} is null or char_length(${t.city}) between 1 and 60) and (${t.year} is null or ${t.year} between 1950 and 2100) and (${t.areaSqft} is null or ${t.areaSqft} between 1 and 10000000) and cardinality(${t.mediaIds}) between 1 and 6 and ${t.version} >= 1`,
    ),
  ],
);

export const designEngagements = pgTable(
  'design_engagements',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    designerOrgId: text('designer_org_id').notNull(),
    title: text('title').notNull(),
    workKind: text('work_kind').notNull(),
    city: text('city').notNull(),
    status: text('status').$type<EngagementStatus>().notNull(),
    /** The proposal's milestones added up (DA7); null until a proposal is sent. */
    feeTotalPaise: bigint('fee_total_paise', { mode: 'bigint' }),
    proposalNote: text('proposal_note'),
    proposedAt: ts('proposed_at'),
    acceptedAt: ts('accepted_at'),
    closedAt: ts('closed_at'),
    closedBy: text('closed_by'),
    closeReason: text('close_reason'),
    /** TP-03 (FE1): the fees go through Payments' holds; pinned when the proposal is accepted. */
    feeEscrow: boolean('fee_escrow').notNull().default(false),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('design_engagements_customer_idx').on(t.customerId, t.status, t.createdAt),
    index('design_engagements_designer_idx').on(t.designerOrgId, t.status, t.createdAt),
    check(
      'design_engagements_ck',
      sql`${t.status} in ('requested', 'proposed', 'active', 'completed', 'declined', 'cancelled') and char_length(${t.title}) between 1 and 120 and char_length(${t.workKind}) between 1 and 40 and char_length(${t.city}) between 1 and 60 and (${t.feeTotalPaise} is null or ${t.feeTotalPaise} >= 0) and (${t.proposalNote} is null or char_length(${t.proposalNote}) <= 1000) and (${t.closeReason} is null or char_length(${t.closeReason}) <= 500) and ${t.version} >= 1`,
    ),
    // A proposal exists once proposed; an accepted engagement has its time; an ended one its own.
    check(
      'design_engagements_steps_ck',
      sql`(${t.status} in ('requested') or ${t.feeTotalPaise} is not null or ${t.status} in ('declined', 'cancelled')) and (${t.status} not in ('active', 'completed') or ${t.acceptedAt} is not null) and ((${t.status} in ('completed', 'declined', 'cancelled')) = (${t.closedAt} is not null))`,
    ),
  ],
);

export const designBriefs = pgTable(
  'design_briefs',
  {
    id: text('id').primaryKey(),
    engagementId: text('engagement_id')
      .notNull()
      .references(() => designEngagements.id),
    number: integer('number').notNull(),
    /** A customer's words: personal data (DA9). */
    body: jsonb('body').$type<Brief | { erased: true }>().notNull(),
    writtenBy: text('written_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('design_briefs_number_uq').on(t.engagementId, t.number),
    check(
      'design_briefs_ck',
      sql`${t.number} >= 1 and jsonb_typeof(${t.body}) = 'object' and octet_length(${t.body}::text) <= 20000`,
    ),
  ],
);

export const designDeliverables = pgTable(
  'design_deliverables',
  {
    id: text('id').primaryKey(),
    engagementId: text('engagement_id')
      .notNull()
      .references(() => designEngagements.id),
    kind: text('kind').$type<DeliverableKind>().notNull(),
    title: text('title').notNull(),
    sheetRef: text('sheet_ref'),
    /** DA6: the approved version, set when the customer approves one. */
    approvedVersionId: text('approved_version_id'),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('design_deliverables_engagement_idx').on(t.engagementId, t.createdAt),
    check(
      'design_deliverables_ck',
      sql`${t.kind} in ('concept', 'drawing') and char_length(${t.title}) between 1 and 120 and (${t.sheetRef} is null or char_length(${t.sheetRef}) between 1 and 20) and ${t.version} >= 1`,
    ),
  ],
);

export const designVersions = pgTable(
  'design_versions',
  {
    id: text('id').primaryKey(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => designDeliverables.id),
    engagementId: text('engagement_id')
      .notNull()
      .references(() => designEngagements.id),
    number: integer('number').notNull(),
    status: text('status').$type<VersionStatus>().notNull(),
    note: text('note'),
    /** DA5: the designer business's own `design_file` uploads, each with its hash. */
    files: jsonb('files').$type<VersionFile[]>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    submittedBy: text('submitted_by'),
    submittedAt: ts('submitted_at'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** The customer's words on a decision: personal data (DA9). */
    decisionNote: text('decision_note'),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('design_versions_number_uq').on(t.deliverableId, t.number),
    index('design_versions_engagement_idx').on(t.engagementId, t.createdAt),
    check(
      'design_versions_ck',
      sql`${t.status} in ('draft', 'submitted', 'changes_requested', 'approved', 'superseded') and ${t.number} >= 1 and jsonb_typeof(${t.files}) = 'array' and jsonb_array_length(${t.files}) <= 20 and (${t.note} is null or char_length(${t.note}) <= 1000) and (${t.decisionNote} is null or char_length(${t.decisionNote}) <= 1000) and ${t.version} >= 1`,
    ),
    // A version that left draft has files and was submitted; a decided one says who and when.
    check(
      'design_versions_steps_ck',
      sql`(${t.status} = 'draft' or (${t.submittedAt} is not null and ${t.submittedBy} is not null and jsonb_array_length(${t.files}) >= 1)) and (${t.status} not in ('approved', 'changes_requested') or (${t.decidedAt} is not null and ${t.decidedBy} is not null))`,
    ),
  ],
);

export const designFeeMilestones = pgTable(
  'design_fee_milestones',
  {
    id: text('id').primaryKey(),
    engagementId: text('engagement_id')
      .notNull()
      .references(() => designEngagements.id),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** DA7: when set, the fee may be due only once this deliverable has an approved version. */
    deliverableId: text('deliverable_id').references(() => designDeliverables.id),
    status: text('status').$type<FeeStatus>().notNull(),
    movedBy: text('moved_by'),
    movedAt: ts('moved_at'),
    /** A payment reference, or the reason a fee was waived. */
    note: text('note'),
    // TP-03 (design-fees-escrow.md §2): the fee's money at Payments, on an escrow engagement.
    intentId: text('intent_id'),
    holdId: text('hold_id'),
    /** Each checkout is its own attempt, with its own Payments key (FE2). */
    payAttempt: integer('pay_attempt').notNull().default(0),
    checkout: jsonb('checkout').$type<Record<string, unknown>>(),
    fundedAt: ts('funded_at'),
    /** FE4: when the sweep releases a funded fee by itself. */
    releaseAfter: ts('release_after'),
    /** When a release was last asked of Payments; the released event ends it. */
    releaseAskedAt: ts('release_asked_at'),
    releasedAt: ts('released_at'),
    /** Why the last call to Payments failed; the sweep asks again. */
    moneyError: text('money_error'),
    /** FE5: the designer's reason for giving a held fee back. */
    refundReason: text('refund_reason'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('design_fee_milestones_position_uq').on(t.engagementId, t.position),
    index('design_fee_milestones_hold_idx').on(t.holdId),
    // FE3: an intent and its hold from `funding` on; a funding and a release time once held.
    check(
      'design_fee_milestones_money_ck',
      sql`(${t.status} not in ('funding', 'funded', 'refunding', 'refunded') or (${t.intentId} is not null and ${t.holdId} is not null)) and (${t.status} not in ('funded', 'refunding', 'refunded') or (${t.fundedAt} is not null and ${t.releaseAfter} is not null)) and ${t.payAttempt} >= 0 and (${t.refundReason} is null or char_length(${t.refundReason}) <= 300) and (${t.moneyError} is null or char_length(${t.moneyError}) <= 200)`,
    ),
    check(
      'design_fee_milestones_ck',
      sql`${t.status} in ('planned', 'due', 'funding', 'funded', 'paid', 'waived', 'refunding', 'refunded') and ${t.position} >= 1 and char_length(${t.title}) between 1 and 120 and ${t.amountPaise} > 0 and (${t.note} is null or char_length(${t.note}) <= 300) and ((${t.status} = 'planned') = (${t.movedAt} is null)) and (${t.movedAt} is null) = (${t.movedBy} is null) and ${t.version} >= 1`,
    ),
  ],
);

export const designQuantitySets = pgTable(
  'design_quantity_sets',
  {
    id: text('id').primaryKey(),
    engagementId: text('engagement_id')
      .notNull()
      .references(() => designEngagements.id),
    /** The drawing version the quantities are taken from; one schedule each. */
    versionId: text('version_id')
      .notNull()
      .references(() => designVersions.id),
    rows: jsonb('rows').$type<QuantityRow[]>().notNull(),
    note: text('note'),
    status: text('status').$type<QuantityStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    publishedAt: ts('published_at'),
    /** DA8: the hand-off that drafted a BOQ from this schedule; a schedule is used once. */
    handoffId: text('handoff_id'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('design_quantity_sets_version_uq').on(t.versionId),
    index('design_quantity_sets_engagement_idx').on(t.engagementId),
    check(
      'design_quantity_sets_ck',
      sql`${t.status} in ('draft', 'published') and jsonb_typeof(${t.rows}) = 'array' and jsonb_array_length(${t.rows}) between 1 and 200 and (${t.note} is null or char_length(${t.note}) <= 500) and ((${t.status} = 'published') = (${t.publishedAt} is not null)) and (${t.handoffId} is null or ${t.status} = 'published') and ${t.version} >= 1`,
    ),
  ],
);

export const designHandoffs = pgTable(
  'design_handoffs',
  {
    id: text('id').primaryKey(),
    engagementId: text('engagement_id')
      .notNull()
      .references(() => designEngagements.id),
    projectId: text('project_id').notNull(),
    /** DA8: the approved versions at that moment, frozen. */
    versionIds: text('version_ids').array().notNull(),
    quantitySetIds: text('quantity_set_ids').array().notNull(),
    boqId: text('boq_id'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('design_handoffs_engagement_idx').on(t.engagementId, t.createdAt),
    index('design_handoffs_project_idx').on(t.projectId),
    check(
      'design_handoffs_ck',
      sql`cardinality(${t.versionIds}) >= 1 and cardinality(${t.quantitySetIds}) <= 10 and (cardinality(${t.quantitySetIds}) = 0) = (${t.boqId} is null)`,
    ),
  ],
);

/**
 * TP-03 (FE8): the designer of a handed-over design, invited by the customer to read their build
 * project and raise notes against the drawings. One active seat per project and designer business.
 */
export const designReviewers = pgTable(
  'design_reviewers',
  {
    id: text('id').primaryKey(),
    engagementId: text('engagement_id')
      .notNull()
      .references(() => designEngagements.id),
    projectId: text('project_id').notNull(),
    designerOrgId: text('designer_org_id').notNull(),
    customerId: text('customer_id').notNull(),
    status: text('status').$type<ReviewerStatus>().notNull(),
    invitedAt: ts('invited_at').notNull(),
    removedAt: ts('removed_at'),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('design_reviewers_active_uq')
      .on(t.projectId, t.designerOrgId)
      .where(sql`${t.status} = 'active'`),
    index('design_reviewers_designer_idx').on(t.designerOrgId, t.status),
    index('design_reviewers_engagement_idx').on(t.engagementId),
    check(
      'design_reviewers_ck',
      sql`${t.status} in ('active', 'removed') and ((${t.status} = 'removed') = (${t.removedAt} is not null)) and ${t.version} >= 1`,
    ),
  ],
);

/** TP-03 (FE8): a reviewer's "not as drawn" note on the build; the designer's words. */
export const designReviewNotes = pgTable(
  'design_review_notes',
  {
    id: text('id').primaryKey(),
    reviewerId: text('reviewer_id')
      .notNull()
      .references(() => designReviewers.id),
    projectId: text('project_id').notNull(),
    /** A drawing version handed to the project, when the note is about one. */
    versionId: text('version_id').references(() => designVersions.id),
    body: text('body').notNull(),
    status: text('status').$type<ReviewNoteStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    resolvedBy: text('resolved_by'),
    resolvedAt: ts('resolved_at'),
  },
  (t) => [
    index('design_review_notes_reviewer_idx').on(t.reviewerId, t.createdAt),
    check(
      'design_review_notes_ck',
      sql`${t.status} in ('open', 'resolved') and char_length(${t.body}) between 1 and 1000 and ((${t.status} = 'resolved') = (${t.resolvedAt} is not null)) and (${t.resolvedAt} is null) = (${t.resolvedBy} is null)`,
    ),
  ],
);

export type DesignProfile = typeof designProfiles.$inferSelect;
export type DesignPortfolioItem = typeof designPortfolioItems.$inferSelect;
export type DesignEngagement = typeof designEngagements.$inferSelect;
export type DesignBrief = typeof designBriefs.$inferSelect;
export type DesignDeliverable = typeof designDeliverables.$inferSelect;
export type DesignVersion = typeof designVersions.$inferSelect;
export type DesignFeeMilestone = typeof designFeeMilestones.$inferSelect;
export type DesignQuantitySet = typeof designQuantitySets.$inferSelect;
export type DesignHandoff = typeof designHandoffs.$inferSelect;
export type DesignReviewer = typeof designReviewers.$inferSelect;
export type DesignReviewNote = typeof designReviewNotes.$inferSelect;
