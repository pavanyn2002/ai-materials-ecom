// Projects tables (docs/design/projects.md §2). The request's scope and answers may hold personal
// data and are never logged; the site's address stays in Identity, with its city and pincode
// copied for matching.
import type { MilestoneStatus } from '@platform/contracts/statuses';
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
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { ItemRef } from '../customise';
import type { ReportContent, Survey } from './inspection-survey';
import type { ProjectPlan } from './plan-rules';
import type { LapseCause, RevisionPhase, RevisionReason, RevisionStatus } from './revision-rules';
import type { ProjectPath, ProjectSource, ProjectStatus } from './rules';
import type { StatementWire, TerminationCause } from './termination-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** What the customer told us (Q3). */
export interface ProjectRequest {
  scope: string;
  budgetBand: string;
  timeline: string;
  propertyType: string;
  answers: Record<string, string>;
}

export const projects = pgTable(
  'projects',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    leadId: text('lead_id'),
    serviceCode: text('service_code').notNull(),
    path: text('path').$type<ProjectPath>().notNull(),
    packageQuoteId: text('package_quote_id'),
    addressId: text('address_id').notNull(),
    city: text('city').notNull(),
    pincode: text('pincode').notNull(),
    request: jsonb('request').$type<ProjectRequest>().notNull(),
    photoIds: text('photo_ids').array().notNull(),
    /**
     * The customer's documents (PDF `attachment` uploads) or photos sent with the request (TP-11,
     * §15): media ids, the setting `projects.request.max_attachments` at most.
     */
    attachmentIds: text('attachment_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: text('status').$type<ProjectStatus>().notNull(),
    cancelReason: text('cancel_reason'),
    /** When the handover's release completed it (milestones.md M5); null before TP-09. */
    completedAt: ts('completed_at'),
    /** When the review reminder's sweep took it (reviews.md Q3): once per project. */
    reviewRemindedAt: ts('review_reminded_at'),
    vendorOrgId: text('vendor_org_id'),
    acceptedQuoteId: text('accepted_quote_id'),
    /** Ops' plan for this project (milestone-plans.md §2); null takes the service's default. */
    plan: jsonb('plan').$type<
      ProjectPlan & {
        /** Set when the contract froze it: where the contracted plan came from (L3). */
        source?: 'project' | 'service';
        updatedBy: string;
        updatedAt: string;
      }
    >(),
    /**
     * The stage template revision it was requested under (adaptability.md §5.1, A3); null: the
     * shipped template (today's flow), as for every project before R3-20.
     */
    stageTemplate: jsonb('stage_template').$type<ItemRef>(),
    /**
     * How the project came (vendor-workspaces.md §2, TV-02): `operator` (a request Ops match; every
     * project before 0213), `vendor_brought` (a vendor's own client joined its workspace),
     * `directory` (the workspace came from an enquiry through the directory, public-directory.md
     * D8). Set once.
     */
    source: text('source').$type<ProjectSource>().notNull().default('operator'),
    /** Milestones are paid through the platform's escrow; off, the client pays the vendor (W6). */
    escrow: boolean('escrow').notNull().default(true),
    version: integer('version').notNull(),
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
    index('projects_custom_gin').using('gin', t.custom),
    check(
      'projects_custom_ck',
      sql`jsonb_typeof(${t.custom}) = 'object' and octet_length(${t.custom}::text) <= 131072`,
    ),
    check('projects_attachments_ck', sql`cardinality(${t.attachmentIds}) <= 20`),
    check('projects_source_ck', sql`${t.source} in ('operator', 'vendor_brought', 'directory')`),
    // A city-scoped queue's PIN prefix condition (cities.md C7, L3).
    index('projects_pincode_idx').on(t.pincode.op('text_pattern_ops')),
    index('projects_customer_idx').on(t.customerId, t.createdAt),
    index('projects_status_idx').on(t.status, t.createdAt),
    // The review reminder's sweep: completed projects not yet taken (TP-09).
    index('projects_review_reminder_idx')
      .on(t.completedAt)
      .where(sql`${t.status} = 'completed' and ${t.reviewRemindedAt} is null`),
    // A lead's projects (§12, TP-14): the live one a handoff looks for, and the lead page's list.
    index('projects_lead_idx').on(t.leadId, t.createdAt),
    // A vendor's projects (its public page's count, its scorecard: vendor-scorecards.md §2).
    index('projects_vendor_idx').on(t.vendorOrgId, t.status),
    // A package quote prices one project.
    uniqueIndex('projects_package_quote_uq')
      .on(t.packageQuoteId)
      .where(sql`${t.packageQuoteId} is not null and ${t.status} <> 'cancelled'`),
  ],
);

