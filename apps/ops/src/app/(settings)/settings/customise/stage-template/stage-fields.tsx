'use client';
// One stage of the stage template editor (adaptability.md §5.1): its name, code, fixed state, SLA
// and who sees it, and its requirements (documents from the customer or the vendor, checklists,
// suggested task lists), each a set of fields rather than JSON. Changes go up as whole new drafts
// (lib/stage-template.ts); nothing here edits the draft in place. In the admin's look
// (TF-UI-31): a stage is a boxed group, each requirement a group inside it marked on its edge.
import { CHECK, CHECK_BOX } from '../../../../../components/ds';
import { Button, Input, Select } from '../../../../../components/kit';
import {
  guardChoices,
  STAGE_STATES,
  type ChecklistDraft,
  type DocumentDraft,
  type RequirementDraft,
  type RequirementType,
  type StageDraft,
  type StageParty,
  type StageSubject,
  type TaskListDraft,
} from '../../../../../lib/stage-template';
import {
  EDITOR_BOX,
  EDITOR_BUTTONS,
  EDITOR_FIELDSET,
  EDITOR_LEGEND,
  EDITOR_NESTED,
  EDITOR_ROW,
  EDITOR_SUBLEGEND,
} from '../editor';

const NO_GUARD = { value: '', label: 'Nothing: asked, not blocking' };
const PARTIES: { value: StageParty; label: string }[] = [
  { value: 'customer', label: 'Customer' },
  { value: 'vendor', label: 'Vendor' },
  { value: 'ops', label: 'Ops' },
];
const TYPE_WORDS: Record<RequirementType, string> = {
  document: 'Document',
  checklist: 'Checklist',
  task_list: 'Task list',
};

export interface StageEdits {
  change: (change: Partial<StageDraft>) => void;
  move: (by: -1 | 1) => void;
  addAfter: () => void;
  remove: () => void;
  addRequirement: (type: RequirementType) => void;
  changeRequirement: (
    index: number,
    change: Partial<DocumentDraft> | Partial<ChecklistDraft> | Partial<TaskListDraft>,
  ) => void;
  removeRequirement: (index: number) => void;
}

function RequirementFields({
  kind,
  state,
  requirement,
  n,
  at,
  edits,
}: {
  kind: StageSubject;
  state: string;
  requirement: RequirementDraft;
  n: number;
  at: string;
  edits: Pick<StageEdits, 'changeRequirement' | 'removeRequirement'>;
}) {
  const r = requirement;
  const change = (c: Parameters<StageEdits['changeRequirement']>[1]) =>
    edits.changeRequirement(n - 1, c);
  const subject = `requirement ${n} of ${at}`;
  return (
    <fieldset className={`${EDITOR_NESTED} ${EDITOR_FIELDSET}`}>
      <legend className={EDITOR_SUBLEGEND}>
        Requirement {n}: {TYPE_WORDS[r.type]}
      </legend>
      {r.type === 'document' && (
        <div className={EDITOR_ROW}>
          <Input
            label="Document name"
            value={r.label}
            maxLength={80}
            required
            onChange={(e) => change({ label: e.target.value })}
            hint="As the customer or vendor reads it, e.g. Society NOC."
          />
          <Input
            label="Document code"
            value={r.code}
            maxLength={40}
            required
            pattern="[a-z][a-z0-9_]{1,39}"
            onChange={(e) => change({ code: e.target.value })}
            hint="Stable: uploads are kept against it. Lowercase snake_case."
          />
          <Select
            label="Uploaded by"
            value={r.uploader}
            options={PARTIES.filter((p) => p.value !== 'ops')}
            onChange={(e) =>
              change({ uploader: e.target.value === 'vendor' ? 'vendor' : 'customer', blocks: '' })
            }
            hint="Ops cannot upload stage documents in this release."
          />
          <Select
            label="Holds back"
            value={r.blocks}
            options={[NO_GUARD, ...guardChoices(kind, state, r.uploader)]}
            onChange={(e) => change({ blocks: e.target.value })}
          />
          <label className={`${CHECK} sm:col-span-full`}>
            <input
              type="checkbox"
              checked={r.statutory}
              onChange={(e) => change({ statutory: e.target.checked })}
              className={CHECK_BOX}
            />{' '}
            Statutory: the law asks for it (adding or removing one takes a second person)
          </label>
        </div>
      )}
      {r.type === 'checklist' && (
        <div className={EDITOR_ROW}>
          <Input
            label="Checklist key"
            value={r.checklistKey}
            maxLength={90}
            required
            onChange={(e) => change({ checklistKey: e.target.value })}
            hint="A published QC or inspection checklist, e.g. checklist.qc.tiling."
          />
          <Input
            label="Checklist name (optional)"
            value={r.label}
            maxLength={80}
            onChange={(e) => change({ label: e.target.value })}
          />
          <Select
            label="Holds back"
            value={r.blocks}
            options={[NO_GUARD, ...guardChoices(kind, state)]}
            onChange={(e) => change({ blocks: e.target.value })}
          />
        </div>
      )}
      {r.type === 'task_list' && (
        <div className={EDITOR_ROW}>
          <Input
            label="Task list template key"
            value={r.templateKey}
            maxLength={81}
            required
            onChange={(e) => change({ templateKey: e.target.value })}
            hint="Suggested to the crew for this stage; it never holds anything back."
          />
          <Input
            label="Task list name (optional)"
            value={r.label}
            maxLength={80}
            onChange={(e) => change({ label: e.target.value })}
          />
        </div>
      )}
      <div>
        <Button size="sm" variant="ghost" onClick={() => edits.removeRequirement(n - 1)}>
          Remove requirement<span className="sr-only"> {subject}</span>
        </Button>
      </div>
    </fieldset>
  );
}

