'use client';
// The approval policy editor (adaptability.md §6.2; R3-27): who approves a process after its coded
// approver, as a form instead of JSON. Rules in order, the first whose conditions hold deciding,
// each over the facts its process gives (amount bands in rupees, cities, services, trades, custom
// fields); a band either goes through on the coded approver alone or adds up to six stages. It
// starts from the revision in force, says what core-api would refuse before anything is sent, and
// saves through the register's own action: policies decide who approves money and access, so each
// revision is a draft a second admin activates on Approvals. In the admin's look (TF-UI-31):
// the kit's fields, each rule a boxed group with its stages inside, on the page.
import { useActionState, useState, type FormEvent } from 'react';
import { CHECK, CHECK_BOX, CODE, HINT } from '../../../../../components/ds';
import { Button, Input, Select, TextArea } from '../../../../../components/kit';
import type { ProcessOut } from '../../../../../lib/approvals';
import {
  addApprover,
  addRule,
  addStage,
  bodyFromDraft,
  draftFromBody,
  draftProblems,
  MAX_RULES,
  MAX_STAGES,
  moveRule,
  moveStage,
  removeApprover,
  removeRule,
  removeStage,
  updateApprover,
  updateRule,
  updateStage,
  type PolicyDraft,
  type RuleDraft,
} from '../../../../../lib/approval-policy';
import type { ItemKind } from '../../../../../lib/customise';
import { saveItem, type ItemRefusal } from '../actions';
import {
  EDITOR_BOX,
  EDITOR_BUTTONS,
  EDITOR_FIELDSET,
  EDITOR_FORM,
  EDITOR_LEGEND,
  EDITOR_ROW,
  EDITOR_STACK,
  EDITOR_TITLE,
  Problems,
} from '../editor';
import { StageFields, type StageEdits } from './stage-fields';

const ALL_FACTS = ['amount', 'service', 'city', 'trade', 'custom'];

export type ProcessChoice = Pick<
  ProcessOut,
  'process' | 'label' | 'help' | 'transition' | 'codedApprover' | 'floors' | 'facts'
>;

function Conditions({
  rule,
  facts,
  change,
}: {
  rule: RuleDraft;
  facts: readonly string[];
  change: (change: Partial<RuleDraft>) => void;
}) {
  return (
    <div className={EDITOR_ROW}>
      {facts.includes('amount') && (
        <>
          <Input
            label="From, rupees (optional)"
            value={rule.amountFrom}
            inputMode="decimal"
            onChange={(e) => change({ amountFrom: e.target.value })}
            hint="Requests of at least this amount."
          />
          <Input
            label="Below, rupees (optional)"
            value={rule.amountBelow}
            inputMode="decimal"
            onChange={(e) => change({ amountBelow: e.target.value })}
            hint="Requests of less than this amount."
          />
        </>
      )}
      {facts.includes('city') && (
        <Input
          label="Cities (optional)"
          value={rule.cities}
          maxLength={3000}
          onChange={(e) => change({ cities: e.target.value })}
          hint="As records name them, separated by commas."
        />
      )}
      {facts.includes('service') && (
        <Input
          label="Service codes (optional)"
          value={rule.serviceCodes}
          maxLength={3000}
          onChange={(e) => change({ serviceCodes: e.target.value })}
          hint="Catalogue service codes, separated by commas."
        />
      )}
      {facts.includes('trade') && (
        <Input
          label="Trades (optional)"
          value={rule.trades}
          maxLength={3000}
          onChange={(e) => change({ trades: e.target.value })}
          hint="Trade codes, separated by commas: any of them matches."
        />
      )}
      {facts.includes('custom') && (
        <TextArea
          label="Custom field values (optional)"
          rows={2}
          maxLength={2000}
          value={rule.custom}
          onChange={(e) => change({ custom: e.target.value })}
          hint="One field = value a line: true, false, a number, or text (in quotes to keep a number as text)."
        />
      )}
    </div>
  );
}

