// Stage templates (docs/design/adaptability.md §5.1, D-ADAPT-3, D-ADAPT-7; R3-20): what a service's
// work needs at each step, as a `stage_template` definition item. Stages are sub-states mapped onto
// the fixed project, milestone and quick-job machines; their requirements guard fixed transitions;
// money and escrow stay on milestones and holds, so a template never moves money. Keys:
// `project:<service>` and `quick_job:<service>` for one service, `default:project` and
// `default:quick_job` for every service without its own. The shipped templates below reproduce
// today's flow exactly (C10): one stage per state, no blocking requirement, no SLA, the inspection
// checklist and the milestone plan as today. Pure.
import { z } from 'zod';
import { defineItemKind, type ItemContext } from '../customise';

export const STAGE_SUBJECTS = ['project', 'quick_job'] as const;
export type StageSubject = (typeof STAGE_SUBJECTS)[number];

/** The fixed states a project stage maps to (projects.md §3; `milestone` repeats per milestone). */
export const PROJECT_STAGE_STATES = [
  'requested',
  'inspected',
  'shortlisted',
  'quoting',
  'contracted',
  'milestone',
  'completed',
] as const;
/** The fixed states a quick-job stage maps to (quick-jobs.md §3). */
export const QUICK_JOB_STAGE_STATES = [
  'paid',
  'assigned',
  'accepted',
  'completed',
  'approved',
] as const;
export const STAGE_STATES = [...new Set([...PROJECT_STAGE_STATES, ...QUICK_JOB_STAGE_STATES])] as [
  string,
  ...string[],
];
export type ProjectStageState = (typeof PROJECT_STAGE_STATES)[number];
export type QuickJobStageState = (typeof QUICK_JOB_STAGE_STATES)[number];
export type StageState = ProjectStageState | QuickJobStageState;

/**
 * The fixed transitions a requirement may guard, by the state they enter. Only moves a person
 * makes are guarded; moves that follow money (funded, released, refunded) and cancelling never
 * are. A project's `completed` follows its handover milestone's release, which is money, so it is
 * guarded where the vendor marks the handover milestone complete; `milestone_completed` is every
 * milestone's completion.
 */
export const PROJECT_GUARDS = [
  'inspected',
  'shortlisted',
  'quoting',
  'contracted',
  'milestone_completed',
  'completed',
] as const;
/** A quick job's: Ops confirm the vendor, the vendor accepts, the vendor completes. */
export const QUICK_JOB_GUARDS = ['assigned', 'accepted', 'completed'] as const;
export const STAGE_GUARDS = [...new Set([...PROJECT_GUARDS, ...QUICK_JOB_GUARDS])] as [
  string,
  ...string[],
];
export type ProjectGuard = (typeof PROJECT_GUARDS)[number];
export type QuickJobGuard = (typeof QUICK_JOB_GUARDS)[number];
export type StageGuard = ProjectGuard | QuickJobGuard;

export const STAGE_PARTIES = ['customer', 'vendor', 'ops'] as const;
export type StageParty = (typeof STAGE_PARTIES)[number];

/** Each state's place in its machine; a requirement guards a transition after its stage. */
const STATE_ORDER: Record<StageSubject, Record<string, number>> = {
  project: {
    requested: 0,
    inspected: 1,
    shortlisted: 2,
    quoting: 3,
    contracted: 4,
    milestone: 5,
    completed: 7,
  },
  quick_job: { paid: 0, assigned: 1, accepted: 2, completed: 3, approved: 4 },
};
const GUARD_ORDER: Record<StageSubject, Record<string, number>> = {
  project: {
    inspected: 1,
    shortlisted: 2,
    quoting: 3,
    contracted: 4,
    milestone_completed: 6,
    completed: 6,
  },
  quick_job: { assigned: 1, accepted: 2, completed: 3 },
};

/** Bounds of one template: hand-made definitions, never data. */
export const MAX_STAGES = 30;
export const MAX_REQUIREMENTS = 20;
/** Thirty days: an SLA longer than that is a plan, not a service level. */
export const MAX_SLA_HOURS = 720;

