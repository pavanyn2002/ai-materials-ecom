// Projects' settings (docs/design/configuration.md §10 S1, S2): the constant each replaced stays
// the shipped default (C10).
import type { Permission } from '@platform/authz';
import {
  boolean,
  bps,
  defineGroup,
  defineSetting,
  duration,
  enumOf,
  hourOfDay,
  int,
  paise,
  text,
  type SettingDefinition,
  type SettingRef,
  type SettingsReader,
  type SettingType,
} from '../settings';
import { MAX_ROOMS, ROOMS_CEILING } from './inspection-survey';
import {
  ABSORB_POLICIES,
  DEFAULT_PLAN_RULES,
  PLAN_MILESTONES_CAP,
  rulesProblems,
  type PlanRules,
} from './plan-rules';
import { DEFAULT_CAPACITY, SHORTLIST_SIZE } from './matching';
import {
  AUTO_RELEASE_MS as QUICK_JOB_AUTO_RELEASE_MS,
  EARLY_COMPLETION_MS,
  MAX_PROOF_PHOTOS,
  MAX_UNPAID_JOBS,
} from './quick-job-rules';
import { TRIAL_DAYS, TRIAL_LEADS } from './vendor-rules';
import { STAMP_SETTINGS } from './stamp-settings';
import { delaySettings } from './delay-settings';
import { drawingSettings } from './drawing-settings';
import { runningBillSettings } from './running-bill-settings';
import { subcontractSettings } from './subcontract-settings';
import { safetySettings } from './safety-settings';
import { scheduleSettings } from './schedule-settings';

const HOUR_MS = 3_600_000;
type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  | 'key'
  | 'type'
  | 'unit'
  | 'default'
  | 'modeDefaults'
  | 'public'
  | 'group'
  | 'label'
  | 'help'
  | 'policy'
  | 'tags'
  | 'valueCheck'
>;
/** S3: a limit Ops edit alone, in force once saved (Q4). */
const limit = <const T extends SettingType>(d: Described<T>, edit: Permission = 'config:manage') =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit,
    scopes: ['default'],
    ...d,
  });
/** S3: a window or rule a project or job keeps from its own instant: two people (C3, C4, Q4). */
const dated = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'dated',
    approval: 'two',
    edit: 'config:manage',
    scopes: ['default'],
    ...d,
  });

export const MILESTONE_RELEASE_DAYS = dated({
  key: 'projects.milestones.auto_release_days',
  type: duration('days', { min: 1, max: 30 }),
  unit: 'days',
  // milestones.md: seven days after the vendor marks a milestone complete.
  default: 7,
  public: true,
  policy: 'terms',
  tags: ['sla'],
  group: 'Projects › Payments',
  label: 'Milestone paid after completion',
  help: 'Days after the vendor marks a milestone complete before it is paid, unless the customer raises an issue. Kept by a contract when it is drawn up, which states it; published in the terms.',
});

export const QUICK_JOB_RELEASE_HOURS = dated({
  key: 'projects.quick_jobs.auto_release_hours',
  type: duration('hours', { min: 1, max: 720 }),
  unit: 'hours',
  default: QUICK_JOB_AUTO_RELEASE_MS / HOUR_MS,
  public: true,
  policy: 'terms',
  tags: ['sla'],
  group: 'Projects › Quick jobs',
  label: 'Quick job paid after completion',
  help: 'Hours after a quick job is marked done before the vendor is paid, unless the customer raises an issue. A job keeps the value in force when it was booked. Published in the terms.',
});

export const QUICK_JOB_EARLY_MINUTES = limit({
  key: 'projects.quick_jobs.early_completion_minutes',
  type: duration('minutes', { min: 0, max: 240 }),
  unit: 'minutes',
  default: EARLY_COMPLETION_MS / 60_000,
  public: false,
  group: 'Projects › Quick jobs',
  label: 'Marked done at the earliest',
  help: 'Minutes before the booked start that a vendor may already mark a quick job done.',
});

export const QUICK_JOB_UNPAID = limit({
  key: 'projects.quick_jobs.max_unpaid',
  type: int({ min: 1, max: 10 }),
  unit: 'count',
  default: MAX_UNPAID_JOBS,
  public: true,
  group: 'Projects › Quick jobs',
  label: 'Bookings waiting for payment',
  help: 'How many quick jobs a customer may hold waiting for payment at once, each holding a vendor’s time.',
});

export const PROJECT_PROOF_PHOTOS = limit({
  key: 'projects.proof.max_photos',
  // The routes take at most 20.
  type: int({ min: 1, max: MAX_PROOF_PHOTOS }),
  unit: 'count',
  default: MAX_PROOF_PHOTOS,
  public: true,
  group: 'Projects › Proof',
  label: 'Photos per completion proof',
  help: 'Most photos a vendor sends as proof that a milestone or quick job is done.',
});

