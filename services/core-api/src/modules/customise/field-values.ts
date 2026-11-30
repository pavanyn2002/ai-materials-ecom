// Custom fields' values (docs/design/adaptability.md §6.1): who reads and writes which field on a
// record, each value checked against its definition, and §6.1's size limits. Reads keep only what
// the caller may read (stripped here, on the server); writes naming a field the caller may not
// write are refused whole. Pure.
import type { CustomFieldValue } from '@platform/contracts';
import {
  DEFAULT_TEXT_LENGTH,
  MAX_INDEXED_VALUE_BYTES,
  MAX_RECORD_BYTES,
  MAX_VALUE_BYTES,
  type Audience,
  type CustomFieldBody,
  type PersonalData,
} from './field-kind';

/** A field in force: its key's field name, its item and its body. */
export interface FieldDef {
  key: string;
  field: string;
  itemId: string;
  revision: number;
  body: CustomFieldBody;
}

/** Who reads or writes: staff by their permissions, or the record's customer or vendor. */
export type FieldViewer =
  | { kind: 'staff'; permissions: readonly string[] }
  | { kind: 'party'; audiences: readonly Audience[] };

/** What a field's rules need of the record: its service and state. */
export interface RecordFacts {
  serviceCode: string | null;
  state: string;
}

export type Values = Record<string, CustomFieldValue>;

/** A field applies to the record: not deleted, and in its service scope. */
export const applies = (def: FieldDef, record: RecordFacts): boolean =>
  !def.body.deleted &&
  (def.body.serviceCodes.length === 0 ||
    (record.serviceCode !== null && def.body.serviceCodes.includes(record.serviceCode)));

const anyOf = (held: readonly string[], wanted: readonly string[]) =>
  wanted.some((p) => held.includes(p));

export function mayRead(def: FieldDef, viewer: FieldViewer): boolean {
  if (viewer.kind === 'staff') return anyOf(viewer.permissions, def.body.staffRead);
  return viewer.audiences.some((a) => def.body.audiences[a] !== 'none');
}

export function mayWrite(def: FieldDef, viewer: FieldViewer): boolean {
  if (viewer.kind === 'staff') return anyOf(viewer.permissions, def.body.staffWrite);
  return viewer.audiences.some((a) => def.body.audiences[a] === 'write');
}

/** The fields a viewer reads on a record. */
export const readable = (defs: readonly FieldDef[], viewer: FieldViewer, record: RecordFacts) =>
  defs.filter((d) => applies(d, record) && mayRead(d, viewer));

/**
 * §6.1: the values a viewer may read, and nothing else: no field they may not read, none out of
 * the record's service, none retired or deleted, none of a value its field's type no longer takes.
 */
export function visibleValues(
  defs: readonly FieldDef[],
  stored: Readonly<Record<string, unknown>>,
  viewer: FieldViewer,
  record: RecordFacts,
): Values {
  const out: Values = {};
  for (const def of readable(defs, viewer, record)) {
    const value = stored[def.field];
    if (value === undefined || value === null) continue;
    if (valueProblem(def.body, value) === null) out[def.field] = value as CustomFieldValue;
  }
  return out;
}

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const PHONE = /^\+91[6-9]\d{9}$/;
const PINCODE = /^[1-9]\d{5}$/;
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

const isText = (v: unknown): v is string => typeof v === 'string';
/** A calendar date that exists (not 30 February). */
const isDate = (v: string) =>
  DATE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

function textProblem(body: CustomFieldBody, value: unknown): string | null {
  if (!isText(value)) return 'must be text';
  const v = body.validation;
  const max = v.maxLength ?? (body.type === 'long_text' ? 4000 : DEFAULT_TEXT_LENGTH);
  const length = [...value].length;
  if (value.trim().length === 0) return 'must not be blank';
  if (length > max) return `at most ${max} characters`;
  if (v.minLength !== undefined && length < v.minLength) return `at least ${v.minLength}`;
  if (v.pattern !== undefined && !new RegExp(v.pattern).test(value)) return 'not in its format';
  return null;
}

function numberProblem(body: CustomFieldBody, value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number';
  if (body.type !== 'decimal' && !Number.isSafeInteger(value)) {
    return body.type === 'money' ? 'must be whole paise' : 'must be a whole number';
  }
  const { min, max } = body.validation;
  if (min !== undefined && value < min) return `at least ${min}`;
  if (max !== undefined && value > max) return `at most ${max}`;
  return null;
}

function choiceProblem(body: CustomFieldBody, value: unknown): string | null {
  const allowed = new Set((body.validation.options ?? []).map((o) => o.value));
  if (body.type === 'select') return isText(value) && allowed.has(value) ? null : 'not an option';
  if (!Array.isArray(value) || value.length === 0) return 'must be a list of options';
  if (!value.every((v) => isText(v) && allowed.has(v))) return 'not an option';
  if (new Set(value).size !== value.length) return 'an option repeats';
  const most = body.validation.maxItems ?? allowed.size;
  return value.length > most ? `at most ${most} options` : null;
}

function urlProblem(value: unknown): string | null {
  if (!isText(value) || value.length > 2048) return 'must be a link';
  try {
    return new URL(value).protocol === 'https:' ? null : 'must be an https link';
  } catch {
    return 'must be a link';
  }
}

