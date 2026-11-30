// One custom field's form control, by its type (adaptability.md §6.1): a box for text, numbers,
// dates and the like, a list for a choice or yes/no, ticks for several choices. Used by a record's
// custom-fields form and by a list's filters. No state of its own: usable on the server and in the
// browser. In the admin's look (TF-UI-30): its own `data-ds` root, so it sits in a legacy form
// too.
import type { CustomFieldDef } from '../lib/custom-fields';
import { CHECK, CHECK_BOX, FIELD, FIELDSET, HINT, LEGEND, OPS_CONTROL, cn } from './ds';

const INPUT_TYPE: Partial<Record<CustomFieldDef['type'], string>> = {
  date: 'date',
  email: 'email',
  url: 'url',
  phone: 'tel',
};

const INPUT_MODE: Partial<Record<CustomFieldDef['type'], 'numeric' | 'decimal' | 'tel'>> = {
  integer: 'numeric',
  decimal: 'decimal',
  money: 'decimal',
  pincode: 'numeric',
  phone: 'tel',
};

export function CustomFieldInput({
  def,
  id,
  name,
  label,
  values,
  required = false,
}: {
  def: CustomFieldDef;
  id: string;
  name: string;
  label: string;
  /** The starting value(s), as lib/custom-fields.ts `inputValue` gives them. */
  values: readonly string[];
  required?: boolean;
}) {
  const hintId = def.help ? `${id}-hint` : undefined;
  const hint = def.help ? (
    <span id={hintId} className={HINT}>
      {def.help}
    </span>
  ) : null;
  if (def.type === 'multiselect') {
    return (
      <fieldset data-ds className={FIELDSET}>
        <legend className={LEGEND}>{label}</legend>
        {def.validation.options.map((o) => (
          <label key={o.value} className={CHECK}>
            <input
              type="checkbox"
              name={name}
              value={o.value}
              defaultChecked={values.includes(o.value)}
              className={CHECK_BOX}
            />
            <span>{o.label}</span>
          </label>
        ))}
        {hint}
      </fieldset>
    );
  }
  const first = values[0] ?? '';
  const choices =
    def.type === 'boolean'
      ? [
          { value: 'true', label: 'Yes' },
          { value: 'false', label: 'No' },
        ]
      : def.type === 'select'
        ? def.validation.options.map((o) => ({ value: o.value, label: o.label }))
        : null;
  return (
    <div data-ds className="flex min-w-0 flex-col gap-1.5">
      <label className={FIELD} htmlFor={id}>
        {label}
        {def.type === 'money' ? ' (₹)' : ''}
      </label>
      {choices ? (
        <select
          id={id}
          name={name}
          className={OPS_CONTROL}
          defaultValue={first}
          required={required}
          aria-describedby={hintId}
        >
          <option value="">—</option>
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      ) : def.type === 'long_text' ? (
        <textarea
          id={id}
          name={name}
          className={cn(OPS_CONTROL, 'min-h-20 py-2')}
          rows={3}
          defaultValue={first}
          required={required}
          aria-describedby={hintId}
          maxLength={def.validation.maxLength ?? 4000}
        />
      ) : (
        <input
          id={id}
          name={name}
          className={OPS_CONTROL}
          type={INPUT_TYPE[def.type] ?? 'text'}
          inputMode={INPUT_MODE[def.type]}
          defaultValue={first}
          required={required}
          aria-describedby={hintId}
          {...(def.type === 'text' && def.validation.maxLength
            ? { maxLength: def.validation.maxLength }
            : {})}
        />
      )}
      {hint}
    </div>
  );
}
