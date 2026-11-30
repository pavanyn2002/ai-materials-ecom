'use client';
// One action of the rule builder (adaptability.md §6.3, R3-29): what it does and its own boxes:
// who a lead or ticket goes to and how, a task for a person or a permission's holders, a message
// and who it goes to, a field to set (a custom field or the lead's follow-up), or an endpoint.
// In the admin's look (TF-UI-40): an action is a boxed group, its fields side by side from a
// tablet up, the people and recipients to tick a group inside it marked on its edge.
import { useState } from 'react';
import { CHECK, CHECK_BOX } from '../../../../components/ds';
import { Button, Input, Select, TextArea } from '../../../../components/kit';
import {
  ACTION_LABEL,
  ACTION_TYPES,
  FOLLOW_UP_FIELD,
  newAction,
  STAFF_LISTS,
  STRATEGY_WORDS,
  TICKET_TEAMS,
  type ActionDraft,
  type ActionType,
  type Recipients,
  type Strategy,
  type TicketTeam,
} from '../../../../lib/automations';
import {
  EDITOR_BOX,
  EDITOR_BUTTONS,
  EDITOR_FIELDSET,
  EDITOR_LEGEND,
  EDITOR_NESTED,
  EDITOR_ROW,
  EDITOR_SUBLEGEND,
} from '../customise/editor';
import type { StaffChoice } from './data';

export interface ActionChoices {
  staff: readonly StaffChoice[];
  endpoints: readonly string[];
  coreFields: readonly { field: string; label: string }[];
}

type Change = (action: ActionDraft) => void;

/** A group of boxes to tick inside an action's fields: the whole row, a rule on its start edge. */
// i18n-ignore: class names
const TICK_GROUP = `${EDITOR_NESTED} sm:col-span-full`;

const idsOf = (raw: string) =>
  raw
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter((v) => v !== '');

/** Ids typed with commas: the text stays as typed, the list follows it. */
function IdsInput({
  label,
  ids,
  onChange,
  hint,
}: {
  label: string;
  ids: readonly string[];
  onChange: (ids: string[]) => void;
  hint?: string;
}) {
  const [typed, setTyped] = useState(ids.join(', '));
  return (
    <Input
      label={label}
      value={typed}
      onChange={(e) => {
        setTyped(e.target.value);
        onChange(idsOf(e.target.value));
      }}
      hint={hint}
    />
  );
}

/** Staff to pick: the listed ones as boxes, anyone else by id. */
function StaffPicker({
  legend,
  chosen,
  choices,
  onChange,
}: {
  legend: string;
  chosen: readonly string[];
  choices: readonly StaffChoice[];
  onChange: (ids: string[]) => void;
}) {
  const listed = new Set(choices.map((c) => c.userId));
  const others = chosen.filter((id) => !listed.has(id));
  const toggle = (id: string, on: boolean) =>
    onChange(on ? [...chosen.filter((c) => c !== id), id] : chosen.filter((c) => c !== id));
  return (
    <div className={TICK_GROUP}>
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_SUBLEGEND}>{legend}</legend>
        {choices.map((c) => (
          <label key={c.userId} className={CHECK}>
            <input
              type="checkbox"
              className={CHECK_BOX}
              checked={chosen.includes(c.userId)}
              onChange={(e) => toggle(c.userId, e.target.checked)}
            />
            <span className="break-words">
              {c.name} ({c.userId})
            </span>
          </label>
        ))}
        <IdsInput
          label={choices.length > 0 ? 'Others, by staff user id' : 'Staff user ids'}
          ids={others}
          onChange={(ids) => onChange([...chosen.filter((id) => listed.has(id)), ...ids])}
          hint="usr_… ids, separated by commas."
        />
      </fieldset>
    </div>
  );
}

