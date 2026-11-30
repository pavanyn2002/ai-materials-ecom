'use client';
// The rule builder (adaptability.md §6.3, R3-29): a rule as a form instead of JSON. When it starts
// (an event from core-api's list, or a schedule), only when (condition rows: a field, a test, a
// value), what it does (up to ten actions) and its budget. It says what core-api would refuse
// before anything is sent, dry-runs the rule over the last seven days without doing anything,
// and saves it through the register: in force at once, or a draft for a second person.
// In the admin's look (TF-UI-40): a long form on its page, each part a boxed fieldset with
// its fields side by side from a tablet up, each condition a group inside it, buttons in a row.
import { useActionState, useState, type FormEvent, type ReactNode } from 'react';
import { CODE, HINT } from '../../../../components/ds';
import { Button, Input, Select, TextArea } from '../../../../components/kit';
import type { DryRunResult } from '../../../../lib/automation-log';
import {
  COMPARISON_WORDS,
  COMPARISONS,
  conditionWords,
  draftFromBody,
  draftProblems,
  keyFromName,
  MAX_ACTIONS,
  MAX_OPERATORS,
  needsSecondPerson,
  newAction,
  PATH_SUGGESTIONS,
  ruleKeyOk,
  type ActionDraft,
  type Comparison,
  type ConditionRow,
  type RuleDraft,
} from '../../../../lib/automations';
import {
  EDITOR_BOX,
  EDITOR_BUTTONS,
  EDITOR_FIELDSET,
  EDITOR_FORM,
  EDITOR_LEGEND,
  EDITOR_NESTED,
  EDITOR_ROW,
  EDITOR_STACK,
  EDITOR_SUBLEGEND,
  EDITOR_TITLE,
  Problems,
} from '../customise/editor';
import { ActionFields, type ActionChoices } from './action-fields';
import { dryRunAutomation, saveAutomation, type DryRunState, type RuleRefusal } from './actions';
import type { TriggerChoice } from './data';
import { DryRunResultView } from './dry-run-result';

/** A part of the rule: a box around its fieldset, so the legend sits inside. */
function Part({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <div className={EDITOR_BOX}>
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_LEGEND}>{legend}</legend>
        {children}
      </fieldset>
    </div>
  );
}

function ConditionFields({
  row,
  n,
  id,
  change,
  remove,
}: {
  row: ConditionRow;
  n: number;
  id: string;
  change: (row: ConditionRow) => void;
  remove: () => void;
}) {
  return (
    <div className={EDITOR_NESTED}>
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_SUBLEGEND}>Condition {n}</legend>
        <div className={EDITOR_ROW}>
          <Input
            label="Field"
            value={row.path}
            maxLength={200}
            list={`${id}-paths`}
            onChange={(e) => change({ ...row, path: e.target.value })}
          />
          <Select
            label="Test"
            value={row.op}
            options={COMPARISONS.map((c) => ({ value: c, label: COMPARISON_WORDS[c] }))}
            onChange={(e) => change({ ...row, op: e.target.value as Comparison })}
          />
          {row.op !== 'exists' && (
            <Input
              label="Value"
              value={row.value}
              maxLength={row.op === 'in' ? 4000 : 200}
              onChange={(e) => change({ ...row, value: e.target.value })}
              hint={
                row.op === 'in'
                  ? 'Values separated by commas.'
                  : 'Numbers and true or false are read as such; put text in "quotes" to keep it text.'
              }
            />
          )}
        </div>
        <div className={EDITOR_BUTTONS}>
          <Button variant="ghost" size="sm" onClick={remove}>
            Remove condition {n}
          </Button>
        </div>
      </fieldset>
    </div>
  );
}

