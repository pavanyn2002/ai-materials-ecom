'use client';
// One stage of the approval policy editor (adaptability.md §6.2): who decides (holders of a
// permission, optionally only in the record's city, or named staff; any n of several), the
// constraints, the SLA and, past it, who else may decide. Changes go up as whole new drafts
// (lib/approval-policy.ts); nothing here edits the draft in place. In the admin's look
// (TF-UI-31): a stage is a boxed group, each approver a group inside it marked on its edge.
import { CHECK, CHECK_BOX } from '../../../../../components/ds';
import { Button, Input, Select } from '../../../../../components/kit';
import type { ApproverDraft, StageDraft } from '../../../../../lib/approval-policy';
import {
  EDITOR_BOX,
  EDITOR_BUTTONS,
  EDITOR_FIELDSET,
  EDITOR_LEGEND,
  EDITOR_NESTED,
  EDITOR_ROW,
} from '../editor';

export interface StageEdits {
  change: (change: Partial<StageDraft>) => void;
  changeApprover: (index: number, change: Partial<ApproverDraft>) => void;
  addApprover: () => void;
  removeApprover: (index: number) => void;
  move: (by: -1 | 1) => void;
  remove: () => void;
}

const TYPES = [
  { value: 'permission', label: 'Holders of a permission' },
  { value: 'staff', label: 'Named staff' },
];

export function ApproverFields({
  approver,
  name,
  permissionsList,
  change,
}: {
  approver: ApproverDraft;
  /** "Approver 1", "Escalation": each label starts with it. */
  name: string;
  /** The id of the datalist of permissions. */
  permissionsList: string;
  change: (change: Partial<ApproverDraft>) => void;
}) {
  return (
    <div className={EDITOR_ROW}>
      <Select
        label={`${name}: decided by`}
        value={approver.type}
        options={TYPES}
        onChange={(e) => change({ type: e.target.value === 'staff' ? 'staff' : 'permission' })}
      />
      {approver.type === 'permission' ? (
        <>
          <Input
            label={`${name}: permission`}
            value={approver.permission}
            maxLength={80}
            list={permissionsList}
            onChange={(e) => change({ permission: e.target.value })}
            hint="e.g. promotions:manage. Its holders decide."
          />
          <label className={`${CHECK} sm:col-span-full`}>
            <input
              type="checkbox"
              checked={approver.inRecordCity}
              onChange={(e) => change({ inRecordCity: e.target.checked })}
              className={CHECK_BOX}
            />{' '}
            {name}: staff limited to cities decide only their cities’ records
          </label>
        </>
      ) : (
        <Input
          label={`${name}: staff user ids`}
          value={approver.staff}
          maxLength={700}
          onChange={(e) => change({ staff: e.target.value })}
          hint="usr_… ids, separated by commas; up to 20."
        />
      )}
    </div>
  );
}

export function StageFields({
  stage,
  at,
  n,
  count,
  permissionsList,
  edits,
}: {
  stage: StageDraft;
  /** "Rule 1, stage 2": the group's name. */
  at: string;
  n: number;
  count: number;
  permissionsList: string;
  edits: StageEdits;
}) {
  const s = stage;
  return (
    <div className={EDITOR_BOX}>
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_LEGEND}>{at}</legend>
        <Input
          label="Stage name (optional)"
          value={s.label}
          maxLength={80}
          onChange={(e) => edits.change({ label: e.target.value })}
          hint="As approvers read it, e.g. Finance check."
          fieldClassName="sm:max-w-md"
        />
        {s.approvers.map((a, i) => (
          <div key={i} className={`${EDITOR_NESTED} flex flex-col items-start gap-2`}>
            <div className="w-full min-w-0">
              <ApproverFields
                approver={a}
                name={`Approver ${i + 1}`}
                permissionsList={permissionsList}
                change={(c) => edits.changeApprover(i, c)}
              />
            </div>
            {s.approvers.length > 1 && (
              <Button size="sm" variant="ghost" onClick={() => edits.removeApprover(i)}>
                Remove approver {i + 1}
                <span className="sr-only"> of {at}</span>
              </Button>
            )}
          </div>
        ))}
        <div>
          <Button size="sm" variant="secondary" onClick={edits.addApprover}>
            Add an approver<span className="sr-only"> to {at}</span>
          </Button>
        </div>
        <div className={EDITOR_ROW}>
          <Input
            label="How many different people approve"
            type="number"
            min={1}
            max={5}
            value={s.need}
            onChange={(e) => edits.change({ need: e.target.value })}
            hint="Any of the approvers above count; 1 to 5."
          />
          <Input
            label="SLA, hours"
            type="number"
            min={1}
            max={720}
            value={s.slaHours}
            onChange={(e) => edits.change({ slaHours: e.target.value })}
            hint="From the step’s opening, calendar hours; 1 to 720."
          />
        </div>
        <label className={CHECK}>
          <input
            type="checkbox"
            checked={s.notRequester}
            onChange={(e) => edits.change({ notRequester: e.target.checked })}
            className={CHECK_BOX}
          />{' '}
          Never the one who asked (they never decide, whatever this says)
        </label>
        <label className={CHECK}>
          <input
            type="checkbox"
            checked={s.notPreviousApprover}
            onChange={(e) => edits.change({ notPreviousApprover: e.target.checked })}
            className={CHECK_BOX}
          />{' '}
          Never someone who decided an earlier stage
        </label>
        <label className={CHECK}>
          <input
            type="checkbox"
            checked={s.escalate}
            onChange={(e) => edits.change({ escalate: e.target.checked })}
            className={CHECK_BOX}
          />{' '}
          Past the SLA, escalate: someone else may decide too
        </label>
        {s.escalate && (
          <div className={EDITOR_NESTED}>
            <ApproverFields
              approver={s.escalateTo}
              name="Escalation"
              permissionsList={permissionsList}
              change={(c) => edits.change({ escalateTo: { ...s.escalateTo, ...c } })}
            />
          </div>
        )}
        <div className={EDITOR_BUTTONS}>
          <Button size="sm" variant="ghost" disabled={n === 1} onClick={() => edits.move(-1)}>
            Move up<span className="sr-only"> {at}</span>
          </Button>
          <Button size="sm" variant="ghost" disabled={n === count} onClick={() => edits.move(1)}>
            Move down<span className="sr-only"> {at}</span>
          </Button>
          <Button size="sm" variant="danger" disabled={count === 1} onClick={edits.remove}>
            Remove<span className="sr-only"> {at}</span>
          </Button>
        </div>
      </fieldset>
    </div>
  );
}
