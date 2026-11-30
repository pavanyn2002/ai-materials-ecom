// What Projects reads and asks of other modules and services (docs/design/projects.md §6), wired
// in app.ts so the module imports no other module's internals. Network calls (Identity) happen
// before any transaction (ADR-0023).
import type { Tx } from '@platform/outbox';
import type { FeeRule, TaxParams } from '../pricing';
import type { BookingStatus } from '../scheduling';
import type { Candidate } from './matching';
import type { PlanMilestone, PlanTemplate } from './plan-rules';

/** A site address as Identity keeps it; personal data, never logged. */
/** A site's supervisor, current or ended (projects.md §13 S4). */
export interface SiteSupervisorRow {
  userId: string;
  name: string | null;
  from: Date;
  to: Date | null;
}

export interface SiteAddress {
  id: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  stateCode: string;
  pincode: string;
  contactName: string | null;
}

/** A vendor's tax facts from Network: GST registration, 194-O status and GST state. */
export interface VendorTaxFacts {
  gstClassification: 'registered' | 'unregistered';
  /** Individuals (and proprietors, by their own PAN) get the 194-O ₹5 lakh exemption. */
  individualOrHuf: boolean;
  hasPan: boolean;
  /** The GSTIN's state, for registered vendors; decides intra- or inter-state TCS. */
  gstStateCode: string | null;
  /** The GSTIN and legal name a registered vendor's tax invoice is issued under (Q3). */
  gstin: string | null;
  legalName: string;
  /** Its registered business address on one line, printed on its invoice (Rule 46). */
  registeredAddress: string | null;
}

/** Who a quote's vendor is, shown under its name on the quotes page (CP1, CP3); null not given. */
export interface VendorFacts {
  gstin: string | null;
  udyamNumber: string | null;
  carePhone: string | null;
  careEmail: string | null;
}

export interface Meeting {
  bookingId: string;
  joinUrl: string | null;
}

/** One handed-over drawing version as a contract keeps and prints it (TP-03, Annexure F). */
export interface DesignDrawingDoc {
  designer: string;
  deliverable: string;
  sheetRef: string | null;
  versionNumber: number;
  files: { title: string; contentType: string; sha256: string }[];
  /** The fees tied to it: all settled, some held in escrow, some open, or none tied. */
  fees: 'settled' | 'held' | 'open' | 'none';
}

