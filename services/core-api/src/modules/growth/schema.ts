// Growth's tables (docs/design/growth.md §2): referral codes and referrals, trade points as an
// append-only list of movements beside each account's balance (kept under its row lock and never
// below zero, G3), and the programme's settings, one row per version (G6), read by nothing since
// R2-74 folded them into the settings register (writable this release for the previous one).
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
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
import type { SettingRef } from '../settings';
import type {
  AttemptStatus,
  BadgeStatus,
  CheckResult,
  CheckStatus,
  CourseStatus,
  JobKind,
  KeyedQuestion,
  Lesson,
} from './certification-rules';
import type { PointReason, ReferralKind, ReferralStatus } from './rules';
import type { QuizAnswer, StyleImageStatus, StyleTermKind, StyleTermStatus } from './style-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

export const growthReferralCodes = pgTable(
  'growth_referral_codes',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    ownerKind: text('owner_kind').$type<ReferralKind>().notNull(),
    /** The person sharing it; for an organisation's code, the member who first opened it. */
    ownerUserId: text('owner_user_id').notNull(),
    /** The trade account or vendor whose code it is; null for a customer's. */
    ownerOrgId: text('owner_org_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('growth_referral_codes_code_uq').on(t.code),
    // One code per person and one per organisation.
    uniqueIndex('growth_referral_codes_user_uq')
      .on(t.ownerUserId)
      .where(sql`${t.ownerOrgId} is null`),
    uniqueIndex('growth_referral_codes_org_uq')
      .on(t.ownerOrgId)
      .where(sql`${t.ownerOrgId} is not null`),
    check(
      'growth_referral_codes_ck',
      sql`${t.ownerKind} in ('customer', 'trade', 'vendor') and (${t.ownerKind} = 'customer') = (${t.ownerOrgId} is null) and ${t.code} ~ '^[A-Z2-9]{8}$'`,
    ),
  ],
);

