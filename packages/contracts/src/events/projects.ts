// Projects events (core-api projects module, docs/design/projects.md §5). Ids only.
import { z } from 'zod';
import { defineEvent } from './define-event';

/** A customer asked for work: the quote path (vendors quote) or the package path. */
export const ProjectRequestedV1 = defineEvent(
  'projects.project.requested.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    serviceCode: z.string(),
    path: z.enum(['quote', 'package']),
  }),
);

/**
 * v1 with the customer and who made the request (TP-19, projects.md §5): the customer is
 * acknowledged only for a request they submitted themselves (`by: 'customer'`), never for one
 * staff started from a CRM lead (§12). core-api emits v2; consumers keep v1 for messages queued.
 */
export const ProjectRequestedV2 = defineEvent(
  'projects.project.requested.v2',
  z.object({
    projectId: z.string().startsWith('prj_'),
    serviceCode: z.string(),
    path: z.enum(['quote', 'package']),
    customerId: z.string().startsWith('usr_'),
    by: z.enum(['customer', 'staff']),
  }),
);

/** Ops confirmed a shortlist (D3): the vendor may now see the project and quote. */
export const VendorInvitedV1 = defineEvent(
  'projects.vendor.invited.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    vendorOrgId: z.string().startsWith('org_'),
    serviceCode: z.string(),
    city: z.string(),
  }),
);

/**
 * An invited vendor accepted its invitation: it will quote or visit (projects.md §13, TP-15). Ids
 * only; once per acceptance.
 */
export const InvitationAcceptedV1 = defineEvent(
  'projects.invitation.accepted.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/**
 * An invited vendor declined its invitation (projects.md §13, TP-15). Ids only: the reason it gave
 * stays on the shortlist, never in the event.
 */
export const InvitationDeclinedV1 = defineEvent(
  'projects.invitation.declined.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/** A vendor sent a quote version (P3). */
export const QuoteSentV1 = defineEvent(
  'projects.quote.sent.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    quoteId: z.string().startsWith('pqt_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    version: z.number().int().positive(),
  }),
);

/**
 * v1 with `revised` (TP-19, projects.md §5): this version replaces one of the same vendor's that
 * the customer had, so the customer is told of a revised quote. `version` alone cannot say it: a
 * version Ops returned never reached the customer, so a vendor's first quote they see may be its
 * second. core-api emits v2; consumers keep v1 for messages queued.
 */
export const QuoteSentV2 = defineEvent(
  'projects.quote.sent.v2',
  z.object({
    projectId: z.string().startsWith('prj_'),
    quoteId: z.string().startsWith('pqt_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    version: z.number().int().positive(),
    revised: z.boolean(),
  }),
);

/**
 * The customer accepted another vendor's quote, so this vendor's quote was not selected (TP-19,
 * projects.md P5): one per losing vendor, written with the acceptance. `quoteId` is the vendor's
 * own latest version. Ids only: never the winner, its price or this quote's.
 */
export const QuoteNotSelectedV1 = defineEvent(
  'projects.quote.not_selected.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    quoteId: z.string().startsWith('pqt_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/** Ops sent a quote version back to its vendor with a note (operations-gaps.md §3). */
export const QuoteReturnedV1 = defineEvent(
  'projects.quote.returned.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    quoteId: z.string().startsWith('pqt_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/**
 * A question or an answer on one line of a quote (quote-comparison.md §5): the other side hears of
 * it. Ids and who wrote it only; the message itself never travels in an event.
 */
export const QuoteQuestionPostedV1 = defineEvent(
  'projects.quote_question.posted.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    quoteId: z.string().startsWith('pqt_'),
    lineRef: z.string().regex(/^\d{1,2}\.\d{1,3}$/),
    messageId: z.string().startsWith('pqq_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    authorKind: z.enum(['customer', 'vendor']),
  }),
);

/** The contract was generated from the accepted quote (P5); both parties hear of it. */
export const ContractGeneratedV1 = defineEvent(
  'projects.contract.generated.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    contractId: z.string().startsWith('pct_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/** Both parties signed the contract version (milestones.md M1): its milestones can be funded. */
export const ContractSignedV1 = defineEvent(
  'projects.contract.signed.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    contractId: z.string().startsWith('pct_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/**
 * The project was cancelled while this contract version was in force (milestones.md §3b, TP-07):
 * the contract is `terminated` and both parties can read its termination statement. `cause` says
 * who cancelled: the customer, one staff member, or two (an approved cancel request). Comms may
 * tell both parties (TP-09); the reason never travels.
 */
export const ContractTerminatedV1 = defineEvent(
  'projects.contract.terminated.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    contractId: z.string().startsWith('pct_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    cause: z.enum(['customer', 'staff', 'approved']),
  }),
);

/** A complete inspection report was filed (field mode or Ops): the funnel's inspection step. */
export const InspectionCompletedV1 = defineEvent(
  'projects.inspection.completed.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    inspectionId: z.string().startsWith('pin_'),
  }),
);