export const CONTRACT_START_DAYS = limit({
  key: 'projects.contracts.max_start_days',
  type: duration('days', { min: 1, max: 365 }),
  unit: 'days',
  default: 90,
  public: true,
  group: 'Projects › Contracts',
  label: 'Latest contract start',
  help: 'How far ahead a contract’s start date may be.',
});

export const CONTRACT_TEMPLATE = defineSetting({
  key: 'projects.contracts.template',
  type: text(80, '^[a-z][a-z0-9_.]*$'),
  unit: 'text',
  default: 'contract.service.standard',
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default', 'service'],
  public: false,
  group: 'Projects › Contracts',
  label: 'Contract template',
  help: 'The platform template a contract is drawn up from, for every service or one service; a contract keeps the template it was drawn up with, and its changes too.',
});

export const SHORTLIST = dated({
  key: 'projects.shortlist.size',
  type: int({ min: 1, max: 10 }),
  unit: 'count',
  default: SHORTLIST_SIZE,
  // platform-mode.md §3: a company assigns its own team or one subcontractor, so it proposes one.
  modeDefaults: { company: 1 },
  public: true,
  policy: 'ranking',
  group: 'Projects › Matching',
  label: 'Vendors proposed',
  help: 'How many vendors a project is offered at most. Published in how we rank.',
});

/** S3 (R2-74): a vendor that stated no capacity; read when matching and when a contract is made. */
export const DEFAULT_CAPACITY_SETTING = limit({
  key: 'projects.matching.default_capacity',
  // Network's own ceiling on a stated capacity.
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: DEFAULT_CAPACITY,
  public: false,
  group: 'Projects › Matching',
  label: 'Projects at once, unless a vendor says',
  help: 'How many open projects a vendor that stated no capacity is matched to and contracted for at once.',
});

export const TRIAL_DAYS_SETTING = limit(
  {
    key: 'projects.vendor_trial.days',
    type: duration('days', { min: 1, max: 365 }),
    unit: 'days',
    default: TRIAL_DAYS,
    public: true,
    group: 'Projects › Vendor trial',
    label: 'Trial length',
    help: 'Days after verification in which a new vendor is boosted until it has had its leads.',
  },
  'network:manage',
);

export const TRIAL_LEADS_SETTING = limit(
  {
    key: 'projects.vendor_trial.leads',
    type: int({ min: 1, max: 50 }),
    unit: 'count',
    default: TRIAL_LEADS,
    public: true,
    group: 'Projects › Vendor trial',
    label: 'Leads guaranteed',
    help: 'Invitations a new vendor is boosted until it has had.',
  },
  'network:manage',
);

export const QUOTE_REVIEW_HOURS = limit({
  key: 'projects.quotes.review_window_hours',
  type: duration('hours', { min: 0, max: 72 }),
  unit: 'hours',
  // vendors.ts: Ops have four hours to look at a quote before it goes out.
  default: 4,
  public: false,
  group: 'Projects › Quotes',
  label: 'Ops review a quote for',
  help: 'Hours a vendor’s quote waits for Ops before it goes to the customer by itself.',
});

/** projects.md §13 S1: how long Ops wait for invited vendors before the board shows a stall. */
export const INVITATION_RESPONSE_HOURS = limit({
  key: 'projects.invitations.response_hours',
  type: duration('hours', { min: 4, max: 336 }),
  unit: 'hours',
  // The default: two days.
  default: 48,
  public: false,
  group: 'Projects › Matching',
  label: 'Invited vendors answer within',
  help: 'Hours after Ops confirm a shortlist before a project none of whose vendors has accepted shows on the exceptions board.',
});

export const UPDATE_BACKDATE_DAYS = limit({
  key: 'projects.updates.backdate_days',
  type: duration('days', { min: 0, max: 60 }),
  unit: 'days',
  // updates.ts WORK_DATE_WINDOW_DAYS.
  default: 14,
  public: true,
  group: 'Projects › Updates',
  label: 'Updates dated back up to',
  help: 'How many days back a vendor may date a site update.',
});

/**
 * What one site update and one snag may carry at most, whatever the settings say: the database's
 * safety ceilings (adaptability.md §7, D-ADAPT-13), and the routes' bounds. The limits in force are
 * the settings below, shipped at the old bounds.
 */
export const UPDATE_PHOTOS_CEILING = 50;
export const UPDATE_ISSUES_CEILING = 20;
export const UPDATE_MATERIALS_CEILING = 100;
export const SNAG_PHOTOS_CEILING = 50;