export const growthReferrals = pgTable(
  'growth_referrals',
  {
    id: text('id').primaryKey(),
    codeId: text('code_id')
      .notNull()
      .references(() => growthReferralCodes.id),
    kind: text('kind').$type<ReferralKind>().notNull(),
    referrerUserId: text('referrer_user_id').notNull(),
    referrerOrgId: text('referrer_org_id'),
    /** Who used the code; for a trade or vendor referral, the organisation it was used for. */
    referredUserId: text('referred_user_id').notNull(),
    referredOrgId: text('referred_org_id'),
    status: text('status').$type<ReferralStatus>().notNull(),
    /** The order, milestone or quick job that qualified it (G2). */
    qualifiedBy: text('qualified_by'),
    /** The rewards made: owned coupons in Pricing, or points in the trade accounts. */
    referrerCouponId: text('referrer_coupon_id'),
    referredCouponId: text('referred_coupon_id'),
    /** Why Ops should look before it is rewarded, or null. */
    flag: text('flag'),
    voidReason: text('void_reason'),
    /**
     * The `growth_settings` version holding the terms the code was used under: what the previous
     * release's reward reads (ADR-0019). Set by migration 0101's trigger for this release; read by
     * nothing here (`setting_refs` holds the terms); dropped with `growth_settings`.
     */
    settingsVersion: integer('settings_version')
      .notNull()
      .default(sql`0`),
    /**
     * The programme's values in force when the code was used (configuration.md C3): the terms it
     * is rewarded at, never read again from the register (migration 0101 filled older referrals
     * from the `growth_settings` version they pinned). Nullable for this release only, so the
     * previous release's claims still insert (ADR-0019): a temporary trigger fills them from the
     * register; the next release makes it NOT NULL and drops the trigger (configuration.md S3).
     */
    settingRefs: jsonb('setting_refs').$type<SettingRef[]>(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // G1: a person is referred once as a customer, an organisation once.
    uniqueIndex('growth_referrals_person_uq')
      .on(t.referredUserId)
      .where(sql`${t.kind} = 'customer'`),
    uniqueIndex('growth_referrals_org_uq')
      .on(t.referredOrgId)
      .where(sql`${t.referredOrgId} is not null`),
    index('growth_referrals_referrer_idx').on(t.referrerUserId, t.createdAt),
    index('growth_referrals_status_idx').on(t.status, t.createdAt),
    check(
      'growth_referrals_ck',
      sql`${t.kind} in ('customer', 'trade', 'vendor') and ${t.status} in ('attributed', 'qualified', 'rewarded', 'void') and (${t.kind} = 'customer') = (${t.referredOrgId} is null) and (${t.status} in ('attributed', 'void') or ${t.qualifiedBy} is not null) and (${t.status} <> 'void' or ${t.voidReason} is not null) and (${t.referrerOrgId} is null or ${t.referredOrgId} is null or ${t.referrerOrgId} <> ${t.referredOrgId}) and ${t.referrerUserId} <> ${t.referredUserId} and ${t.settingsVersion} >= 0`,
    ),
  ],
);

/** A trade account's balance: the sum of its movements, never below zero (G3). */
export const growthPointAccounts = pgTable(
  'growth_point_accounts',
  {
    orgId: text('org_id').primaryKey(),
    balance: integer('balance').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [check('growth_point_accounts_ck', sql`${t.balance} >= 0`)],
);

export const growthPoints = pgTable(
  'growth_points',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => growthPointAccounts.orgId),
    delta: integer('delta').notNull(),
    reason: text('reason').$type<PointReason>().notNull(),
    /** What moved it: the order, the referral, the coupon, the sweep's day. */
    ref: text('ref').notNull(),
    /** When an earning's points expire (G3); null for the other movements. */
    expiresAt: ts('expires_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    // An event or a sweep applied twice adds nothing.
    uniqueIndex('growth_points_reason_ref_uq').on(t.orgId, t.reason, t.ref),
    index('growth_points_org_idx').on(t.orgId, t.createdAt),
    check(
      'growth_points_ck',
      sql`${t.delta} <> 0 and ${t.reason} in ('earned', 'referral', 'redeemed', 'expired', 'reversed', 'restored') and (${t.delta} > 0) = (${t.reason} in ('earned', 'referral', 'restored')) and (${t.expiresAt} is not null) = (${t.reason} in ('earned', 'referral'))`,
    ),
  ],
);

/**
 * The programme's versions (G6), one row each.
 * Read by nothing since R2-74 folded it into the settings register (configuration.md §2; migration 0101
 * copied every version). Writable this release for the previous one (ADR-0019), whose saves 0101's
 * trigger copies onto the register; read-only from the next release, then dropped.
 */
export const growthSettings = pgTable(
  'growth_settings',
  {
    version: integer('version').primaryKey(),
    customerRewardPaise: paise('customer_reward_paise').notNull(),
    customerMinOrderPaise: paise('customer_min_order_paise').notNull(),
    vendorRewardPaise: paise('vendor_reward_paise').notNull(),
    vendorMinOrderPaise: paise('vendor_min_order_paise').notNull(),
    tradeReferralPoints: integer('trade_referral_points').notNull(),
    earnPointsPer100: integer('earn_points_per_100').notNull(),
    pointValuePaise: paise('point_value_paise').notNull(),
    pointsExpiryMonths: integer('points_expiry_months').notNull(),
    minRedeemPoints: integer('min_redeem_points').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check(
      'growth_settings_ck',
      sql`${t.version} >= 1 and ${t.customerRewardPaise} > 0 and ${t.customerMinOrderPaise} >= 0 and ${t.vendorRewardPaise} > 0 and ${t.vendorMinOrderPaise} >= 0 and ${t.tradeReferralPoints} >= 0 and ${t.earnPointsPer100} between 0 and 100 and ${t.pointValuePaise} between 1 and 10000 and ${t.pointsExpiryMonths} between 1 and 60 and ${t.minRedeemPoints} >= 1`,
    ),
  ],
);

export type ReferralCode = typeof growthReferralCodes.$inferSelect;
export type Referral = typeof growthReferrals.$inferSelect;
export type PointRow = typeof growthPoints.$inferSelect;
export type SettingsRow = typeof growthSettings.$inferSelect;

// The style quiz (docs/design/style-quiz.md §2): the styles and rooms (data, seeded with
// style-rules' defaults), Ops' tagged room photos, and each person's profile.

/** ST1: the styles and rooms images and collections are tagged with, in their order. */
export const growthStyleTerms = pgTable(
  'growth_style_terms',
  {
    kind: text('kind').$type<StyleTermKind>().notNull(),
    code: text('code').notNull(),
    label: text('label').notNull(),
    status: text('status').$type<StyleTermStatus>().notNull().default('active'),
    position: integer('position').notNull().default(0),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.code] }),
    check(
      'growth_style_terms_ck',
      sql`${t.kind} in ('style', 'room') and ${t.code} ~ '^[a-z][a-z0-9_]{1,39}$' and char_length(${t.label}) between 2 and 60 and ${t.status} in ('active', 'archived')`,
    ),
  ],
);

