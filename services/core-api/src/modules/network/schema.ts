// Vendor & Seller Network tables (docs/design/network.md §2). PAN, findings and consent records
// are personal data: masked in audit and logs, findings shown only to network:manage (I6). The PAN,
// findings and review notes are sealed with core-api's data key; the PAN's keyed hash finds it.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  BusinessType,
  GstClassification,
  PartyKind,
  Profession,
  RegisteredAddress,
  WarningReason,
} from './rules';
import type { TurnoverBand } from './supplier-einvoicing-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type PartyStatus = 'draft' | 'in_review' | 'verified' | 'rejected' | 'suspended';
export type CheckStatus = 'requested' | 'pending' | 'clear' | 'adverse' | 'failed' | 'withdrawn';
export type ReviewOutcome = 'cleared' | 'upheld';
/** The business's own check (its owner), or a member's for themselves (pro-team.md T4). */
export type CheckScope = 'party' | 'member';
/**
 * `none` until the payout account opens; then the account's status at Payments, or `outdated` once
 * the business details Payments was given change, until the account is onboarded again.
 */
export type PayoutState =
  'none' | 'created' | 'activated' | 'needs_clarification' | 'suspended' | 'outdated';

/** One row per Identity organisation of kind vendor, seller or trade buyer (trade-accounts.md). */
export const networkParties = pgTable(
  'network_parties',
  {
    orgId: text('org_id').primaryKey(),
    kind: text('kind').$type<PartyKind>().notNull(),
    status: text('status').$type<PartyStatus>().notNull(),
    legalName: text('legal_name').notNull(),
    businessType: text('business_type').$type<BusinessType>().notNull(),
    /** Sealed (an individual's PAN is personal data); `pan_hash` finds an exact PAN. */
    panEnc: text('pan_enc').notNull(),
    panHash: text('pan_hash').notNull(),
    panVerifiedAt: ts('pan_verified_at'),
    panNameMatch: boolean('pan_name_match'),
    gstClassification: text('gst_classification').$type<GstClassification>().notNull(),
    gstin: text('gstin'),
    gstinVerifiedAt: ts('gstin_verified_at'),
    gstStateCode: text('gst_state_code'),
    turnoverDeclaredFy: text('turnover_declared_fy'),
    suppliesMaterials: boolean('supplies_materials').notNull(),
    trades: text('trades').array().notNull(),
    servicePincodes: text('service_pincodes').array().notNull(),
    maxConcurrentJobs: integer('max_concurrent_jobs'),
    /** The GST registration's principal place of business (materials-orders.md C8). */
    registeredAddress: jsonb('registered_address').$type<RegisteredAddress>(),
    /**
     * The party's own customer care, shown beside {Brand}'s support desk wherever a customer sees
     * who supplies (consumer-protection-2026.md CP1); null when it gave none.
     */
    carePhone: text('care_phone'),
    careEmail: text('care_email'),
    /** Its Udyam (MSME) registration number, shown before purchase without a GSTIN (CP3). */
    udyamNumber: text('udyam_number'),
    /** Trade buyers: what the business does (trade-accounts.md §2). */
    profession: text('profession').$type<Profession>(),
    /** Trade buyers and vendors: the tier Ops gave it, priced by Pricing (trade-accounts.md T2). */
    tradeTier: text('trade_tier'),
    /** Why Ops gave the tier, or took it away (Q2); for Ops only. */
    tradeTierNote: text('trade_tier_note'),
    statusNote: text('status_note'),
    verifiedAt: ts('verified_at'),
    payoutStatus: text('payout_status').$type<PayoutState>().notNull().default('none'),
    /** I7: the only bank detail kept here. */
    bankLast4: text('bank_last4'),
    payoutCheckedAt: ts('payout_checked_at'),
    createdBy: text('created_by').notNull(),
    /** Who last sent it for review; they may not approve it (two people per approval). */
    submittedBy: text('submitted_by'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /**
     * Custom fields' values by field name (adaptability.md §6.1, D-ADAPT-9): read and written only
     * through the customise module, which strips what a caller may not read.
     */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    // §6.1: filters by containment; each filterable field also gets an expression index from
    // the activation job (`cfx_…`, not in this schema).
    index('network_parties_custom_gin').using('gin', t.custom),
    check(
      'network_parties_custom_ck',
      sql`jsonb_typeof(${t.custom}) = 'object' and octet_length(${t.custom}::text) <= 131072`,
    ),
    index('network_parties_queue_idx').on(t.status, t.kind, t.updatedAt),
    index('network_parties_pan_hash_idx').on(t.panHash),
    // I3 again in the database: unregistered means a labour-only vendor, or a trade buyer (T5),
    // without a GSTIN.
    check(
      'network_parties_unregistered_ck',
      sql`${t.gstClassification} = 'registered' or (${t.kind} = 'vendor' and ${t.gstin} is null and not ${t.suppliesMaterials}) or (${t.kind} = 'trade_buyer' and ${t.gstin} is null)`,
    ),
    // CP1, CP3: the formats rules.ts checks first (CARE_PHONE_PATTERN, UDYAM_PATTERN).
    check(
      'network_parties_care_phone_ck',
      sql`${t.carePhone} is null or ${t.carePhone} ~ '^\\+?[0-9 -]{8,20}$'`,
    ),
    check(
      'network_parties_care_email_ck',
      sql`${t.careEmail} is null or (char_length(${t.careEmail}) <= 200 and ${t.careEmail} ~ '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$')`,
    ),
    check(
      'network_parties_udyam_number_ck',
      sql`${t.udyamNumber} is null or ${t.udyamNumber} ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$'`,
    ),
    check(
      'network_parties_trade_ck',
      sql`(${t.kind} = 'trade_buyer') = (${t.profession} is not null) and (${t.tradeTier} is null or ${t.kind} in ('trade_buyer', 'vendor'))`,
    ),
  ],
);

/** Background checks, newest wins (design §3). Consent is recorded before the provider call (I1). */
export const backgroundChecks = pgTable(
  'background_checks',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    subjectUserId: text('subject_user_id').notNull(),
    /** A member check never counts for the business's eligibility (pro-team.md T4). */
    scope: text('scope').$type<CheckScope>().notNull().default('party'),
    noticeVersion: text('notice_version').notNull(),
    consentedAt: ts('consented_at').notNull(),
    consentWithdrawnAt: ts('consent_withdrawn_at'),
    provider: text('provider').notNull(),
    /**
     * The provider instance that started it (adaptability.md §8, R3-32): its in-flight calls and
     * webhooks stay with that instance after a switch; null for the environment's default.
     */
    providerInstance: text('provider_instance'),
    providerRef: text('provider_ref'),
    status: text('status').$type<CheckStatus>().notNull(),
    /**
     * When the provider's consent step on the member's verified phone bound them to the subject
     * (pro-team.md T4); a member check without it never clears them.
     */
    subjectBoundAt: ts('subject_bound_at'),
    /** Sealed, as is the review note: both may describe a person's records (I6). */
    findingsEnc: text('findings_enc'),
    reviewOutcome: text('review_outcome').$type<ReviewOutcome>(),
    reviewedBy: text('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    reviewNoteEnc: text('review_note_enc'),
    completedAt: ts('completed_at'),
    validUntil: ts('valid_until'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('background_checks_org_idx').on(t.orgId, t.createdAt),
    index('background_checks_open_idx').on(t.status),
    // At most one open check per party, and one per member of it.
    uniqueIndex('background_checks_one_open_uq')
      .on(t.orgId)
      .where(sql`${t.status} in ('requested', 'pending') and ${t.scope} = 'party'`),
    uniqueIndex('background_checks_member_open_uq')
      .on(t.orgId, t.subjectUserId)
      .where(sql`${t.status} in ('requested', 'pending') and ${t.scope} = 'member'`),
  ],
);

/** A site's supervisor (pro-team.md T5): one current row per project; ended rows are history. */
export const networkSiteSupervisors = pgTable(
  'network_site_supervisors',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    projectId: text('project_id').notNull(),
    userId: text('user_id').notNull(),
    assignedBy: text('assigned_by').notNull(),
    assignedAt: ts('assigned_at').notNull(),
    endedAt: ts('ended_at'),
    endedBy: text('ended_by'),
  },
  (t) => [
    uniqueIndex('network_site_supervisors_current_uq')
      .on(t.projectId)
      .where(sql`${t.endedAt} is null`),
    index('network_site_supervisors_org_idx').on(t.orgId, t.endedAt),
  ],
);

/** A vendor's crew (docs/design/crew-attendance.md C1): workers without accounts, the vendor's. */
export type CrewStatus = 'active' | 'archived';
export const networkCrew = pgTable(
  'network_crew',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    name: text('name').notNull(),
    /** An Indian mobile; erased when the member is archived (C1). */
    phone: text('phone'),
    trade: text('trade').notNull(),
    status: text('status').$type<CrewStatus>().notNull().default('active'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    archivedAt: ts('archived_at'),
    archivedBy: text('archived_by'),
  },
  (t) => [
    index('network_crew_org_idx').on(t.orgId, t.status),
    check('network_crew_status_ck', sql`${t.status} in ('active', 'archived')`),
    // C1: an archived member's phone is erased.
    check('network_crew_archived_phone_ck', sql`${t.status} <> 'archived' or ${t.phone} is null`),
  ],
);

/** A vendor's public profile (docs/design/pro-app.md §2, V7): shown only while published. */
export const networkProfiles = pgTable(
  'network_profiles',
  {
    orgId: text('org_id')
      .primaryKey()
      .references(() => networkParties.orgId),
    slug: text('slug').notNull(),
    displayName: text('display_name').notNull(),
    about: text('about').notNull(),
    sinceYear: integer('since_year'),
    published: boolean('published').notNull().default(false),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('network_profiles_slug_uq').on(t.slug),
    check(
      'network_profiles_ck',
      sql`char_length(${t.about}) <= 1000 and ${t.slug} ~ '^[a-z0-9](-?[a-z0-9]){2,40}$'`,
    ),
  ],
);

/** The photos on a vendor's portfolio: its own public `portfolio_photo` media (V7). */
export const networkPortfolioItems = pgTable(
  'network_portfolio_items',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    mediaId: text('media_id').notNull(),
    caption: text('caption').notNull(),
    trade: text('trade'),
    position: integer('position').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('network_portfolio_media_uq').on(t.mediaId),
    index('network_portfolio_org_idx').on(t.orgId, t.position),
    check('network_portfolio_caption_ck', sql`char_length(${t.caption}) <= 140`),
  ],
);

