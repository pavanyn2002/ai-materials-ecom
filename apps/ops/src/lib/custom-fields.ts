// Custom fields in Ops (docs/design/adaptability.md §6.1, R3-25): the record types that take them,
// a field's value read from a form and shown in words, a list's filters read from its URL, the
// CSV columns of exportable fields, and the structured form for a `custom_field` definition read
// into the register's draft body. core-api checks everything again (customise/field-kind.ts,
// field-values.ts); this only spares staff a round trip. Pure: unit-tested.
//
// The custom-field routes are not in the generated client yet (contracts are regenerated on the
// gate), so their shapes are written out here, as core-api's routes-fields.ts answers them.
import type { CustomFieldValue } from '@platform/contracts';
import type { CsvColumn } from './csv';
import { rupees } from './money';

export type { CustomFieldValue };

export const FIELD_TYPES = [
  'text',
  'long_text',
  'integer',
  'decimal',
  'money',
  'boolean',
  'date',
  'select',
  'multiselect',
  'email',
  'phone',
  'url',
  'pincode',
  'attachment',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: 'Text (one line)',
  long_text: 'Long text',
  integer: 'Whole number',
  decimal: 'Number with decimals',
  money: 'Amount in rupees (shown only, never added to a bill)',
  boolean: 'Yes or no',
  date: 'Date',
  select: 'One choice from a list',
  multiselect: 'Several choices from a list',
  email: 'Email address',
  phone: 'Mobile number',
  url: 'Link (https)',
  pincode: 'PIN code',
  attachment: 'File (a Media id)',
};

export const PERSONAL_DATA = ['none', 'direct', 'sensitive'] as const;
export type PersonalData = (typeof PERSONAL_DATA)[number];

export const PERSONAL_DATA_LABEL: Record<PersonalData, string> = {
  none: 'None: it says nothing about a person',
  direct: 'Direct: it identifies a person (a name, a phone number, an address)',
  sensitive: 'Sensitive: health, finances, beliefs and the like (two people decide)',
};

export const AUDIENCE_ACCESS = ['none', 'read', 'write'] as const;
export type AudienceAccess = (typeof AUDIENCE_ACCESS)[number];

export const AUDIENCE_LABEL: Record<AudienceAccess, string> = {
  none: 'Not shown',
  read: 'Sees it',
  write: 'Sees it and fills it in',
};

/** The patterns a text field may take (templates.md T7's VETTED_PATTERNS), in words. */
export const VETTED_PATTERNS: Readonly<Record<string, string>> = {
  '^\\d+$': 'Digits only',
  '^-?\\d+$': 'Digits, with an optional minus',
  '^\\d{6}$': 'Exactly six digits',
  '^\\d{1,15}$': '1 to 15 digits',
};

export const FILTER_OPS = ['eq', 'in', 'gte', 'lte', 'has'] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

/** As core-api takes them (customise/field-kind.ts, routes-fields.ts). */
export const FIELD_NAME = /^[a-z][a-z0-9_]{1,31}$/;
export const FIELD_KEY = /^[a-z][a-z0-9_]{1,39}\.[a-z][a-z0-9_]{1,31}$/;
export const RECORD_ID = /^[a-z]{3}_[0-9A-HJKMNP-TV-Z]{26}$/;
const SERVICE_CODE = /^[a-z][a-z0-9_]{1,39}$/;
const STATE = /^[a-z][a-z_]{1,39}$/;
const PERMISSION = /^[a-z][a-z_]*(:[a-z][a-z_]*)+$/;
const OPTION_VALUE = /^[a-z0-9][a-z0-9_-]{0,59}$/;
const LANGUAGES: readonly string[] = ['hi', 'kn'];
/** A language code, as the kind takes labels by language. */
const LANGUAGE = /^[a-z]{2}$/;
const MAX_LANGUAGES = 10;
const MAX_OPTIONS = 100;
const MAX_LABEL = 80;
const MAX_HELP = 300;
const MAX_NOTE = 500;
const MAX_TEXT = 4096;
/** A field's display position (TP-20), as core-api's kind takes it. */
const MAX_POSITION = 999;
const DEFAULT_POSITION = 500;
/** A list's filters, as core-api's search takes them. */
export const MAX_FILTERS = 10;
/** A filter's values (one of, holding each), as core-api's search takes them. */
export const MAX_FILTER_VALUES = 50;

export type CustomRecordName =
  | 'projects'
  | 'quick_jobs'
  | 'crm_leads'
  | 'support_tickets'
  | 'network_parties'
  | 'materials_orders'
  | 'enquiries'
  | 'enquiry_offerings';