export const UPDATE_PHOTOS = limit({
  key: 'projects.updates.max_photos',
  type: int({ min: 0, max: UPDATE_PHOTOS_CEILING }),
  unit: 'count',
  default: 10,
  public: true,
  group: 'Projects › Updates',
  label: 'Photos per update',
  help: `Most photos on one site update (at most ${UPDATE_PHOTOS_CEILING}).`,
});

export const UPDATE_ISSUES = limit({
  key: 'projects.updates.max_issues',
  type: int({ min: 0, max: UPDATE_ISSUES_CEILING }),
  unit: 'count',
  default: 5,
  public: true,
  group: 'Projects › Updates',
  label: 'Issues per update',
  help: `Most issues one site update raises (at most ${UPDATE_ISSUES_CEILING}).`,
});

export const UPDATE_MATERIALS = limit({
  key: 'projects.updates.max_materials',
  type: int({ min: 0, max: UPDATE_MATERIALS_CEILING }),
  unit: 'count',
  default: 30,
  public: true,
  group: 'Projects › Updates',
  label: 'Material lines per update',
  help: `Most materials one site update records (at most ${UPDATE_MATERIALS_CEILING}).`,
});

export const INSPECTION_ROOMS = limit({
  key: 'projects.inspections.max_rooms',
  type: int({ min: 1, max: ROOMS_CEILING }),
  unit: 'count',
  default: MAX_ROOMS,
  public: false,
  group: 'Projects › Inspections',
  label: 'Rooms per survey',
  help: 'Most rooms an inspection survey records.',
});

/** A site's crew days, attendance and task lists (crew-attendance.md §7). */
export const CREW_PLAN_AHEAD_DAYS = limit({
  key: 'projects.crew.plan_ahead_days',
  type: duration('days', { min: 1, max: 180 }),
  unit: 'days',
  default: 60,
  public: false,
  group: 'Projects › Crew',
  label: 'Crew planned up to',
  help: 'How many days ahead a supervisor may plan who works on a site.',
});

export const ATTENDANCE_BACKDATE_DAYS = limit({
  key: 'projects.attendance.backdate_days',
  type: duration('days', { min: 0, max: 30 }),
  unit: 'days',
  default: 7,
  public: false,
  group: 'Projects › Crew',
  label: 'Attendance synced up to',
  help: 'How many days after it was taken offline a check-in may still be recorded.',
});

/** The phone's clock (crew-attendance.md C5): what is allowed ahead, and how far we correct it. */
export const ATTENDANCE_CLOCK_SKEW_MINUTES = limit({
  key: 'projects.attendance.clock_skew_minutes',
  type: duration('minutes', { min: 0, max: 60 }),
  unit: 'minutes',
  default: 5,
  public: false,
  group: 'Projects › Crew',
  label: 'Check-ins ahead of our clock by up to',
  help: 'Minutes a check-in may be dated ahead of our clock, after correcting the phone’s clock.',
});

export const ATTENDANCE_CLOCK_CORRECTION_HOURS = limit({
  key: 'projects.attendance.clock_correction_hours',
  type: duration('hours', { min: 0, max: 168 }),
  unit: 'hours',
  default: 24,
  public: false,
  group: 'Projects › Crew',
  label: 'Phone clocks corrected by up to',
  help: 'Hours a phone’s clock may be off and still be corrected when its check-ins are recorded.',
});

export const ATTENDANCE_PHOTO_DAYS = limit({
  key: 'projects.attendance.photo_retention_days',
  type: duration('days', { min: 30, max: 1095 }),
  unit: 'days',
  default: 180,
  public: false,
  group: 'Projects › Crew',
  label: 'Check-in photos kept for',
  help: 'Days after capture before a check-in photo is deleted; set when the check-in is recorded.',
});

export const TASKS_PER_MILESTONE = limit({
  key: 'projects.tasks.max_per_milestone',
  type: int({ min: 1, max: 200 }),
  unit: 'count',
  default: 100,
  public: false,
  group: 'Projects › Crew',
  label: 'Tasks per milestone',
  help: 'Most tasks one milestone’s task list holds.',
});

/** QC checks and snags (qc-snags-handover.md §8). */
export const SNAG_MAX_PHOTOS = limit({
  key: 'projects.snags.max_photos',
  type: int({ min: 1, max: SNAG_PHOTOS_CEILING }),
  unit: 'count',
  default: 6,
  public: false,
  group: 'Projects › Quality',
  label: 'Photos per snag',
  help: 'Most photos a snag, its fix or a failed quality-check item carries.',
});

/**
 * reviews.md Q3 (TP-09): a completed project's customer who has not reviewed it is reminded once,
 * this many days after the completion; 0 sends no reminder.
 */