/**
 * A project's internal owner (projects.md §11, TP-13): the staff member accountable for it after
 * presales. At most one current row per project; a change ends it and opens the next, so ended
 * rows are the history. Staff's work records, never the customer's personal data.
 */
export const projectOwners = pgTable(
  'project_owners',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    staffUserId: text('staff_user_id').notNull(),
    /** Why they were named, in the assigner's words. */
    reason: text('reason').notNull(),
    assignedBy: text('assigned_by').notNull(),
    assignedAt: ts('assigned_at').notNull(),
    endedAt: ts('ended_at'),
    endedBy: text('ended_by'),
    /** Why it ended: the next assignment's reason, or the one given on ending it. */
    endReason: text('end_reason'),
  },
  (t) => [
    uniqueIndex('project_owners_current_uq')
      .on(t.projectId)
      .where(sql`${t.endedAt} is null`),
    index('project_owners_project_idx').on(t.projectId, t.assignedAt),
    index('project_owners_staff_idx').on(t.staffUserId, t.endedAt),
    check(
      'project_owners_ck',
      sql`char_length(${t.reason}) between 3 and 500
        and (${t.endedAt} is null) = (${t.endedBy} is null)
        and (${t.endedAt} is null) = (${t.endReason} is null)
        and (${t.endReason} is null or char_length(${t.endReason}) between 3 and 500)
        and (${t.endedAt} is null or ${t.endedAt} >= ${t.assignedAt})`,
    ),
  ],
);

/** Inspection reports: a filled inspection checklist. The latest submitted counts. */
export const projectInspections = pgTable(
  'project_inspections',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    bookingId: text('booking_id'),
    checklistKey: text('checklist_key').notNull(),
    checklistVersion: integer('checklist_version').notNull(),
    answers: jsonb('answers').$type<Record<string, unknown>>().notNull(),
    /** Every required item answered, of the right kind. */
    complete: boolean('complete').notNull(),
    problems: jsonb('problems').$type<{ key: string; problem: string }[]>().notNull(),
    submittedBy: text('submitted_by').notNull(),
    submittedAt: ts('submitted_at').notNull(),
    /** The device's id for a report sent from field mode: a replay files it once (F1). */
    clientId: text('client_id'),
    requestHash: text('request_hash'),
    /** The room survey (inspection-reports.md §2); null for reports filed without one. */
    survey: jsonb('survey').$type<Survey>(),
  },
  (t) => [
    index('project_inspections_project_idx').on(t.projectId, t.submittedAt),
    uniqueIndex('project_inspections_client_uq').on(t.projectId, t.clientId),
  ],
);

export type InspectionReportStatus = 'draft' | 'approved';

/**
 * An inspection's written report (inspection-reports.md §2, §3): a draft staff edit, then approved
 * and frozen (R1, a trigger), when its PDF is requested once.
 */
export const projectInspectionReports = pgTable(
  'project_inspection_reports',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    inspectionId: text('inspection_id')
      .notNull()
      .references(() => projectInspections.id),
    status: text('status').$type<InspectionReportStatus>().notNull(),
    content: jsonb('content').$type<ReportContent>().notNull(),
    /** The AI gateway call it began as (R3), with its model and prompt version. */
    aiCallId: text('ai_call_id'),
    aiModel: text('ai_model'),
    aiPromptVersion: text('ai_prompt_version'),
    pdfMediaId: text('pdf_media_id'),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
    approvedBy: text('approved_by'),
    approvedAt: ts('approved_at'),
  },
  (t) => [
    uniqueIndex('project_inspection_reports_inspection_uq').on(t.inspectionId),
    index('project_inspection_reports_project_idx').on(t.projectId, t.approvedAt),
    // R3: a draft is used once.
    uniqueIndex('project_inspection_reports_ai_call_uq')
      .on(t.aiCallId)
      .where(sql`${t.aiCallId} is not null`),
    check(
      'project_inspection_reports_ck',
      sql`${t.status} in ('draft', 'approved') and ${t.version} >= 1
        and jsonb_typeof(${t.content}) = 'object'
        and (${t.status} = 'approved') = (${t.approvedAt} is not null and ${t.approvedBy} is not null)
        and (${t.aiCallId} is null) = (${t.aiModel} is null)
        and (${t.aiCallId} is null) = (${t.aiPromptVersion} is null)
        and (${t.pdfMediaId} is null or ${t.status} = 'approved')`,
    ),
  ],
);

