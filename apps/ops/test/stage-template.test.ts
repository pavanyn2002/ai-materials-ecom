// The stage template editor (adaptability.md §5.1, §5.1.1; R3-21): a stored body read back into the
// form, the body sent from it, what core-api would refuse said before sending, the second person,
// the edits made without changing the draft in place, and a revision in words.
import { describe, expect, it } from 'vitest';
import {
  addRequirement,
  addStage,
  bodyFromDraft,
  draftFromBody,
  draftProblems,
  guardChoices,
  keyParts,
  moveStage,
  needsSecondPerson,
  removeRequirement,
  removeStage,
  shippedDraft,
  stageLines,
  templateKey,
  updateRequirement,
  updateStage,
  withKind,
  type TemplateDraft,
} from '../src/lib/stage-template';
import { errorText, noticeText } from '../src/lib/messages';

/** The verify line's quick-job line: a vendor's safety checklist before the work. */
const quickJob = (): TemplateDraft => {
  let d = shippedDraft('quick_job', 'tiling');
  d = updateStage(d, 2, { label: 'Site safety check' });
  d = addStage(d, 2);
  d = updateStage(d, 3, { code: 'work', label: 'Work under way' });
  d = addRequirement(d, 2, 'document');
  return updateRequirement(d, 2, 0, {
    code: 'safety_check',
    label: 'Site safety checklist',
    uploader: 'vendor',
  });
};