/** A room photo Ops tagged with one style and one room (a public `catalogue_image`). */
export const growthStyleImages = pgTable(
  'growth_style_images',
  {
    id: text('id').primaryKey(),
    mediaId: text('media_id').notNull(),
    style: text('style').notNull(),
    room: text('room').notNull(),
    alt: text('alt').notNull(),
    status: text('status').$type<StyleImageStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('growth_style_images_media_uq').on(t.mediaId),
    index('growth_style_images_status_idx').on(t.status, t.style),
    check(
      'growth_style_images_ck',
      sql`char_length(${t.alt}) between 1 and 120 and ${t.status} in ('active', 'retired')`,
    ),
  ],
);

/**
 * A person's style profile: the quiz as answered (scored on read, ST2), the guest cookie's
 * reference it came from (ST4), and since when they consent to learning from boards and orders
 * (ST3). Personal data: never logged (ST7).
 */
export const growthStyleProfiles = pgTable(
  'growth_style_profiles',
  {
    userId: text('user_id').primaryKey(),
    answers: jsonb('answers').$type<QuizAnswer[]>(),
    quizTakenAt: ts('quiz_taken_at'),
    quizRef: text('quiz_ref'),
    learningSince: ts('learning_since'),
    /** The newest consent event applied (ST3): an older one arriving later changes nothing. */
    consentAt: ts('consent_at'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check(
      'growth_style_profiles_ck',
      sql`(${t.answers} is null) = (${t.quizTakenAt} is null) and (${t.quizRef} is null or char_length(${t.quizRef}) between 1 and 64)`,
    ),
  ],
);

export type StyleTerm = typeof growthStyleTerms.$inferSelect;
export type StyleImage = typeof growthStyleImages.$inferSelect;
export type StyleProfileRow = typeof growthStyleProfiles.$inferSelect;

// Recommendations (docs/design/recommendations.md §2): the nightly count's run per IST day (RC4)
// and the frequently-bought-together pairs it keeps, replaced whole by each run.

/** One per IST day: a replica that finds the day's row does nothing (RC4). */
export const growthFbtRuns = pgTable(
  'growth_fbt_runs',
  {
    day: date('day', { mode: 'string' }).primaryKey(),
    windowFrom: date('window_from', { mode: 'string' }).notNull(),
    /** Exclusive. */
    windowTo: date('window_to', { mode: 'string' }).notNull(),
    baskets: integer('baskets').notNull(),
    pairs: integer('pairs').notNull(),
    startedAt: ts('started_at').notNull(),
    finishedAt: ts('finished_at'),
  },
  (t) => [
    check(
      'growth_fbt_runs_ck',
      sql`${t.windowFrom} < ${t.windowTo} and ${t.baskets} >= 0 and ${t.pairs} >= 0`,
    ),
  ],
);

/** RC3: A→B with the counts exactly as counted. */
export const growthFbtPairs = pgTable(
  'growth_fbt_pairs',
  {
    productId: text('product_id').notNull(),
    otherProductId: text('other_product_id').notNull(),
    together: integer('together').notNull(),
    /** Baskets holding the product. */
    baskets: integer('baskets').notNull(),
    runDay: date('run_day', { mode: 'string' })
      .notNull()
      .references(() => growthFbtRuns.day),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.otherProductId] }),
    index('growth_fbt_pairs_rank_idx').on(t.productId, t.together.desc()),
    check(
      'growth_fbt_pairs_ck',
      sql`${t.productId} <> ${t.otherProductId} and ${t.together} >= 1 and ${t.baskets} >= ${t.together}`,
    ),
  ],
);

