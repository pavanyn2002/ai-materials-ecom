// Custom fields' routes as the signed-in staff member (adaptability.md §6.1; core-api's
// customise/routes-fields.ts): a record type's definitions, one record's values, a patch of them,
// and the search behind the lists. The routes are not in the generated client yet (contracts are
// regenerated on the gate), so this small client types them by hand from lib/custom-fields.ts and
// answers as openapi-fetch does: `data` on success, the API's error body as `error`.
import 'server-only';
import {
  RECORD_ID,
  type CustomFieldDef,
  type CustomRecordName,
  type CustomValues,
  type FieldChange,
  type FieldFilter,
  type RecordFields,
  type SearchPage,
} from '../../../lib/custom-fields';
import { config } from '../../../lib/server';

/** A page waits this long for core-api before it shows the fields as unavailable. */
const TIMEOUT_MS = 10_000;

export type Answer<T> =
  | { data: T; error?: undefined; status: number }
  | { data?: undefined; error: unknown; status: number };

async function call<T>(
  token: string,
  method: 'GET' | 'PATCH' | 'POST',
  path: string,
  body?: unknown,
): Promise<Answer<T>> {
  const base = config().CORE_API_URL;
  if (!base) throw new Error('Ops is missing configuration: CORE_API_URL');
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json: unknown = await res.json().catch(() => undefined);
    return res.ok ? { data: json as T, status: res.status } : { error: json, status: res.status };
  } catch {
    // core-api did not answer: as a refusal the pages put in words.
    return { error: { error: { code: 'CUSTOM_FIELDS_UNAVAILABLE' } }, status: 503 };
  }
}

const recordPath = (type: CustomRecordName, id: string) => {
  if (!RECORD_ID.test(id)) throw new Error(`not a record id: ${id}`);
  return `/admin/custom-fields/${type}/${id}`;
};

/** Custom fields' routes for this staff member; the record type comes from CUSTOM_RECORDS only. */
export const customFieldsApi = (token: string) => ({
  definitions: (type: CustomRecordName) =>
    call<{ fields: CustomFieldDef[] }>(token, 'GET', `/admin/custom-fields/${type}/definitions`),
  read: (type: CustomRecordName, id: string) =>
    call<RecordFields>(token, 'GET', recordPath(type, id)),
  /** The record's answers' changes, newest first (TP-20). */
  history: (type: CustomRecordName, id: string) =>
    call<{ changes: FieldChange[] }>(token, 'GET', `${recordPath(type, id)}/history`),
  write: (type: CustomRecordName, id: string, values: CustomValues) =>
    call<{ values: CustomValues }>(token, 'PATCH', recordPath(type, id), { values }),
  search: (
    type: CustomRecordName,
    query: { filters: FieldFilter[]; after?: string | undefined; limit?: number },
  ) => call<SearchPage>(token, 'POST', `/admin/custom-fields/${type}/search`, query),
});
