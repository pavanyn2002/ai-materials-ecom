// The stage template editor's rules (docs/design/adaptability.md §5.1, §5.1.1; R3-21): a
// `stage_template` definition as a form staff fill in (stages with their fixed state, label,
// requirements and SLA), the body core-api takes from it, the problems it would refuse in words
// before anything is sent, and whether saving it needs a second person. core-api checks everything
// again (stage-template.ts). Pure: unit-tested.

export const STAGE_TEMPLATE_KIND = 'stage_template';

export type StageSubject = 'project' | 'quick_job';
export type StageParty = 'customer' | 'vendor' | 'ops';
/** Who may be asked for a document in this release: Media takes no staff attachments (§5.1.1). */
export type DocumentUploader = 'customer' | 'vendor';

export interface Choice {
  value: string;
  label: string;
}

export const SUBJECT_WORDS: Record<StageSubject, string> = {
  project: 'Projects',
  quick_job: 'Quick jobs',
};

/** The fixed states a stage maps to, in each machine's order (projects.md §3, quick-jobs.md §3). */
export const STAGE_STATES: Record<StageSubject, readonly Choice[]> = {
  project: [
    { value: 'requested', label: 'Requested' },
    { value: 'inspected', label: 'Inspected' },
    { value: 'shortlisted', label: 'Vendors invited' },
    { value: 'quoting', label: 'Quoting' },
    { value: 'contracted', label: 'Contract signed' },
    { value: 'milestone', label: 'Each milestone' },
    { value: 'completed', label: 'Completed' },
  ],
  quick_job: [
    { value: 'paid', label: 'Paid' },
    { value: 'assigned', label: 'Vendor confirmed' },
    { value: 'accepted', label: 'Accepted by the vendor' },
    { value: 'completed', label: 'Done' },
    { value: 'approved', label: 'Approved' },
  ],
};

/** The steps a requirement may hold back, by the state they enter (stage-template.ts guards). */
export const STAGE_GUARDS: Record<StageSubject, readonly Choice[]> = {
  project: [
    { value: 'inspected', label: 'Filing the inspection report' },
    { value: 'shortlisted', label: 'Inviting vendors' },
    { value: 'quoting', label: 'The first quote' },
    { value: 'contracted', label: 'Signing the contract' },
    { value: 'milestone_completed', label: 'Marking a milestone done' },
    { value: 'completed', label: 'Marking the handover done' },
  ],
  quick_job: [
    { value: 'assigned', label: 'Ops confirming the vendor' },
    { value: 'accepted', label: 'The vendor accepting' },
    { value: 'completed', label: 'The vendor marking it done' },
  ],
};

/** Each state's and each guard's place in its machine: a requirement holds back a later step. */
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
/** The vendor reaches the work only after these, so its documents cannot hold them back. */
const BEFORE_VENDOR: Record<StageSubject, readonly string[]> = {
  project: ['shortlisted', 'quoting', 'contracted'],
  quick_job: ['assigned'],
};