const Code = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'lowercase snake_case');
const Label = z.string().trim().min(1).max(80);
const ServiceCode = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
const ChecklistKey = z.string().regex(/^checklist\.[a-z0-9][a-z0-9_.-]{1,80}$/);
const TemplateKey = z.string().regex(/^[a-z0-9][a-z0-9_.-]{1,80}$/);
const Guard = z.enum(STAGE_GUARDS);

const ChecklistRequirement = z.object({
  type: z.literal('checklist'),
  /** A complete inspection report or a QC check with no failed item, of this checklist. */
  checklistKey: ChecklistKey,
  label: Label.optional(),
  blocks: Guard.optional(),
});
const DocumentRequirement = z.object({
  type: z.literal('document'),
  /** Stable within the template: uploads are kept against it. */
  code: Code,
  label: Label,
  uploader: z.enum(STAGE_PARTIES),
  purpose: z.enum(['attachment', 'kyc_document']).default('attachment'),
  blocks: Guard.optional(),
  /** A document the law asks for (D-ADAPT-3: adding or removing one takes two people). */
  statutory: z.boolean().default(false),
});
const TaskListRequirement = z.object({
  type: z.literal('task_list'),
  /** The milestone task list suggested for the stage (crew-attendance.md §3); never blocks. */
  templateKey: TemplateKey,
  label: Label.optional(),
});
const ApprovalRequirement = z.object({
  type: z.literal('approval'),
  /** An approval process (§6.2), registered in code by the module that owns the transition. */
  process: z.string().regex(/^[a-z][a-z0-9_.]{2,79}$/),
});
export const StageRequirement = z.discriminatedUnion('type', [
  ChecklistRequirement,
  DocumentRequirement,
  TaskListRequirement,
  ApprovalRequirement,
]);
export type StageRequirement = z.output<typeof StageRequirement>;
export type DocumentRequirement = z.output<typeof DocumentRequirement>;

export const Stage = z.object({
  code: Code,
  label: Label,
  state: z.enum(STAGE_STATES),
  requirements: z.array(StageRequirement).max(MAX_REQUIREMENTS).default([]),
  sla: z
    .object({
      hours: z.number().int().min(1).max(MAX_SLA_HOURS),
      /** `business`: the CRM's business hours, skipping Logistics' holidays. */
      clock: z.enum(['business', 'calendar']).default('business'),
      from: z.literal('entered').default('entered'),
    })
    .optional(),
  visibleTo: z.array(z.enum(STAGE_PARTIES)).min(1).max(3).default(['customer', 'vendor', 'ops']),
});
export type Stage = z.output<typeof Stage>;

export const StageTemplateBody = z.object({
  appliesTo: z.object({
    kind: z.enum(STAGE_SUBJECTS),
    /** The service of a `<kind>:<service>` key, or none for a default. */
    serviceCodes: z.array(ServiceCode).max(1).default([]),
  }),
  /** The project paths a service offers; a request on another is refused. Projects only. */
  path: z.enum(['quote', 'package', 'both']).default('both'),
  /**
   * Projects only. The quote path is always inspected (the machine's `requested → inspected`);
   * `every_path` also asks a complete inspection before a package project's vendors are chosen.
   * `checklistKey` replaces `checklist.inspection.<service>` for the report.
   */
  inspection: z
    .object({
      required: z.enum(['quote_path', 'every_path']).default('quote_path'),
      checklistKey: ChecklistKey.optional(),
    })
    .optional(),
  /** Projects only: replaces `project_service_plans`' choice as the default milestone plan. */
  milestonePlanTemplateId: z
    .string()
    .regex(/^tpl_[0-9A-HJKMNP-TV-Z]{26}$/)
    .optional(),
  stages: z.array(Stage).min(1).max(MAX_STAGES),
});
export type StageTemplateBody = z.output<typeof StageTemplateBody>;

/** A service's own template key, or a kind's default. */
export const stageTemplateKey = (kind: StageSubject, serviceCode?: string) =>
  serviceCode ? `${kind}:${serviceCode}` : `default:${kind}`;
const KEY = /^(default:(project|quick_job)|(project|quick_job):[a-z][a-z0-9_]{1,39})$/;

/** The kind and service a key names. */
export function keyParts(key: string): { kind: StageSubject; serviceCode: string | null } | null {
  if (!KEY.test(key)) return null;
  const [head, tail] = key.split(':') as [string, string];
  return head === 'default'
    ? { kind: tail as StageSubject, serviceCode: null }
    : { kind: head as StageSubject, serviceCode: tail };
}

