// The Settings console's edit form, generated from the registry (configuration.md §4.1): one
// renderer per value type, so a new setting needs no UI work. Bps as a percentage, durations with
// their unit, paise as rupees, an hour of the day as a time, an enum as a select, a colour as a
// picker, a list as repeatable inputs, a list of records as JSON; dated keys ask for their start (IST), statutory keys for a citation. Every
// input posts as `value`; `draftFrom` in settings.ts reads them back. After a refused save the
// fields hold what was typed, and the field the refusal is about is marked invalid with the reason
// (aria-describedby). In the admin's look (TF-UI-31): the kit's fields, in the change dialog.
import { FIELD, FIELDSET, HINT, OPS_CONTROL, cn } from '../components/ds';
import { Input, Select } from '../components/kit';
import { useId } from 'react';
import {
  boundsText,
  bpsToPercent,
  earliestStart,
  hourText,
  paiseToRupees,
  type RecordsType,
  type SaveRefusal,
  type ScalarType,
  type SettingDefinition,
} from './settings';

/** Empty boxes a list offers past its items, so one can be added without scripts. */
const SPARE_ITEMS = 3;

interface ScalarProps {
  type: ScalarType;
  label: string;
  value: unknown;
  hint?: string | undefined;
  error?: string | undefined;
  required?: boolean;
}

/** The input's text for a value of its type. */
function shown(type: ScalarType, value: unknown): string {
  if (typeof value === 'number') {
    if (type.kind === 'bps') return bpsToPercent(value);
    if (type.kind === 'paise') return paiseToRupees(value);
    if (type.kind === 'hourOfDay') return hourText(value);
  }
  return value === undefined || value === null ? '' : String(value);
}

export function ScalarInput({ type, label, value, hint, error, required = true }: ScalarProps) {
  const common = { name: 'value', hint, error, required, defaultValue: shown(type, value) };
  // A list's spare box may stay empty; a lone select without a value asks for one.
  const empty = !required
    ? 'Leave empty'
    : value === undefined || value === ''
      ? 'Choose one'
      : undefined;
  switch (type.kind) {
    case 'int':
      return (
        <Input {...common} label={label} type="number" step={1} min={type.min} max={type.max} />
      );
    case 'duration':
      return (
        <Input
          {...common}
          label={`${label} (${type.unit})`}
          type="number"
          step={1}
          min={type.min}
          max={type.max}
        />
      );
    case 'bps':
      return (
        <Input
          {...common}
          label={`${label} (%)`}
          type="number"
          step={0.01}
          min={type.min / 100}
          max={type.max / 100}
          inputMode="decimal"
        />
      );
    case 'paise':
      return (
        <Input
          {...common}
          label={`${label} (₹)`}
          type="number"
          step={0.01}
          min={type.min / 100}
          max={type.max / 100}
          inputMode="decimal"
        />
      );
    case 'hourOfDay':
      return <Input {...common} label={`${label} (IST)`} type="time" step={3600} />;
    case 'text':
      return (
        <Input
          {...common}
          label={label}
          maxLength={type.maxLength}
          pattern={type.pattern}
          autoComplete="off"
        />
      );
    case 'boolean':
      return (
        <Select
          {...common}
          label={label}
          placeholder={required ? undefined : empty}
          options={[
            { value: 'true', label: 'On' },
            { value: 'false', label: 'Off' },
          ]}
        />
      );
    case 'enum':
      return (
        <Select
          {...common}
          label={label}
          placeholder={empty}
          options={type.values.map((v) => ({ value: v, label: v }))}
        />
      );
    case 'colour':
      // The browser's picker posts `#rrggbb`; an unset box in a list starts black and is dropped.
      return <Input {...common} label={label} type="color" />;
  }
}