export const REVIEW_REMINDER_DAYS = limit({
  key: 'projects.reviews.reminder_days',
  type: duration('days', { min: 0, max: 60 }),
  unit: 'days',
  default: 7,
  public: false,
  group: 'Projects › Reviews',
  label: 'Review reminder after',
  help: 'Days after a project is completed before its customer, if they have not reviewed it yet, is reminded once. 0 sends no reminder.',
});

/**
 * The customer's documents and photos on one request (projects.md §15, TP-11 G13-F2): the project
 * request and a revision request each take at most this many. The database's ceiling is
 * REQUEST_ATTACHMENTS_CEILING (`projects_attachments_ck`, `project_revision_requests_attachments_ck`).
 */
export const REQUEST_ATTACHMENTS_CEILING = 20;
export const REQUEST_ATTACHMENTS = limit({
  key: 'projects.request.max_attachments',
  type: int({ min: 0, max: REQUEST_ATTACHMENTS_CEILING }),
  unit: 'count',
  default: 10,
  public: true,
  group: 'Projects › Requests',
  label: 'Files per request',
  help: `Most documents or photos a customer attaches to a project request or a revision request (at most ${REQUEST_ATTACHMENTS_CEILING}).`,
});

/**
 * TF-10: which unpaid milestones absorb an accepted change's difference. Read when
 * the change is planned; the new contract version both parties sign shows the result. A policy
 * choice, so a second person confirms a change.
 */
export const CHANGE_ABSORB = defineSetting({
  key: 'projects.changes.absorb',
  type: enumOf(ABSORB_POLICIES),
  unit: 'choice',
  default: 'proportional',
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'projects:plans:configure',
  scopes: ['default'],
  public: false,
  group: 'Projects › Changes',
  label: 'A change’s difference goes to',
  help: 'proportional: every unpaid milestone, by its share (as shipped); next_unpaid: the next unpaid milestone alone; last_unpaid: the last one (the handover) alone. Paid and funded milestones never change, and the handover keeps its least share.',
});

/**
 * TF-10: whether Ops may start a project from a qualified lead (projects.md §12).
 * On as shipped; off refuses a start (LEAD_START_OFF), leaving customers' own requests.
 */
export const LEAD_OPS_START = defineSetting({
  key: 'projects.leads.ops_start',
  type: boolean(),
  unit: 'flag',
  default: true,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Projects › Leads',
  label: 'Ops start projects from leads',
  help: 'On: Ops may start a project from a qualified lead, as requested, and the customer is told and may cancel it. Off: only customers request projects.',
});

/**
 * TF-10: whether a cancelled project closes its lead as lost (crm.md L8), when the
 * lead has no other live project. On as shipped; an agent may reopen the lead either way.
 */
export const LEAD_LOST_ON_CANCEL = defineSetting({
  key: 'projects.leads.lost_on_cancel',
  type: boolean(),
  unit: 'flag',
  default: true,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Projects › Leads',
  label: 'A cancelled project closes its lead',
  help: 'On: the lead becomes lost (“Its project was cancelled”) when its only live project is cancelled; an agent may reopen it. Off: the lead stays where it was for the agent to decide.',
});

/**
 * Paid inspections (docs/design/inspection-fees.md §2; plan TF-13, Q-G8): the fee a
 * quote-path request pins, by service (the `service` scope) or for every service. Each is dated and
 * takes two people: a request keeps the values in force when it was made (IF1), so a change
 * reaches new requests only. 0, as shipped, is free: the configurable core charges nothing.
 */
const inspectionFee = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'dated',
    approval: 'two',
    edit: 'config:manage',
    scopes: ['default', 'service'],
    ...d,
  });

/** The largest fee, ₹1,00,000; a fee that is not 0 is at least ₹1 (Payments' smallest intent). */
export const INSPECTION_FEE_MAX_PAISE = 10_000_000;
export const INSPECTION_FEE_MIN_PAISE = 100;

export const INSPECTION_FEE_PAISE = inspectionFee({
  key: 'projects.inspections.fee_paise',
  type: paise({ min: 0, max: INSPECTION_FEE_MAX_PAISE }),
  unit: 'paise',
  default: 0,
  public: false,
  group: 'Projects › Inspection fee',
  label: 'Inspection fee (GST included)',
  help: 'What a customer pays for the site inspection before a project is quoted, GST included; 0 is free (as shipped). Shown on the request form and the project page before payment; a request keeps the fee in force when it was made. Owner to set.',
  valueCheck: (value) =>
    typeof value === 'number' && value > 0 && value < INSPECTION_FEE_MIN_PAISE
      ? ['must be 0 (free) or at least 100 paise (₹1)']
      : [],
});