const statutoryDocuments = (body: StageTemplateBody | null) =>
  new Set(
    (body?.stages ?? []).flatMap((s) =>
      s.requirements.flatMap((r) =>
        r.type === 'document' && r.statutory ? [`${s.code}/${r.code}`] : [],
      ),
    ),
  );

/**
 * D-ADAPT-3: two people when a revision changes the milestone plan (from today's default on the
 * first revision) or adds or removes a statutory document; labels, SLAs, visibility and other
 * requirements are one person's.
 */
export function stageTemplateTwoPerson(
  body: StageTemplateBody,
  previous: StageTemplateBody | null,
): boolean {
  if ((body.milestonePlanTemplateId ?? null) !== (previous?.milestonePlanTemplateId ?? null)) {
    return true;
  }
  const now = statutoryDocuments(body);
  const before = statutoryDocuments(previous);
  return now.size !== before.size || [...now].some((d) => !before.has(d));
}

/**
 * The guarded transitions a vendor's document cannot hold back: the vendor's routes reach a project
 * once it is contracted and a quick job once Ops confirmed it (`assigned`), so it could never
 * upload what these wait for.
 */
const BEFORE_VENDOR: Record<StageSubject, readonly string[]> = {
  project: ['shortlisted', 'quoting', 'contracted'],
  quick_job: ['assigned'],
};

/** What a requirement guards, if anything. */
const blocksOf = (r: StageRequirement) =>
  r.type === 'checklist' || r.type === 'document' ? r.blocks : undefined;

/**
 * A5 and the machines (D-ADAPT-7): what a body names that this release does not offer, or that
 * does not fit the fixed machine of its kind, in words.
 */
export function stageTemplateProblems(body: StageTemplateBody, key?: string): string[] {
  const kind = body.appliesTo.kind;
  const problems: string[] = [];
  if (key !== undefined) {
    const parts = keyParts(key);
    if (!parts) {
      problems.push('the key is project:<service>, quick_job:<service> or default:<kind>');
    } else {
      if (parts.kind !== kind) problems.push(`the key is for a ${parts.kind}, the body a ${kind}`);
      const services = body.appliesTo.serviceCodes;
      if (parts.serviceCode === null && services.length > 0) {
        problems.push('a default template names no service');
      }
      if (parts.serviceCode !== null && services.length > 0 && services[0] !== parts.serviceCode) {
        problems.push(`the key is for ${parts.serviceCode}, the body for ${services[0]}`);
      }
    }
  }
  if (kind === 'quick_job') {
    if (body.path !== 'both') problems.push('quick jobs have no project path');
    if (body.inspection) problems.push('quick jobs are not inspected');
    if (body.milestonePlanTemplateId) problems.push('quick jobs have no milestone plan');
  }
  const states = STATE_ORDER[kind];
  const guards = GUARD_ORDER[kind];
  const stageCodes = new Set<string>();
  const documentCodes = new Set<string>();
  let last = -1;
  for (const stage of body.stages) {
    const at = `stage ${stage.code}`;
    if (stageCodes.has(stage.code)) problems.push(`${at}: the code is used twice`);
    stageCodes.add(stage.code);
    const order = states[stage.state];
    if (order === undefined) {
      problems.push(`${at}: a ${kind} has no state ${stage.state}`);
      continue;
    }
    if (order < last) problems.push(`${at}: stages follow the machine's order`);
    last = Math.max(last, order);
    for (const r of stage.requirements) {
      const blocks = blocksOf(r);
      if (blocks !== undefined) {
        const guard = guards[blocks];
        if (guard === undefined) {
          problems.push(`${at}: a ${kind} has no guarded transition ${blocks}`);
        } else if (guard <= order) {
          problems.push(`${at}: ${blocks} comes before this stage, so it cannot wait on it`);
        }
      }
      if (r.type === 'document') {
        if (documentCodes.has(r.code)) problems.push(`${at}: document ${r.code} is asked twice`);
        documentCodes.add(r.code);
        // Media takes no staff attachments, and keeps KYC documents for verification only.
        if (r.uploader === 'ops') problems.push(`${at}: Ops cannot upload stage documents yet`);
        if (r.uploader === 'vendor' && r.blocks && BEFORE_VENDOR[kind].includes(r.blocks)) {
          problems.push(
            `${at}: document ${r.code} cannot hold back ${r.blocks}: the vendor reaches the work only after it`,
          );
        }
        if (r.purpose !== 'attachment') {
          problems.push(`${at}: stage documents are attachments in this release`);
        }
      }
      if (r.type === 'checklist' && kind === 'quick_job') {
        problems.push(`${at}: quick jobs file no checklists`);
      }
      if (r.type === 'approval') {
        // §6.2: no approval process is registered before approval policies (R3-26).
        problems.push(`${at}: approval process ${r.process} is not in this release`);
      }
    }
  }
  return problems;
}