export type ShortlistStatus = 'proposed' | 'invited' | 'declined' | 'removed';

/** Who matched (P2) and who Ops invited (D3). */
export const projectShortlist = pgTable(
  'project_shortlist',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    rank: integer('rank').notNull(),
    /** The verifiable facts it was ranked on. */
    facts: jsonb('facts').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<ShortlistStatus>().notNull(),
    note: text('note'),
    decidedBy: text('decided_by'),
    /** The first time Ops invited this vendor (the lead trial counts these, pro-app.md V6). */
    invitedAt: ts('invited_at'),
    /** The vendor said it will quote or visit (pro-app.md §4); null until then. */
    acceptedAt: ts('accepted_at'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.vendorOrgId] }),
    index('project_shortlist_vendor_idx').on(t.vendorOrgId, t.status),
    index('project_shortlist_invited_idx').on(t.vendorOrgId, t.invitedAt),
  ],
);

/**
 * `proposed`: a contracted vendor's changed quote, decided through its change request (M7).
 * `in_review` and `returned`: Ops' presales review before the customer sees it
 * (operations-gaps.md §3); `sent` is a released version.
 */
export const QUOTE_STATUSES = [
  'in_review',
  'returned',
  'sent',
  'proposed',
  'withdrawn',
  'accepted',
  'declined',
  'superseded',
] as const;
/** The set `project_quotes_ck` allows (migration 0064). */
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