export const INSPECTION_FEE_GST = inspectionFee({
  key: 'projects.inspections.fee_gst_bps',
  type: bps({ min: 0, max: 2_800 }),
  unit: 'bps',
  default: 1_800,
  public: false,
  group: 'Projects › Inspection fee',
  label: 'GST on the inspection fee',
  help: 'GST on the inspection, which the platform supplies in its own name (its invoice); the fee includes it. 18% as shipped. CA to confirm.',
});

export const INSPECTION_FEE_SAC = inspectionFee({
  key: 'projects.inspections.fee_sac',
  type: text(8, '^[0-9]{4,8}$'),
  unit: 'text',
  default: '998346',
  public: false,
  group: 'Projects › Inspection fee',
  label: 'SAC of the inspection',
  help: 'The services accounting code on the platform’s invoice for the inspection: 998346, technical inspection and analysis services, as shipped. CA to confirm.',
});

export const INSPECTION_FEE_COVERS = inspectionFee({
  key: 'projects.inspections.fee_covers',
  type: text(300),
  unit: 'text',
  default: 'A site visit by our inspector, measurements and a written inspection report.',
  public: true,
  group: 'Projects › Inspection fee',
  label: 'What the inspection fee covers',
  help: 'The words shown to the customer before they pay, on the request form, the project page and the payment step; a request keeps the words in force when it was made. Lawyer to confirm.',
});

export const INSPECTION_FEE_FREE_CANCEL = inspectionFee({
  key: 'projects.inspections.fee_free_cancel_hours',
  type: duration('hours', { min: 0, max: 168 }),
  unit: 'hours',
  default: 24,
  // FG-01 (inspection-fees.md §11): the refunds policy states it, so it moves the policy's version.
  public: true,
  policy: 'refunds',
  group: 'Projects › Inspection fee',
  label: 'Inspection fee refunded in full until',
  help: 'Hours before the booked visit until which a customer who cancels gets the whole fee back; after that, the late share below. Ops, the vendor or the system cancelling, or no visit booked, always refunds in full. Published in the refunds policy. Lawyer to confirm.',
});

/** FG-01: the shipped late share, all of it (no cancellation charge, r.4(10)). */
export const INSPECTION_FEE_LATE_REFUND_BPS = 10_000;

export const INSPECTION_FEE_LATE_REFUND = inspectionFee({
  key: 'projects.inspections.fee_late_refund_bps',
  type: bps(),
  unit: 'bps',
  // FG-01 (inspection-fees.md §11): all of it as shipped, so no cancellation charge falls on a
  // customer (E-Commerce Rules r.4(10)); the platform bears none when it cancels, so a lower
  // share waits for the lawyer. Published in the refunds policy, which states any charge.
  default: INSPECTION_FEE_LATE_REFUND_BPS,
  public: true,
  policy: 'refunds',
  group: 'Projects › Inspection fee',
  label: 'Share refunded on a late cancellation',
  help: 'The share of the fee refunded when the customer cancels inside the window above and before the visit starts; the platform keeps the rest as its cancellation charge. 100% as shipped: no cancellation charge. Consumer Protection (E-Commerce) Rules 2020 r.4(10) allow a charge only if the platform bears a similar one when it cancels, and it refunds the fee and pays nothing more when it does, so set less than 100% only once a lawyer confirms. Once the visit has started nothing is refunded unless Ops waive the fee. Published in the refunds policy.',
});

export const INSPECTION_FEE_CREDIT = inspectionFee({
  key: 'projects.inspections.fee_credit',
  type: enumOf(['none', 'milestones']),
  unit: 'choice',
  default: 'milestones',
  public: false,
  group: 'Projects › Inspection fee',
  label: 'Inspection fee credited against the project',
  help: 'milestones: once the inspection is done, the fee is credited against the project’s milestone payments as the platform’s contribution (the vendor’s supply and invoice are unchanged); none: not credited. CA to confirm (a discount under s.15(3) or the platform’s promotion).',
});

/** The inspection fee's settings, in the order a request pins them (inspection-fees.md §2). */
export const INSPECTION_FEE_SETTINGS = [
  INSPECTION_FEE_PAISE,
  INSPECTION_FEE_GST,
  INSPECTION_FEE_SAC,
  INSPECTION_FEE_COVERS,
  INSPECTION_FEE_FREE_CANCEL,
  INSPECTION_FEE_LATE_REFUND,
  INSPECTION_FEE_CREDIT,
] as const;

/** When the day's digest goes, India Standard Time: the shipped default. */
export const DIGEST_HOUR_IST = 19;

export const DIGEST_HOUR = defineSetting({
  key: 'projects.digest.send_hour_ist',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: DIGEST_HOUR_IST,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Projects › Updates',
  label: 'Daily digest sent from',
  help: "The hour (IST) from which each project's daily digest of updates goes.",
});

