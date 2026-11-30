'use client';
// The stage template editor (adaptability.md §5.1; R3-21): what a service line's projects or quick
// jobs need at each step, as a form instead of JSON. It starts from the revision in force (or
// today's flow), says what core-api would refuse before anything is sent, and saves through the
// register's own action (a new revision, in force at once or a draft for a second person on
// Approvals), so the refusals and the notices are the generic form's. In the admin's look
// (TF-UI-31): the kit's fields, each stage a boxed group, on the page.
import { useActionState, useState, type FormEvent } from 'react';
import { CODE, HINT } from '../../../../../components/ds';
import { Button, Input, Select, TextArea } from '../../../../../components/kit';
import type { ItemKind } from '../../../../../lib/customise';
import {
  addRequirement,
  addStage,
  bodyFromDraft,
  draftFromBody,
  draftProblems,
  moveStage,
  needsSecondPerson,
  removeRequirement,
  removeStage,
  SUBJECT_WORDS,
  templateKey,
  updateRequirement,
  updateStage,
  withKind,
  type StageSubject,
  type TemplateDraft,
} from '../../../../../lib/stage-template';
import { saveItem, type ItemRefusal } from '../actions';
import {
  EDITOR_FIELDSET,
  EDITOR_FORM,
  EDITOR_LEGEND,
  EDITOR_ROW,
  EDITOR_STACK,
  EDITOR_TITLE,
  Problems,
} from '../editor';
import { StageFields, type StageEdits } from './stage-fields';

const subjectOf = (value: string): StageSubject =>
  value === 'quick_job' ? 'quick_job' : 'project';

export interface ServiceChoice {
  code: string;
  name: string;
}

function ProjectFields({
  draft,
  set,
}: {
  draft: TemplateDraft;
  set: (change: Partial<TemplateDraft>) => void;
}) {
  return (
    <div className={EDITOR_ROW}>
      <Select
        label="Paths offered"
        value={draft.path}
        options={[
          { value: 'both', label: 'Quotes and packages' },
          { value: 'quote', label: 'Quotes after an inspection only' },
          { value: 'package', label: 'Packages only' },
        ]}
        onChange={(e) => set({ path: e.target.value as TemplateDraft['path'] })}
      />
      <Select
        label="Inspection"
        value={draft.inspectionRequired}
        options={[
          { value: 'quote_path', label: 'Before quotes (as today)' },
          { value: 'every_path', label: 'Before every project, packages too' },
        ]}
        onChange={(e) =>
          set({
            inspectionRequired: e.target.value === 'every_path' ? 'every_path' : 'quote_path',
          })
        }
      />
      <Input
        label="Inspection checklist (optional)"
        value={draft.inspectionChecklistKey}
        maxLength={90}
        onChange={(e) => set({ inspectionChecklistKey: e.target.value })}
        hint="A published checklist key; empty keeps checklist.inspection.<service>."
      />
      <Input
        label="Milestone plan (optional)"
        value={draft.milestonePlanTemplateId}
        maxLength={30}
        onChange={(e) => set({ milestonePlanTemplateId: e.target.value })}
        hint="A plan template id (tpl_…); empty keeps the service's default plan. Changing it takes a second person."
      />
    </div>
  );
}

