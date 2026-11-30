'use client';
// The form that changes a record's custom fields (adaptability.md §6.1): one control per field the
// staff member may write, starting from the values held, each with its start in a hidden control so
// the save sends only what changed. A refusal lists core-api's problems by field and keeps what was
// typed; a save shows the values again from the server. In the admin's look (TF-UI-30): its
// own `data-ds` root, its outcome in an Alert.
import { useActionState } from 'react';
import { saveCustomValues, type ValuesOutcome } from '../app/(shell)/custom-fields/actions';
import {
  inputName,
  inputValue,
  startName,
  type CustomFieldDef,
  type CustomRecordName,
  type CustomValues,
} from '../lib/custom-fields';
import { CustomFieldInput } from './custom-field-input';
import { Alert, SUB_TITLE } from './ds';
import { Button } from './kit';

export function CustomValuesForm({
  recordType,
  recordId,
  fields,
  values,
  returnTo,
}: {
  recordType: CustomRecordName;
  recordId: string;
  /** The fields this staff member writes. */
  fields: CustomFieldDef[];
  values: CustomValues;
  returnTo: string;
}) {
  const [outcome, action, pending] = useActionState<ValuesOutcome | null, FormData>(
    saveCustomValues,
    null,
  );
  const id = `cf-${recordId}`;
  /** What a refused save had typed; React resets the form to these after the action. */
  const typed = outcome && !outcome.saved ? outcome.typed : undefined;
  return (
    <form
      data-ds
      action={action}
      className="flex min-w-0 flex-col items-stretch gap-4"
      aria-labelledby={`${id}-title`}
    >
      <h3 id={`${id}-title`} className={SUB_TITLE}>
        Change custom fields
      </h3>
      <input type="hidden" name="recordType" value={recordType} />
      <input type="hidden" name="recordId" value={recordId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {outcome?.saved && (
        <Alert tone="success" data-slot="flash">
          <strong>Done.</strong> {outcome.message}
        </Alert>
      )}
      {outcome && !outcome.saved && (
        <Alert tone="danger" data-slot="flash">
          <strong>Not saved.</strong> {outcome.message}
          {outcome.problems.length > 0 && (
            <ul className="mt-2 list-disc pl-5">
              {outcome.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </Alert>
      )}
      {fields.map((def) => {
        const start = inputValue(def, values[def.field]);
        return (
          <div key={def.key}>
            <input type="hidden" name={startName(def.field)} value={JSON.stringify(start)} />
            <CustomFieldInput
              def={def}
              id={`${id}-${def.field}`}
              name={inputName(def.field)}
              label={def.label}
              values={typed ? (typed[inputName(def.field)] ?? []) : start}
              required={def.validation.required}
            />
          </div>
        );
      })}
      <Button type="submit" loading={pending} className="self-start">
        Save custom fields
      </Button>
    </form>
  );
}