/** Ops' warnings to a vendor or seller (ops-operations.md §2); append-only. */
export const networkWarnings = pgTable(
  'network_warnings',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    reason: text('reason').$type<WarningReason>().notNull(),
    note: text('note').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('network_warnings_org_idx').on(t.orgId, t.createdAt),
    check(
      'network_warnings_ck',
      sql`${t.reason} in ('quality', 'conduct', 'delay', 'documents', 'other') and char_length(${t.note}) between 3 and 500`,
    ),
  ],
);

/** How an authority was accepted: by its owner, signed in, ticking it in Pro (TC-08). */
export type AuthorityMethod = 'click_through';

/**
 * A business's written authority for the platform to issue its tax invoices on its behalf (TC-08,
 * invoices-and-tax.md §1a): who accepted which version of the text, when, and the request that
 * carried it. Append-only (a trigger refuses changes); a new version is a new row. The text's
 * SHA-256 and the register row it came from fix exactly what was accepted.
 */
export const networkInvoicingAuthorities = pgTable(
  'network_invoicing_authorities',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    version: text('version').notNull(),
    textSha256: text('text_sha256').notNull(),
    /** The register row the text was read from; null: the shipped default. */
    textRowId: text('text_row_id'),
    acceptedBy: text('accepted_by').notNull(),
    acceptedAt: ts('accepted_at').notNull(),
    method: text('method').$type<AuthorityMethod>().notNull(),
    requestId: text('request_id'),
    /**
     * FG-06 (seller-invoicing.md §2.1): the withdrawals before it. Only acceptances of the
     * business's current round (its number of withdrawals) authorise; 0 for every earlier row.
     */
    round: integer('round').notNull().default(0),
  },
  (t) => [
    uniqueIndex('network_invoicing_authorities_round_uq').on(
      t.orgId,
      t.version,
      t.textSha256,
      t.round,
    ),
    index('network_invoicing_authorities_org_idx').on(t.orgId, t.acceptedAt),
    check(
      'network_invoicing_authorities_ck',
      sql`${t.method} in ('click_through') and ${t.textSha256} ~ '^[0-9a-f]{64}$' and char_length(${t.version}) between 1 and 40`,
    ),
  ],
);