/** A vendor's quote: each send is a new version with its rendered snapshot (P3). */
export const projectQuotes = pgTable(
  'project_quotes',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    version: integer('version').notNull(),
    templateId: text('template_id').notNull(),
    templateVersion: integer('template_version').notNull(),
    document: jsonb('document').$type<Record<string, unknown>>().notNull(),
    totalPaise: bigint('total_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<QuoteStatus>().notNull(),
    sentBy: text('sent_by').notNull(),
    sentAt: ts('sent_at').notNull(),
    /** Ops' review (operations-gaps.md O3): who decided, when, the note sent back. */
    reviewedBy: text('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    reviewNote: text('review_note'),
    /** Released by the review window, not by a person. */
    autoReleased: boolean('auto_released').notNull().default(false),
  },
  (t) => [
    uniqueIndex('project_quotes_version_uq').on(t.projectId, t.vendorOrgId, t.version),
    index('project_quotes_review_idx').on(t.status, t.sentAt),
  ],
);

/**
 * Questions and answers on one line of a quote (quote-comparison.md §2, L1–L5): the customer asks,
 * the quote's vendor answers. Kept with the quote for good: append-only (a trigger refuses changes),
 * never purged, never copied into audit rows, events or logs.
 */
export const projectQuoteQuestions = pgTable(
  'project_quote_questions',
  {
    id: text('id').primaryKey(),
    quoteId: text('quote_id')
      .notNull()
      .references(() => projectQuotes.id),
    /** The quote's project and vendor, copied so reads need no join. */
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    /** The line's `ref` in the quote's frozen document, e.g. `2.3`. */
    lineRef: text('line_ref').notNull(),
    authorKind: text('author_kind').$type<'customer' | 'vendor'>().notNull(),
    /** The customer's or the vendor member's user id. */
    authorRef: text('author_ref').notNull(),
    /** May hold personal data: never logged, never in audit rows or events. */
    body: text('body').notNull(),
    /** The app's id for this send, so a retried post lands once (L5). */
    clientId: text('client_id').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_quote_questions_client_uq').on(t.quoteId, t.clientId),
    index('project_quote_questions_thread_idx').on(t.quoteId, t.lineRef, t.createdAt),
    index('project_quote_questions_project_idx').on(t.projectId, t.createdAt),
    check(
      'project_quote_questions_ck',
      sql`${t.authorKind} in ('customer', 'vendor')
        and ${t.lineRef} ~ '^[0-9]{1,2}[.][0-9]{1,3}$'
        and char_length(${t.body}) between 1 and 2000`,
    ),
  ],
);

/** What a file sent with a quote version is (TP-11, §15). */
export const QUOTE_ATTACHMENT_KINDS = [
  'drawing',
  'boq',
  'reference_image',
  'spec_sheet',
  'quote_pdf',
  'other',
] as const;
export type QuoteAttachmentKind = (typeof QUOTE_ATTACHMENT_KINDS)[number];

/**
 * The files a vendor sent with one quote version (projects.md §15, TP-11): its organisation's
 * `quote_attachment` uploads, in its order, with the hash the contract's Annexure C prints. Written
 * with the version, never changed or removed after (trigger `project_quote_attachment_kept`).
 */
export const projectQuoteAttachments = pgTable(
  'project_quote_attachments',
  {
    quoteId: text('quote_id')
      .notNull()
      .references(() => projectQuotes.id),
    mediaId: text('media_id').notNull(),
    /** The version's project and vendor, copied so reads need no join and the trigger checks. */
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    /** 1 to 20, the vendor's order. */
    position: integer('position').notNull(),
    kind: text('kind').$type<QuoteAttachmentKind>().notNull(),
    /** The vendor's name for it, as the customer and the contract read it. */
    title: text('title').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** SHA-256 of the file's bytes, hex, when it was attached. */
    sha256: text('sha256').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.quoteId, t.mediaId] }),
    uniqueIndex('project_quote_attachments_position_uq').on(t.quoteId, t.position),
    index('project_quote_attachments_project_idx').on(t.projectId, t.quoteId),
    check(
      'project_quote_attachments_ck',
      sql`${t.kind} in ('drawing', 'boq', 'reference_image', 'spec_sheet', 'quote_pdf', 'other')
        and ${t.position} between 1 and 20
        and char_length(${t.title}) between 1 and 120
        and ${t.sizeBytes} > 0
        and ${t.sha256} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

/**
 * `terminated` (TP-07): the version in force when its project was cancelled; final, like `voided`
 * (milestones.md §3b).
 */
export type ContractStatus = 'generated' | 'signing' | 'signed' | 'voided' | 'terminated';

/** A generated contract (P5): its terms never change (a change is a new version); its PDF is set once. */
export const projectContracts = pgTable(
  'project_contracts',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    version: integer('version').notNull(),
    vendorOrgId: text('vendor_org_id').notNull(),
    quoteId: text('quote_id'),
    packageQuoteId: text('package_quote_id'),
    /** The rendered contract with its quote and plan annexures. */
    document: jsonb('document').$type<Record<string, unknown>>().notNull(),
    contractValuePaise: bigint('contract_value_paise', { mode: 'bigint' }).notNull(),
    /** Requested after the contract commits; null until then. */
    pdfMediaId: text('pdf_media_id'),
    /**
     * `generated`, then `signing` once sent for e-signature, `signed` when both parties signed;
     * `voided` when a later version was declined and the last signed one stays in force;
     * `terminated` when the project was cancelled while it was in force (milestones.md §3b).
     */
    status: text('status').$type<ContractStatus>().notNull(),
    createdAt: ts('created_at').notNull(),
    /**
     * TF-11 (Q-G1, milestones.md §4b): the platform's commission on this contract's releases, in
     * basis points, fixed when it was drawn up with `projects.commission.lock_at_signing` on and
     * printed in it; frozen with the rest (0158). Null: each release takes the commission rule in
     * force when it is made, as every contract before TF-11.
     */
    commissionBps: integer('commission_bps'),
  },
  (t) => [
    uniqueIndex('project_contracts_version_uq').on(t.projectId, t.version),
    check(
      'project_contracts_commission_ck',
      sql`${t.commissionBps} is null or ${t.commissionBps} between 0 and 10000`,
    ),
    // A vendor's contracts and their milestones (its scorecard: vendor-scorecards.md §2).
    index('project_contracts_vendor_idx').on(t.vendorOrgId),
  ],
);

/**
 * Cancellation's document trail (milestones.md §3b, TP-07): the contract in force when its project
 * was cancelled, who ended it and when (the reason stays the project's `cancel_reason`), and its
 * termination statement: what each milestone's hold took in, released, refunded and still holds,
 * read from Payments. Written in the cancelling transaction; the statement is kept once every
 * hold has settled, then never changes, and its PDF is set once (database trigger).
 */
export const projectContractTerminations = pgTable(
  'project_contract_terminations',
  {
    contractId: text('contract_id')
      .primaryKey()
      .references(() => projectContracts.id),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** Who cancelled: the customer, one staff member, or two (an approved cancel request). */
    cause: text('cause').$type<TerminationCause>().notNull(),
    terminatedByType: text('terminated_by_type').$type<'user' | 'staff'>().notNull(),
    terminatedBy: text('terminated_by').notNull(),
    terminatedAt: ts('terminated_at').notNull(),
    /** The final statement, kept once nothing more can move; null while money still settles. */
    statement: jsonb('statement').$type<StatementWire>(),
    statementAt: ts('statement_at'),
    /** The statement's PDF, requested once it is kept; set once. */
    pdfMediaId: text('pdf_media_id'),
  },
  (t) => [uniqueIndex('project_contract_terminations_project_uq').on(t.projectId)],
);

/** A party's signature on a contract version (milestones.md §5, M1). */
export const projectSignatures = pgTable(
  'project_signatures',
  {
    contractId: text('contract_id')
      .notNull()
      .references(() => projectContracts.id),
    role: text('role').$type<'customer' | 'vendor'>().notNull(),
    provider: text('provider').notNull(),
    /**
     * The provider instance that started it (adaptability.md §8, R3-32): its in-flight calls and
     * webhooks stay with that instance after a switch; null for the environment's default.
     */
    providerInstance: text('provider_instance'),
    envelopeRef: text('envelope_ref').notNull(),
    link: text('link').notNull(),
    status: text('status').$type<'pending' | 'signed' | 'declined'>().notNull(),
    signedAt: ts('signed_at'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.contractId, t.role] }),
    index('project_signatures_envelope_idx').on(t.envelopeRef),
  ],
);

/**
 * TC-03 (docs/design/stamp-duty.md ST4): a contract version's e-stamp, bought through the e-sign
 * provider before its envelope is sent; at most one per version, never changed (0168's trigger).
 * The duty and payer are the contract's own (its document's `stamp`); the certificate is the
 * provider's.
 */
export const projectContractStamps = pgTable(
  'project_contract_stamps',
  {
    contractId: text('contract_id')
      .primaryKey()
      .references(() => projectContracts.id),
    ruleCode: text('rule_code').notNull(),
    stateCode: text('state_code').notNull(),
    dutyPaise: bigint('duty_paise', { mode: 'bigint' }).notNull(),
    payer: text('payer').$type<'customer' | 'vendor' | 'shared'>().notNull(),
    provider: text('provider').notNull(),
    providerInstance: text('provider_instance'),
    certificateRef: text('certificate_ref').notNull(),
    issuedAt: ts('issued_at').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check(
      'project_contract_stamps_ck',
      sql`${t.dutyPaise} > 0 and ${t.payer} in ('customer', 'vendor', 'shared') and ${t.stateCode} ~ '^[0-9]{2}$'`,
    ),
  ],
);

export type { MilestoneStatus };

/** The contract's plan as payable milestones (milestones.md §2, M2–M6). */
export const projectMilestones = pgTable(
  'project_milestones',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    contractId: text('contract_id')
      .notNull()
      .references(() => projectContracts.id),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    kind: text('kind').$type<'work' | 'handover'>().notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    gstPaise: bigint('gst_paise', { mode: 'bigint' }).notNull(),
    taxablePaise: bigint('taxable_paise', { mode: 'bigint' }).notNull(),
    /** The platform fee and its GST, added on top when funded (Q2); zero without a fee rule. */
    feePaise: bigint('fee_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    feeGstPaise: bigint('fee_gst_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /**
     * {Brand}'s credit from an earned inspection fee in this milestone's hold (inspection-fees.md
     * IF5): sent with the funding attempt, confirmed by the hold's held event. The customer pays
     * the milestone less it; a refund returns it to {Brand}. Zero without one.
     */
    creditPaise: bigint('credit_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /**
     * The defect-liability holdback paid with the handover into a hold of its own
     * (defect-holdback.md H2, H3): this milestone's hold took in its amount and fee less this.
     * Set with the funding attempt; zero without a holdback, and always on a work milestone.
     */
    holdbackPaise: bigint('holdback_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    dueOn: text('due_on').notNull(),
    status: text('status').$type<MilestoneStatus>().notNull(),
    intentId: text('intent_id'),
    holdId: text('hold_id'),
    proofPhotoIds: text('proof_photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    completedAt: ts('completed_at'),
    autoReleaseAt: ts('auto_release_at'),
    /** When the overdue sweep last tried to release it: next tried 15 minutes on, last (§7a). */
    releaseTriedAt: ts('release_tried_at'),
    /** When the sweep last asked for a cancellation's refund, as above (M6). */
    refundTriedAt: ts('refund_tried_at'),
    issue: text('issue'),
    releasedAt: ts('released_at'),
    /** Each funding attempt gets its own Payments idempotency key; a retry reuses it. */
    fundAttempt: integer('fund_attempt').notNull().default(0),
    /** How the open funding attempt is paid (bank-transfers.md): it stays so while open. */
    fundMethod: text('fund_method')
      .$type<'checkout' | 'bank_transfer' | 'lending_partner' | 'bank_escrow'>()
      .notNull()
      .default('checkout'),
    /** A split's refund to the customer (dispute-settlement.md); the rest is released. */
    splitRefundPaise: bigint('split_refund_paise', { mode: 'bigint' }),
    /** When Payments confirmed the split's refund: the release may follow. */
    splitRefundedAt: ts('split_refunded_at'),
    /**
     * A handover's delay credit refunded from its hold (delay-terms.md D5): every release of the
     * milestone is priced on its parts less the credit's (`partsOf`). Zero without one.
     */
    delayCreditPaise: bigint('delay_credit_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /**
     * FG-20 (running-bills.md R10): the item-rate payable this milestone carries with escrow (the
     * mobilisation advance, an approved RA bill, the retention's release); null on a plan's own.
     */
    raPart: text('ra_part').$type<'advance' | 'bill' | 'retention'>(),
    /** The RA bill an `ra_part = 'bill'` milestone pays. */
    raBillId: text('ra_bill_id'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check(
      'project_milestones_money_ck',
      sql`${t.amountPaise} > 0 and ${t.gstPaise} >= 0 and ${t.taxablePaise} >= 0 and ${t.amountPaise} = ${t.gstPaise} + ${t.taxablePaise}`,
    ),
    uniqueIndex('project_milestones_position_uq').on(t.contractId, t.position),
    index('project_milestones_hold_idx').on(t.holdId),
    // M2: one milestone of a project in money at a time. A milestone approved without escrow (no
    // hold, vendor-workspaces.md W6) is settled: approved is its last state.
    uniqueIndex('project_milestones_one_in_money_uq')
      .on(t.projectId)
      .where(
        sql`${t.status} in ('funding', 'funded', 'completed', 'issue', 'settling') or (${t.status} = 'approved' and ${t.holdId} is not null)`,
      ),
    check(
      'project_milestones_split_ck',
      sql`(${t.status} <> 'settling' or ${t.splitRefundPaise} is not null) and (${t.splitRefundPaise} is null or ${t.splitRefundPaise} > 0)`,
    ),
    // H2: a holdback rides only on the handover, and leaves at least a paisa in its own hold.
    check(
      'project_milestones_holdback_ck',
      sql`${t.holdbackPaise} >= 0 and ${t.holdbackPaise} < ${t.amountPaise} and (${t.holdbackPaise} = 0 or ${t.kind} = 'handover')`,
    ),
    check(
      'project_milestones_credit_ck',
      sql`${t.creditPaise} >= 0 and ${t.creditPaise} < ${t.amountPaise} + ${t.feePaise} + ${t.feeGstPaise}`,
    ),
    // R10: an RA bill's milestone names its bill, once.
    check(
      'project_milestones_ra_ck',
      sql`(${t.raPart} is null or ${t.raPart} in ('advance', 'bill', 'retention')) and ((coalesce(${t.raPart}, '') = 'bill') = (${t.raBillId} is not null))`,
    ),
    uniqueIndex('project_milestones_ra_bill_uq')
      .on(t.raBillId)
      .where(sql`${t.raBillId} is not null`),
    check(
      'project_milestones_delay_credit_ck',
      sql`${t.delayCreditPaise} >= 0 and ${t.delayCreditPaise} < ${t.amountPaise} and (${t.delayCreditPaise} = 0 or ${t.kind} = 'handover')`,
    ),
  ],
);

export type ChangeStatus = 'proposed' | 'accepted' | 'rejected' | 'withdrawn';

/** A vendor's proposed change as a new quote version (milestones.md M7); one open at a time. */
export const projectChangeRequests = pgTable(
  'project_change_requests',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** The contract version it changes. */
    contractId: text('contract_id')
      .notNull()
      .references(() => projectContracts.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    quoteId: text('quote_id')
      .notNull()
      .references(() => projectQuotes.id),
    reason: text('reason').notNull(),
    /** The new total less the contract value it changes; negative for a reduction. */
    priceImpactPaise: bigint('price_impact_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<ChangeStatus>().notNull(),
    /** The contract version an accepted change produced. */
    newContractId: text('new_contract_id').references(() => projectContracts.id),
    proposedBy: text('proposed_by').notNull(),
    decidedBy: text('decided_by'),
    createdAt: ts('created_at').notNull(),
    decidedAt: ts('decided_at'),
    /** The customer's revision request this change answers (TP-08); null when the vendor began it. */
    revisionRequestId: text('revision_request_id').references(
      (): AnyPgColumn => projectRevisionRequests.id,
    ),
    /** The customer's note on rejecting it (TP-08); personal data, never logged or audited. */
    decisionNote: text('decision_note'),
  },
  (t) => [
    index('project_change_requests_project_idx').on(t.projectId, t.createdAt),
    uniqueIndex('project_change_requests_open_uq')
      .on(t.projectId)
      .where(sql`${t.status} = 'proposed'`),
    check(
      'project_change_requests_ck',
      sql`${t.status} in ('proposed', 'accepted', 'rejected', 'withdrawn') and (${t.status} = 'accepted') = (${t.newContractId} is not null)`,
    ),
    check(
      'project_change_requests_note_ck',
      sql`${t.decisionNote} is null or char_length(${t.decisionNote}) between 3 and 2000`,
    ),
  ],
);

/**
 * A customer's request for a revised quote or a change (projects.md §14; TP-08):
 * before the contract, of an invited vendor's released version; after it, of the contracted
 * vendor. At most one live (`open` or `forwarded`) per project and vendor. The message is the
 * customer's personal data: never logged, audited or put in an event. The request's identity
 * never changes (trigger `project_revision_request_kept`); only its decision moves.
 */
export const projectRevisionRequests = pgTable(
  'project_revision_requests',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    phase: text('phase').$type<RevisionPhase>().notNull(),
    /** The released version asked about; after the contract, the accepted quote. */
    sourceQuoteId: text('source_quote_id')
      .notNull()
      .references(() => projectQuotes.id),
    /** The contract version in force when asked after the contract; null before it. */
    contractId: text('contract_id').references(() => projectContracts.id),
    reasonCode: text('reason_code').$type<RevisionReason>().notNull(),
    message: text('message').notNull(),
    status: text('status').$type<RevisionStatus>().notNull(),
    /** When it reached the vendor: at once without triage, else when Ops forwarded it. */
    forwardedAt: ts('forwarded_at'),
    /** The vendor's next released version that answered it (before the contract). */
    resultQuoteId: text('result_quote_id').references(() => projectQuotes.id),
    /** The change the contracted vendor proposed to answer it (after the contract). */
    resultChangeId: text('result_change_id').references(() => projectChangeRequests.id),
    /** Ops' forward or decline, the answer, the withdrawal or the lapse: who and when. */
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** Ops' note to the customer on a decline. */
    decisionNote: text('decision_note'),
    lapseCause: text('lapse_cause').$type<LapseCause>(),
    /** The app's Idempotency-Key: a retried request lands once. */
    clientId: text('client_id'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    /** The customer's documents or photos sent with it (TP-11, §15); kept as asked. */
    attachmentIds: text('attachment_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
  },
  (t) => [
    index('project_revision_requests_project_idx').on(t.projectId, t.createdAt),
    index('project_revision_requests_status_idx').on(t.status, t.createdAt),
    uniqueIndex('project_revision_requests_live_uq')
      .on(t.projectId, t.vendorOrgId)
      .where(sql`${t.status} in ('open', 'forwarded')`),
    uniqueIndex('project_revision_requests_client_uq').on(t.projectId, t.clientId),
    check(
      'project_revision_requests_ck',
      sql`${t.phase} in ('pre_contract', 'post_contract')
        and ${t.reasonCode} in ('price', 'scope', 'materials', 'timeline', 'terms', 'other')
        and ${t.status} in ('open', 'forwarded', 'declined_by_ops', 'answered', 'withdrawn', 'lapsed')
        and (${t.phase} = 'post_contract') = (${t.contractId} is not null)
        and (${t.status} = 'answered') = (${t.resultQuoteId} is not null or ${t.resultChangeId} is not null)
        and (${t.status} = 'lapsed') = (${t.lapseCause} is not null)
        and (${t.lapseCause} is null or ${t.lapseCause} in ('vendor_left', 'contracted', 'closed'))
        and (${t.status} <> 'forwarded' or ${t.forwardedAt} is not null)
        and (${t.status} <> 'declined_by_ops' or ${t.decisionNote} is not null)
        and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 3 and 2000)
        and char_length(${t.message}) between 1 and 2000`,
    ),
    check('project_revision_requests_attachments_ck', sql`cardinality(${t.attachmentIds}) <= 20`),
  ],
);

/** A site issue the vendor reports in a daily update (project-home.md Q3). */
export interface UpdateIssue {
  text: string;
}

/** Material used or delivered on site, as the vendor reports it (project-home.md Q4). */
export interface UpdateMaterial {
  name: string;
  /** A decimal string, e.g. "12.5". */
  quantity: string;
  unit: string;
}

/**
 * A vendor's daily update (docs/design/project-home.md H1): recorded once per client id, never
 * changed. The notes may hold personal data and are never logged.
 */
export const projectUpdates = pgTable(
  'project_updates',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    /** Generated on the device, so a resent update is recorded once (R1 plan §5.7). */
    clientId: text('client_id').notNull(),
    /** SHA-256 of the canonical body: a replay matches it, a clash does not. */
    requestHash: text('request_hash').notNull(),
    /** The IST date the work was done. */
    workDate: text('work_date').notNull(),
    milestoneId: text('milestone_id').references(() => projectMilestones.id),
    notes: text('notes').notNull(),
    progressPct: integer('progress_pct').notNull(),
    photoIds: text('photo_ids').array().notNull(),
    issues: jsonb('issues').$type<UpdateIssue[]>().notNull(),
    materials: jsonb('materials').$type<UpdateMaterial[]>().notNull(),
    postedBy: text('posted_by').notNull(),
    /** The device's clock when the update was written; kept as told. */
    capturedAt: ts('captured_at').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_updates_client_uq').on(t.vendorOrgId, t.clientId),
    index('project_updates_project_idx').on(t.projectId, t.createdAt),
    check(
      'project_updates_ck',
      sql`${t.progressPct} between 0 and 100 and ${t.workDate} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
    ),
  ],
);

