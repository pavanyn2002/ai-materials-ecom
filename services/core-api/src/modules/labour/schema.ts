// Labour hiring's tables (docs/design/labour-hiring.md §2). Money is whole paise (bigint), dates
// are India dates (`YYYY-MM-DD` text, as crew attendance keeps them), ids are prefixed ULIDs. No
// column references another module's table: a crew member, a project, a city and a trade are
// plain ids and codes, read through ports. A worker's identity is a document kind and its last
// four characters only (L2). Migrations 0204 (profiles, needs, hires) and 0205 (wages).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { LicenceStatus } from './contract-labour-rules';
import type {
  DateWindow,
  DocumentType,
  HireStatus,
  LineStatus,
  NeedStatus,
  PayoutMode,
  ProfileKind,
  ProfileStatus,
  Rates,
  RateSource,
  RunStatus,
  WorkerLevel,
} from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });
const ISO_DATE = (column: unknown) => sql`${column} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;

/** A worker's profile (kept by the business that has them on its roster) or a contractor's own. */
export const labourProfiles = pgTable(
  'labour_profiles',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    kind: text('kind').$type<ProfileKind>().notNull(),
    /** A worker's crew member in Network's roster (L3); null for a contractor's profile. */
    crewId: text('crew_id'),
    level: text('level').$type<WorkerLevel>(),
    trades: text('trades').array().notNull(),
    skills: text('skills').array().notNull(),
    cities: text('cities').array().notNull(),
    /** City slug to paise a day. */
    rates: jsonb('rates').$type<Rates>().notNull(),
    /** A contractor's headcount it can supply. */
    capacity: integer('capacity'),
    /** Windows the worker cannot work. */
    away: jsonb('away').$type<DateWindow[]>().notNull(),
    /** L2: a kind and four characters, never the number. */
    docType: text('doc_type').$type<DocumentType>(),
    docLast4: text('doc_last4'),
    identityCheckedBy: text('identity_checked_by'),
    identityCheckedAt: ts('identity_checked_at'),
    published: boolean('published').notNull(),
    /** wage-payouts.md W2: how the worker is paid, masked; the details are Payments' alone. */
    payoutMethod: text('payout_method').$type<'upi' | 'bank'>(),
    payoutMasked: text('payout_masked'),
    payoutIfsc: text('payout_ifsc'),
    beneficiaryRef: text('beneficiary_ref'),
    /** W6: the slip's language and channel. */
    language: text('language').$type<'en' | 'hi' | 'kn'>().notNull().default('en'),
    slipChannel: text('slip_channel')
      .$type<'sms' | 'whatsapp' | 'none'>()
      .notNull()
      .default('none'),
    /** W7: welfare-board and e-Shram registration, four characters and a date each. */
    welfareState: text('welfare_state'),
    welfareLast4: text('welfare_last4'),
    welfareOn: text('welfare_on'),
    eshramLast4: text('eshram_last4'),
    eshramOn: text('eshram_on'),
    status: text('status').$type<ProfileStatus>().notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    archivedAt: ts('archived_at'),
  },
  (t) => [
    uniqueIndex('labour_profiles_crew_uq')
      .on(t.orgId, t.crewId)
      .where(sql`${t.crewId} is not null`),
    uniqueIndex('labour_profiles_contractor_uq')
      .on(t.orgId)
      .where(sql`${t.kind} = 'contractor'`),
    index('labour_profiles_org_idx').on(t.orgId, t.kind, t.status),
    index('labour_profiles_market_idx')
      .on(t.published, t.status)
      .where(sql`${t.published}`),
    check(
      'labour_profiles_ck',
      sql`${t.kind} in ('worker', 'contractor') and ${t.status} in ('active', 'archived') and (${t.kind} = 'worker') = (${t.crewId} is not null) and (${t.kind} = 'worker') = (${t.level} is not null) and (${t.level} is null or ${t.level} in ('unskilled', 'semi_skilled', 'skilled', 'highly_skilled')) and (${t.kind} = 'contractor' or (${t.capacity} is null and not ${t.published})) and (${t.capacity} is null or ${t.capacity} between 1 and 10000) and cardinality(${t.trades}) between 1 and 20 and cardinality(${t.skills}) <= 100 and cardinality(${t.cities}) <= 100 and jsonb_typeof(${t.rates}) = 'object' and jsonb_typeof(${t.away}) = 'array' and jsonb_array_length(${t.away}) <= 24 and ${t.version} >= 1`,
    ),
    // L2: a document is a kind and exactly four characters, noted with who and when; none once archived.
    check(
      'labour_profiles_identity_ck',
      sql`(${t.payoutMethod} is null) = (${t.beneficiaryRef} is null) and (${t.payoutMethod} is null) = (${t.payoutMasked} is null) and (${t.payoutMethod} is null or ${t.payoutMethod} in ('upi', 'bank')) and (${t.payoutMethod} = 'bank') = (${t.payoutIfsc} is not null) and ${t.language} in ('en', 'hi', 'kn') and ${t.slipChannel} in ('sms', 'whatsapp', 'none') and (${t.welfareLast4} is null) = (${t.welfareOn} is null) and (${t.welfareLast4} is null) = (${t.welfareState} is null) and (${t.welfareLast4} is null or ${t.welfareLast4} ~ '^[A-Z0-9]{4}$') and (${t.eshramLast4} is null) = (${t.eshramOn} is null) and (${t.eshramLast4} is null or ${t.eshramLast4} ~ '^[A-Z0-9]{4}$') and (${t.docType} is null) = (${t.docLast4} is null) and (${t.docType} is null) = (${t.identityCheckedAt} is null) and (${t.identityCheckedAt} is null) = (${t.identityCheckedBy} is null) and (${t.docType} is null or ${t.docType} in ('aadhaar', 'pan', 'voter_id', 'driving_licence', 'passport')) and (${t.docLast4} is null or ${t.docLast4} ~ '^[A-Z0-9]{4}$') and (${t.status} = 'active' or ${t.docType} is null)`,
    ),
  ],
);

/** A need: workers of a trade for dates at a site, filled from the business's own roster. */
export const labourNeeds = pgTable(
  'labour_needs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    trade: text('trade').notNull(),
    minLevel: text('min_level').$type<WorkerLevel>(),
    headcount: integer('headcount').notNull(),
    city: text('city').notNull(),
    projectId: text('project_id'),
    /** The site in words: an address, never a person. */
    siteLabel: text('site_label').notNull(),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    offeredRatePaise: paise('offered_rate_paise'),
    note: text('note'),
    status: text('status').$type<NeedStatus>().notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
  },
  (t) => [
    index('labour_needs_org_idx').on(t.orgId, t.status, t.fromDate),
    check(
      'labour_needs_ck',
      sql`${t.status} in ('open', 'filled', 'cancelled') and ${t.headcount} between 1 and 5000 and ${t.fromDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.toDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.fromDate} <= ${t.toDate} and char_length(${t.siteLabel}) between 2 and 160 and (${t.note} is null or char_length(${t.note}) <= 500) and (${t.minLevel} is null or ${t.minLevel} in ('unskilled', 'semi_skilled', 'skilled', 'highly_skilled')) and (${t.offeredRatePaise} is null or ${t.offeredRatePaise} > 0) and (${t.closedAt} is null) = (${t.closedBy} is null) and (${t.status} = 'cancelled') = (${t.closedAt} is not null) and ${t.version} >= 1`,
    ),
  ],
);

/** A hire: a roster worker against a need, from and to dates at a day rate. */
export const labourHires = pgTable(
  'labour_hires',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    needId: text('need_id').notNull(),
    profileId: text('profile_id').notNull(),
    crewId: text('crew_id').notNull(),
    city: text('city').notNull(),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    /** The last day covered once the hire is ended early (never after `to_date`). */
    endedOn: text('ended_on'),
    dayRatePaise: paise('day_rate_paise').notNull(),
    rateSource: text('rate_source').$type<RateSource>().notNull(),
    status: text('status').$type<HireStatus>().notNull(),
    /** The codes the hire went ahead with, e.g. BELOW_MINIMUM_WAGE. */
    warnings: text('warnings').array().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    endedBy: text('ended_by'),
    endedAt: ts('ended_at'),
    endReason: text('end_reason'),
  },
  (t) => [
    uniqueIndex('labour_hires_active_uq')
      .on(t.needId, t.profileId)
      .where(sql`${t.status} = 'active'`),
    index('labour_hires_profile_idx').on(t.orgId, t.profileId, t.status),
    index('labour_hires_crew_idx').on(t.orgId, t.crewId),
    check(
      'labour_hires_ck',
      sql`${t.status} in ('active', 'ended') and ${t.rateSource} in ('agreed', 'need', 'profile') and ${t.dayRatePaise} > 0 and ${t.fromDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.toDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.fromDate} <= ${t.toDate} and (${t.endedOn} is null or (${t.endedOn} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.endedOn} <= ${t.toDate})) and (${t.status} = 'ended') = (${t.endedAt} is not null) and (${t.endedAt} is null) = (${t.endedBy} is null) and (${t.endReason} is null or char_length(${t.endReason}) <= 500)`,
    ),
  ],
);

/** A wage run: a period's attendance priced, then approved and paid (L5 to L7). */
export const labourWageRuns = pgTable(
  'labour_wage_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    status: text('status').$type<RunStatus>().notNull(),
    /** Fixed at approval. */
    payoutMode: text('payout_mode').$type<PayoutMode>(),
    /** The statutory values read, with their date, so the run can always be explained. */
    terms: jsonb('terms').$type<Record<string, unknown>>().notNull(),
    /** Minimum wage, PF, ESI and the labour levy heads' checks. */
    checks: jsonb('checks').$type<Record<string, unknown>>().notNull(),
    /** L5: attendance on days no hire covers. */
    unmatched: jsonb('unmatched').$type<{ date: string; crewCount: number }[]>().notNull(),
    grossPaise: paise('gross_paise').notNull(),
    employeePfPaise: paise('employee_pf_paise').notNull(),
    employeeEsiPaise: paise('employee_esi_paise').notNull(),
    netPaise: paise('net_paise').notNull(),
    employerPfPaise: paise('employer_pf_paise').notNull(),
    employerEsiPaise: paise('employer_esi_paise').notNull(),
    /** wage-payouts.md W5: advances its lines recovered. */
    advancePaise: paise('advance_paise')
      .notNull()
      .default(sql`0`),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    approvedBy: text('approved_by'),
    approvedAt: ts('approved_at'),
    /** The reference the payout port answered with (platform mode). */
    handedOffRef: text('handed_off_ref'),
  },
  (t) => [
    index('labour_wage_runs_org_idx').on(t.orgId, t.status, t.createdAt),
    check(
      'labour_wage_runs_ck',
      sql`${t.status} in ('draft', 'approved', 'paid', 'void') and (${t.payoutMode} is null or ${t.payoutMode} in ('record', 'platform')) and ${t.fromDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.toDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.fromDate} <= ${t.toDate} and ${t.grossPaise} >= 0 and ${t.advancePaise} >= 0 and ${t.netPaise} = ${t.grossPaise} - ${t.employeePfPaise} - ${t.employeeEsiPaise} - ${t.advancePaise} and (${t.approvedAt} is null) = (${t.approvedBy} is null) and (${t.status} in ('draft', 'void')) = (${t.approvedAt} is null) and (${t.status} in ('draft', 'void')) = (${t.payoutMode} is null) and ${t.version} >= 1`,
    ),
  ],
);

/** One worker's line in a run; never a name, only the profile and crew ids (L8). */
export const labourWageLines = pgTable(
  'labour_wage_lines',
  {
    id: text('id').primaryKey(),
    runId: text('run_id').notNull(),
    orgId: text('org_id').notNull(),
    profileId: text('profile_id').notNull(),
    crewId: text('crew_id').notNull(),
    days: integer('days').notNull(),
    /** FG-27 (attendance-detail.md AD6): half days among `days`, overtime and its pay (in gross). */
    halfDays: integer('half_days').notNull().default(0),
    overtimeMinutes: integer('overtime_minutes').notNull().default(0),
    overtimePaise: paise('overtime_paise')
      .notNull()
      .default(sql`0`),
    grossPaise: paise('gross_paise').notNull(),
    lowestRatePaise: paise('lowest_rate_paise').notNull(),
    employeePfPaise: paise('employee_pf_paise').notNull(),
    employeeEsiPaise: paise('employee_esi_paise').notNull(),
    netPaise: paise('net_paise').notNull(),
    employerPfPaise: paise('employer_pf_paise').notNull(),
    employerEsiPaise: paise('employer_esi_paise').notNull(),
    /** wage-payouts.md W5: advances recovered from this line, taken off its net. */
    advancePaise: paise('advance_paise')
      .notNull()
      .default(sql`0`),
    flags: text('flags').array().notNull(),
    /** Each day's date, hire, project and rate. */
    dayDetail: jsonb('day_detail')
      .$type<
        {
          date: string;
          hireId: string;
          projectId: string;
          ratePaise: string;
          halfDay?: boolean;
          overtimeMinutes?: number;
        }[]
      >()
      .notNull(),
    payoutStatus: text('payout_status').$type<LineStatus>().notNull(),
    payoutRef: text('payout_ref'),
    paidBy: text('paid_by'),
    paidAt: ts('paid_at'),
  },
  (t) => [
    uniqueIndex('labour_wage_lines_run_uq').on(t.runId, t.profileId),
    index('labour_wage_lines_crew_idx').on(t.orgId, t.crewId),
    check(
      'labour_wage_lines_ck',
      sql`${t.days} >= 1 and ${t.halfDays} between 0 and ${t.days} and ${t.overtimeMinutes} >= 0 and ${t.overtimePaise} between 0 and ${t.grossPaise} and ${t.grossPaise} >= 0 and ${t.advancePaise} >= 0 and ${t.netPaise} >= 0 and ${t.netPaise} = ${t.grossPaise} - ${t.employeePfPaise} - ${t.employeeEsiPaise} - ${t.advancePaise} and ${t.payoutStatus} in ('pending', 'awaiting_payment', 'handed_off', 'paid', 'failed') and (${t.paidAt} is null) = (${t.paidBy} is null) and (${t.payoutStatus} = 'paid') = (${t.paidAt} is not null) and jsonb_typeof(${t.dayDetail}) = 'array'`,
    ),
  ],
);

/** L5: a worker's day is paid once, ever: the claim a run makes on it, freed only by a void. */
export const labourWageDays = pgTable(
  'labour_wage_days',
  {
    orgId: text('org_id').notNull(),
    crewId: text('crew_id').notNull(),
    workDate: text('work_date').notNull(),
    runId: text('run_id').notNull(),
    lineId: text('line_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.crewId, t.workDate] }),
    index('labour_wage_days_run_idx').on(t.runId),
    check('labour_wage_days_ck', ISO_DATE(t.workDate)),
  ],
);

export type LabourProfile = typeof labourProfiles.$inferSelect;
export type LabourNeed = typeof labourNeeds.$inferSelect;
export type LabourHire = typeof labourHires.$inferSelect;
export type LabourWageRun = typeof labourWageRuns.$inferSelect;
export type LabourWageLine = typeof labourWageLines.$inferSelect;

/** W6: a line's wage slip, sent once per channel; the phone and the text are never kept. */
export const labourWageSlips = pgTable(
  'labour_wage_slips',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    runId: text('run_id').notNull(),
    lineId: text('line_id').notNull(),
    channel: text('channel').$type<'sms' | 'whatsapp'>().notNull(),
    language: text('language').$type<'en' | 'hi' | 'kn'>().notNull(),
    status: text('status').$type<'sent' | 'failed'>().notNull(),
    providerRef: text('provider_ref'),
    /** The sends tried: 1, then one more for each resend of a failed slip (W8). */
    attempts: integer('attempts').notNull().default(1),
    sentBy: text('sent_by').notNull(),
    sentAt: ts('sent_at').notNull(),
  },
  (t) => [
    uniqueIndex('labour_wage_slips_line_uq').on(t.lineId, t.channel),
    index('labour_wage_slips_run_idx').on(t.runId),
    check(
      'labour_wage_slips_ck',
      sql`${t.channel} in ('sms', 'whatsapp') and ${t.language} in ('en', 'hi', 'kn') and ${t.status} in ('sent', 'failed') and ${t.attempts} >= 1`,
    ),
  ],
);
export type LabourWageSlip = typeof labourWageSlips.$inferSelect;

/**
 * W5: an advance a business gave a worker against wages, recovered from the worker's later wage
 * lines. `recovered_paise` is what non-void runs took back; never more than the amount.
 */
export const labourAdvances = pgTable(
  'labour_advances',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    profileId: text('profile_id').notNull(),
    amountPaise: paise('amount_paise').notNull(),
    recoveredPaise: paise('recovered_paise')
      .notNull()
      .default(sql`0`),
    givenOn: text('given_on').notNull(),
    status: text('status').$type<'open' | 'recovered' | 'cancelled'>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    cancelledBy: text('cancelled_by'),
    cancelledAt: ts('cancelled_at'),
  },
  (t) => [
    index('labour_advances_profile_idx').on(t.orgId, t.profileId, t.status),
    check(
      'labour_advances_ck',
      sql`${t.amountPaise} > 0 and ${t.recoveredPaise} >= 0 and ${t.recoveredPaise} <= ${t.amountPaise} and ${t.status} in ('open', 'recovered', 'cancelled') and (${t.status} = 'recovered') = (${t.recoveredPaise} = ${t.amountPaise}) and (${t.status} = 'cancelled') = (${t.cancelledAt} is not null) and (${t.cancelledAt} is null) = (${t.cancelledBy} is null) and (${t.status} <> 'cancelled' or ${t.recoveredPaise} = 0) and ${ISO_DATE(t.givenOn)}`,
    ),
  ],
);
export type LabourAdvance = typeof labourAdvances.$inferSelect;

/** W5: what one wage line took back of one advance; removed with its run's void. */
export const labourAdvanceRecoveries = pgTable(
  'labour_advance_recoveries',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    advanceId: text('advance_id').notNull(),
    runId: text('run_id').notNull(),
    lineId: text('line_id').notNull(),
    amountPaise: paise('amount_paise').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('labour_advance_recoveries_uq').on(t.advanceId, t.lineId),
    index('labour_advance_recoveries_run_idx').on(t.runId),
    check('labour_advance_recoveries_ck', sql`${t.amountPaise} > 0`),
  ],
);
export type LabourAdvanceRecovery = typeof labourAdvanceRecoveries.$inferSelect;

/**
 * FG-08 (contract-labour.md §3, migration 0229): a labour contractor's licence under the OSH Code
 * 2020, as the business recorded it: its number, the state that issued it, the days it is in force
 * and the most workers it allows. A business's own record; withdrawn, never deleted. No personal
 * data.
 */
export const labourContractorLicences = pgTable(
  'labour_contractor_licences',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    number: text('number').notNull(),
    /** The GST code of the issuing state (`29` Karnataka), as Cities' registry keeps it. */
    stateCode: text('state_code').notNull(),
    validFrom: text('valid_from').notNull(),
    validUntil: text('valid_until').notNull(),
    headcountLimit: integer('headcount_limit').notNull(),
    status: text('status').$type<LicenceStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    withdrawnBy: text('withdrawn_by'),
    withdrawnAt: ts('withdrawn_at'),
  },
  (t) => [
    index('labour_contractor_licences_org_idx').on(t.orgId, t.status),
    // One live record of a number in a state per business.
    uniqueIndex('labour_contractor_licences_number_uq')
      .on(t.orgId, t.stateCode, t.number)
      .where(sql`${t.status} = 'active'`),
    check(
      'labour_contractor_licences_ck',
      sql`${t.status} in ('active', 'withdrawn') and char_length(${t.number}) between 1 and 60 and ${t.stateCode} ~ '^[0-9]{2}$' and ${t.validFrom} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.validUntil} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and ${t.validFrom} <= ${t.validUntil} and ${t.headcountLimit} between 1 and 100000 and (${t.status} = 'withdrawn') = (${t.withdrawnAt} is not null) and (${t.withdrawnAt} is null) = (${t.withdrawnBy} is null)`,
    ),
  ],
);

export type LabourContractorLicence = typeof labourContractorLicences.$inferSelect;