/**
 * The owner's withdrawal of its invoicing authority (FG-06, seller-invoicing.md §2.1): the round
 * it ends, who, when, why (optional) and the request. Append-only (a trigger refuses changes); one
 * per round, so a second withdrawal before accepting again changes nothing.
 */
export const networkInvoicingAuthorityRevocations = pgTable(
  'network_invoicing_authority_revocations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    round: integer('round').notNull(),
    reason: text('reason'),
    revokedBy: text('revoked_by').notNull(),
    revokedAt: ts('revoked_at').notNull(),
    requestId: text('request_id'),
  },
  (t) => [
    uniqueIndex('network_invoicing_authority_revocations_round_uq').on(t.orgId, t.round),
    check(
      'network_invoicing_authority_revocations_ck',
      sql`${t.round} >= 0 and (${t.reason} is null or char_length(${t.reason}) between 1 and 500)`,
    ),
  ],
);

/**
 * A supplier's declared aggregate turnover band (FG-06, seller-invoicing.md §3.2): the highest in
 * any financial year since 2017-18, which decides whether its documents need an IRN. Append-only;
 * the latest is in force, the rest is its history.
 */
export const networkEinvoicingDeclarations = pgTable(
  'network_einvoicing_declarations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    turnoverBand: text('turnover_band').$type<TurnoverBand>().notNull(),
    declaredBy: text('declared_by').notNull(),
    declaredAt: ts('declared_at').notNull(),
    requestId: text('request_id'),
  },
  (t) => [
    index('network_einvoicing_declarations_org_idx').on(t.orgId, t.declaredAt),
    check(
      'network_einvoicing_declarations_ck',
      sql`${t.turnoverBand} in ('upto_5cr', '5cr_to_10cr', '10cr_to_20cr', '20cr_to_50cr', '50cr_to_100cr', '100cr_to_500cr', 'above_500cr')`,
    ),
  ],
);