export type FbtRunRow = typeof growthFbtRuns.$inferSelect;

/**
 * A seller's invitations to the contractors and designers who buy from it (supplier-invites.md
 * §2): one link of its own, or one per phone number it lists. Numbers are kept as a keyed hash and
 * their last four digits (V4); an invite never makes an account (V1).
 */
export const growthSupplierInvites = pgTable(
  'growth_supplier_invites',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    kind: text('kind').$type<'link' | 'phone'>().notNull(),
    code: text('code').notNull(),
    phoneHash: text('phone_hash'),
    phoneLast4: text('phone_last4'),
    label: text('label'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('growth_supplier_invites_code_uq').on(t.code),
    uniqueIndex('growth_supplier_invites_link_uq')
      .on(t.sellerOrgId)
      .where(sql`${t.kind} = 'link'`),
    uniqueIndex('growth_supplier_invites_phone_uq').on(t.sellerOrgId, t.phoneHash),
    check(
      'growth_supplier_invites_ck',
      sql`${t.kind} in ('link', 'phone')
        and (${t.kind} = 'phone') = (${t.phoneHash} is not null and ${t.phoneLast4} is not null)
        and (${t.label} is null or char_length(${t.label}) between 1 and 60)`,
    ),
  ],
);

/** V2: who invited a user, once; the trade organisation they applied for, when they did. */
export const growthSupplierAttributions = pgTable(
  'growth_supplier_attributions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    inviteId: text('invite_id')
      .notNull()
      .references(() => growthSupplierInvites.id),
    tradeOrgId: text('trade_org_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('growth_supplier_attributions_user_uq').on(t.userId),
    index('growth_supplier_attributions_seller_idx').on(t.sellerOrgId, t.createdAt),
    index('growth_supplier_attributions_trade_idx').on(t.tradeOrgId),
  ],
);

// {Brand} Certified (docs/design/certification.md §2, R3-09).