/** A record type that takes custom fields, as core-api's src/custom-records.ts lists it. */
export interface CustomRecordInfo {
  name: CustomRecordName;
  label: string;
  /** Staff read and write its fields with these (and each field's own). */
  staffRead: string;
  staffWrite: string;
  customer: boolean;
  vendor: boolean;
  service: boolean;
  /** The record's own page in Ops. */
  href: (id: string) => string;
  /** The record type's own list or queue in Ops. */
  list: string;
}

export const CUSTOM_RECORDS: readonly CustomRecordInfo[] = [
  {
    name: 'projects',
    label: 'Projects',
    staffRead: 'projects:read',
    staffWrite: 'projects:manage',
    customer: true,
    vendor: true,
    service: true,
    href: (id) => `/projects/${id}`,
    list: '/projects',
  },
  {
    name: 'quick_jobs',
    label: 'Quick jobs',
    staffRead: 'projects:read',
    staffWrite: 'projects:manage',
    customer: true,
    vendor: true,
    service: true,
    // Quick jobs have a queue and no page of their own: their fields have one here.
    href: (id) => `/custom-fields/quick_jobs/${id}`,
    list: '/queues/quick-jobs',
  },
  {
    name: 'crm_leads',
    label: 'Leads',
    staffRead: 'crm:read',
    staffWrite: 'crm:manage',
    customer: false,
    vendor: false,
    service: true,
    href: (id) => `/crm/${id}`,
    list: '/crm',
  },
  {
    name: 'support_tickets',
    label: 'Support tickets',
    staffRead: 'support:read',
    staffWrite: 'support:manage',
    customer: true,
    vendor: false,
    service: false,
    href: (id) => `/support/${id}`,
    list: '/support',
  },
  {
    name: 'network_parties',
    label: 'Businesses',
    staffRead: 'network:read',
    staffWrite: 'network:manage',
    customer: false,
    vendor: true,
    service: false,
    href: (id) => `/queues/network/${id}`,
    list: '/queues/network',
  },
  {
    name: 'materials_orders',
    label: 'Orders',
    staffRead: 'commerce:read',
    staffWrite: 'commerce:manage',
    customer: true,
    vendor: true,
    service: false,
    href: (id) => `/queues/materials-orders/${id}`,
    list: '/queues/materials-orders',
  },
  // FG-11 (screens-gap-audit.md class d): enquiries and their offerings, under the CRM's
  // permissions as core-api's src/custom-records.ts lists them.
  {
    name: 'enquiries',
    label: 'Enquiries',
    staffRead: 'crm:read',
    staffWrite: 'crm:manage',
    customer: true,
    vendor: true,
    service: true,
    href: (id) => `/queues/enquiries/${id}`,
    list: '/queues/enquiries',
  },
  {
    name: 'enquiry_offerings',
    label: 'Offerings',
    staffRead: 'crm:read',
    staffWrite: 'crm:manage',
    customer: false,
    vendor: true,
    service: true,
    // Offerings have a list and no page of their own: their fields have one here.
    href: (id) => `/custom-fields/enquiry_offerings/${id}`,
    list: '/queues/enquiries/offerings',
  },
];

export const recordTypeOf = (name: unknown): CustomRecordInfo | undefined =>
  CUSTOM_RECORDS.find((r) => r.name === name);

/** A field as core-api's routes answer it (`CustomFieldDto`). */
export interface CustomFieldDef {
  key: string;
  field: string;
  itemId: string;
  revision: number;
  label: string;
  labels: Record<string, string>;
  help: string | null;
  /** The display order, lowest first (TP-20); core-api lists fields by it, then by key. */
  position: number;
  type: FieldType;
  validation: {
    required: boolean;
    min: number | null;
    max: number | null;
    minLength: number | null;
    maxLength: number | null;
    options: { value: string; label: string; labels: Record<string, string> }[];
    maxItems: number | null;
    pattern: string | null;
  };
  personalData: PersonalData;
  serviceCodes: string[];
  requiredWhen: string[];
  filterable: boolean;
  exportable: boolean;
  /** Whether this caller may write it. */
  writable: boolean;
}

export type CustomValues = Record<string, CustomFieldValue>;

/** The revision an answer was given under (TP-20 G6), as core-api tells Ops. */
export interface AnsweredUnder {
  itemId: string;
  revision: number;
  at: string;
  /** A newer revision of the field is in force than the one answered. */
  editedSince: boolean;
  /** The question's label when answered, when it differs from today's. */
  labelThen: string | null;
}