/** The daily digest's once-a-day guard (project-home.md H4). */
export const projectDigests = pgTable(
  'project_digests',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** The IST date it went out. */
    digestDate: text('digest_date').notNull(),
    updateCount: integer('update_count').notNull(),
    /** It counted updates created up to here; the next digest starts after it. */
    coveredUntil: ts('covered_until').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.digestDate] })],
);

/**
 * The customer's consent to show the project's photos in a public gallery (compliance.md K5, K6;
 * content.md C3), with the privacy notice's version. A withdrawal ends the row; giving consent again
 * starts a new one, so the history stays. At most one is active per project.
 */
export const projectGalleryConsents = pgTable(
  'project_gallery_consents',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    customerId: text('customer_id').notNull(),
    noticeVersion: text('notice_version').notNull(),
    givenAt: ts('given_at').notNull(),
    withdrawnAt: ts('withdrawn_at'),
  },
  (t) => [
    uniqueIndex('project_gallery_consents_active_uq')
      .on(t.projectId)
      .where(sql`${t.withdrawnAt} is null`),
  ],
);

/**
 * A completed project's styles, as its vendor tagged them (portfolio-styles.md S1): one to three
 * of Growth's style terms. Shown publicly only with the project's gallery consent (S2); matching
 * reads them for its style bonus (S3).
 */