/** A licence's review: sent by the business, then verified or rejected by Ops (TC-06). */
export type LicenceStatus = 'submitted' | 'verified' | 'rejected';

/**
 * A business's licences and registrations a service line requires (TC-06,
 * docs/design/service-licences.md SL1): a RERA agent registration, a PSARA licence, a contractor's
 * or an electrical contractor's licence, insurance. One per kind, and per state for a kind held
 * per state (`network.licences.kinds`); a change sends it back for review. Its copy is the
 * business's own `kyc_document` media.
 */
export const networkLicences = pgTable(
  'network_licences',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    /** A kind's code in `network.licences.kinds`. */
    kind: text('kind').notNull(),
    number: text('number').notNull(),
    /** The two-digit GST state code for a kind held per state (RERA, PSARA); else null. */
    stateCode: text('state_code'),
    /** The last day it is in force, in IST; null when it has none. */
    validUntil: date('valid_until', { mode: 'string' }),
    mediaId: text('media_id'),
    status: text('status').$type<LicenceStatus>().notNull(),
    reviewNote: text('review_note'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('network_licences_kind_uq').on(t.orgId, t.kind, sql`coalesce(${t.stateCode}, '')`),
    index('network_licences_queue_idx').on(t.status, t.updatedAt),
    check(
      'network_licences_ck',
      sql`${t.status} in ('submitted', 'verified', 'rejected') and ${t.kind} ~ '^[a-z][a-z0-9_]{1,39}$' and char_length(${t.number}) between 1 and 60 and (${t.stateCode} is null or ${t.stateCode} ~ '^[0-9]{2}$') and (${t.reviewNote} is null or char_length(${t.reviewNote}) <= 500) and (${t.status} = 'submitted') = (${t.reviewedAt} is null)`,
    ),
  ],
);

export type TradeStatus = 'active' | 'archived';

/**
 * Trades vendors offer, as data Ops add to (services-and-pages.md, D38). `house_keeping` is the
 * CGST s.9(5) reading (compliance §5.3): only those trades take unregistered vendors, and only
 * `network:trades:classify` sets it, with the reading as its note. A code is never changed or
 * deleted (S1); an archived trade takes no new vendors or services.
 */
export const networkTrades = pgTable(
  'network_trades',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    houseKeeping: boolean('house_keeping').notNull().default(false),
    classifiedNote: text('classified_note'),
    status: text('status').$type<TradeStatus>().notNull().default('active'),
    position: integer('position').notNull().default(0),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('network_trades_order_idx').on(t.status, t.position),
    check(
      'network_trades_ck',
      sql`${t.code} ~ '^[a-z][a-z0-9_]{1,39}$' and ${t.status} in ('active', 'archived') and char_length(${t.name}) between 2 and 60 and (${t.description} is null or char_length(${t.description}) <= 300)`,
    ),
  ],
);