/** A record's values the caller reads, with the fields they belong to. */
export interface RecordFields {
  values: CustomValues;
  fields: CustomFieldDef[];
  /** Ops only: each answered field's pin, by field name (absent for answers before TP-20). */
  answered?: Record<string, AnsweredUnder>;
}

/** One change to a record's answers (TP-20 G8), newest first. */
export interface FieldChange {
  field: string;
  label: string;
  itemId: string;
  revision: number;
  at: string;
  by: 'customer' | 'vendor' | 'staff' | 'system';
  /** The person's id (staff see it). */
  byId: string | null;
  change: 'set' | 'cleared';
  /** The value set, for a field holding no personal data. */
  value: CustomFieldValue;
  /** A value was set but is personal data: only that it changed is kept. */
  redacted: boolean;
}

export const CHANGED_BY: Record<FieldChange['by'], string> = {
  customer: 'The customer',
  vendor: 'The vendor',
  staff: 'Staff',
  system: 'The system',
};

/** What a change did, in words: the value set (personal ones only "changed"), or cleared. */
export function changeText(def: CustomFieldDef | undefined, change: FieldChange): string {
  if (change.change === 'cleared') return 'Cleared';
  if (change.redacted || change.value === null) return 'Changed (personal data: not kept)';
  return def ? `Set to ${valueText(def, change.value)}` : 'Set';
}

export interface FieldFilter {
  field: string;
  op: FilterOp;
  value: CustomFieldValue | CustomFieldValue[];
}

export interface SearchRecord {
  id: string;
  values: CustomValues;
}

export interface SearchPage {
  records: SearchRecord[];
  next: string | null;
}

// --- Values -------------------------------------------------------------------------------------

/** Why a typed value does not fit its field. */
export type ValueProblem =
  'required' | 'number' | 'whole' | 'range' | 'length' | 'choice' | 'date' | 'format';

export const VALUE_PROBLEM: Record<ValueProblem, string> = {
  required: 'is required',
  number: 'must be a number',
  whole: 'must be a whole number',
  range: 'is outside its limits',
  length: 'is too short or too long',
  choice: 'is not one of its choices',
  date: 'must be a date',
  format: 'is not in its format',
};

export type ValueRead =
  { ok: true; value: CustomFieldValue } | { ok: false; problem: ValueProblem };

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const RUPEES = /^-?\d{1,13}(\.\d{1,2})?$/;
const PINCODE = /^[1-9]\d{5}$/;
const NUMERIC: readonly FieldType[] = ['integer', 'decimal', 'money'];
const TEXTUAL: readonly FieldType[] = ['text', 'long_text'];
const CHOICE: readonly FieldType[] = ['select', 'multiselect'];

const fits = (value: CustomFieldValue): ValueRead => ({ ok: true, value });
const refused = (problem: ValueProblem): ValueRead => ({ ok: false, problem });

const inLimits = (def: CustomFieldDef, n: number): ValueRead => {
  const { min, max } = def.validation;
  return (min !== null && n < min) || (max !== null && n > max) ? refused('range') : fits(n);
};

/** Rupees as typed ("1,500.50", "₹ 99") in paise, or null. */
export function paiseOf(text: string): number | null {
  const clean = text.replace(/^₹\s*/, '').replace(/,/g, '');
  if (!RUPEES.test(clean)) return null;
  const [whole = '0', fraction = ''] = clean.replace('-', '').split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return clean.startsWith('-') ? -paise : paise;
}

function readNumber(def: CustomFieldDef, text: string): ValueRead {
  if (def.type === 'money') {
    const paise = paiseOf(text);
    return paise === null ? refused('number') : inLimits(def, paise);
  }
  const clean = text.replace(/,/g, '');
  if (!NUMBER.test(clean)) return refused('number');
  const n = Number(clean);
  // A run of digits too long for a number is Infinity, which JSON sends as null (a clear).
  if (!Number.isFinite(n)) return refused('number');
  if (def.type === 'integer' && !Number.isSafeInteger(n)) return refused('whole');
  return inLimits(def, n);
}

function readText(def: CustomFieldDef, text: string): ValueRead {
  const { minLength, maxLength, pattern } = def.validation;
  const length = [...text].length;
  if (length > (maxLength ?? MAX_TEXT) || (minLength !== null && length < minLength)) {
    return refused('length');
  }
  return pattern !== null && !new RegExp(pattern).test(text) ? refused('format') : fits(text);
}