export const projectStyleTags = pgTable(
  'project_style_tags',
  {
    projectId: text('project_id')
      .primaryKey()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    styles: text('styles').array().notNull(),
    version: integer('version').notNull(),
    taggedBy: text('tagged_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('project_style_tags_vendor_idx').on(t.vendorOrgId),
    check('project_style_tags_ck', sql`cardinality(${t.styles}) between 0 and 3`),
  ],
);

/**
 * The plan settings (milestone-plans.md §2, L5): one row, `default`; absent means the defaults.
 * Shares in basis points.
 * Read by nothing since R2-74 folded it into the settings register (configuration.md §2; migration 0099
 * copied its values). Writable this release for the previous one (ADR-0019), whose saves 0101's
 * trigger copies onto the register; read-only from the next release, then dropped.
 */
export const projectPlanSettings = pgTable(
  'project_plan_settings',
  {
    id: text('id').primaryKey(),
    minMilestoneBps: integer('min_milestone_bps').notNull(),
    handoverMinBps: integer('handover_min_bps').notNull(),
    minMilestones: integer('min_milestones').notNull(),
    maxMilestones: integer('max_milestones').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check('project_plan_settings_id_ck', sql`${t.id} = 'default'`),
    check(
      'project_plan_settings_bounds_ck',
      sql`${t.minMilestoneBps} between 0 and 5000 and ${t.handoverMinBps} between 0 and 10000 and ${t.minMilestones} between 1 and ${t.maxMilestones} and ${t.maxMilestones} <= 20`,
    ),
    check(
      'project_plan_settings_fit_ck',
      sql`(${t.minMilestones} - 1) * ${t.minMilestoneBps} + ${t.handoverMinBps} <= 10000`,
    ),
  ],
);

/** Each service's default plan (§2); a service without a row takes `plan.<service>.standard`. */
export const projectServicePlans = pgTable('project_service_plans', {
  serviceCode: text('service_code').primaryKey(),
  templateId: text('template_id').notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: ts('updated_at').notNull(),
});