export interface ProjectPorts {
  /** The customer's own addresses among `ids` (Identity); others are left out. */
  addresses(customerId: string, ids: readonly string[]): Promise<SiteAddress[]>;
  /**
   * Cities (cities.md C4): refuses new work at a place in a city that is planned or paused
   * (`CITY_NOT_LIVE`). Absent where a module is built without the registry (tools, unit tests).
   */
  takesWork?: ((place: { city: string; pincode: string }) => Promise<void>) | undefined;
  /** A catalogue service, for its trade and status. */
  service(
    code: string,
  ): Promise<{ code: string; trade: string; status: string; sacCode: string } | undefined>;
  /** A package quote (R1-26), for the package path. */
  packageQuote(id: string): Promise<
    | {
        id: string;
        subjectKind: 'user' | 'ops';
        subjectRef: string;
        serviceCode: string;
        city: string;
        validUntil: Date;
        /** The frozen price (packages.md §4). */
        snapshot: Record<string, unknown>;
        totalPaise: string;
      }
    | undefined
  >;
  /** Which of `ids` are this user's uploaded site photos (Documents & Media). */
  sitePhotos(userId: string, ids: readonly string[]): Promise<Set<string>>;
  /**
   * Documents & Media (TP-11, §15): which of `ids` are this customer's own documents (PDF
   * `attachment` uploads) or site photos, taken; others are left out.
   */
  customerFiles(userId: string, ids: readonly string[]): Promise<Set<string>>;
  /**
   * Documents & Media (TP-11, §15): the vendor organisation's own quote attachments among `ids`,
   * taken, each with its type, size and SHA-256; others are left out.
   */
  quoteFiles(
    orgId: string,
    ids: readonly string[],
  ): Promise<Map<string, { contentType: string; sizeBytes: number; sha256: string }>>;
  /**
   * Design (TP-03, design-fees-escrow.md U10): the approved drawing versions handed over to this
   * project, for the contract's Annexure F; none when no design was handed to it.
   */
  designDrawings(projectId: string): Promise<DesignDrawingDoc[]>;
  /** Field mode (field-mode.md F4): staff's site photos, or the customer's, for a report. */
  inspectionPhotos(customerId: string, ids: readonly string[]): Promise<Set<string>>;
  /** Scheduling, with the project as each booking's context. */
  scheduling: {
    withMeeting<T>(
      spec: { type: 'consult' | 'site_visit'; startsAt: Date },
      run: (meeting: Meeting) => Promise<T>,
      kept: (value: T) => boolean,
    ): Promise<T>;
    book(
      tx: Tx,
      input: {
        type: 'consult' | 'site_visit';
        startsAt: Date;
        customerId: string;
        projectId: string;
        resourceId?: string | undefined;
        locationRef?: string | undefined;
        meeting: Meeting;
        actor: { type: 'user' | 'staff'; id: string; requestId?: string | undefined };
      },
    ): Promise<{ id: string; type: string; startsAt: Date; endsAt: Date; joinUrl: string | null }>;
    /** A vendor organisation's own calendar, once it has working hours (pro-app.md §4). */
    vendorCalendar(orgId: string): Promise<string | undefined>;
    /** Free site-visit slots on one calendar (scheduling.md S2). */
    siteVisitSlots(
      resourceId: string,
      fromDate: string,
      days: number,
    ): Promise<{ startsAt: Date; endsAt: Date }[]>;
    /** The project's bookings on one calendar, any status, by start. */
    onCalendarFor(projectId: string, resourceId: string): Promise<ProjectBooking[]>;
    /**
     * Every booking with the project as its context (the customer's, Ops' and the vendor's), any
     * status, by start, with its calendar's name: what Ops see on the project (G1).
     */
    forProject(projectId: string): Promise<ProjectBookingDetail[]>;
  };
  /** Network: when the vendor was first verified (the lead trial, pro-app.md V6). */
  vendorVerifiedAt(orgId: string): Promise<Date | null>;
  /** Network: verified vendors with the trade serving the pincode, with eligibility (P2). */
  candidates(trade: string, pincode: string): Promise<Candidate[]>;
  /**
   * Feedback: the vendors that rated this customer low at an earlier release; they rank after the
   * others for the customer's new work, never excluded (two-way-feedback.md F6).
   */
  lowRatedBy(customerId: string): Promise<Set<string>>;
  /**
   * Growth: of `orgIds`, those holding a {Brand} Certified badge that counts now for `trade` (or
   * for any trade), with its course codes; they rank ahead, never alone (certification.md B8).
   */
  certifiedFor(trade: string, orgIds: readonly string[]): Promise<Map<string, string[]>>;
  /**
   * Network (TC-06, service-licences.md SL5): of `orgIds`, those lacking a licence the service
   * requires, verified and in force for the site, with the kinds each lacks. `site` gives the
   * site's GST state code (null when unknown); it is asked only for a kind held per state. Empty
   * while enforcement is off or the service requires none.
   */
  licencesMissing(
    serviceCode: string,
    site: () => Promise<string | null>,
    orgIds: readonly string[],
  ): Promise<Map<string, string[]>>;
  /**
   * Network: of `orgIds`, those on Pro now; they rank ahead of equal matches only
   * (pro-subscription.md P7).
   */
  priorityFor(orgIds: readonly string[]): Promise<Set<string>>;
  /** Growth: the customer's profile styles, best first; none without a quiz (style-quiz.md). */
  customerStyles(customerId: string): Promise<string[]>;
  /** Growth: the active style terms a vendor tags completed projects with (portfolio-styles.md). */
  styleTerms(): Promise<{ code: string; label: string }[]>;
  /** Network: whether a vendor may get work now (I2). */
  eligible(orgId: string): Promise<boolean>;
  /** Network: how many contracted projects a vendor takes at once (P2; one when unstated). */
  vendorCapacity(orgId: string): Promise<number>;
  /** Documents & Media: signed links for files Projects shows on its own routes (P1). */
  fileUrls(ids: readonly string[]): Promise<Map<string, { status: string; url: string | null }>>;
  /** Scheduling: the context a booking was made for. */
  bookingContext(bookingId: string): Promise<string | null | undefined>;
  /** Network: vendors' names as customers see them. */
  vendorNames(orgIds: readonly string[]): Promise<Map<string, string>>;
  /**
   * Network: what the customer sees of each vendor before choosing one (consumer-protection-
   * 2026.md CP3, CP1): its GSTIN when registered, Udyam number and own customer care.
   */
  vendorFacts(orgIds: readonly string[]): Promise<Map<string, VendorFacts>>;
  /** Documents & Media: which of these ids are the vendor organisation's own proof photos. */
  proofPhotos(orgId: string, ids: readonly string[]): Promise<Set<string>>;
  /** Network: what a release's tax depends on (milestones.md §4). */
  vendorTaxFacts(orgId: string): Promise<VendorTaxFacts>;
  /**
   * Network (TC-08): refuses (`INVOICING_AUTHORITY_MISSING`) unless the vendor's written authority
   * lets the platform issue a tax invoice in its name now; asked before a breakdown carrying one.
   */
  assertInvoicingAuthority(orgId: string): Promise<void>;
  /** Pricing: the commission for these scopes, most specific first (pricing.md §6). */
  commissionBps(scopes: readonly string[], at: Date): Promise<bigint>;
  /** Catalogue: a service's categories for its commission scopes, nearest first (its group). */
  serviceCategoryPath(code: string): Promise<string[]>;
  /** Pricing: the platform fee rule for these scopes; none means no fee (Q2). */
  platformFeeRule(scopes: readonly string[], at: Date): Promise<FeeRule | undefined>;
  /** Pricing: the statutory rates (GST on fees, TDS, TCS) in force at `at`, with their rows. */
  taxParams(at: Date): TaxParams;
  /**
   * Templates: a vendor's (or the platform's) published quote template rendered for the vendor,
   * with its own rate cards (P3). Refuses templates of another type.
   */
  renderQuote(
    orgId: string,
    userId: string,
    templateId: string,
    variables: Record<string, unknown>,
  ): Promise<{ version: number; document: Record<string, unknown> }>;
  /** Templates: a published platform plan template, by id or key (milestone-plans.md L2). */
  planTemplate(by: { id: string } | { key: string }): Promise<PlanTemplate>;
  /** Templates: a plan rendered into amounts and dates (L3). */
  renderPlan(
    content: { serviceCode: string; milestones: readonly PlanMilestone[] },
    variables: { contractValuePaise: string; startDate: string },
  ): Record<string, unknown>;
  /**
   * A published platform template by key, rendered: the plan and the contract (Q2). `settings`
   * are the values the document keeps (C3), printed instead of the register's at the render.
   */
  renderPlatform(
    key: string,
    variables: Record<string, unknown>,
    settings?: Readonly<Record<string, unknown>>,
  ): Promise<{ version: number; document: Record<string, unknown> }>;
  /** Documents & Media: a PDF from self-contained HTML; returns the media id (`rendering`). */
  requestPdf(html: string, requestedBy: string): Promise<string>;
  /**
   * Documents & Media: a site photo's small EXIF-free variant, for embedding in a PDF; undefined
   * when it is not ready or cannot be read (inspection-reports.md §7).
   */
  sitePhotoThumb(id: string): Promise<Uint8Array | undefined>;
  /** Templates: a platform checklist's items (key, kind, label), for showing answers by label. */
  checklistItems(
    key: string,
  ): Promise<{ key: string; kind: string; label: string; unit?: string }[]>;
  /** A platform checklist rendered with answers: its version and whether it is complete. */
  renderChecklist(
    key: string,
    answers: Record<string, unknown>,
  ): Promise<{
    version: number;
    submission: { complete: boolean; problems: { key: string; problem: string }[] };
  }>;
  /**
   * Scheduling: the project's bookings (consultations, site visits) for its customer, any status,
   * by start. Bookings someone else made with the project as context are left out.
   */
  bookings(projectId: string, customerId: string): Promise<ProjectBooking[]>;
  /**
   * Catalogue: a package's quick-job length in minutes (quick-jobs.md Q1); null when the package
   * is not booked as a quick job, undefined when there is no such package.
   */
  packageJobMinutes(packageId: string): Promise<number | null | undefined>;
  /** Scheduling, for quick jobs (quick-jobs.md §3). */
  jobCalendars: JobCalendars;
  /** Network: of `ids`, the business's own crew members, any status (crew-attendance.md §2). */
  crewOf(orgId: string, ids: readonly string[]): Promise<CrewFacts[]>;
  /** Network: whether the person's own background check is valid now (pro-team.md T5). */
  siteCleared(orgId: string, userId: string): Promise<boolean>;
  /** Network: the site's current supervisor (pro-team.md T5), if any. */
  siteSupervisor(orgId: string, projectId: string): Promise<string | null>;
  /**
   * Network: the site's supervisors, the current one (`to` null) first, then the ended ones newest
   * first, with their names where Identity has them (projects.md §13 S4).
   */
  siteSupervision(orgId: string, projectId: string): Promise<SiteSupervisorRow[]>;
  /**
   * Documents & Media: of `ids`, the business's own attendance photos, set to be deleted at
   * `until` (crew-attendance.md C5).
   */
  attendancePhotos(orgId: string, ids: readonly string[], until: Date): Promise<Set<string>>;
  /** Templates: a published `tasks` checklist the business may use, its tasks in order (C6). */
  taskList(orgId: string, templateId: string): Promise<TaskListSource>;
  /** Templates: the business's and the platform's published `tasks` checklists. */
  taskLists(orgId: string): Promise<{ id: string; name: string; version: number; tasks: number }[]>;
  /**
   * Templates: a published platform `qc`, `handover` or `snag` checklist by key, its points in
   * order (qc-snags-handover.md Q1, §3); undefined when there is none.
   */
  qualityChecklist(key: string): Promise<QualityChecklistSource | undefined>;
}

