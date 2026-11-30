'use server';
// A record's custom fields changed by staff (adaptability.md §6.1): the fields this staff member
// may write, read again from core-api; of those, the ones the form changed, each value read by its
// type, then one patch. core-api checks every permission and value again; its refusals come back in
// words, by field, for the form, with what was typed.
import { revalidatePath } from 'next/cache';
import {
  changedFields,
  RECORD_ID,
  recordTypeOf,
  typedOf,
  VALUE_PROBLEM,
  valuesFrom,
  writeProblems,
} from '../../../lib/custom-fields';
import { errorCode, errorText } from '../../../lib/messages';
import { can, requireStaff } from '../../../lib/server';
import { customFieldsApi } from './data';

export interface ValuesOutcome {
  saved: boolean;
  message: string;
  problems: string[];
  /** What a refused form had typed, by control name, so nothing is lost. */
  typed?: Record<string, string[]>;
}

const refused = (code: string, problems: string[] = [], form?: FormData): ValuesOutcome => ({
  saved: false,
  message: errorText(code) ?? '',
  problems,
  ...(form ? { typed: typedOf(form) } : {}),
});

/** Where the form came from: an Ops path, revalidated after a save. */
const SAFE_PATH = /^\/[A-Za-z0-9/_-]{0,200}$/;

export async function saveCustomValues(
  _previous: ValuesOutcome | null,
  form: FormData,
): Promise<ValuesOutcome> {
  const staff = await requireStaff();
  const record = recordTypeOf(form.get('recordType'));
  const id = form.get('recordId');
  if (!record || typeof id !== 'string' || !RECORD_ID.test(id)) return refused('form');
  if (!can(staff, record.staffWrite)) return refused('CUSTOM_FIELD_FORBIDDEN');
  const api = customFieldsApi(staff.token);
  const current = await api.read(record.name, id);
  if (!current.data) return refused(errorCode(current.error));
  const writable = current.data.fields.filter((f) => f.writable);
  if (writable.length === 0) return refused('CUSTOM_FIELD_FORBIDDEN');
  // Only what the form changed: a field it did not show is never cleared, and another person's
  // change to one left alone is never overwritten.
  const changed = changedFields(writable, form);
  if (changed.length === 0) return { saved: true, message: 'Nothing changed.', problems: [] };
  const read = valuesFrom(changed, form);
  if (!read.ok) {
    return refused(
      'CUSTOM_FIELD_INVALID',
      Object.entries(read.problems).map(
        ([field, problem]) =>
          `${changed.find((f) => f.field === field)?.label ?? field} ${VALUE_PROBLEM[problem]}`,
      ),
      form,
    );
  }
  const written = await api.write(record.name, id, read.values);
  if (!written.data) {
    return refused(errorCode(written.error), writeProblems(writable, written.error), form);
  }
  const back = form.get('returnTo');
  revalidatePath(typeof back === 'string' && SAFE_PATH.test(back) ? back : record.href(id));
  return { saved: true, message: 'Saved.', problems: [] };
}