/**
 * Staff approved an inspection's report (inspection-reports.md §5): the customer can open it. The
 * customer's id rides along so Comms can address them without reading Projects.
 */
export const InspectionReportApprovedV1 = defineEvent(
  'projects.inspection_report.approved.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    reportId: z.string().startsWith('pir_'),
    customerId: z.string().startsWith('usr_'),
  }),
);

const MilestoneCompleted = {
  projectId: z.string().startsWith('prj_'),
  milestoneId: z.string().startsWith('pms_'),
  customerId: z.string().startsWith('usr_'),
  vendorOrgId: z.string().startsWith('org_'),
  autoReleaseAt: z.iso.datetime(),
};

/** The vendor marked a milestone complete with proof: the customer approves or raises an issue. */
export const MilestoneCompletedV1 = defineEvent(
  'projects.milestone.completed.v1',
  z.object(MilestoneCompleted),
);

/**
 * v1 with the milestone's due date, so on-time completion is measurable (docs/design/kpis.md).
 * core-api emits v2; consumers keep v1 for messages already queued.
 */
export const MilestoneCompletedV2 = defineEvent(
  'projects.milestone.completed.v2',
  z.object({ ...MilestoneCompleted, dueOn: z.iso.date() }),
);

/** A milestone's money reached the vendor (approval, auto-release or Ops); `handover` ends it. */
export const MilestoneReleasedV1 = defineEvent(
  'projects.milestone.released.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    milestoneId: z.string().startsWith('pms_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    kind: z.enum(['work', 'handover']),
    payoutIds: z.array(z.string()),
  }),
);

/** The contracted vendor proposed a change (milestones.md M7): the customer accepts or rejects. */
export const ChangeProposedV1 = defineEvent(
  'projects.change.proposed.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    changeId: z.string().startsWith('pcr_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    /** The new total less the contract value; negative for a reduction. */
    priceImpactPaise: z.string().regex(/^-?\d+$/),
  }),
);

/** The day's construction updates for the customer (project-home.md H4): once a day at most. */
export const DigestReadyV1 = defineEvent(
  'projects.digest.ready.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    customerId: z.string().startsWith('usr_'),
    /** The IST date it covers up to. */
    digestDate: z.iso.date(),
    updateCount: z.number().int().positive(),
    /** The latest update's progress estimate. */
    progressPct: z.number().int().min(0).max(100),
  }),
);

/**
 * A side rated the platform at a project's or quick job's final release (two-way-feedback.md §5):
 * the platform score KPI. The comment never travels; the vendor's rating of a customer has no event.
 */
export const PlatformRatingSubmittedV1 = defineEvent(
  'projects.platform_rating.submitted.v1',
  z.object({
    ratingId: z.string().startsWith('plr_'),
    subjectKind: z.enum(['project', 'quick_job']),
    subjectId: z.string(),
    side: z.enum(['customer', 'vendor']),
    rating: z.number().int().min(1).max(5),
    ratedBy: z.string().startsWith('usr_'),
    /** The vendor organisation on the vendor side; null on the customer's. */
    orgId: z.string().startsWith('org_').nullable(),
  }),
);

/**
 * A stage a project or quick job is in passed its SLA (adaptability.md §5.1, R3-20): announced once
 * per stage entry by core-api's sweep, for Ops' queue and automations (§6.3). Ids, codes and times
 * only; the stage's documents and the template's body never travel.
 */
export const StageSlaBreachedV1 = defineEvent(
  'projects.stage.sla_breached.v1',
  z.object({
    entryId: z.string().startsWith('pse_'),
    subjectKind: z.enum(['project', 'quick_job']),
    /** The project (`prj_…`) or the quick job (`qjb_…`). */
    subjectId: z.string().regex(/^(prj|qjb)_/),
    /** The milestone a `milestone` stage is on. */
    milestoneId: z.string().startsWith('pms_').nullable(),
    stageCode: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    /** The fixed state the stage maps to. */
    state: z.string(),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_').nullable(),
    /** The template revision the subject runs under; null for the shipped template. */
    templateItemId: z.string().startsWith('cfi_').nullable(),
    templateRevision: z.number().int().positive().nullable(),
    enteredAt: z.iso.datetime(),
    dueAt: z.iso.datetime(),
  }),
);