function readChoices(def: CustomFieldDef, texts: readonly string[]): ValueRead {
  const allowed = new Set(def.validation.options.map((o) => o.value));
  const chosen = [...new Set(texts)];
  if (!chosen.every((c) => allowed.has(c))) return refused('choice');
  if (def.type === 'select') return chosen.length === 1 ? fits(chosen[0]!) : refused('choice');
  const most = def.validation.maxItems;
  return most !== null && chosen.length > most ? refused('range') : fits(chosen);
}

/**
 * A field's value from what a form sent for it (one entry, or one per box ticked): null when left
 * empty (a clear), unless the field is required. Email, phone, link and file are checked by
 * core-api, which also normalises them.
 */
export function readValue(def: CustomFieldDef, raw: readonly string[]): ValueRead {
  const texts = raw.map((r) => r.trim()).filter((r) => r !== '');
  const first = texts[0];
  if (first === undefined) return def.validation.required ? refused('required') : fits(null);
  if (NUMERIC.includes(def.type)) return readNumber(def, first);
  if (TEXTUAL.includes(def.type)) return readText(def, first);
  if (CHOICE.includes(def.type)) return readChoices(def, texts);
  switch (def.type) {
    case 'boolean':
      return first === 'true' ? fits(true) : first === 'false' ? fits(false) : refused('choice');
    case 'date':
      return DATE.test(first) ? fits(first) : refused('date');
    case 'pincode':
      return PINCODE.test(first) ? fits(first) : refused('format');
    default:
      return first.length > MAX_TEXT ? refused('length') : fits(first);
  }
}

/** The form control's name for a field. */
export const inputName = (field: string) => `cf.${field}`;

const entries = (form: FormData, name: string) =>
  form.getAll(name).filter((v): v is string => typeof v === 'string');

/**
 * The values of these fields from a form, each read by its type; empty ones clear (null). Every
 * problem is reported, by field.
 */
export function valuesFrom(
  defs: readonly CustomFieldDef[],
  form: FormData,
): { ok: true; values: CustomValues } | { ok: false; problems: Record<string, ValueProblem> } {
  const values: CustomValues = {};
  const problems: Record<string, ValueProblem> = {};
  for (const def of defs) {
    const read = readValue(def, entries(form, inputName(def.field)));
    if (read.ok) values[def.field] = read.value;
    else problems[def.field] = read.problem;
  }
  return Object.keys(problems).length > 0 ? { ok: false, problems } : { ok: true, values };
}

/** The hidden control holding a field's value(s) as the form showed them (JSON). */
export const startName = (field: string) => `cf.${field}.was`;

/** A form's entries compared as a set: trimmed, empty ones dropped, in order. */
const entrySet = (raw: readonly string[]) =>
  JSON.stringify([...new Set(raw.map((r) => r.trim()).filter((r) => r !== ''))].sort());

const startOfField = (text: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * The fields a form changed: those it showed (their start is in it) whose entries differ from
 * that start. A save sends only these, so a field added or made writable since the form was shown
 * is never cleared, and another person's change to a field left alone is never overwritten.
 */
export function changedFields(defs: readonly CustomFieldDef[], form: FormData): CustomFieldDef[] {
  return defs.filter((def) => {
    const was = form.get(startName(def.field));
    if (typeof was !== 'string') return false;
    return entrySet(entries(form, inputName(def.field))) !== entrySet(startOfField(was));
  });
}

const optionLabel = (def: CustomFieldDef, value: string) =>
  def.validation.options.find((o) => o.value === value)?.label ?? value;

/** A stored value in words, as a record page shows it; empty when there is none. */
export function valueText(def: CustomFieldDef, value: CustomFieldValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((v) => optionLabel(def, v)).join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (def.type === 'money' && typeof value === 'number') return rupees(String(value));
  if (typeof value === 'number') return value.toLocaleString('en-IN');
  return def.type === 'select' ? optionLabel(def, value) : value;
}

/** A stored value as its form control's starting value (rupees for money). */
export function inputValue(def: CustomFieldDef, value: CustomFieldValue | undefined): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value;
  if (def.type === 'money' && typeof value === 'number') {
    const sign = value < 0 ? '-' : '';
    const abs = Math.abs(value);
    const fraction = abs % 100;
    return [
      `${sign}${Math.trunc(abs / 100)}${fraction === 0 ? '' : `.${String(fraction).padStart(2, '0')}`}`,
    ];
  }
  return [String(value)];
}