function AssignFields({
  action,
  change,
  choices,
}: {
  action: Extract<ActionDraft, { type: 'assign' }>;
  change: Change;
  choices: ActionChoices;
}) {
  return (
    <>
      <Select
        label="Assign"
        value={action.target}
        options={[
          { value: 'lead', label: 'The lead (its presales agent)' },
          { value: 'ticket', label: 'The support ticket (its team and agent)' },
        ]}
        onChange={(e) =>
          change({ ...action, target: e.target.value === 'ticket' ? 'ticket' : 'lead' })
        }
      />
      <Select
        label="How"
        value={action.strategy}
        options={Object.entries(STRATEGY_WORDS).map(([value, label]) => ({ value, label }))}
        onChange={(e) => change({ ...action, strategy: e.target.value as Strategy })}
        hint="Round robin takes the next person after the rule's last run."
      />
      {action.target === 'ticket' && (
        <Select
          label="Team"
          value={action.team}
          placeholder="Choose the team"
          options={TICKET_TEAMS.map((t) => ({ value: t, label: t }))}
          onChange={(e) => change({ ...action, team: e.target.value as TicketTeam | '' })}
        />
      )}
      <StaffPicker
        legend={action.strategy === 'named' ? 'To' : 'Among'}
        chosen={action.staff}
        choices={choices.staff}
        onChange={(staff) => change({ ...action, staff })}
      />
    </>
  );
}

function TaskFields({
  action,
  change,
  choices,
}: {
  action: Extract<ActionDraft, { type: 'create_task' }>;
  change: Change;
  choices: ActionChoices;
}) {
  return (
    <>
      <Input
        label="Task title"
        value={action.title}
        maxLength={120}
        onChange={(e) => change({ ...action, title: e.target.value })}
      />
      <Select
        label="For"
        value={action.assignee}
        options={[
          { value: 'permission', label: 'Anyone with a permission' },
          { value: 'staff', label: 'One person' },
        ]}
        onChange={(e) =>
          change({ ...action, assignee: e.target.value === 'staff' ? 'staff' : 'permission' })
        }
      />
      {action.assignee === 'staff' ? (
        choices.staff.length > 0 ? (
          <Select
            label="Person"
            value={action.userId}
            placeholder="Choose the person"
            options={choices.staff.map((s) => ({ value: s.userId, label: s.name }))}
            onChange={(e) => change({ ...action, userId: e.target.value })}
          />
        ) : (
          <Input
            label="Person’s staff user id"
            value={action.userId}
            onChange={(e) => change({ ...action, userId: e.target.value })}
          />
        )
      ) : (
        <>
          <Input
            label="Permission"
            value={action.permission}
            maxLength={80}
            onChange={(e) => change({ ...action, permission: e.target.value })}
            hint="As in crm:manage or projects:manage."
          />
          <Input
            label="City (optional)"
            value={action.city}
            maxLength={80}
            onChange={(e) => change({ ...action, city: e.target.value })}
            hint="A city’s name, or record for the record’s own city. Empty: every city."
          />
        </>
      )}
      <Input
        label="Due in hours"
        value={action.dueInHours}
        inputMode="numeric"
        onChange={(e) => change({ ...action, dueInHours: e.target.value })}
      />
    </>
  );
}