/**
 * The handover milestone was released, which completes the project (milestones.md M5): the
 * customer is asked to review, the vendor to rate (two-way-feedback.md). Ids only.
 */
export const ProjectCompletedV1 = defineEvent(
  'projects.project.completed.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/**
 * The project was cancelled, by its customer or by Ops (projects.md §3, milestones.md M6). Ids and
 * codes only: the reason never travels. The contract's own end is another event's (TP-07).
 */
export const ProjectCancelledV1 = defineEvent(
  'projects.project.cancelled.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    customerId: z.string().startsWith('usr_'),
    /** The contracted vendor, who hears of it; null before a contract. */
    vendorOrgId: z.string().startsWith('org_').nullable(),
    by: z.enum(['customer', 'staff']),
    /** The status it was cancelled from. */
    fromStatus: z.enum(['requested', 'inspected', 'shortlisted', 'quoting', 'contracted']),
    /** Held milestones are on their way back to the customer (M6). */
    refunding: z.boolean(),
  }),
);

/**
 * The customer raised an issue on a completed milestone (milestones.md M3): its hold is disputed
 * until Ops decide. The issue's text never travels.
 */
export const MilestoneIssueRaisedV1 = defineEvent(
  'projects.milestone.issue_raised.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    milestoneId: z.string().startsWith('pms_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/**
 * The milestone left `issue` (milestones.md Q1, dispute-settlement.md §3): released to the vendor,
 * refunded to the customer, or split between them. Ids and the outcome only, never the note.
 */
export const MilestoneIssueResolvedV1 = defineEvent(
  'projects.milestone.issue_resolved.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    milestoneId: z.string().startsWith('pms_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    outcome: z.enum(['released', 'refunded', 'split']),
  }),
);

/**
 * A completed project's customer has not reviewed it the setting's days on (reviews.md Q3): one
 * reminder per project, announced by core-api's sweep.
 */
export const ReviewReminderV1 = defineEvent(
  'projects.review.reminder.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
  }),
);

/**
 * A building permit's reminder (permits.md PM6, TX-02), announced by core-api's sweep once per
 * lead: `due` before the date it is needed by, `expiry` once before an approval lapses. The
 * business always hears; `customerId` is set when the customer files it themselves and their
 * business reminds customers. It carries the permit's name as the checklist shows it (a template's
 * or the business's words, never personal data) and the date.
 */
export const PermitReminderV1 = defineEvent(
  'projects.permit.reminder.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    permitId: z.string().startsWith('pmi_'),
    vendorOrgId: z.string().startsWith('org_'),
    customerId: z.string().startsWith('usr_').nullable(),
    kind: z.enum(['due', 'expiry']),
    /** The permit's name, cut to 120 characters. */
    name: z.string().min(1).max(120),
    /** The due date or the last day it is valid, `YYYY-MM-DD`. */
    on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    daysLeft: z.number().int().min(0).max(366),
  }),
);

/**
 * A milestone's hold is held, so the milestone is funded (milestones.md §3, TP-10): the vendor may
 * start its work and the customer gets the receipt. Written once, by the move to `funded`. Besides
 * ids it carries what the receipt shows: the milestone's place and name in the contract's payment
 * schedule (from Ops' milestone plan, milestone-plans.md; never personal data) and what was paid
 * into its hold, the milestone with the platform fee and its GST, as recorded at funding.
 */
export const MilestoneFundedV1 = defineEvent(
  'projects.milestone.funded.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    milestoneId: z.string().startsWith('pms_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    position: z.number().int().positive(),
    /** Its name in the schedule, cut to 200 characters; empty when it has none. */
    title: z.string().max(200),
    amountPaise: z.string().regex(/^\d+$/),
  }),
);

/**
 * A project's internal owner was named or changed (projects.md §11, TP-13): for notifying the new
 * owner, and the one before, later. Ids only; the reason given stays in the audit log.
 */
export const ProjectOwnerAssignedV1 = defineEvent(
  'projects.owner.assigned.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    assignmentId: z.string().startsWith('pow_'),
    ownerId: z.string().startsWith('usr_'),
    /** The owner this one replaces; null when the project had none. */
    previousOwnerId: z.string().startsWith('usr_').nullable(),
    /** The staff member who assigned them. */
    assignedBy: z.string().startsWith('usr_'),
  }),
);

/**
 * The customer asked a vendor for a revised quote, or the contracted vendor for a change
 * (projects.md §14; TP-08). `triage`: the approval policy holds it for Ops first,
 * so the vendor hears of it only once forwarded. The customer's message never travels; it is read
 * through the API.
 */