/** As core-api bounds a template (stage-template.ts). */
export const MAX_STAGES = 30;
export const MAX_REQUIREMENTS = 20;
export const MAX_SLA_HOURS = 720;
const CODE = /^[a-z][a-z0-9_]{1,39}$/;
const CHECKLIST_KEY = /^checklist\.[a-z0-9][a-z0-9_.-]{1,80}$/;
const TASK_LIST_KEY = /^[a-z0-9][a-z0-9_.-]{1,80}$/;
const PLAN_TEMPLATE_ID = /^tpl_[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_LABEL = 80;

export interface DocumentDraft {
  type: 'document';
  code: string;
  label: string;
  uploader: DocumentUploader;
  /** The guard it holds back; '' for none (asked, not blocking). */
  blocks: string;
  statutory: boolean;
}
export interface ChecklistDraft {
  type: 'checklist';
  checklistKey: string;
  label: string;
  blocks: string;
}
export interface TaskListDraft {
  type: 'task_list';
  templateKey: string;
  label: string;
}
export type RequirementDraft = DocumentDraft | ChecklistDraft | TaskListDraft;
export type RequirementType = RequirementDraft['type'];

export interface StageDraft {
  code: string;
  label: string;
  state: string;
  /** Hours as typed; '' for no SLA. */
  slaHours: string;
  slaClock: 'business' | 'calendar';
  visibleTo: Record<StageParty, boolean>;
  requirements: RequirementDraft[];
}

export interface TemplateDraft {
  kind: StageSubject;
  /** The service the template is for; '' for the kind's default. */
  serviceCode: string;
  path: 'quote' | 'package' | 'both';
  inspectionRequired: 'quote_path' | 'every_path';
  /** '' keeps `checklist.inspection.<service>`. */
  inspectionChecklistKey: string;
  /** '' keeps the service's default milestone plan. */
  milestonePlanTemplateId: string;
  stages: StageDraft[];
}

const ALL_PARTIES: Record<StageParty, boolean> = { customer: true, vendor: true, ops: true };

const stage = (code: string, label: string, state: string): StageDraft => ({
  code,
  label,
  state,
  slaHours: '',
  slaClock: 'business',
  visibleTo: { ...ALL_PARTIES },
  requirements: [],
});

/** Today's flow for a kind, as core-api ships it: where a new template starts from. */
export function shippedDraft(kind: StageSubject, serviceCode = ''): TemplateDraft {
  const stages =
    kind === 'project'
      ? [
          stage('requested', 'Requested', 'requested'),
          stage('inspected', 'Inspected', 'inspected'),
          stage('shortlisted', 'Vendors invited', 'shortlisted'),
          stage('quoting', 'Quotes', 'quoting'),
          stage('contracted', 'Contract', 'contracted'),
          stage('work', 'Work', 'milestone'),
          stage('completed', 'Completed', 'completed'),
        ]
      : [
          stage('paid', 'Booked', 'paid'),
          stage('assigned', 'Vendor confirmed', 'assigned'),
          stage('accepted', 'Accepted', 'accepted'),
          stage('completed', 'Done', 'completed'),
          stage('approved', 'Approved', 'approved'),
        ];
  return {
    kind,
    serviceCode,
    path: 'both',
    inspectionRequired: 'quote_path',
    inspectionChecklistKey: '',
    milestonePlanTemplateId: '',
    stages,
  };
}

/** A key's kind and service: `project:<service>`, `quick_job:<service>` or `default:<kind>`. */
export function keyParts(key: string): { kind: StageSubject; serviceCode: string } | null {
  const match = /^(default|project|quick_job):([a-z][a-z0-9_]{1,39})$/.exec(key);
  if (!match) return null;
  const [, head, tail] = match as unknown as [string, string, string];
  if (head === 'default') {
    return tail === 'project' || tail === 'quick_job' ? { kind: tail, serviceCode: '' } : null;
  }
  return { kind: head as StageSubject, serviceCode: tail };
}

/** The definition's key for a draft. */
export const templateKey = (draft: Pick<TemplateDraft, 'kind' | 'serviceCode'>) => {
  const service = draft.serviceCode.trim();
  return service ? `${draft.kind}:${service}` : `default:${draft.kind}`;
};

// ---- Reading a stored body back into the form (tolerant: the body is the register's) ----------

type Loose = Record<string, unknown>;
const isRecord = (value: unknown): value is Loose =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function requirementFrom(raw: unknown): RequirementDraft | null {
  if (!isRecord(raw)) return null;
  if (raw['type'] === 'document') {
    return {
      type: 'document',
      code: str(raw['code']),
      label: str(raw['label']),
      uploader: raw['uploader'] === 'customer' ? 'customer' : 'vendor',
      blocks: str(raw['blocks']),
      statutory: raw['statutory'] === true,
    };
  }
  if (raw['type'] === 'checklist') {
    return {
      type: 'checklist',
      checklistKey: str(raw['checklistKey']),
      label: str(raw['label']),
      blocks: str(raw['blocks']),
    };
  }
  if (raw['type'] === 'task_list') {
    return { type: 'task_list', templateKey: str(raw['templateKey']), label: str(raw['label']) };
  }
  // Approval requirements wait for approval policies (R3-26): none is in force to read back.
  return null;
}

function stageFrom(raw: unknown): StageDraft {
  const s = isRecord(raw) ? raw : {};
  const sla = isRecord(s['sla']) ? s['sla'] : null;
  const seen = list(s['visibleTo']);
  return {
    code: str(s['code']),
    label: str(s['label']),
    state: str(s['state']),
    slaHours: sla && typeof sla['hours'] === 'number' ? String(sla['hours']) : '',
    slaClock: sla?.['clock'] === 'calendar' ? 'calendar' : 'business',
    visibleTo:
      seen.length === 0
        ? { ...ALL_PARTIES }
        : {
            customer: seen.includes('customer'),
            vendor: seen.includes('vendor'),
            ops: seen.includes('ops'),
          },
    requirements: list(s['requirements'])
      .map(requirementFrom)
      .filter((r): r is RequirementDraft => r !== null),
  };
}

/**
 * The form for a stored body (a revision in force, or what was typed before a refusal); the
 * shipped flow of the key's kind when there is none to read.
 */
export function draftFromBody(body: unknown, key?: string): TemplateDraft {
  const parts = key ? keyParts(key) : null;
  const applies = isRecord(body) && isRecord(body['appliesTo']) ? body['appliesTo'] : null;
  const kind: StageSubject =
    parts?.kind ?? (applies?.['kind'] === 'quick_job' ? 'quick_job' : 'project');
  const service = parts ? parts.serviceCode : str(list(applies?.['serviceCodes'])[0]);
  if (!isRecord(body) || list(body['stages']).length === 0) return shippedDraft(kind, service);
  const inspection = isRecord(body['inspection']) ? body['inspection'] : null;
  const path = body['path'];
  return {
    kind,
    serviceCode: service,
    path: path === 'quote' || path === 'package' ? path : 'both',
    inspectionRequired: inspection?.['required'] === 'every_path' ? 'every_path' : 'quote_path',
    inspectionChecklistKey: str(inspection?.['checklistKey']),
    milestonePlanTemplateId: str(body['milestonePlanTemplateId']),
    stages: list(body['stages']).map(stageFrom),
  };
}

// ---- The body core-api takes ------------------------------------------------------------------

function requirementBody(r: RequirementDraft): Loose {
  const label = r.label.trim();
  const blocks = r.type === 'task_list' ? '' : r.blocks;
  if (r.type === 'document') {
    return {
      type: 'document',
      code: r.code.trim(),
      label,
      uploader: r.uploader,
      purpose: 'attachment',
      ...(blocks ? { blocks } : {}),
      statutory: r.statutory,
    };
  }
  if (r.type === 'checklist') {
    return {
      type: 'checklist',
      checklistKey: r.checklistKey.trim(),
      ...(label ? { label } : {}),
      ...(blocks ? { blocks } : {}),
    };
  }
  return { type: 'task_list', templateKey: r.templateKey.trim(), ...(label ? { label } : {}) };
}

const PARTY_ORDER: readonly StageParty[] = ['customer', 'vendor', 'ops'];

/** The `stage_template` body for a draft: only what it says, core-api fills the defaults. */
export function bodyFromDraft(draft: TemplateDraft): Loose {
  const service = draft.serviceCode.trim();
  const project = draft.kind === 'project';
  const checklistKey = draft.inspectionChecklistKey.trim();
  const planId = draft.milestonePlanTemplateId.trim();
  return {
    appliesTo: { kind: draft.kind, serviceCodes: service ? [service] : [] },
    ...(project
      ? {
          path: draft.path,
          inspection: {
            required: draft.inspectionRequired,
            ...(checklistKey ? { checklistKey } : {}),
          },
          ...(planId ? { milestonePlanTemplateId: planId } : {}),
        }
      : {}),
    stages: draft.stages.map((s) => {
      const hours = s.slaHours.trim();
      return {
        code: s.code.trim(),
        label: s.label.trim(),
        state: s.state,
        requirements: s.requirements.map(requirementBody),
        ...(hours ? { sla: { hours: Number(hours), clock: s.slaClock, from: 'entered' } } : {}),
        visibleTo: PARTY_ORDER.filter((p) => s.visibleTo[p]),
      };
    }),
  };
}

// ---- What core-api would refuse, in words, before anything is sent ----------------------------

const labelProblem = (label: string) => {
  const trimmed = label.trim();
  return trimmed.length === 0 || trimmed.length > MAX_LABEL;
};

function requirementProblems(
  kind: StageSubject,
  stageOrder: number,
  r: RequirementDraft,
  at: string,
): string[] {
  const problems: string[] = [];
  if (r.type === 'document') {
    if (!CODE.test(r.code.trim())) {
      problems.push(`${at}: give the document a code in lowercase snake_case (2 to 40 characters)`);
    }
    if (labelProblem(r.label))
      problems.push(`${at}: give the document a name of 1 to 80 characters`);
    if (r.uploader === 'vendor' && r.blocks && BEFORE_VENDOR[kind].includes(r.blocks)) {
      problems.push(
        `${at}: the vendor reaches the work only after that step, so it cannot wait on it`,
      );
    }
  }
  if (r.type === 'checklist') {
    if (kind === 'quick_job') problems.push(`${at}: quick jobs file no checklists`);
    if (!CHECKLIST_KEY.test(r.checklistKey.trim())) {
      problems.push(`${at}: a checklist key starts with "checklist."`);
    }
  }
  if (r.type === 'task_list' && !TASK_LIST_KEY.test(r.templateKey.trim())) {
    problems.push(`${at}: give the task list's template key`);
  }
  if (r.type !== 'task_list' && r.label.trim().length > MAX_LABEL) {
    problems.push(`${at}: keep the name to 80 characters`);
  }
  if (r.type !== 'task_list' && r.blocks) {
    const guard = GUARD_ORDER[kind][r.blocks];
    if (guard === undefined) problems.push(`${at}: choose a step it holds back from the list`);
    else if (guard <= stageOrder) problems.push(`${at}: that step comes before this stage`);
  }
  return problems;
}

function stageProblems(kind: StageSubject, s: StageDraft, n: number, last: number): string[] {
  const at = `Stage ${n}`;
  const problems: string[] = [];
  if (!CODE.test(s.code.trim())) {
    problems.push(`${at}: give a code in lowercase snake_case (2 to 40 characters)`);
  }
  if (labelProblem(s.label)) problems.push(`${at}: give a name of 1 to 80 characters`);
  const order = STATE_ORDER[kind][s.state];
  if (order === undefined) problems.push(`${at}: choose the state it belongs to`);
  else if (order < last) problems.push(`${at}: stages follow the order of the states`);
  const hours = s.slaHours.trim();
  if (hours && !(/^\d+$/.test(hours) && Number(hours) >= 1 && Number(hours) <= MAX_SLA_HOURS)) {
    problems.push(`${at}: an SLA is a whole number of hours from 1 to ${MAX_SLA_HOURS}`);
  }
  if (!PARTY_ORDER.some((p) => s.visibleTo[p])) problems.push(`${at}: show it to someone`);
  if (s.requirements.length > MAX_REQUIREMENTS) {
    problems.push(`${at}: at most ${MAX_REQUIREMENTS} requirements`);
  }
  s.requirements.forEach((r, i) => {
    problems.push(...requirementProblems(kind, order ?? -1, r, `${at}, requirement ${i + 1}`));
  });
  return problems;
}

/** What core-api would refuse in this draft, in words; empty when it may be sent. */
export function draftProblems(draft: TemplateDraft): string[] {
  const problems: string[] = [];
  const service = draft.serviceCode.trim();
  if (service && !CODE.test(service)) {
    problems.push('The service code is lowercase snake_case, as in the catalogue');
  }
  if (draft.kind === 'project') {
    const key = draft.inspectionChecklistKey.trim();
    if (key && !CHECKLIST_KEY.test(key)) {
      problems.push('The inspection checklist key starts with "checklist."');
    }
    const plan = draft.milestonePlanTemplateId.trim();
    if (plan && !PLAN_TEMPLATE_ID.test(plan)) {
      problems.push('The milestone plan is a template id starting with "tpl_"');
    }
  }
  if (draft.stages.length === 0) problems.push('Keep at least one stage');
  if (draft.stages.length > MAX_STAGES) problems.push(`At most ${MAX_STAGES} stages`);
  const codes = new Set<string>();
  const documents = new Set<string>();
  let last = -1;
  draft.stages.forEach((s, i) => {
    problems.push(...stageProblems(draft.kind, s, i + 1, last));
    last = Math.max(last, STATE_ORDER[draft.kind][s.state] ?? last);
    const code = s.code.trim();
    if (code && codes.has(code)) problems.push(`Stage ${i + 1}: the code ${code} is used twice`);
    codes.add(code);
    for (const r of s.requirements) {
      if (r.type !== 'document') continue;
      const doc = r.code.trim();
      if (doc && documents.has(doc))
        problems.push(`Stage ${i + 1}: document ${doc} is asked twice`);
      documents.add(doc);
    }
  });
  return problems;
}

/**
 * D-ADAPT-3, as core-api decides it: a second person when the milestone plan changes (from the
 * service's default on a first revision) or a statutory document is added or removed.
 */
export function needsSecondPerson(draft: TemplateDraft, previous: TemplateDraft | null): boolean {
  const plan = (d: TemplateDraft | null) =>
    d?.kind === 'project' ? d.milestonePlanTemplateId.trim() : '';
  if (plan(draft) !== plan(previous)) return true;
  const statutory = (d: TemplateDraft | null) =>
    new Set(
      (d?.stages ?? []).flatMap((s) =>
        s.requirements.flatMap((r) =>
          r.type === 'document' && r.statutory ? [`${s.code.trim()}/${r.code.trim()}`] : [],
        ),
      ),
    );
  const now = statutory(draft);
  const before = statutory(previous);
  return now.size !== before.size || [...now].some((d) => !before.has(d));
}

/** The steps a requirement in a stage of this state may hold back: later ones only. */
export function guardChoices(
  kind: StageSubject,
  state: string,
  uploader?: DocumentUploader,
): Choice[] {
  const order = STATE_ORDER[kind][state] ?? -1;
  return STAGE_GUARDS[kind].filter(
    (g) =>
      (GUARD_ORDER[kind][g.value] ?? -1) > order &&
      !(uploader === 'vendor' && BEFORE_VENDOR[kind].includes(g.value)),
  );
}

// ---- Editing, without changing the draft in place ---------------------------------------------

const replaced = <T>(items: readonly T[], at: number, item: T) =>
  items.map((x, i) => (i === at ? item : x));

/** A kind switched: the shipped stages of the new kind (states differ between the machines). */
export const withKind = (draft: TemplateDraft, kind: StageSubject): TemplateDraft =>
  kind === draft.kind ? draft : { ...shippedDraft(kind, draft.serviceCode) };

/** A new stage after `at`, in the same state, with a code not used yet. */
export function addStage(draft: TemplateDraft, at: number): TemplateDraft {
  const before = draft.stages[at];
  const states = STAGE_STATES[draft.kind];
  const state = before?.state ?? states[0]!.value;
  const taken = new Set(draft.stages.map((s) => s.code));
  let n = draft.stages.length + 1;
  while (taken.has(`stage_${n}`)) n += 1;
  const fresh = stage(`stage_${n}`, '', state);
  const stages = [...draft.stages];
  stages.splice(at + 1, 0, fresh);
  return { ...draft, stages };
}

export const removeStage = (draft: TemplateDraft, at: number): TemplateDraft => ({
  ...draft,
  stages: draft.stages.filter((_, i) => i !== at),
});

/** Moves a stage one place up (-1) or down (+1); the ends stay put. */
export function moveStage(draft: TemplateDraft, at: number, by: -1 | 1): TemplateDraft {
  const to = at + by;
  if (to < 0 || to >= draft.stages.length) return draft;
  const stages = [...draft.stages];
  [stages[at], stages[to]] = [stages[to]!, stages[at]!];
  return { ...draft, stages };
}

export const updateStage = (
  draft: TemplateDraft,
  at: number,
  change: Partial<StageDraft>,
): TemplateDraft => {
  const current = draft.stages[at];
  return current
    ? { ...draft, stages: replaced(draft.stages, at, { ...current, ...change }) }
    : draft;
};

const blankRequirement = (type: RequirementType): RequirementDraft =>
  type === 'document'
    ? { type, code: '', label: '', uploader: 'customer', blocks: '', statutory: false }
    : type === 'checklist'
      ? { type, checklistKey: 'checklist.', label: '', blocks: '' }
      : { type, templateKey: '', label: '' };

export const addRequirement = (
  draft: TemplateDraft,
  at: number,
  type: RequirementType,
): TemplateDraft => {
  const current = draft.stages[at];
  return current
    ? updateStage(draft, at, { requirements: [...current.requirements, blankRequirement(type)] })
    : draft;
};

export const removeRequirement = (draft: TemplateDraft, at: number, index: number) => {
  const current = draft.stages[at];
  return current
    ? updateStage(draft, at, { requirements: current.requirements.filter((_, i) => i !== index) })
    : draft;
};

export function updateRequirement(
  draft: TemplateDraft,
  at: number,
  index: number,
  change: Partial<DocumentDraft> | Partial<ChecklistDraft> | Partial<TaskListDraft>,
): TemplateDraft {
  const current = draft.stages[at]?.requirements[index];
  if (!current) return draft;
  const next = { ...current, ...change } as RequirementDraft;
  return updateStage(draft, at, {
    requirements: replaced(draft.stages[at]!.requirements, index, next),
  });
}

// ---- A revision in words (the history page) -------------------------------------------------

const stateWords = (kind: StageSubject, state: string) =>
  STAGE_STATES[kind].find((s) => s.value === state)?.label ?? state;
const guardWords = (kind: StageSubject, guard: string) =>
  STAGE_GUARDS[kind].find((g) => g.value === guard)?.label.toLowerCase() ?? guard;

function requirementWords(kind: StageSubject, r: RequirementDraft): string {
  const holds =
    r.type !== 'task_list' && r.blocks ? `, holds back ${guardWords(kind, r.blocks)}` : '';
  if (r.type === 'document') {
    return `${r.label} from the ${r.uploader}${r.statutory ? ' (statutory)' : ''}${holds}`;
  }
  if (r.type === 'checklist') return `Checklist ${r.label || r.checklistKey}${holds}`;
  return `Task list ${r.label || r.templateKey} (suggested)`;
}

export interface StageLine {
  code: string;
  title: string;
  details: string[];
}

/** A body's stages as lines a person reads: name, state, SLA, who sees it, what it asks. */
export function stageLines(body: unknown, key?: string): StageLine[] {
  const draft = draftFromBody(body, key);
  return draft.stages.map((s) => {
    const seen = PARTY_ORDER.filter((p) => s.visibleTo[p]);
    const details = [
      ...(s.slaHours ? [`SLA ${s.slaHours} ${s.slaClock} hours from entry`] : []),
      ...(seen.length < PARTY_ORDER.length ? [`Shown to ${seen.join(' and ')}`] : []),
      ...s.requirements.map((r) => requirementWords(draft.kind, r)),
    ];
    return { code: s.code, title: `${s.label} (${stateWords(draft.kind, s.state)})`, details };
  });
}