export interface QualityChecklistSource {
  key: string;
  name: string;
  version: number;
  purpose: 'qc' | 'handover' | 'snag';
  items: { key: string; label: string; required: boolean }[];
}

/** A crew member as Projects may know them: for the vendor's own screens only (C1). */
export interface CrewFacts {
  id: string;
  name: string;
  trade: string;
  status: 'active' | 'archived';
}

export interface TaskListSource {
  id: string;
  name: string;
  version: number;
  tasks: { label: string; required: boolean }[];
}

/** Who acts on a quick job's booking, as Scheduling records it. */
export interface CalendarActor {
  type: 'user' | 'staff' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}

/**
 * Vendors' calendars for quick jobs (Q3). Bookings run on the job's transaction, where
 * Scheduling's own transactions are savepoints, so a job and its booking commit together.
 */
export interface JobCalendars {
  /** Each vendor's free quick-job start times for a job this long (S2); no calendar, no entry. */
  freeStarts(
    orgIds: readonly string[],
    minutes: number,
    fromDate: string,
    days: number,
    options?: { waiveNotice?: boolean },
  ): Promise<Map<string, Date[]>>;
  /**
   * Books the vendor's calendar at the site for the customer, with the job as its context.
   * Refuses (`SLOT_TAKEN`, `SLOT_UNAVAILABLE`, `NO_CALENDAR`) when the time is not free.
   */
  book(
    tx: Tx,
    input: {
      orgId: string;
      startsAt: Date;
      minutes: number;
      customerId: string;
      jobId: string;
      addressId: string;
      waiveNotice: boolean;
      actor: CalendarActor;
    },
  ): Promise<{ id: string }>;
  /** Lets the time go: the job lapsed, was cancelled, declined or moved. */
  cancel(tx: Tx, bookingId: string, reason: string, actor: CalendarActor): Promise<void>;
  /** The job was done: the booking is closed as completed. */
  complete(tx: Tx, bookingId: string, actor: CalendarActor): Promise<void>;
}

export interface ProjectBooking {
  id: string;
  type: string;
  status: BookingStatus;
  startsAt: Date;
  endsAt: Date;
  joinUrl: string | null;
}

/** A project's booking as Ops read it: whose calendar, what it replaced, who changed it and why. */
export interface ProjectBookingDetail extends ProjectBooking {
  resourceId: string;
  /** The calendar's name; null when it is gone. */
  resourceName: string | null;
  rescheduledFrom: string | null;
  changedBy: string | null;
  cancelReason: string | null;
}