export function ApprovalPolicyForm({
  kind,
  itemKey,
  body,
  processes,
  permissions,
}: {
  kind: ItemKind;
  /** A new revision of this process's policy, or a new one when unset. */
  itemKey?: string | undefined;
  /** The body in force, to start from. */
  body?: unknown;
  processes: readonly ProcessChoice[];
  /** The permissions an approver may name (the kind's schema); empty: typed freely. */
  permissions: readonly string[];
}) {
  const [refused, action, pending] = useActionState<ItemRefusal | null, FormData>(saveItem, null);
  const [draft, setDraft] = useState<PolicyDraft>(() => draftFromBody(body));
  const [process, setProcess] = useState(itemKey ?? '');
  const [checked, setChecked] = useState(false);
  const chosen = processes.find((p) => p.process === process);
  const facts = chosen?.facts ?? ALL_FACTS;
  const problems = [
    ...(process === '' ? ['Choose the process this policy is for.'] : []),
    ...draftProblems(draft, facts, permissions),
  ];
  const id = `approval-policy-${itemKey ?? 'new'}`;
  const permissionsList = `${id}-permissions`;
  const rule = (r: number) => (change: Partial<RuleDraft>) =>
    setDraft((d) => updateRule(d, r, change));

  const edits = (r: number, s: number): StageEdits => ({
    change: (change) => setDraft((d) => updateStage(d, r, s, change)),
    changeApprover: (a, change) => setDraft((d) => updateApprover(d, r, s, a, change)),
    addApprover: () => setDraft((d) => addApprover(d, r, s)),
    removeApprover: (a) => setDraft((d) => removeApprover(d, r, s, a)),
    move: (by) => setDraft((d) => moveStage(d, r, s, by)),
    remove: () => setDraft((d) => removeStage(d, r, s)),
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
        {itemKey ? `New revision of ${itemKey}` : 'New approval policy'}
      </h3>
      <input type="hidden" name="kind" value={kind.kind} />
      <input type="hidden" name="key" value={process} />
      <input type="hidden" name="body" value={JSON.stringify(bodyFromDraft(draft))} />
      {refused && <Problems title={`Not saved. ${refused.message}`} problems={refused.problems} />}
      {checked && problems.length > 0 && (
        <Problems title="Not saved yet: check these first." problems={problems} />
      )}
      {permissions.length > 0 && (
        <datalist id={permissionsList}>
          {permissions.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      )}
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_LEGEND}>The process</legend>
        {itemKey ? (
          <p className="text-sm text-ink">
            <code className={CODE}>{itemKey}</code>
            {chosen && <>: {chosen.label}</>}
          </p>
        ) : (
          <Select
            label="Process"
            value={process}
            placeholder="Choose a process"
            options={processes.map((p) => ({ value: p.process, label: p.label }))}
            onChange={(e) => setProcess(e.target.value)}
            fieldClassName="sm:max-w-md"
          />
        )}
        {chosen && (
          <p className={HINT}>
            {chosen.help} It stands before <em>{chosen.transition}</em>. Holders of{' '}
            <code className={CODE}>{chosen.codedApprover}</code> decide first, always; these rules
            add approvers after them.
            {chosen.floors.length > 0 && <> Whatever the policy says: {chosen.floors.join(' ')}</>}
          </p>
        )}
      </fieldset>
      <p className={HINT}>
        The first rule whose conditions hold decides; a request no rule matches goes ahead on the
        coded approver alone, as today.
      </p>
      <div className={EDITOR_STACK}>
        {draft.rules.map((r, i) => {
          const at = `Rule ${i + 1}`;
          return (
            <div key={i} className={EDITOR_BOX}>
              <fieldset className={EDITOR_FIELDSET}>
                <legend className={EDITOR_LEGEND}>{at}</legend>
                <Input
                  label="Rule name (optional)"
                  value={r.label}
                  maxLength={80}
                  onChange={(e) => rule(i)({ label: e.target.value })}
                  hint="As approvers and the replay name it, e.g. Large budgets."
                  fieldClassName="sm:max-w-md"
                />
                <Conditions rule={r} facts={facts} change={rule(i)} />
                <label className={CHECK}>
                  <input
                    type="checkbox"
                    checked={r.autoApprove}
                    onChange={(e) => rule(i)({ autoApprove: e.target.checked })}
                    className={CHECK_BOX}
                  />{' '}
                  Approve this band automatically: the coded approver alone, no further stage
                </label>
                {!r.autoApprove && (
                  <>
                    {r.stages.map((s, j) => (
                      <StageFields
                        key={j}
                        stage={s}
                        at={`${at}, stage ${j + 1}`}
                        n={j + 1}
                        count={r.stages.length}
                        permissionsList={permissionsList}
                        edits={edits(i, j)}
                      />
                    ))}
                    <div>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={r.stages.length >= MAX_STAGES}
                        onClick={() => setDraft((d) => addStage(d, i))}
                      >
                        Add a stage<span className="sr-only"> to {at}</span>
                      </Button>
                    </div>
                  </>
                )}
                <div className={EDITOR_BUTTONS}>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={i === 0}
                    onClick={() => setDraft((d) => moveRule(d, i, -1))}
                  >
                    Move up<span className="sr-only"> {at}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={i === draft.rules.length - 1}
                    onClick={() => setDraft((d) => moveRule(d, i, 1))}
                  >
                    Move down<span className="sr-only"> {at}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={draft.rules.length >= MAX_RULES}
                    onClick={() => setDraft((d) => addRule(d, i))}
                  >
                    Add a rule after {at.toLowerCase()}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setDraft((d) => removeRule(d, i))}
                  >
                    Remove<span className="sr-only"> {at}</span>
                  </Button>
                </div>
              </fieldset>
            </div>
          );
        })}
        {draft.rules.length === 0 && (
          <div>
            <Button size="sm" variant="secondary" onClick={() => setDraft((d) => addRule(d, -1))}>
              Add a rule
            </Button>
          </div>
        )}
      </div>
      <TextArea
        label="Note (optional)"
        name="note"
        maxLength={500}
        rows={2}
        defaultValue={refused?.typed.note ?? ''}
      />
      <p className={HINT}>
        A policy decides who approves money and access, so it is saved as a draft and another admin
        activates it on Approvals. Replay it over the last 30 days from its history first.
      </p>
      <div>
        <Button type="submit" loading={pending}>
          Save approval policy
        </Button>
      </div>
    </form>
  );
}