/** core-api's problems with a write (`details.problems`, or the fields it refused), in words. */
export function writeProblems(defs: readonly CustomFieldDef[], error: unknown): string[] {
  const details = (error as { error?: { details?: { problems?: unknown; fields?: unknown } } })
    ?.error?.details;
  const label = (field: string) => defs.find((d) => d.field === field)?.label ?? field;
  if (details?.problems && typeof details.problems === 'object') {
    return Object.entries(details.problems as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([field, text]) => (field ? `${label(field)}: ${text}` : text))
      .slice(0, 20);
  }
  if (Array.isArray(details?.fields)) {
    return details.fields
      .filter((f): f is string => typeof f === 'string')
      .map((f) => `${label(f)}: you cannot change it`)
      .slice(0, 20);
  }
  return [];
}

// --- Lists: filters and CSV ---------------------------------------------------------------------

type Query = Record<string, string | string[] | undefined>;

const listOf = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value])
    .map((v) => v.trim())
    .filter((v) => v !== '');

/** Fields filtered by a range (from, to) rather than by one value. */
export const rangeFilter = (def: Pick<CustomFieldDef, 'type'>) =>
  NUMERIC.includes(def.type) || def.type === 'date';

/** The URL parameter of a field's filter: `f.<field>`, and `.min` and `.max` for a range. */
export const filterParam = (field: string, bound?: 'min' | 'max') =>
  bound ? `f.${field}.${bound}` : `f.${field}`;

/**
 * A list's filters from its URL: each filterable field's `f.<field>` (equal to, one of, or for a
 * multiselect holding each), or `f.<field>.min` and `.max` for numbers and dates. A value that
 * does not fit its field is no filter; its field is named in `problems`.
 */
export function filtersFrom(
  defs: readonly CustomFieldDef[],
  query: Query,
): { filters: FieldFilter[]; problems: string[] } {
  const filters: FieldFilter[] = [];
  const problems: string[] = [];
  // A filter reads a value as its field takes it, but never requires one.
  const loose = (def: CustomFieldDef): CustomFieldDef => ({
    ...def,
    validation: { ...def.validation, required: false },
  });
  const add = (def: CustomFieldDef, op: FilterOp, raw: string[]) => {
    const read = readValue(loose(def), raw);
    if (!read.ok || read.value === null) problems.push(def.label);
    else filters.push({ field: def.field, op, value: read.value });
  };
  for (const def of defs.filter((d) => d.filterable)) {
    if (rangeFilter(def)) {
      const min = listOf(query[filterParam(def.field, 'min')]).slice(0, 1);
      const max = listOf(query[filterParam(def.field, 'max')]).slice(0, 1);
      if (min.length > 0) add(def, 'gte', min);
      if (max.length > 0) add(def, 'lte', max);
      continue;
    }
    const raw = listOf(query[filterParam(def.field)]);
    if (raw.length === 0) continue;
    // core-api's search takes at most MAX_FILTER_VALUES values a filter.
    if (raw.length > MAX_FILTER_VALUES) {
      problems.push(def.label);
      continue;
    }
    if (def.type === 'multiselect') add(def, 'has', raw);
    else if (raw.length === 1) add(def, 'eq', raw);
    else {
      const each = raw.map((r) => readValue(loose(def), [r]));
      const values = each.flatMap((r) => (r.ok && r.value !== null ? [r.value] : []));
      if (values.length !== raw.length) problems.push(def.label);
      else filters.push({ field: def.field, op: 'in', value: values });
    }
  }
  return { filters: filters.slice(0, MAX_FILTERS), problems };
}

/** The query of a list's filters with the page after `after`, for its next-page link. */
export function pageQuery(query: Query, after: string): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (!name.startsWith('f.')) continue;
    for (const v of listOf(value)) params.append(name, v);
  }
  params.set('after', after);
  return params.toString();
}

/** A value as a CSV cell: money as rupees (a number), choices by value, yes/no in words. */
function csvValue(def: CustomFieldDef, value: CustomFieldValue | undefined) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join('; ');
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (def.type === 'money' && typeof value === 'number') return (value / 100).toFixed(2);
  return value;
}

/** The CSV export's columns: the record's id, then each exportable field (§6.1). */
export function customCsvColumns(defs: readonly CustomFieldDef[]): CsvColumn<SearchRecord>[] {
  return [
    { header: 'Id', value: (r) => r.id },
    ...defs
      .filter((d) => d.exportable)
      .map((d): CsvColumn<SearchRecord> => ({
        header: d.label,
        value: (r) => csvValue(d, r.values[d.field]),
        type: NUMERIC.includes(d.type) ? 'number' : 'text',
      })),
  ];
}

// --- The definition form ------------------------------------------------------------------------