export const RevisionRequestedV1 = defineEvent(
  'projects.revision.requested.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    requestId: z.string().startsWith('prv_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    phase: z.enum(['pre_contract', 'post_contract']),
    reasonCode: z.enum(['price', 'scope', 'materials', 'timeline', 'terms', 'other']),
    triage: z.boolean(),
  }),
);

/**
 * A revision request was decided or closed (projects.md §14; TP-08): Ops forwarded
 * it to the vendor or declined it, the vendor answered it with a released version or a change,
 * the customer withdrew it, or it lapsed (the vendor left, a contract was made, the project
 * closed). `forwarded`: whether the vendor had it. Ops' note never travels.
 */
export const RevisionDecidedV1 = defineEvent(
  'projects.revision.decided.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    requestId: z.string().startsWith('prv_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    phase: z.enum(['pre_contract', 'post_contract']),
    outcome: z.enum(['forwarded', 'declined_by_ops', 'answered', 'withdrawn', 'lapsed']),
    forwarded: z.boolean(),
  }),
);

/**
 * A change request was decided (milestones.md M7, TP-08): the customer accepted or rejected it,
 * or the vendor withdrew it. The customer's note on a rejection never travels.
 */
export const ChangeDecidedV1 = defineEvent(
  'projects.change.decided.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    changeId: z.string().startsWith('pcr_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    outcome: z.enum(['accepted', 'rejected', 'withdrawn']),
  }),
);

/**
 * A vendor activated its workspace once the client accepted the quote (vendor-workspaces.md §5,
 * TV-02, W7): the hook TV-03's per-project billing starts from. Ids and codes only.
 */
export const ProjectWorkspaceActivatedV1 = defineEvent(
  'projects.workspace.activated.v1',
  z.object({
    workspaceId: z.string().startsWith('pws_'),
    projectId: z.string().startsWith('prj_'),
    vendorOrgId: z.string().startsWith('org_'),
    customerId: z.string().startsWith('usr_'),
    /** How the project came: `vendor_brought` or `directory` (public-directory.md D8). */
    source: z.string().min(1).max(40),
    escrow: z.boolean(),
    /** The project quote the client accepted; null when a toolkit quote's acceptance counted. */
    acceptedQuoteId: z.string().startsWith('pqt_').nullable(),
    toolkitQuoteId: z.string().startsWith('tkq_').nullable(),
    activatedAt: z.iso.datetime(),
  }),
);

/**
 * A site incident or near miss at or above the business's threshold (site-safety.md S7, FG-25):
 * Comms tells the business's owners. Ids, kind and severity only; never the words or the crew.
 */
export const SafetyIncidentReportedV1 = defineEvent(
  'projects.safety.incident_reported.v1',
  z.object({
    incidentId: z.string().startsWith('psi_'),
    projectId: z.string().startsWith('prj_'),
    vendorOrgId: z.string().startsWith('org_'),
    kind: z.enum(['incident', 'near_miss']),
    severity: z.enum(['minor', 'moderate', 'serious', 'fatal']),
    occurredAt: z.iso.datetime(),
  }),
);

/**
 * A contracted project's forecast slipped past the alert's threshold, or a further step of it
 * (delay-terms.md D7, FN TP-01): published once per step. Dates only; never the plan's tasks.
 */
export const ScheduleSlippedV1 = defineEvent(
  'projects.schedule.slipped.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    /** Working days the forecast finish is behind the baseline's. */
    slipDays: z.number().int().positive(),
    forecastFinish: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    baselineFinish: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** The agreed completion date of a delay term in force; null without one. */
    agreedOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  }),
);

export const SNAG_STATES = ['open', 'fixed', 'closed', 'accepted', 'withdrawn'] as const;

/**
 * A snag was raised or moved (qc-snags-handover.md S1, Q5; FG-10 H7): the vendor hears of a snag
 * raised or sent back, the customer of a fix to verify, the vendor of one closed or accepted. Ids
 * only: never the title, the photos, a reason or a statement.
 */
export const SnagMovedV1 = defineEvent(
  'projects.snag.moved.v1',
  z.object({
    projectId: z.string().startsWith('prj_'),
    snagId: z.string().startsWith('psn_'),
    milestoneId: z.string().startsWith('pms_'),
    customerId: z.string().startsWith('usr_'),
    vendorOrgId: z.string().startsWith('org_'),
    /** Null for a new snag. */
    from: z.enum(SNAG_STATES).nullable(),
    to: z.enum(SNAG_STATES),
    by: z.enum(['customer', 'staff', 'vendor']),
  }),
);