export function RuleBuilder({
  itemKey,
  body,
  events,
  choices,
}: {
  /** A new revision of this rule, or a new rule when unset. */
  itemKey?: string | undefined;
  /** The body in force (or the latest), to start from. */
  body?: unknown;
  events: readonly TriggerChoice[];
  choices: ActionChoices;
}) {
  const [refused, save, saving] = useActionState<RuleRefusal | null, FormData>(
    saveAutomation,
    null,
  );
  const [dry, dryRun, running] = useActionState<DryRunState | null, FormData>(
    dryRunAutomation,
    null,
  );
  const [draft, setDraft] = useState<RuleDraft>(() => draftFromBody(body));
  // Stable keys for the action boxes, so removing one never hands its typing to the next.
  const [actionKeys, setActionKeys] = useState<number[]>(() => draft.actions.map((_, i) => i));
  const [nextKey, setNextKey] = useState(draft.actions.length);
  const [key, setKey] = useState(itemKey ?? '');
  const [keyTyped, setKeyTyped] = useState(Boolean(itemKey));
  const [note, setNote] = useState('');
  const [checked, setChecked] = useState(false);
  const [driedFor, setDriedFor] = useState<string | null>(null);
  const id = `rule-${itemKey ?? 'new'}`;
  const ruleKey = itemKey ?? (keyTyped ? key : keyFromName(draft.name));
  const problems = [
    ...(ruleKeyOk(ruleKey) ? [] : ['Give the rule a key of 2 to 60 a-z, 0-9, _ . - from a letter']),
    ...draftProblems(draft),
  ];
  const json = JSON.stringify(draft);
  const set = (change: Partial<RuleDraft>) => setDraft((d) => ({ ...d, ...change }));
  const setRow = (at: number, row: ConditionRow) =>
    setDraft((d) => ({ ...d, conditions: d.conditions.map((r, i) => (i === at ? row : r)) }));
  const setAction = (at: number, action: ActionDraft) =>
    setDraft((d) => ({ ...d, actions: d.actions.map((a, i) => (i === at ? action : a)) }));
  const addAction = () => {
    setDraft((d) => ({ ...d, actions: [...d.actions, newAction('create_task')] }));
    setActionKeys((k) => [...k, nextKey]);
    setNextKey((n) => n + 1);
  };
  const removeAction = (at: number) => {
    setDraft((d) => ({ ...d, actions: d.actions.filter((_, i) => i !== at) }));
    setActionKeys((k) => k.filter((_, i) => i !== at));
  };
  const name = (userId: string) => choices.staff.find((s) => s.userId === userId)?.name ?? userId;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    setChecked(true);
    if (problems.length > 0) {
      event.preventDefault();
      return;
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter?.getAttribute('data-dry-run') === 'true') setDriedFor(json);
  };

  const result: DryRunResult | undefined = dry?.result;
  return (
    <form
      onSubmit={submit}
      action={save}
      noValidate
      className={EDITOR_FORM}
      aria-labelledby={`${id}-title`}
    >
      <h3 id={`${id}-title`} className={EDITOR_TITLE}>
        {itemKey ? `New revision of ${itemKey}` : 'New automation'}
      </h3>
      <input type="hidden" name="key" value={ruleKey} />
      <input type="hidden" name="draft" value={json} />
      <input type="hidden" name="saved" value={itemKey ? 'true' : 'false'} />
      {refused && <Problems title={`Not saved. ${refused.message}`} problems={refused.problems} />}
      {checked && problems.length > 0 && (
        <Problems title="Not saved yet: check these first." problems={problems} />
      )}

      <Part legend="The rule">
        <div className={EDITOR_ROW}>
          <Input
            label="Name"
            value={draft.name}
            maxLength={80}
            onChange={(e) => set({ name: e.target.value })}
          />
          {itemKey ? (
            <p className={`${HINT} sm:self-end`}>
              Key <code className={CODE}>{itemKey}</code>. A new revision replaces the one in force
              when it is activated.
            </p>
          ) : (
            <Input
              label="Key"
              value={ruleKey}
              maxLength={60}
              onChange={(e) => {
                setKeyTyped(true);
                setKey(e.target.value);
              }}
              hint="Stable: lowercase letters, digits and _ . - from a letter. It cannot change later."
            />
          )}
          <Input
            label="Description (optional)"
            value={draft.description}
            maxLength={500}
            onChange={(e) => set({ description: e.target.value })}
            fieldClassName="sm:col-span-full"
          />
        </div>
      </Part>

      <Part legend="When">
        <div className={EDITOR_ROW}>
          <Select
            label="Starts"
            value={draft.when}
            options={[
              { value: 'event', label: 'When something happens' },
              { value: 'schedule', label: 'On a schedule' },
            ]}
            onChange={(e) => set({ when: e.target.value === 'schedule' ? 'schedule' : 'event' })}
          />
          {draft.when === 'event' ? (
            <Select
              label="Event"
              value={draft.event}
              placeholder="Choose what happens"
              options={events.map((e) => ({ value: e.type, label: e.label }))}
              onChange={(e) => set({ event: e.target.value })}
              hint="Events the platform records; SLA breaches are among them. What an automation causes starts nothing."
            />
          ) : (
            <Input
              label="Schedule (cron, India time)"
              value={draft.cron}
              maxLength={60}
              onChange={(e) => set({ cron: e.target.value })}
              hint="Five fields: minute hour day month weekday, the minute one number (at most hourly). 0 9 * * 1-5 is 9:00 on weekdays."
            />
          )}
        </div>
      </Part>

      <Part legend="Only when (optional)">
        <datalist id={`${id}-paths`}>
          {PATH_SUGGESTIONS.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
        {draft.advancedIf !== null && draft.advancedIf !== undefined ? (
          <>
            <p className="text-sm leading-relaxed text-ink">
              Kept as it is: {conditionWords(draft.advancedIf)}. The rows below cannot show a nested
              condition.
            </p>
            <div className={EDITOR_BUTTONS}>
              <Button variant="secondary" size="sm" onClick={() => set({ advancedIf: null })}>
                Replace it with rows
              </Button>
            </div>
          </>
        ) : (
          <>
            {draft.conditions.length > 1 && (
              <div className={EDITOR_ROW}>
                <Select
                  label="Match"
                  value={draft.match}
                  options={[
                    { value: 'all', label: 'All of these' },
                    { value: 'any', label: 'Any of these' },
                  ]}
                  onChange={(e) => set({ match: e.target.value === 'any' ? 'any' : 'all' })}
                />
              </div>
            )}
            {draft.conditions.map((row, i) => (
              <ConditionFields
                key={i}
                row={row}
                n={i + 1}
                id={id}
                change={(r) => setRow(i, r)}
                remove={() =>
                  setDraft((d) => ({ ...d, conditions: d.conditions.filter((_, j) => j !== i) }))
                }
              />
            ))}
            {draft.conditions.length < MAX_OPERATORS - 1 && (
              <div className={EDITOR_BUTTONS}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      conditions: [...d.conditions, { path: '', op: 'eq', value: '' }],
                    }))
                  }
                >
                  Add a condition
                </Button>
              </div>
            )}
            <p className={HINT}>
              Fields are facts of the event (data.…), its time (event.hourIst, event.weekdayIst) or
              the record it is about (record.state, record.city, record.custom.…). A missing fact
              fails its test.
            </p>
          </>
        )}
      </Part>

      <div className={EDITOR_STACK}>
        {draft.actions.map((a, i) => (
          <ActionFields
            key={actionKeys[i] ?? i}
            action={a}
            n={i + 1}
            count={draft.actions.length}
            choices={choices}
            change={(action) => setAction(i, action)}
            remove={() => removeAction(i)}
          />
        ))}
        {draft.actions.length < MAX_ACTIONS && (
          <div className={EDITOR_BUTTONS}>
            <Button variant="secondary" size="sm" onClick={addAction}>
              Add an action
            </Button>
          </div>
        )}
      </div>

      <Part legend="Budget">
        <div className={EDITOR_ROW}>
          <Input
            label="Runs an hour, at most (optional)"
            value={draft.maxRunsPerHour}
            inputMode="numeric"
            onChange={(e) => set({ maxRunsPerHour: e.target.value })}
            hint="Runs past it in an hour are logged as over budget and do nothing. Empty: the setting's limit for every rule."
          />
        </div>
      </Part>

      <TextArea
        label="Note (optional)"
        name="note"
        maxLength={500}
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />

      {dry?.message && <Problems title={`Not dry-run. ${dry.message}`} problems={dry.problems} />}
      {result && <DryRunResultView result={result} stale={driedFor !== json} who={name} />}
      <p className={HINT}>
        {needsSecondPerson(draft)
          ? 'This rule calls a webhook, sets a field or messages customers or vendors, so it waits on Approvals for a second person.'
          : 'Staff-only actions: one person decides, and it is in force as soon as it is saved.'}
      </p>
      <div className={EDITOR_BUTTONS}>
        <Button
          type="submit"
          variant="secondary"
          formAction={dryRun}
          data-dry-run="true"
          loading={running}
        >
          Dry run over the last 7 days
        </Button>
        <Button type="submit" loading={saving}>
          Save automation
        </Button>
      </div>
    </form>
  );
}