/** Why the definition form was refused, as a code `messages.ts` puts in words. */
export type FieldDraftError =
  | 'field_record'
  | 'field_name'
  | 'field_label'
  | 'field_type'
  | 'field_personal'
  | 'field_options'
  | 'field_limits'
  | 'field_permissions'
  | 'field_audience'
  | 'field_services'
  | 'field_states'
  | 'field_position'
  | 'field_note';

export interface FieldDraft {
  kind: 'custom_field';
  key: string;
  body: Record<string, unknown>;
  note?: string;
}

type Read<T> = { ok: true; value: T } | { ok: false; error: FieldDraftError };

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};
const ticked = (form: FormData, name: string) => form.get(name) === 'on';
/** Words separated by commas, spaces or new lines. */
const words = (value: string) => value.split(/[\s,]+/).filter((w) => w !== '');

/** An option's value from its label: "East facing" → `east_facing`. */
export const optionValueOf = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

/** Options, one a line: `Label`, or `value = Label` to choose the stored value. */
export function readOptions(value: string): Read<{ value: string; label: string }[]> {
  const options = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const at = line.indexOf('=');
      const label = (at >= 0 ? line.slice(at + 1) : line).trim();
      return { value: at >= 0 ? line.slice(0, at).trim() : optionValueOf(label), label };
    });
  const bad =
    options.length === 0 ||
    options.length > 100 ||
    options.some(
      (o) => !OPTION_VALUE.test(o.value) || o.label === '' || o.label.length > MAX_LABEL,
    ) ||
    new Set(options.map((o) => o.value)).size !== options.length;
  return bad ? { ok: false, error: 'field_options' } : { ok: true, value: options };
}