export function StageFields({
  kind,
  stage,
  n,
  count,
  edits,
}: {
  kind: StageSubject;
  stage: StageDraft;
  n: number;
  count: number;
  edits: StageEdits;
}) {
  const at = `stage ${n}`;
  const hidden = <span className="sr-only"> {at}</span>;
  return (
    <div className={EDITOR_BOX}>
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_LEGEND}>
          Stage {n}: {stage.label.trim() || 'not named yet'}
        </legend>
        <div className={EDITOR_ROW}>
          <Input
            label="Name"
            value={stage.label}
            maxLength={80}
            required
            onChange={(e) => edits.change({ label: e.target.value })}
          />
          <Input
            label="Code"
            value={stage.code}
            maxLength={40}
            required
            pattern="[a-z][a-z0-9_]{1,39}"
            onChange={(e) => edits.change({ code: e.target.value })}
          />
          <Select
            label="State"
            value={stage.state}
            options={[...STAGE_STATES[kind]]}
            onChange={(e) => edits.change({ state: e.target.value })}
            hint="The fixed step of the work this stage is part of."
          />
        </div>
        <div className={EDITOR_ROW}>
          <Input
            label="SLA hours (optional)"
            type="number"
            min={1}
            max={720}
            value={stage.slaHours}
            onChange={(e) => edits.change({ slaHours: e.target.value })}
          />
          <Select
            label="SLA clock"
            value={stage.slaClock}
            options={[
              { value: 'business', label: 'Business hours (holidays skipped)' },
              { value: 'calendar', label: 'Calendar hours' },
            ]}
            onChange={(e) =>
              edits.change({ slaClock: e.target.value === 'calendar' ? 'calendar' : 'business' })
            }
          />
        </div>
        <fieldset className={EDITOR_FIELDSET}>
          <legend className={EDITOR_SUBLEGEND}>Shown to</legend>
          {PARTIES.map((p) => (
            <label key={p.value} className={CHECK}>
              <input
                type="checkbox"
                checked={stage.visibleTo[p.value]}
                onChange={(e) =>
                  edits.change({ visibleTo: { ...stage.visibleTo, [p.value]: e.target.checked } })
                }
                className={CHECK_BOX}
              />{' '}
              {p.label}
            </label>
          ))}
        </fieldset>
        {stage.requirements.map((r, i) => (
          <RequirementFields
            key={i}
            kind={kind}
            state={stage.state}
            requirement={r}
            n={i + 1}
            at={at}
            edits={edits}
          />
        ))}
        <div className={EDITOR_BUTTONS}>
          <Button size="sm" variant="secondary" onClick={() => edits.addRequirement('document')}>
            Add a document{hidden}
          </Button>
          {kind === 'project' && (
            <Button size="sm" variant="secondary" onClick={() => edits.addRequirement('checklist')}>
              Add a checklist{hidden}
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => edits.addRequirement('task_list')}>
            Add a task list{hidden}
          </Button>
        </div>
        <div className={EDITOR_BUTTONS}>
          <Button size="sm" variant="ghost" disabled={n === 1} onClick={() => edits.move(-1)}>
            Move up{hidden}
          </Button>
          <Button size="sm" variant="ghost" disabled={n === count} onClick={() => edits.move(1)}>
            Move down{hidden}
          </Button>
          <Button size="sm" variant="ghost" onClick={edits.addAfter}>
            Add a stage after{hidden}
          </Button>
          <Button size="sm" variant="danger" disabled={count === 1} onClick={edits.remove}>
            Remove stage{hidden}
          </Button>
        </div>
      </fieldset>
    </div>
  );
}