export const BANK_TRANSFER_MIN = defineSetting({
  key: 'payments.bank_transfer.min_paise',
  type: paise({ min: 0, max: 1_000_000_000_000 }),
  unit: 'paise',
  // D35: ₹1 lakh.
  default: 10_000_000,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'projects:plans:configure',
  scopes: ['default'],
  public: true,
  group: 'Projects and payments › Bank transfers',
  label: 'Bank transfer from',
  help: 'A milestone of at least this much (with its fee) may be paid by bank transfer.',
});

export const ESCROW_BANK_THRESHOLD = defineSetting({
  key: 'projects.escrow.bank_threshold_paise',
  type: paise({ min: 0, max: 1_000_000_000_000 }),
  unit: 'paise',
  // D25: ₹10 lakh. Read at the contract's drawing up (C3), with the switch below (bank-escrow.md).
  default: 100_000_000,
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'projects:plans:configure',
  scopes: ['default'],
  public: false,
  group: 'Projects and payments › Escrow',
  label: 'Bank escrow from',
  help: "A project worth at least this much is funded into a bank escrow account instead of the aggregator's.",
});

/**
 * D25: bank escrow is used only once a bank escrow partner is signed. Off as shipped, so nothing
 * changes until the owner turns it on; read at a contract's drawing up, as the threshold is, so
 * a contract drawn up before keeps its aggregator path (bank-escrow.md EB1).
 */
export const ESCROW_BANK_ENABLED = defineSetting({
  key: 'projects.escrow.bank_enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'projects:plans:configure',
  scopes: ['default'],
  public: false,
  group: 'Projects and payments › Escrow',
  label: 'Bank escrow in use',
  help: 'Turn on once a bank escrow partner is signed: contracts drawn up from then on at or above the threshold are funded into bank escrow.',
});

/**
 * Paying the vendor for work done on cancellation (milestones.md §3c; TF-14, Q-G5): on, Ops may value
 * the work done in a part-done held milestone from evidence when they ask to cancel, and a second
 * person's approval pays the vendor that much and refunds the customer the rest. Off: a cancel
 * refunds every hold in full, as before; a request already asked with work done is refused at
 * approval.
 */
export const CANCEL_PAY_WORK_DONE = defineSetting({
  key: 'projects.cancel.pay_work_done',
  type: boolean(),
  unit: 'flag',
  default: true,
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'projects:plans:configure',
  scopes: ['default'],
  public: false,
  group: 'Projects and payments › Cancellation',
  label: 'Pay the vendor for work done on cancellation',
  help: 'On: when Ops ask to cancel a project, they may value the work done in a part-done milestone from its photos and site updates; a second staff member approves, the vendor is paid that much (commission and taxes on it alone) and the customer is refunded the rest. Off: a cancellation refunds all money held. Lawyer to confirm.',
});

/**
 * Q-G1 (plan TF-11, milestones.md §4b): the commission fixed when a contract is drawn up,
 * printed in it, and taken by its releases (with Ops' audited per-project override). Off as
 * shipped: each release takes the commission rule in force when it is made, as before. Read at a
 * contract's drawing up (C3), as the escrow switch is: a contract keeps what it printed, so turning
 * it off returns contracts drawn up from then on to the rate in force at each release.
 */
export const COMMISSION_LOCK = defineSetting({
  key: 'projects.commission.lock_at_signing',
  type: boolean(),
  unit: 'flag',
  default: false,
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'projects:plans:configure',
  scopes: ['default'],
  public: false,
  group: 'Projects and payments › Commission',
  label: 'Commission fixed at signing',
  // Owner to confirm the default.
  help: 'On: a contract drawn up from then on fixes the platform’s commission (the rule in force then), prints it, and its releases take it; Ops may override it per project, with a second person. Off: each release takes the commission rule in force when it is made.',
});

// Milestone plans' rules (milestone-plans.md L2, L5), folded in from `project_plan_settings` (S3):
// an admin's change applies to plans saved and contracts drawn up after it; a contract keeps its
// own plan. One person, as the plan settings page always was, and checked together (L5).
const planRule = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'projects:plans:configure',
  scopes: ['default'],
  public: false,
  group: 'Projects and payments › Milestone plans',
} as const;

export const PLAN_MIN_SHARE = defineSetting({
  ...planRule,
  key: 'projects.plans.min_milestone_bps',
  type: bps({ min: 0, max: 5000 }),
  unit: 'bps',
  default: DEFAULT_PLAN_RULES.minMilestoneBps,
  label: 'Smallest milestone',
  help: 'The least share of the price any milestone may take.',
});