const optionalNumber = (value: string): number | undefined | null => {
  if (value === '') return undefined;
  const n = Number(value.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** The type's own limits: numbers' range, text's length and pattern, choices' options. */
function readLimits(
  form: FormData,
  type: FieldType,
  carried: Translations,
): Read<Record<string, unknown>> {
  const fail = (error: FieldDraftError): Read<Record<string, unknown>> => ({ ok: false, error });
  const limits: Record<string, unknown> = { required: ticked(form, 'required') };
  if (NUMERIC.includes(type)) {
    const scale = type === 'money' ? 100 : 1;
    const min = optionalNumber(text(form, 'min'));
    const max = optionalNumber(text(form, 'max'));
    if (min === null || max === null) return fail('field_limits');
    if (min !== undefined && max !== undefined && min > max) return fail('field_limits');
    if (min !== undefined) limits.min = Math.round(min * scale);
    if (max !== undefined) limits.max = Math.round(max * scale);
  }
  if (TEXTUAL.includes(type)) {
    const minLength = optionalNumber(text(form, 'minLength'));
    const maxLength = optionalNumber(text(form, 'maxLength'));
    const whole = (n: number | undefined | null) =>
      n === undefined || (n !== null && Number.isInteger(n) && n >= 0 && n <= MAX_TEXT);
    if (!whole(minLength) || !whole(maxLength)) return fail('field_limits');
    if (typeof minLength === 'number' && typeof maxLength === 'number' && minLength > maxLength) {
      return fail('field_limits');
    }
    if (typeof minLength === 'number') limits.minLength = minLength;
    if (typeof maxLength === 'number') limits.maxLength = maxLength;
    const pattern = text(form, 'pattern');
    if (pattern !== '' && !(pattern in VETTED_PATTERNS)) return fail('field_limits');
    if (pattern !== '') limits.pattern = pattern;
  }
  if (CHOICE.includes(type)) {
    const options = readOptions(text(form, 'options'));
    if (!options.ok) return options;
    // An option keeps its labels in other languages (set in the JSON form) while its value stays.
    limits.options = options.value.map((o) => ({ ...o, labels: carried.options[o.value] ?? {} }));
    const maxItems = optionalNumber(text(form, 'maxItems'));
    if (type === 'multiselect' && maxItems !== undefined) {
      if (maxItems === null || !Number.isInteger(maxItems) || maxItems < 1)
        return fail('field_limits');
      limits.maxItems = maxItems;
    }
  }
  return { ok: true, value: limits };
}

/** Who sees the field: staff by permission, the customer and the vendor by audience. */
function readAccess(form: FormData, record: CustomRecordInfo): Read<Record<string, unknown>> {
  const staffRead = words(text(form, 'staffRead'));
  const staffWrite = words(text(form, 'staffWrite'));
  if (
    staffRead.length === 0 ||
    staffRead.length > 10 ||
    staffWrite.length > 10 ||
    ![...staffRead, ...staffWrite].every((p) => PERMISSION.test(p))
  ) {
    return { ok: false, error: 'field_permissions' };
  }
  const access = (name: string): AudienceAccess | null => {
    const value = text(form, name) || 'none';
    return (AUDIENCE_ACCESS as readonly string[]).includes(value)
      ? (value as AudienceAccess)
      : null;
  };
  const customer = access('customer');
  const vendor = access('vendor');
  if (
    customer === null ||
    vendor === null ||
    (customer !== 'none' && !record.customer) ||
    (vendor !== 'none' && !record.vendor)
  ) {
    return { ok: false, error: 'field_audience' };
  }
  return { ok: true, value: { staffRead, staffWrite, audiences: { customer, vendor } } };
}

/** The field's scope: its services, and the states in which it is required. */
function readScope(form: FormData, record: CustomRecordInfo): Read<Record<string, unknown>> {
  const serviceCodes = words(text(form, 'serviceCodes'));
  if (
    serviceCodes.length > 50 ||
    !serviceCodes.every((s) => SERVICE_CODE.test(s)) ||
    (serviceCodes.length > 0 && !record.service)
  ) {
    return { ok: false, error: 'field_services' };
  }
  const requiredWhen = words(text(form, 'requiredWhen'));
  if (requiredWhen.length > 20 || !requiredWhen.every((s) => STATE.test(s))) {
    return { ok: false, error: 'field_states' };
  }
  return { ok: true, value: { serviceCodes, requiredWhen } };
}

/** The key: given for a new revision, else the record type and the field's name. */
function readKey(form: FormData): Read<{ key: string; record: CustomRecordInfo }> {
  const given = text(form, 'key');
  if (given && !FIELD_KEY.test(given)) return { ok: false, error: 'field_name' };
  const [recordName, field] = given
    ? given.split('.')
    : [text(form, 'recordType'), text(form, 'field')];
  const record = recordTypeOf(recordName);
  if (!record) return { ok: false, error: 'field_record' };
  if (!field || !FIELD_NAME.test(field)) return { ok: false, error: 'field_name' };
  return { ok: true, value: { key: `${record.name}.${field}`, record } };
}

/** The display position: a whole number 0–999, the default when left empty; null when not. */
export function readPosition(value: string): number | null {
  if (value === '') return DEFAULT_POSITION;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= MAX_POSITION ? n : null;
}

/**
 * A `custom_field` draft from the structured form (adaptability.md §6.1): the key, the label and
 * its translations, the type and its limits, the personal-data tag (chosen, never defaulted), who
 * reads and writes it, its services and states, and whether it is filtered, exported or sent in
 * events.
 */
export function customFieldDraftFrom(
  form: FormData,
): { ok: true; draft: FieldDraft } | { ok: false; error: FieldDraftError } {
  const key = readKey(form);
  if (!key.ok) return key;
  const label = text(form, 'label');
  if (label === '' || label.length > MAX_LABEL) return { ok: false, error: 'field_label' };
  const carried = readTranslations(text(form, 'translations'));
  // Labels in languages the form has no box for are carried from the revision before.
  const labels: Record<string, string> = { ...carried.labels };
  for (const language of LANGUAGES) {
    const own = text(form, `label.${language}`);
    if (own.length > MAX_LABEL) return { ok: false, error: 'field_label' };
    if (own !== '') labels[language] = own;
  }
  const help = text(form, 'help');
  if (help.length > MAX_HELP) return { ok: false, error: 'field_label' };
  const type = text(form, 'type') as FieldType;
  if (!FIELD_TYPES.includes(type)) return { ok: false, error: 'field_type' };
  const personalData = text(form, 'personalData') as PersonalData;
  if (!PERSONAL_DATA.includes(personalData)) return { ok: false, error: 'field_personal' };
  const limits = readLimits(form, type, carried);
  if (!limits.ok) return limits;
  const access = readAccess(form, key.value.record);
  if (!access.ok) return access;
  const scope = readScope(form, key.value.record);
  if (!scope.ok) return scope;
  const position = readPosition(text(form, 'position'));
  if (position === null) return { ok: false, error: 'field_position' };
  const note = text(form, 'note');
  if (note.length > MAX_NOTE) return { ok: false, error: 'field_note' };
  return {
    ok: true,
    draft: {
      kind: 'custom_field',
      key: key.value.key,
      body: {
        label,
        labels,
        ...(help ? { help } : {}),
        position,
        type,
        validation: limits.value,
        personalData,
        ...access.value,
        ...scope.value,
        filterable: ticked(form, 'filterable'),
        exportable: ticked(form, 'exportable'),
        exposeInEvents: ticked(form, 'exposeInEvents'),
      },
      ...(note ? { note } : {}),
    },
  };
}

/** The values the form starts from: a revision's body, or a new field's defaults for its record. */
export type FormStart = Record<string, string | boolean>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Translations the form has no control for, carried in a hidden control (JSON) from the revision
 * before so a new revision does not drop them: the field's labels in languages other than Hindi
 * and Kannada, and its options' labels by language.
 */
export interface Translations {
  labels: Record<string, string>;
  options: Record<string, Record<string, string>>;
}

const labelsOf = (value: unknown, skip: readonly string[] = []): Record<string, string> =>
  isObject(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(
            (entry): entry is [string, string] =>
              LANGUAGE.test(entry[0]) &&
              !skip.includes(entry[0]) &&
              typeof entry[1] === 'string' &&
              entry[1].trim() !== '' &&
              entry[1].length <= MAX_LABEL,
          )
          .slice(0, MAX_LANGUAGES),
      )
    : {};

/** The hidden control's translations; anything malformed is dropped (core-api checks again). */
export function readTranslations(value: string): Translations {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value || '{}');
  } catch {
    return { labels: {}, options: {} };
  }
  if (!isObject(parsed)) return { labels: {}, options: {} };
  const options = isObject(parsed.options)
    ? Object.fromEntries(
        Object.entries(parsed.options)
          .filter(([option]) => OPTION_VALUE.test(option))
          .slice(0, MAX_OPTIONS)
          .map(([option, labels]) => [option, labelsOf(labels)]),
      )
    : {};
  return { labels: labelsOf(parsed.labels, LANGUAGES), options };
}

