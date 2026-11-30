'use client';
// The structured form for a custom field (adaptability.md §6.1, R3-25), in place of the generic JSON
// form: which records it is on, its name and labels, its type and limits, the personal-data tag
// (always chosen), who reads and writes it, its services, and whether it is filtered, exported or
// sent in events. A new revision starts from the definition in force; its key and type stay. In
// The admin's look (TF-UI-31): the kit's fields, side by side from a tablet up, on the page.
import { useActionState, useState } from 'react';
import { CHECK, CHECK_BOX, HINT } from '../../../../components/ds';
import { Button, Input, Select, TextArea } from '../../../../components/kit';
import {
  AUDIENCE_ACCESS,
  AUDIENCE_LABEL,
  CUSTOM_RECORDS,
  FIELD_TYPE_LABEL,
  FIELD_TYPES,
  formStartOf,
  PERSONAL_DATA,
  PERSONAL_DATA_LABEL,
  recordTypeOf,
  VETTED_PATTERNS,
  type FieldType,
} from '../../../../lib/custom-fields';
import {
  EDITOR_FIELDSET,
  EDITOR_FORM,
  EDITOR_ROW,
  EDITOR_SUBLEGEND,
  EDITOR_TITLE,
  Problems,
} from './editor';
import { saveCustomField, type FieldRefusal } from './field-actions';

const NUMERIC: readonly string[] = ['integer', 'decimal', 'money'];
const TEXTUAL: readonly string[] = ['text', 'long_text'];
const CHOICE: readonly string[] = ['select', 'multiselect'];
const NOT_FILTERABLE: readonly string[] = ['long_text', 'attachment'];