export function StageTemplateForm({
  kind,
  itemKey,
  body,
  services,
}: {
  kind: ItemKind;
  /** A new revision of this key, or a new key when unset. */
  itemKey?: string | undefined;
  /** The body in force, to start from and to compare with. */
  body?: unknown;
  services: readonly ServiceChoice[];
}) {
  const [refused, action, pending] = useActionState<ItemRefusal | null, FormData>(saveItem, null);
  const [draft, setDraft] = useState<TemplateDraft>(() => draftFromBody(body, itemKey));
  const [checked, setChecked] = useState(false);
  const [previous] = useState<TemplateDraft | null>(() =>
    body === undefined ? null : draftFromBody(body, itemKey),
  );
  const problems = draftProblems(draft);
  const key = itemKey ?? templateKey(draft);
  const second = needsSecondPerson(draft, previous);
  const id = `stage-template-${itemKey ?? 'new'}`;
  const set = (change: Partial<TemplateDraft>) => setDraft((d) => ({ ...d, ...change }));

  const edits = (at: number): StageEdits => ({
    change: (change) => setDraft((d) => updateStage(d, at, change)),
    move: (by) => setDraft((d) => moveStage(d, at, by)),
    addAfter: () => setDraft((d) => addStage(d, at)),
    remove: () => setDraft((d) => removeStage(d, at)),
    addRequirement: (type) => setDraft((d) => addRequirement(d, at, type)),
    changeRequirement: (index, change) => setDraft((d) => updateRequirement(d, at, index, change)),
    removeRequirement: (index) => setDraft((d) => removeRequirement(d, at, index)),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    setChecked(true);
    if (problems.length > 0) event.preventDefault();
  };

  return (
    <form
      action={action}
      onSubmit={submit}
      noValidate
      className={EDITOR_FORM}
      aria-labelledby={`${id}-title`}
    >
      <h3 id={`${id}-title`} className={EDITOR_TITLE}>
        {itemKey ? `New revision of ${itemKey}` : 'New stage template'}
      </h3>
      <input type="hidden" name="kind" value={kind.kind} />
      <input type="hidden" name="key" value={key} />
      <input type="hidden" name="body" value={JSON.stringify(bodyFromDraft(draft))} />
      {refused && <Problems title={`Not saved. ${refused.message}`} problems={refused.problems} />}
      {checked && problems.length > 0 && (
        <Problems title="Not saved yet: check these first." problems={problems} />
      )}
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_LEGEND}>What it applies to</legend>
        {itemKey ? (
          <p className="text-sm text-ink">
            {SUBJECT_WORDS[draft.kind]} of{' '}
            {draft.serviceCode ? (
              <code className={CODE}>{draft.serviceCode}</code>
            ) : (
              'every service without its own'
            )}
          </p>
        ) : (
          <div className={EDITOR_ROW}>
            <Select
              label="Work of"
              value={draft.kind}
              options={[
                { value: 'project', label: 'Projects' },
                { value: 'quick_job', label: 'Quick jobs' },
              ]}
              onChange={(e) => setDraft((d) => withKind(d, subjectOf(e.target.value)))}
              hint="Changing it starts the stages again from today's flow of that kind."
            />
            <Input
              label="Service code"
              value={draft.serviceCode}
              maxLength={40}
              list={`${id}-services`}
              onChange={(e) => set({ serviceCode: e.target.value })}
              hint="A catalogue service, or a new line's code before it is listed. Empty: the default for every service without its own."
            />
            <datalist id={`${id}-services`}>
              {services.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </datalist>
          </div>
        )}
        <p className={HINT}>
          Key <code className={CODE}>{key}</code>. Work requested from now runs on this revision;
          work already requested keeps the revision it started with until Ops move it.
        </p>
        {draft.kind === 'project' && <ProjectFields draft={draft} set={set} />}
      </fieldset>
      <div className={EDITOR_STACK}>
        {draft.stages.map((s, i) => (
          <StageFields
            key={i}
            kind={draft.kind}
            stage={s}
            n={i + 1}
            count={draft.stages.length}
            edits={edits(i)}
          />
        ))}
      </div>
      <TextArea
        label="Note (optional)"
        name="note"
        maxLength={500}
        rows={2}
        defaultValue={refused?.typed.note ?? ''}
      />
      <p className={HINT}>
        {second
          ? 'This revision changes the milestone plan or a statutory document, so it waits on Approvals for a second person.'
          : 'One person decides: it is in force as soon as it is saved.'}
      </p>
      <div>
        <Button type="submit" loading={pending}>
          Save stage template
        </Button>
      </div>
    </form>
  );
}