/** A body's translations the form has no control for, as the hidden control's JSON. */
function translationsOf(labels: Record<string, unknown>, options: unknown): string {
  const optionLabels = Array.isArray(options)
    ? Object.fromEntries(
        options
          .filter(isObject)
          .map((o): [string, Record<string, string>] => [String(o.value), labelsOf(o.labels)])
          .filter(([, l]) => Object.keys(l).length > 0),
      )
    : {};
  return JSON.stringify({ labels: labelsOf(labels, LANGUAGES), options: optionLabels });
}
const listText = (value: unknown, separator = ', ') =>
  Array.isArray(value) ? value.filter((v) => typeof v === 'string').join(separator) : '';
const numberText = (value: unknown, scale = 1) =>
  typeof value === 'number' ? String(value / scale) : '';

/** A definition in force as the form's starting values, so a new revision changes what is there. */
export function formStartOf(body: unknown): FormStart {
  if (!isObject(body)) return {};
  const v = isObject(body.validation) ? body.validation : {};
  const labels = isObject(body.labels) ? body.labels : {};
  const audiences = isObject(body.audiences) ? body.audiences : {};
  const scale = body.type === 'money' ? 100 : 1;
  const options = Array.isArray(v.options)
    ? v.options
        .filter(isObject)
        .map((o) => `${String(o.value)} = ${String(o.label)}`)
        .join('\n')
    : '';
  const str = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    label: str(body.label),
    'label.hi': str(labels.hi),
    'label.kn': str(labels.kn),
    help: str(body.help),
    position: typeof body.position === 'number' ? String(body.position) : '',
    type: str(body.type),
    required: v.required === true,
    min: numberText(v.min, scale),
    max: numberText(v.max, scale),
    minLength: numberText(v.minLength),
    maxLength: numberText(v.maxLength),
    pattern: str(v.pattern),
    options,
    maxItems: numberText(v.maxItems),
    personalData: str(body.personalData),
    staffRead: listText(body.staffRead),
    staffWrite: listText(body.staffWrite),
    customer: str(audiences.customer) || 'none',
    vendor: str(audiences.vendor) || 'none',
    serviceCodes: listText(body.serviceCodes),
    requiredWhen: listText(body.requiredWhen),
    filterable: body.filterable === true,
    exportable: body.exportable === true,
    exposeInEvents: body.exposeInEvents === true,
    translations: translationsOf(labels, v.options),
  };
}

/** What a refused form had typed, by control name, so nothing is lost. */
export function typedOf(form: FormData): Record<string, string[]> {
  const typed: Record<string, string[]> = {};
  for (const [name, value] of form.entries()) {
    if (typeof value !== 'string' || name.startsWith('$')) continue;
    (typed[name] ??= []).push(value);
  }
  return typed;
}