/** What is wrong with a value for its field, or null when it fits. Null values are not values. */
export function valueProblem(body: CustomFieldBody, value: unknown): string | null {
  if (Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8') > MAX_VALUE_BYTES) {
    return `at most ${MAX_VALUE_BYTES} bytes`;
  }
  // A filterable field's text is an index entry: btree refuses a long one.
  if (
    body.filterable &&
    isText(value) &&
    Buffer.byteLength(value, 'utf8') > MAX_INDEXED_VALUE_BYTES
  ) {
    return `at most ${MAX_INDEXED_VALUE_BYTES} bytes in a filterable field`;
  }
  switch (body.type) {
    case 'text':
    case 'long_text':
      return textProblem(body, value);
    case 'integer':
    case 'decimal':
    case 'money':
      return numberProblem(body, value);
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be yes or no';
    case 'date':
      return isText(value) && isDate(value) ? null : 'must be a date (YYYY-MM-DD)';
    case 'select':
    case 'multiselect':
      return choiceProblem(body, value);
    case 'email':
      return isText(value) && value.length <= 254 && EMAIL.test(value) ? null : 'not an email';
    case 'phone':
      return isText(value) && PHONE.test(value) ? null : 'not a phone number (+91…)';
    case 'url':
      return urlProblem(value);
    case 'pincode':
      return isText(value) && PINCODE.test(value) ? null : 'not a PIN code';
    case 'attachment':
      return isText(value) && MEDIA_ID.test(value) ? null : 'not a file';
  }
}

/** A value as stored: text trimmed, a phone in its +91 form. */
export function normalise(body: CustomFieldBody, value: CustomFieldValue): CustomFieldValue {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (body.type === 'phone' && /^[6-9]\d{9}$/.test(trimmed)) return `+91${trimmed}`;
  if (body.type === 'email') return trimmed.toLowerCase();
  return trimmed;
}

/** A planned write: the merged values, what changed, or why it is refused. */
export type WritePlan =
  | { ok: true; next: Record<string, unknown>; changed: FieldDef[] }
  | { ok: false; code: 'CUSTOM_FIELD_FORBIDDEN'; fields: string[] }
  | { ok: false; code: 'CUSTOM_FIELD_INVALID'; problems: Record<string, string> };

/**
 * §6.1: a patch of values (null clears one) checked against the fields in force. A field the
 * viewer may not write, or that does not exist or apply, refuses the whole patch with one answer
 * (so a field's existence is never disclosed); then each value is checked, then the record's
 * required fields the viewer writes, then the size.
 */
export function planWrite(input: {
  defs: readonly FieldDef[];
  viewer: FieldViewer;
  record: RecordFacts;
  stored: Readonly<Record<string, unknown>>;
  patch: Readonly<Record<string, CustomFieldValue>>;
}): WritePlan {
  const { defs, viewer, record, stored, patch } = input;
  const byField = new Map(
    defs.filter((d) => applies(d, record) && mayWrite(d, viewer)).map((d) => [d.field, d]),
  );
  const forbidden = Object.keys(patch).filter((f) => !byField.has(f));
  if (forbidden.length > 0) return { ok: false, code: 'CUSTOM_FIELD_FORBIDDEN', fields: forbidden };
  const problems: Record<string, string> = {};
  const next: Record<string, unknown> = { ...stored };
  const changed: FieldDef[] = [];
  for (const [field, raw] of Object.entries(patch)) {
    const def = byField.get(field)!;
    if (raw === null) {
      if (next[field] !== undefined) changed.push(def);
      delete next[field];
      continue;
    }
    const value = normalise(def.body, raw);
    const problem = valueProblem(def.body, value);
    if (problem) {
      problems[field] = problem;
      continue;
    }
    if (JSON.stringify(next[field]) !== JSON.stringify(value)) changed.push(def);
    next[field] = value;
  }
  for (const def of byField.values()) {
    const required = def.body.validation.required || def.body.requiredWhen.includes(record.state);
    if (required && (next[def.field] === undefined || next[def.field] === null)) {
      problems[def.field] ??= 'required';
    }
  }
  if (Object.keys(problems).length > 0)
    return { ok: false, code: 'CUSTOM_FIELD_INVALID', problems };
  const size = Buffer.byteLength(JSON.stringify(next), 'utf8');
  if (size > MAX_RECORD_BYTES) {
    return {
      ok: false,
      code: 'CUSTOM_FIELD_INVALID',
      problems: { '': `the record's fields are at most ${MAX_RECORD_BYTES} bytes` },
    };
  }
  return { ok: true, next, changed };
}

/** What the audit keeps of a personal field that changed: that it changed, nothing of its value. */
export const PERSONAL_CHANGED = 'changed';

/**
 * What an audit row keeps of a value (§6.1): the value of a field holding no personal data, only
 * the "changed" mark otherwise, before and after alike: not even a digest (an unsalted hash of a
 * phone number or a PIN code is reversed by trying them all), so the audit never holds what
 * erasure redacts.
 */
export function auditValue(personalData: PersonalData, value: unknown): unknown {
  if (personalData !== 'none') return PERSONAL_CHANGED;
  return value ?? null;
}

/**
 * What `customise.field_value.set.v1` carries of a value (CD-2): the value of a field holding no
 * personal data; for a personal one, null and `redacted`, so a value erasure must reach never
 * leaves core-api.
 */
export function eventValue(
  personalData: PersonalData,
  value: CustomFieldValue,
): { value: CustomFieldValue; redacted: boolean } {
  return personalData === 'none' ? { value, redacted: false } : { value: null, redacted: true };
}