describe('the stage template editor', () => {
  it('starts from today’s flow of each kind', () => {
    expect(shippedDraft('project').stages.map((s) => s.state)).toEqual([
      'requested',
      'inspected',
      'shortlisted',
      'quoting',
      'contracted',
      'milestone',
      'completed',
    ]);
    expect(shippedDraft('quick_job').stages.map((s) => s.code)).toEqual([
      'paid',
      'assigned',
      'accepted',
      'completed',
      'approved',
    ]);
    expect(draftProblems(shippedDraft('project'))).toEqual([]);
    expect(draftProblems(shippedDraft('quick_job'))).toEqual([]);
  });

  it('reads keys and makes them', () => {
    expect(keyParts('quick_job:tiling')).toEqual({ kind: 'quick_job', serviceCode: 'tiling' });
    expect(keyParts('default:project')).toEqual({ kind: 'project', serviceCode: '' });
    expect(keyParts('default:tiling')).toBeNull();
    expect(keyParts('nonsense')).toBeNull();
    expect(templateKey({ kind: 'project', serviceCode: ' painting ' })).toBe('project:painting');
    expect(templateKey({ kind: 'quick_job', serviceCode: '' })).toBe('default:quick_job');
  });

  it('sends only what the form says, quick jobs without project fields', () => {
    const body = bodyFromDraft(
      updateStage(quickJob(), 3, { slaHours: '4', slaClock: 'calendar' }),
    ) as {
      appliesTo: unknown;
      path?: unknown;
      stages: { code: string; requirements: unknown[]; sla?: unknown; visibleTo: string[] }[];
    };
    expect(body.appliesTo).toEqual({ kind: 'quick_job', serviceCodes: ['tiling'] });
    expect(body.path).toBeUndefined();
    expect(body.stages.map((s) => s.code)).toEqual([
      'paid',
      'assigned',
      'accepted',
      'work',
      'completed',
      'approved',
    ]);
    expect(body.stages[2]!.requirements).toEqual([
      {
        type: 'document',
        code: 'safety_check',
        label: 'Site safety checklist',
        uploader: 'vendor',
        purpose: 'attachment',
        statutory: false,
      },
    ]);
    expect(body.stages[3]!.sla).toEqual({ hours: 4, clock: 'calendar', from: 'entered' });
    expect(body.stages[0]!.sla).toBeUndefined();
    expect(body.stages[0]!.visibleTo).toEqual(['customer', 'vendor', 'ops']);
  });

  it('sends a project’s path, inspection and plan, and every kind of requirement', () => {
    let d: TemplateDraft = { ...shippedDraft('project', 'painting'), path: 'quote' };
    d = { ...d, inspectionRequired: 'every_path', inspectionChecklistKey: 'checklist.paint' };
    d = { ...d, milestonePlanTemplateId: 'tpl_01J9Z8Y7X6W5V4T3S2R1Q0P9N8' };
    d = addRequirement(d, 1, 'checklist');
    d = updateRequirement(d, 1, 0, { checklistKey: 'checklist.qc.paint', blocks: 'quoting' });
    d = addRequirement(d, 5, 'task_list');
    d = updateRequirement(d, 5, 0, { templateKey: 'tasks.paint', label: 'Painting tasks' });
    d = updateStage(d, 0, { visibleTo: { customer: false, vendor: true, ops: true } });
    const body = bodyFromDraft(d) as Record<string, unknown> & {
      stages: { requirements: unknown[]; visibleTo: string[] }[];
    };
    expect(body['path']).toBe('quote');
    expect(body['inspection']).toEqual({ required: 'every_path', checklistKey: 'checklist.paint' });
    expect(body['milestonePlanTemplateId']).toBe('tpl_01J9Z8Y7X6W5V4T3S2R1Q0P9N8');
    expect(body.stages[1]!.requirements).toEqual([
      { type: 'checklist', checklistKey: 'checklist.qc.paint', blocks: 'quoting' },
    ]);
    expect(body.stages[5]!.requirements).toEqual([
      { type: 'task_list', templateKey: 'tasks.paint', label: 'Painting tasks' },
    ]);
    expect(body.stages[0]!.visibleTo).toEqual(['vendor', 'ops']);
    expect(draftProblems(d)).toEqual([]);
  });

  it('reads a stored body back as the form that sends it', () => {
    const d = quickJob();
    const back = draftFromBody(bodyFromDraft(d), 'quick_job:tiling');
    expect(bodyFromDraft(back)).toEqual(bodyFromDraft(d));
    const project = addRequirement(shippedDraft('project', 'painting'), 1, 'checklist');
    const read = draftFromBody(bodyFromDraft(project));
    expect(read.kind).toBe('project');
    expect(read.serviceCode).toBe('painting');
    expect(read.stages[1]!.requirements[0]).toMatchObject({ type: 'checklist' });
  });

  it('reads what it cannot use as today’s flow, and drops what it does not offer', () => {
    expect(draftFromBody(undefined, 'project:painting')).toEqual(
      shippedDraft('project', 'painting'),
    );
    expect(draftFromBody({ stages: [] }, 'default:quick_job')).toEqual(shippedDraft('quick_job'));
    const odd = draftFromBody({
      appliesTo: { kind: 'quick_job', serviceCodes: ['tiling'] },
      stages: [
        {
          code: 'paid',
          label: 'Paid',
          state: 'paid',
          sla: { hours: 2 },
          visibleTo: ['customer'],
          requirements: [{ type: 'approval', process: 'x.y' }, 'junk', { type: 'document' }],
        },
        'junk',
      ],
    });
    expect(odd.stages[0]!.requirements).toEqual([
      { type: 'document', code: '', label: '', uploader: 'vendor', blocks: '', statutory: false },
    ]);
    expect(odd.stages[0]!.slaHours).toBe('2');
    expect(odd.stages[0]!.visibleTo).toEqual({ customer: true, vendor: false, ops: false });
    expect(odd.stages[1]!.code).toBe('');
  });

  it('says what core-api would refuse before sending', () => {
    let d = quickJob();
    d = updateStage(d, 0, { code: 'Paid!', label: '', slaHours: '900' });
    d = updateStage(d, 1, { visibleTo: { customer: false, vendor: false, ops: false } });
    d = moveStage(d, 4, -1);
    d = updateRequirement(d, 2, 0, { blocks: 'assigned' });
    d = addRequirement(d, 3, 'document');
    d = updateRequirement(d, 3, 0, { code: 'safety_check', label: 'x'.repeat(81) });
    d = addRequirement(d, 3, 'checklist');
    d = addRequirement(d, 3, 'task_list');
    d = { ...d, serviceCode: 'Not A Code' };
    const problems = draftProblems(d);
    expect(problems).toEqual(
      expect.arrayContaining([
        'The service code is lowercase snake_case, as in the catalogue',
        'Stage 1: give a code in lowercase snake_case (2 to 40 characters)',
        'Stage 1: give a name of 1 to 80 characters',
        'Stage 1: an SLA is a whole number of hours from 1 to 720',
        'Stage 2: show it to someone',
        'Stage 5: stages follow the order of the states',
        'Stage 3, requirement 1: the vendor reaches the work only after that step, so it cannot wait on it',
        'Stage 3, requirement 1: that step comes before this stage',
        'Stage 4, requirement 1: give the document a name of 1 to 80 characters',
        'Stage 4: document safety_check is asked twice',
        'Stage 4, requirement 2: quick jobs file no checklists',
        'Stage 4, requirement 2: a checklist key starts with "checklist."',
        "Stage 4, requirement 3: give the task list's template key",
      ]),
    );
    expect(draftProblems({ ...shippedDraft('quick_job'), stages: [] })).toEqual([
      'Keep at least one stage',
    ]);
  });

  it('says what a project would refuse', () => {
    let d: TemplateDraft = { ...shippedDraft('project'), inspectionChecklistKey: 'paint' };
    d = { ...d, milestonePlanTemplateId: 'plan-1' };
    d = updateStage(d, 1, { code: 'requested', state: 'bogus' });
    d = addRequirement(d, 0, 'checklist');
    d = updateRequirement(d, 0, 0, {
      checklistKey: 'checklist.ok',
      label: 'y'.repeat(81),
      blocks: 'nowhere',
    });
    d = addRequirement(d, 0, 'document');
    d = updateRequirement(d, 0, 1, { code: '', label: 'Doc' });
    const first = shippedDraft('project').stages[0]!;
    const many: TemplateDraft = { ...shippedDraft('project'), stages: Array(31).fill(first) };
    expect(draftProblems(d)).toEqual(
      expect.arrayContaining([
        'The inspection checklist key starts with "checklist."',
        'The milestone plan is a template id starting with "tpl_"',
        'Stage 2: choose the state it belongs to',
        'Stage 2: the code requested is used twice',
        'Stage 1, requirement 1: keep the name to 80 characters',
        'Stage 1, requirement 1: choose a step it holds back from the list',
        'Stage 1, requirement 2: give the document a code in lowercase snake_case (2 to 40 characters)',
      ]),
    );
    expect(draftProblems(many)).toContain('At most 30 stages');
    const crowded = updateStage(shippedDraft('quick_job'), 0, {
      requirements: Array(21).fill({
        type: 'task_list',
        templateKey: 'tasks.x',
        label: '',
      } as const),
    });
    expect(draftProblems(crowded)).toContain('Stage 1: at most 20 requirements');
  });

  it('asks a second person for a new plan or a statutory document, not for labels', () => {
    const before = quickJob();
    expect(needsSecondPerson(before, before)).toBe(false);
    expect(needsSecondPerson(updateStage(before, 0, { label: 'Paid up' }), before)).toBe(false);
    const statutory = updateRequirement(before, 2, 0, { statutory: true });
    expect(needsSecondPerson(statutory, before)).toBe(true);
    expect(needsSecondPerson(before, statutory)).toBe(true);
    const renamed = updateStage(statutory, 2, { code: 'safety' });
    expect(needsSecondPerson(renamed, statutory)).toBe(true);
    const project = shippedDraft('project');
    expect(needsSecondPerson(project, null)).toBe(false);
    const plan = { ...project, milestonePlanTemplateId: 'tpl_01J9Z8Y7X6W5V4T3S2R1Q0P9N8' };
    expect(needsSecondPerson(plan, null)).toBe(true);
    expect(needsSecondPerson(plan, plan)).toBe(false);
  });

  it('offers only the later steps a requirement may hold back', () => {
    expect(guardChoices('quick_job', 'paid').map((g) => g.value)).toEqual([
      'assigned',
      'accepted',
      'completed',
    ]);
    expect(guardChoices('quick_job', 'paid', 'vendor').map((g) => g.value)).toEqual([
      'accepted',
      'completed',
    ]);
    expect(guardChoices('project', 'milestone').map((g) => g.value)).toEqual([
      'milestone_completed',
      'completed',
    ]);
    expect(guardChoices('project', 'unknown')).toHaveLength(6);
  });

  it('edits without changing the draft it was given', () => {
    const d = shippedDraft('quick_job');
    const frozen = JSON.stringify(d);
    const added = addStage(addStage(d, 0), 0);
    expect(added.stages.map((s) => s.code).slice(0, 3)).toEqual(['paid', 'stage_7', 'stage_6']);
    expect(added.stages[1]!.state).toBe('paid');
    expect(addStage({ ...d, stages: [] }, -1).stages[0]!.state).toBe('paid');
    expect(removeStage(d, 0).stages).toHaveLength(4);
    expect(moveStage(d, 0, -1)).toBe(d);
    expect(moveStage(d, 4, 1)).toBe(d);
    expect(moveStage(d, 0, 1).stages[0]!.code).toBe('assigned');
    expect(updateStage(d, 9, { label: 'x' })).toBe(d);
    expect(addRequirement(d, 9, 'document')).toBe(d);
    expect(removeRequirement(d, 9, 0)).toBe(d);
    expect(updateRequirement(d, 0, 3, { label: 'x' })).toBe(d);
    const withDoc = addRequirement(d, 0, 'document');
    expect(withDoc.stages[0]!.requirements[0]).toMatchObject({ uploader: 'customer' });
    expect(removeRequirement(withDoc, 0, 0).stages[0]!.requirements).toEqual([]);
    expect(withKind(d, 'quick_job')).toBe(d);
    expect(withKind({ ...d, serviceCode: 'tiling' }, 'project')).toEqual(
      shippedDraft('project', 'tiling'),
    );
    expect(JSON.stringify(d)).toBe(frozen);
  });

  it('puts a revision in words for its history', () => {
    let d = updateStage(quickJob(), 3, {
      slaHours: '4',
      visibleTo: { customer: true, vendor: true, ops: false },
    });
    d = updateRequirement(d, 2, 0, { blocks: 'completed', statutory: true });
    d = addRequirement(d, 3, 'task_list');
    d = updateRequirement(d, 3, 0, { templateKey: 'tasks.tiling' });
    const project = updateRequirement(
      addRequirement(shippedDraft('project'), 1, 'checklist'),
      1,
      0,
      { checklistKey: 'checklist.qc.paint', blocks: 'quoting' },
    );
    const lines = stageLines(bodyFromDraft(d), 'quick_job:tiling');
    expect(lines[2]).toEqual({
      code: 'accepted',
      title: 'Site safety check (Accepted by the vendor)',
      details: [
        'Site safety checklist from the vendor (statutory), holds back the vendor marking it done',
      ],
    });
    expect(lines[3]!.details).toEqual([
      'SLA 4 business hours from entry',
      'Shown to customer and vendor',
      'Task list tasks.tiling (suggested)',
    ]);
    expect(stageLines(bodyFromDraft(project))[1]!.details).toEqual([
      'Checklist checklist.qc.paint, holds back the first quote',
    ]);
  });

  it('has words for the stage steps’ notices and refusals', () => {
    expect(noticeText('stage_document_accepted')).toMatch(/counts towards its stage/);
    expect(noticeText('stage_document_rejected')).toMatch(/sees your note/);
    expect(noticeText('stage_repinned')).toMatch(/newest stage template/);
    expect(errorText('stage_review_note')).toMatch(/Say why/);
    expect(errorText('STAGE_REPIN_REFUSED')).toMatch(/stays on its template/);
    expect(errorText('STAGE_DOCUMENT_REVIEWED')).toMatch(/reviewed already/);
  });
});