function NotifyFields({
  action,
  change,
}: {
  action: Extract<ActionDraft, { type: 'notify' }>;
  change: Change;
}) {
  const r = action.recipients;
  const set = (patch: Partial<Recipients>) => change({ ...action, recipients: { ...r, ...patch } });
  const flag = (who: 'customer' | 'vendor' | 'assignee', on: boolean) =>
    set(
      who === 'customer' ? { customer: on } : who === 'vendor' ? { vendor: on } : { assignee: on },
    );
  return (
    <>
      <Input
        label="Message template"
        value={action.template}
        maxLength={100}
        onChange={(e) => change({ ...action, template: e.target.value })}
        hint="A published message template’s key. Consent, quiet hours and DLT apply when it is sent."
      />
      <div className={TICK_GROUP}>
        <fieldset className={EDITOR_FIELDSET}>
          <legend className={EDITOR_SUBLEGEND}>To</legend>
          {(['customer', 'vendor', 'assignee'] as const).map((who) => (
            <label key={who} className={CHECK}>
              <input
                type="checkbox"
                className={CHECK_BOX}
                checked={r[who]}
                onChange={(e) => flag(who, e.target.checked)}
              />
              <span>The record’s {who}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <Select
        label="Staff list (optional)"
        value={r.list}
        placeholder="None"
        options={STAFF_LISTS.map((l) => ({ value: l, label: l }))}
        onChange={(e) => set({ list: e.target.value as typeof r.list })}
      />
      <IdsInput
        label="Staff user ids (optional)"
        ids={r.staff}
        onChange={(staff) => set({ staff })}
      />
      <TextArea
        label="Variables (optional)"
        rows={3}
        value={action.variables}
        onChange={(e) => change({ ...action, variables: e.target.value })}
        hint="One a line: name = data.stageCode (a fact of the event) or name = text."
        fieldClassName="sm:col-span-full"
      />
    </>
  );
}

function FieldFields({
  action,
  change,
  choices,
  id,
}: {
  action: Extract<ActionDraft, { type: 'set_field' }>;
  change: Change;
  choices: ActionChoices;
  id: string;
}) {
  const core = action.field.trim() === FOLLOW_UP_FIELD;
  return (
    <>
      <Input
        label="Field"
        value={action.field}
        maxLength={80}
        list={`${id}-fields`}
        onChange={(e) => change({ ...action, field: e.target.value })}
        hint="A custom field’s key, as crm_leads.priority, or a core field from the list."
      />
      <datalist id={`${id}-fields`}>
        {choices.coreFields.map((f) => (
          <option key={f.field} value={f.field}>
            {f.label}
          </option>
        ))}
      </datalist>
      {!core && (
        <Select
          label="Value is"
          value={action.valueKind}
          options={[
            { value: 'text', label: 'Text' },
            { value: 'number', label: 'A number' },
            { value: 'boolean', label: 'Yes or no' },
            { value: 'list', label: 'A list (separated by commas)' },
            { value: 'empty', label: 'Empty (clears it)' },
          ]}
          onChange={(e) =>
            change({ ...action, valueKind: e.target.value as typeof action.valueKind })
          }
        />
      )}
      {core ? (
        <Input
          label="Hours from the run"
          value={action.value}
          inputMode="numeric"
          onChange={(e) => change({ ...action, value: e.target.value })}
          hint="Whole hours, 1 to 720."
        />
      ) : action.valueKind === 'boolean' ? (
        <Select
          label="Value"
          value={action.value === 'true' ? 'true' : 'false'}
          options={[
            { value: 'true', label: 'Yes' },
            { value: 'false', label: 'No' },
          ]}
          onChange={(e) => change({ ...action, value: e.target.value })}
        />
      ) : action.valueKind === 'empty' ? null : (
        <Input
          label="Value"
          value={action.value}
          onChange={(e) => change({ ...action, value: e.target.value })}
        />
      )}
    </>
  );
}

function WebhookFields({
  action,
  change,
  choices,
}: {
  action: Extract<ActionDraft, { type: 'call_webhook' }>;
  change: Change;
  choices: ActionChoices;
}) {
  return choices.endpoints.length > 0 ? (
    <Select
      label="Endpoint"
      value={action.endpoint}
      placeholder="Choose an endpoint in force"
      options={choices.endpoints.map((e) => ({ value: e, label: e }))}
      onChange={(e) => change({ ...action, endpoint: e.target.value })}
      hint="Signed, retried and dead-lettered; a call to it takes two people to switch on."
    />
  ) : (
    <Input
      label="Endpoint key"
      value={action.endpoint}
      onChange={(e) => change({ ...action, endpoint: e.target.value })}
      hint="No endpoint is in force yet: add one under Webhook endpoints first."
    />
  );
}

export function ActionFields({
  action,
  n,
  count,
  choices,
  change,
  remove,
}: {
  action: ActionDraft;
  n: number;
  count: number;
  choices: ActionChoices;
  change: Change;
  remove: () => void;
}) {
  const id = `action-${n}`;
  return (
    <div className={EDITOR_BOX}>
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_LEGEND}>
          Action {n}: {ACTION_LABEL[action.type]}
        </legend>
        <div className={EDITOR_ROW}>
          <Select
            label="Do"
            value={action.type}
            options={ACTION_TYPES.map((t) => ({ value: t, label: ACTION_LABEL[t] }))}
            onChange={(e) => change(newAction(e.target.value as ActionType))}
          />
          {action.type === 'assign' && (
            <AssignFields action={action} change={change} choices={choices} />
          )}
          {action.type === 'create_task' && (
            <TaskFields action={action} change={change} choices={choices} />
          )}
          {action.type === 'notify' && <NotifyFields action={action} change={change} />}
          {action.type === 'set_field' && (
            <FieldFields action={action} change={change} choices={choices} id={id} />
          )}
          {action.type === 'call_webhook' && (
            <WebhookFields action={action} change={change} choices={choices} />
          )}
        </div>
        {count > 1 && (
          <div className={EDITOR_BUTTONS}>
            <Button variant="ghost" size="sm" onClick={remove}>
              Remove action {n}
            </Button>
          </div>
        )}
      </fieldset>
    </div>
  );
}