/** A course as the CMS last published it; `version` is its current content. */
export const growthCertCourses = pgTable(
  'growth_cert_courses',
  {
    code: text('code').primaryKey(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    /** A trade code, or null when the course counts for any trade. */
    trade: text('trade'),
    status: text('status').$type<CourseStatus>().notNull(),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check(
      'growth_cert_courses_ck',
      sql`${t.status} in ('active', 'withdrawn') and ${t.version} >= 1`,
    ),
  ],
);

/** Each published version's lessons and test; `questions` holds the key (B1). */
export const growthCertCourseVersions = pgTable(
  'growth_cert_course_versions',
  {
    courseCode: text('course_code')
      .notNull()
      .references(() => growthCertCourses.code),
    version: integer('version').notNull(),
    lessons: jsonb('lessons').$type<Lesson[]>().notNull(),
    questions: jsonb('questions').$type<KeyedQuestion[]>().notNull(),
    digest: text('digest').notNull(),
    publishedBy: text('published_by').notNull(),
    publishedAt: ts('published_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.courseCode, t.version] })],
);

/** A business's attempt at a course's test (B2, B3). */
export const growthCertAttempts = pgTable(
  'growth_cert_attempts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    userId: text('user_id').notNull(),
    courseCode: text('course_code').notNull(),
    courseVersion: integer('course_version').notNull(),
    status: text('status').$type<AttemptStatus>().notNull(),
    /** The option chosen per question (null: left blank); null until submitted. */
    answers: jsonb('answers').$type<(number | null)[]>(),
    correct: integer('correct'),
    total: integer('total').notNull(),
    scoreBps: integer('score_bps'),
    passMarkBps: integer('pass_mark_bps').notNull(),
    startedAt: ts('started_at').notNull(),
    dueAt: ts('due_at').notNull(),
    submittedAt: ts('submitted_at'),
  },
  (t) => [
    index('growth_cert_attempts_org_idx').on(t.orgId, t.courseCode, t.startedAt),
    uniqueIndex('growth_cert_attempts_open_uq')
      .on(t.orgId, t.courseCode)
      .where(sql`${t.status} = 'started'`),
    check(
      'growth_cert_attempts_ck',
      sql`${t.status} in ('started', 'passed', 'failed', 'expired') and ${t.total} >= 1
        and ${t.passMarkBps} between 0 and 10000 and ${t.dueAt} > ${t.startedAt}
        and (${t.status} in ('passed', 'failed')) = (${t.scoreBps} is not null and ${t.submittedAt} is not null)`,
    ),
    foreignKey({
      name: 'growth_cert_attempts_version_fk',
      columns: [t.courseCode, t.courseVersion],
      foreignColumns: [growthCertCourseVersions.courseCode, growthCertCourseVersions.version],
    }),
  ],
);

/** An Ops practical check on one of the business's real jobs (B4, B5). */
export const growthCertChecks = pgTable(
  'growth_cert_checks',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    courseCode: text('course_code')
      .notNull()
      .references(() => growthCertCourses.code),
    attemptId: text('attempt_id')
      .notNull()
      .references(() => growthCertAttempts.id),
    jobKind: text('job_kind').$type<JobKind>().notNull(),
    jobId: text('job_id').notNull(),
    status: text('status').$type<CheckStatus>().notNull(),
    result: text('result').$type<CheckResult>(),
    note: text('note'),
    requestedBy: text('requested_by').notNull(),
    recordedBy: text('recorded_by'),
    recordedAt: ts('recorded_at'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('growth_cert_checks_open_uq')
      .on(t.orgId, t.courseCode)
      .where(sql`${t.status} in ('requested', 'recorded')`),
    index('growth_cert_checks_queue_idx').on(t.status, t.createdAt),
    check(
      'growth_cert_checks_ck',
      sql`${t.status} in ('requested', 'recorded', 'passed', 'failed')
        and ${t.jobKind} in ('project', 'quick_job')
        and (${t.result} is null or ${t.result} in ('pass', 'fail'))
        and (${t.status} = 'requested' or (${t.result} is not null and ${t.recordedBy} is not null))
        and (${t.status} not in ('passed', 'failed') or (${t.decidedBy} is not null and ${t.decidedBy} <> ${t.recordedBy}))`,
    ),
  ],
);

/** A business's badge for a course, from a passed test and a confirmed passed check (B6). */
export const growthCertBadges = pgTable(
  'growth_cert_badges',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    courseCode: text('course_code')
      .notNull()
      .references(() => growthCertCourses.code),
    title: text('title').notNull(),
    trade: text('trade'),
    attemptId: text('attempt_id')
      .notNull()
      .references(() => growthCertAttempts.id),
    checkId: text('check_id')
      .notNull()
      .references(() => growthCertChecks.id),
    earnedBy: text('earned_by').notNull(),
    issuedAt: ts('issued_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    status: text('status').$type<BadgeStatus>().notNull(),
  },
  (t) => [
    uniqueIndex('growth_cert_badges_check_uq').on(t.checkId),
    uniqueIndex('growth_cert_badges_active_uq')
      .on(t.orgId, t.courseCode)
      .where(sql`${t.status} = 'active'`),
    index('growth_cert_badges_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'active'`),
    check(
      'growth_cert_badges_ck',
      sql`${t.status} in ('active', 'expired') and ${t.expiresAt} > ${t.issuedAt}`,
    ),
  ],
);

export type CertCourse = typeof growthCertCourses.$inferSelect;
export type CertAttempt = typeof growthCertAttempts.$inferSelect;
export type CertCheck = typeof growthCertChecks.$inferSelect;
export type CertBadge = typeof growthCertBadges.$inferSelect;