export const PLAN_HANDOVER_MIN = defineSetting({
  ...planRule,
  key: 'projects.plans.handover_min_bps',
  type: bps({ min: 0, max: 10_000 }),
  unit: 'bps',
  default: DEFAULT_PLAN_RULES.handoverMinBps,
  label: 'Handover retention, at least',
  help: 'The least share the last milestone, the handover, keeps until sign-off.',
});

export const PLAN_MIN_MILESTONES = defineSetting({
  ...planRule,
  key: 'projects.plans.min_milestones',
  type: int({ min: 1, max: PLAN_MILESTONES_CAP }),
  unit: 'count',
  default: DEFAULT_PLAN_RULES.minMilestones,
  label: 'Fewest milestones',
  help: 'The fewest milestones a plan may have, the handover included.',
});

export const PLAN_MAX_MILESTONES = defineSetting({
  ...planRule,
  key: 'projects.plans.max_milestones',
  type: int({ min: 1, max: PLAN_MILESTONES_CAP }),
  unit: 'count',
  default: DEFAULT_PLAN_RULES.maxMilestones,
  label: 'Most milestones',
  help: `The most milestones a plan may have, at most ${PLAN_MILESTONES_CAP}.`,
});

export const PLAN_RULE_SETTINGS = [
  PLAN_MIN_SHARE,
  PLAN_HANDOVER_MIN,
  PLAN_MIN_MILESTONES,
  PLAN_MAX_MILESTONES,
] as const;

/** The plan rules in force on the register. */
export const planRulesIn = (settings: SettingsReader): PlanRules => ({
  minMilestoneBps: settings.at(PLAN_MIN_SHARE),
  handoverMinBps: settings.at(PLAN_HANDOVER_MIN),
  minMilestones: settings.at(PLAN_MIN_MILESTONES),
  maxMilestones: settings.at(PLAN_MAX_MILESTONES),
});

/** The plan rules from refs read in a transaction (`refsIn` of `PLAN_RULE_SETTINGS`). */
export const planRulesOf = (refs: readonly SettingRef[]): PlanRules => {
  const valueOf = (setting: SettingDefinition) =>
    (refs.find((ref) => ref.key === setting.key)?.value ?? setting.default) as number;
  return {
    minMilestoneBps: valueOf(PLAN_MIN_SHARE),
    handoverMinBps: valueOf(PLAN_HANDOVER_MIN),
    minMilestones: valueOf(PLAN_MIN_MILESTONES),
    maxMilestones: valueOf(PLAN_MAX_MILESTONES),
  };
};

/** L5: the rules fit together. */
export const projectSettingGroups = [
  defineGroup({
    keys: PLAN_RULE_SETTINGS,
    check: (values) =>
      rulesProblems({
        minMilestoneBps: values[PLAN_MIN_SHARE.key] as number,
        handoverMinBps: values[PLAN_HANDOVER_MIN.key] as number,
        minMilestones: values[PLAN_MIN_MILESTONES.key] as number,
        maxMilestones: values[PLAN_MAX_MILESTONES.key] as number,
      }),
  }),
];

// TP-05 (dispute-assessment.md §7): Ops order an independent assessment of a disputed milestone.
export const DISPUTE_ASSESSMENT_ENABLED = limit(
  {
    key: 'projects.dispute_assessment.enabled',
    type: boolean(),
    unit: 'flag',
    default: true,
    public: false,
    group: 'Projects › Disputes',
    label: 'Independent assessments in disputes',
    help: 'On: Ops may order a third-party site assessment of a disputed milestone, file its report and see who bears its fee; no decision is asked while one is awaited. Off: no new assessment is ordered; those on record stay readable.',
  },
  'projects:manage',
);

export const DISPUTE_ASSESSMENT_MAX_FEE = limit(
  {
    key: 'projects.dispute_assessment.max_fee_paise',
    type: paise({ min: 0, max: 20_000_000 }),
    unit: 'paise',
    default: 2_500_000,
    public: false,
    group: 'Projects › Disputes',
    label: 'Most an assessment may cost',
    // Owner to confirm the default.
    help: 'The agreed fee of one independent assessment, GST included, is at most this.',
  },
  'projects:manage',
);

// The defect-liability holdback (defect-holdback.md §7, FN TP-08): a contract term, fixed when a
// contract is drawn up (C3) for its vendor (scope `party:<org id>`), so turning it on or changing
// it never moves a contract already made. A money and contract term: off until the owner's lawyer
// and CA have reviewed it.
const holdbackTerm = <const T extends SettingType>(d: Omit<Described<T>, 'public' | 'group'>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'dated',
    approval: 'two',
    edit: 'projects:plans:configure',
    scopes: ['default', 'party'],
    public: false,
    group: 'Projects and payments › Defect-liability holdback',
    ...d,
  });