/** What drafting a stage template reads from other modules (wired in app.ts). */
export interface StageTemplatePorts {
  /** Templates: a published platform checklist of this key exists. */
  checklistExists(key: string): Promise<boolean>;
}

/**
 * Drafting only (the register's `DraftCheck`): a template's inspection checklist is one the
 * inspection report can be rendered from, so a typo does not stop every inspection of the service.
 */
export async function stageTemplateDraftProblems(
  body: StageTemplateBody,
  ports: StageTemplatePorts,
): Promise<string[]> {
  const key = body.inspection?.checklistKey;
  if (key === undefined || (await ports.checklistExists(key))) return [];
  return [`inspection: there is no published checklist ${key}`];
}

export const STAGE_TEMPLATE = defineItemKind({
  kind: 'stage_template',
  label: 'Stage template',
  help: 'The stages of a service’s projects or quick jobs: documents, checks and SLAs at each.',
  schema: StageTemplateBody,
  permission: 'customise:manage',
  keyPattern: KEY,
  twoPerson: (body, previous) => stageTemplateTwoPerson(body, previous),
  validate: (body, ctx: ItemContext) => stageTemplateProblems(body, ctx.key),
  // A6 (§10.2): a two-person revision changes the milestone plan (money) or a statutory document;
  // its preview shows the work in flight it would stop.
  previewed: 'money',
});

const stage = (code: string, label: string, state: StageState): z.input<typeof Stage> => ({
  code,
  label,
  state,
});

/** Today's project flow (projects.md §3, milestones.md §3): one stage per state, nothing more. */
export const SHIPPED_PROJECT_TEMPLATE: StageTemplateBody = StageTemplateBody.parse({
  appliesTo: { kind: 'project', serviceCodes: [] },
  path: 'both',
  inspection: { required: 'quote_path' },
  stages: [
    stage('requested', 'Requested', 'requested'),
    stage('inspected', 'Inspected', 'inspected'),
    stage('shortlisted', 'Vendors invited', 'shortlisted'),
    stage('quoting', 'Quotes', 'quoting'),
    stage('contracted', 'Contract', 'contracted'),
    stage('work', 'Work', 'milestone'),
    stage('completed', 'Completed', 'completed'),
  ],
});

/** Today's quick-job flow (quick-jobs.md §3). */
export const SHIPPED_QUICK_JOB_TEMPLATE: StageTemplateBody = StageTemplateBody.parse({
  appliesTo: { kind: 'quick_job', serviceCodes: [] },
  stages: [
    stage('paid', 'Booked', 'paid'),
    stage('assigned', 'Vendor confirmed', 'assigned'),
    stage('accepted', 'Accepted', 'accepted'),
    stage('completed', 'Done', 'completed'),
    stage('approved', 'Approved', 'approved'),
  ],
});

/** The shipped template of a kind: what applies when no item is in force (A5, C10). */
export const shippedStageTemplate = (kind: StageSubject): StageTemplateBody =>
  kind === 'project' ? SHIPPED_PROJECT_TEMPLATE : SHIPPED_QUICK_JOB_TEMPLATE;

/**
 * The seeds (`pnpm seed:stages`): each kind's default as an item Ops can see and change, equal to
 * the shipped template, so seeding changes no flow. Services get their own templates from Ops.
 */
export const STAGE_TEMPLATE_SEEDS: readonly { key: string; body: StageTemplateBody }[] = [
  { key: stageTemplateKey('project'), body: SHIPPED_PROJECT_TEMPLATE },
  { key: stageTemplateKey('quick_job'), body: SHIPPED_QUICK_JOB_TEMPLATE },
];