export function CustomFieldForm({
  itemKey,
  body,
}: {
  /** A new revision of this key (`<recordType>.<field>`), or a new field when unset. */
  itemKey?: string | undefined;
  /** The definition in force, to start from. */
  body?: unknown;
}) {
  const [refused, action, pending] = useActionState<FieldRefusal | null, FormData>(
    saveCustomField,
    null,
  );
  const start = formStartOf(body);
  const fixedRecord = itemKey ? recordTypeOf(itemKey.split('.')[0]) : undefined;
  const typed = refused?.typed;
  /** What was typed before a refusal, else where the form starts. */
  const text = (name: string, fallback = '') =>
    typed?.[name]?.[0] ?? String(start[name] ?? fallback);
  const checked = (name: string) => (typed ? typed[name]?.[0] === 'on' : start[name] === true);
  const [recordName, setRecordName] = useState(
    fixedRecord?.name ?? typed?.recordType?.[0] ?? CUSTOM_RECORDS[0]!.name,
  );
  const record = recordTypeOf(recordName) ?? CUSTOM_RECORDS[0]!;
  const [type, setType] = useState<string>(text('type', 'text'));
  const id = `custom-field-${itemKey ?? 'new'}`;

  return (
    <form action={action} className={EDITOR_FORM} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className={EDITOR_TITLE}>
        {itemKey ? `New revision of ${itemKey}` : 'New custom field'}
      </h3>
      {refused && <Problems title={`Not saved. ${refused.message}`} problems={refused.problems} />}
      {/* Labels the form has no box for (other languages, options'), kept from the revision before. */}
      <input type="hidden" name="translations" value={text('translations', '{}')} />
      {itemKey ? (
        <>
          <input type="hidden" name="key" value={itemKey} />
          <input type="hidden" name="type" value={type} />
          <p className={HINT}>
            On {fixedRecord?.label.toLowerCase() ?? itemKey.split('.')[0]}, as{' '}
            {FIELD_TYPE_LABEL[type as FieldType] ?? type}. The name and the type do not change.
          </p>
        </>
      ) : (
        <div className={EDITOR_ROW}>
          <Select
            label="On which records"
            name="recordType"
            value={recordName}
            onChange={(event) => setRecordName(event.target.value as typeof recordName)}
            options={CUSTOM_RECORDS.map((r) => ({ value: r.name, label: r.label }))}
          />
          <Input
            label="Field name"
            name="field"
            required
            maxLength={32}
            pattern="[a-z][a-z0-9_]{1,31}"
            defaultValue={text('field')}
            hint="Stable: 2 to 32 lowercase letters, digits and _, from a letter, as in plot_area. It cannot change later."
          />
          <Select
            label="Type"
            name="type"
            value={type}
            onChange={(event) => setType(event.target.value)}
            options={FIELD_TYPES.map((t) => ({ value: t, label: FIELD_TYPE_LABEL[t] }))}
            hint="A field's type never changes, even after it is retired."
          />
        </div>
      )}
      <div className={EDITOR_ROW}>
        <Input label="Label" name="label" required maxLength={80} defaultValue={text('label')} />
        <Input
          label="Label in Hindi (optional)"
          name="label.hi"
          maxLength={80}
          defaultValue={text('label.hi')}
        />
        <Input
          label="Label in Kannada (optional)"
          name="label.kn"
          maxLength={80}
          defaultValue={text('label.kn')}
        />
        <Input label="Help (optional)" name="help" maxLength={300} defaultValue={text('help')} />
        <Input
          label="Position (optional)"
          name="position"
          inputMode="numeric"
          pattern="[0-9]{1,3}"
          maxLength={3}
          defaultValue={text('position')}
          hint="Where the question sits among this record's fields: 0 to 999, lower first; equal positions go by name. Empty: 500."
        />
      </div>
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_SUBLEGEND}>Rules</legend>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="required"
            defaultChecked={checked('required')}
            className={CHECK_BOX}
          />{' '}
          Required in every state, for whoever fills it in
        </label>
      </fieldset>
      {NUMERIC.includes(type) && (
        <div className={EDITOR_ROW}>
          <Input
            label={type === 'money' ? 'Smallest amount (₹, optional)' : 'Smallest (optional)'}
            name="min"
            inputMode="decimal"
            defaultValue={text('min')}
          />
          <Input
            label={type === 'money' ? 'Largest amount (₹, optional)' : 'Largest (optional)'}
            name="max"
            inputMode="decimal"
            defaultValue={text('max')}
          />
        </div>
      )}
      {TEXTUAL.includes(type) && (
        <div className={EDITOR_ROW}>
          <Input
            label="Shortest, in characters (optional)"
            name="minLength"
            inputMode="numeric"
            defaultValue={text('minLength')}
          />
          <Input
            label="Longest, in characters (optional)"
            name="maxLength"
            inputMode="numeric"
            defaultValue={text('maxLength')}
            hint="Without one: 200 for text, 4000 for long text. A filterable text field is at most 1000."
          />
          <Select
            label="Format (optional)"
            name="pattern"
            defaultValue={text('pattern')}
            placeholder="Any text"
            options={Object.entries(VETTED_PATTERNS).map(([value, label]) => ({ value, label }))}
          />
        </div>
      )}
      {CHOICE.includes(type) && (
        <div className={EDITOR_ROW}>
          <TextArea
            label="Choices, one a line"
            name="options"
            rows={5}
            required
            defaultValue={text('options')}
            hint="A label, or value = Label to choose the stored value. Values never change once used."
          />
          {type === 'multiselect' && (
            <Input
              label="Most that may be ticked (optional)"
              name="maxItems"
              inputMode="numeric"
              defaultValue={text('maxItems')}
            />
          )}
        </div>
      )}
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_SUBLEGEND}>Personal data (required)</legend>
        {PERSONAL_DATA.map((tag) => (
          <label key={tag} className={CHECK}>
            <input
              type="radio"
              name="personalData"
              value={tag}
              required
              defaultChecked={text('personalData') === tag}
              className={CHECK_BOX}
            />{' '}
            {PERSONAL_DATA_LABEL[tag]}
          </label>
        ))}
      </fieldset>
      <div className={EDITOR_ROW}>
        <Input
          key={`read-${record.name}`}
          label="Staff who read it (permissions)"
          name="staffRead"
          required
          defaultValue={text('staffRead', record.staffRead)}
          hint="Separated by commas. Staff also need the records' own read permission."
        />
        <Input
          key={`write-${record.name}`}
          label="Staff who change it (permissions, optional)"
          name="staffWrite"
          defaultValue={text('staffWrite', record.staffWrite)}
          hint="Separated by commas. Empty: staff never change it."
        />
        {record.customer && (
          <Select
            label="The customer"
            name="customer"
            defaultValue={text('customer', 'none')}
            options={AUDIENCE_ACCESS.map((a) => ({ value: a, label: AUDIENCE_LABEL[a] }))}
            hint="Customer fields on a project, scoped to a service, are that service's request questions."
          />
        )}
        {record.vendor && (
          <Select
            label="The vendor or seller"
            name="vendor"
            defaultValue={text('vendor', 'none')}
            options={AUDIENCE_ACCESS.map((a) => ({ value: a, label: AUDIENCE_LABEL[a] }))}
          />
        )}
        {record.service && (
          <Input
            label="Only for these services (codes, optional)"
            name="serviceCodes"
            defaultValue={text('serviceCodes')}
            hint="Separated by commas, as in solar_rooftop. Empty: every service."
          />
        )}
        <Input
          label="Required in these states (optional)"
          name="requiredWhen"
          defaultValue={text('requiredWhen')}
          hint="The records' states, separated by commas."
        />
      </div>
      <fieldset className={EDITOR_FIELDSET}>
        <legend className={EDITOR_SUBLEGEND}>Lists and events</legend>
        {!NOT_FILTERABLE.includes(type) && (
          <label className={CHECK}>
            <input
              type="checkbox"
              name="filterable"
              defaultChecked={checked('filterable')}
              className={CHECK_BOX}
            />{' '}
            Filterable: staff find records by it (at most 10 a record type)
          </label>
        )}
        <label className={CHECK}>
          <input
            type="checkbox"
            name="exportable"
            defaultChecked={checked('exportable')}
            className={CHECK_BOX}
          />{' '}
          Exportable: in the lists' CSV export
        </label>
        <label className={CHECK}>
          <input
            type="checkbox"
            name="exposeInEvents"
            defaultChecked={checked('exposeInEvents')}
            className={CHECK_BOX}
          />{' '}
          Sent in events to analytics (two people decide; personal values are never sent)
        </label>
      </fieldset>
      <TextArea
        label="Note (optional)"
        name="note"
        maxLength={500}
        rows={2}
        defaultValue={text('note')}
      />
      <div>
        <Button type="submit" loading={pending}>
          Save the field
        </Button>
      </div>
    </form>
  );
}