export const HOLDBACK_ENABLED = holdbackTerm({
  key: 'projects.defect_holdback.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'Defect-liability holdback',
  // Owner to confirm before turning on.
  help: 'On: contracts drawn up from then on hold a share of the contract value from the handover payment for a period after handover, released to the vendor when it ends unless a warranty claim is open; Ops may use it against defects the vendor did not fix (two people). Per vendor business with scope party:<org id>. Off: contracts drawn up from then on hold nothing back; those that state a holdback keep it. Lawyer and CA to confirm before turning on.',
});

export const HOLDBACK_SHARE_BPS = holdbackTerm({
  key: 'projects.defect_holdback.share_bps',
  type: bps({ min: 200, max: 500 }),
  unit: 'bps',
  default: 300,
  label: 'Holdback share of the contract value',
  // Owner to confirm the default.
  help: 'The share of the contract value held back from the handover payment, 2% to 5%; never all of the handover.',
});

export const HOLDBACK_MONTHS = holdbackTerm({
  key: 'projects.defect_holdback.months',
  type: int({ min: 6, max: 12 }),
  unit: 'count',
  default: 12,
  label: 'Defect-liability period',
  // Owner to confirm the default.
  help: 'Months after handover the holdback is kept, 6 to 12.',
});

export const projectSettings = [
  HOLDBACK_ENABLED,
  HOLDBACK_SHARE_BPS,
  HOLDBACK_MONTHS,
  DIGEST_HOUR,
  DISPUTE_ASSESSMENT_ENABLED,
  DISPUTE_ASSESSMENT_MAX_FEE,
  BANK_TRANSFER_MIN,
  ESCROW_BANK_THRESHOLD,
  ESCROW_BANK_ENABLED,
  COMMISSION_LOCK,
  CANCEL_PAY_WORK_DONE,
  MILESTONE_RELEASE_DAYS,
  QUICK_JOB_RELEASE_HOURS,
  QUICK_JOB_EARLY_MINUTES,
  QUICK_JOB_UNPAID,
  PROJECT_PROOF_PHOTOS,
  CONTRACT_START_DAYS,
  CONTRACT_TEMPLATE,
  SHORTLIST,
  DEFAULT_CAPACITY_SETTING,
  TRIAL_DAYS_SETTING,
  TRIAL_LEADS_SETTING,
  QUOTE_REVIEW_HOURS,
  INVITATION_RESPONSE_HOURS,
  UPDATE_BACKDATE_DAYS,
  UPDATE_PHOTOS,
  UPDATE_ISSUES,
  UPDATE_MATERIALS,
  INSPECTION_ROOMS,
  CREW_PLAN_AHEAD_DAYS,
  ATTENDANCE_BACKDATE_DAYS,
  ATTENDANCE_PHOTO_DAYS,
  ATTENDANCE_CLOCK_SKEW_MINUTES,
  ATTENDANCE_CLOCK_CORRECTION_HOURS,
  TASKS_PER_MILESTONE,
  SNAG_MAX_PHOTOS,
  REVIEW_REMINDER_DAYS,
  REQUEST_ATTACHMENTS,
  CHANGE_ABSORB,
  LEAD_OPS_START,
  LEAD_LOST_ON_CANCEL,
  ...INSPECTION_FEE_SETTINGS,
  // TC-03 (stamp-duty.md §4): stamp duty on contracts, and the services not e-signed.
  ...STAMP_SETTINGS,
  ...PLAN_RULE_SETTINGS,
  // TX-03 (project-schedule.md §7): schedules and engineering records, per business.
  ...scheduleSettings,
  // FG-24 (drawings-rfis.md §7): the drawing register and RFIs, per business.
  ...drawingSettings,
  // FG-25 (site-safety.md §7): site safety, per business.
  ...safetySettings,
  // FN TP-01 (delay-terms.md §7): slip alerts and the delay term, per business.
  ...delaySettings,
  // FG-20 (running-bills.md §7): item-rate contracts and running bills, per business.
  ...runningBillSettings,
  // FG-22 (subcontracts.md §7): subcontract work orders, per contractor business.
  ...subcontractSettings,
] as const;

/**
 * H1: the holdback term in force for a vendor at `at` (a contract's drawing up), as the schedule
 * keeps it; nothing when the holdback is off for it.
 */
export function holdbackTermAt(
  settings: SettingsReader,
  vendorOrgId: string,
  at: Date,
): { holdback?: { shareBps: number; months: number } } {
  const scope = `party:${vendorOrgId}`;
  if (!settings.at(HOLDBACK_ENABLED, at, scope)) return {};
  return {
    holdback: {
      shareBps: settings.at(HOLDBACK_SHARE_BPS, at, scope),
      months: settings.at(HOLDBACK_MONTHS, at, scope),
    },
  };
}