/** A list of records as JSON in one box (the GST states); a refused save keeps what was typed. */
function RecordsInput({
  type,
  label,
  value,
  error,
}: {
  type: RecordsType;
  label: string;
  value: unknown;
  error?: string | undefined;
}) {
  const id = useId();
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? [], null, 2);
  return (
    <div data-ds className="flex min-w-0 flex-col gap-1.5">
      <label className={FIELD} htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        name="value"
        className={cn(OPS_CONTROL, 'py-2 font-mono text-xs')}
        rows={16}
        spellCheck={false}
        required
        defaultValue={text}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
      />
      <span className={HINT} id={`${id}-hint`}>
        {boundsText(type)}
      </span>
      {error && (
        <span className="text-sm text-danger-fg" id={`${id}-error`}>
          {error}
        </span>
      )}
    </div>
  );
}

/** The value's field(s), filled with `value` (the value in force, or what was typed). */
export function SettingField({
  definition,
  value,
  error,
}: {
  definition: Pick<SettingDefinition, 'type' | 'label'>;
  value: unknown;
  error?: string | undefined;
}) {
  const id = useId();
  const { type, label } = definition;
  if (type.kind === 'records') {
    return <RecordsInput type={type} label={`New value: ${label}`} value={value} error={error} />;
  }
  if (type.kind !== 'list') {
    return (
      <ScalarInput
        type={type}
        label={`New value: ${label}`}
        value={value}
        hint={boundsText(type)}
        error={error}
      />
    );
  }
  const items = Array.isArray(value) ? value : [];
  const boxes = Math.min(type.maxItems, items.length + SPARE_ITEMS);
  return (
    <fieldset
      data-ds
      // The legend stays bare (its words are the group's name); the fieldset styles it.
      className={cn(
        FIELDSET,
        '[&>legend]:mb-1 [&>legend]:text-sm [&>legend]:font-semibold [&>legend]:text-ink',
      )}
      aria-describedby={error ? `${id}-error ${id}-bounds` : `${id}-bounds`}
    >
      <legend>New value: {label}</legend>
      <p className={HINT} id={`${id}-bounds`}>
        {boundsText(type)}
      </p>
      {error && (
        <p className="text-sm text-danger-fg" id={`${id}-error`}>
          {error}
        </p>
      )}
      {Array.from({ length: boxes }, (_, i) => (
        <ScalarInput
          key={i}
          type={type.of}
          label={`Item ${i + 1}`}
          value={items[i]}
          required={false}
        />
      ))}
    </fieldset>
  );
}

/** Everything a new value asks for: the value, its start when dated, a citation, a note. */
export function DraftFields({
  definition,
  value,
  now,
  refused,
}: {
  definition: Pick<SettingDefinition, 'type' | 'label' | 'timing' | 'kind' | 'policy'>;
  value: unknown;
  now: Date;
  /** The last save's refusal: its fields come back as typed, the one at fault marked. */
  refused?: SaveRefusal | null | undefined;
}) {
  const typed = refused?.typed;
  const errorOn = (field: SaveRefusal['field']) =>
    refused?.field === field ? refused.message : undefined;
  const shownValue = !typed
    ? value
    : definition.type.kind === 'list'
      ? typed.value.filter((v) => v.trim())
      : (typed.value[0] ?? '');
  return (
    <>
      <SettingField definition={definition} value={shownValue} error={errorOn('value')} />
      {definition.timing === 'dated' && (
        <Input
          name="validFrom"
          label="Starts (IST)"
          type="datetime-local"
          required
          min={earliestStart(now)}
          defaultValue={typed?.validFrom}
          error={errorOn('validFrom')}
          hint="At least five minutes from now. Documents dated before it keep the old value."
        />
      )}
      <Input
        name="citation"
        label={definition.kind === 'statutory' ? 'Citation' : 'Citation (optional)'}
        required={definition.kind === 'statutory'}
        maxLength={500}
        defaultValue={typed?.citation}
        error={errorOn('citation')}
        hint={
          definition.kind === 'statutory'
            ? 'The notification or circular this value comes from.'
            : undefined
        }
      />
      {definition.policy && (
        <p className={HINT}>
          The {definition.policy} policy publishes this number: activating it also publishes the
          policy&rsquo;s next version from the same start.
        </p>
      )}
      <Input
        name="note"
        label="Note (optional)"
        maxLength={500}
        defaultValue={typed?.note}
        error={errorOn('note')}
        hint="Why it changes."
      />
    </>
  );
}
