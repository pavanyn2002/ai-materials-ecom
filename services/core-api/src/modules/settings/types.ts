// A setting's value types (docs/design/configuration.md §2, C1): plain data, so the console renders
// each from `GET /admin/settings/registry`, with one validator per type. More types (media, …)
// arrive with the slices whose keys need them; formats such as a GSTIN are text with a pattern.
// `records` is a list of flat records of scalar fields (adaptability.md §4.1: the GST state list).
// Pure.

export type ScalarType =
  | { kind: 'int'; min: number; max: number }
  | { kind: 'bps'; min: number; max: number }
  | { kind: 'paise'; min: number; max: number }
  | { kind: 'duration'; unit: 'minutes' | 'hours' | 'days'; min: number; max: number }
  | { kind: 'hourOfDay' }
  | { kind: 'boolean' }
  | { kind: 'text'; maxLength: number; pattern?: string | undefined }
  | { kind: 'enum'; values: readonly string[] }
  /** A `#rrggbb` colour (S4: the brand's theme seeds). */
  | { kind: 'colour' };

/** One field of a record: a scalar, absent when optional. */
export interface RecordField {
  name: string;
  type: ScalarType;
  optional?: boolean | undefined;
}

export type RecordsType = {
  kind: 'records';
  fields: readonly RecordField[];
  /** The fields no two records share a value of (the first is the record's key). */
  unique: readonly string[];
  maxItems: number;
};

export type SettingType =
  ScalarType | { kind: 'list'; of: ScalarType; maxItems: number } | RecordsType;

type Bounds = { min: number; max: number };
export const int = (b: Bounds) => ({ kind: 'int', ...b }) as const;
export const bps = (b: Bounds = { min: 0, max: 10_000 }) => ({ kind: 'bps', ...b }) as const;
/** An amount in whole paise (Money's unit), within safe integers: JSON carries it as a number. */
export const paise = (b: Bounds) => ({ kind: 'paise', ...b }) as const;
export const duration = <U extends 'minutes' | 'hours' | 'days'>(unit: U, b: Bounds) =>
  ({ kind: 'duration', unit, ...b }) as const;
export const hourOfDay = () => ({ kind: 'hourOfDay' }) as const;
export const boolean = () => ({ kind: 'boolean' }) as const;
export const text = (maxLength: number, pattern?: string) =>
  ({ kind: 'text', maxLength, ...(pattern ? { pattern } : {}) }) as const;
export const colour = () => ({ kind: 'colour' }) as const;
export const enumOf = <const V extends readonly string[]>(values: V) =>
  ({ kind: 'enum', values }) as const;
export const listOf = <const T extends ScalarType>(of: T, maxItems: number) =>
  ({ kind: 'list', of, maxItems }) as const;
export const recordsOf = (
  fields: readonly RecordField[],
  b: { unique: readonly string[]; maxItems: number },
): RecordsType => ({ kind: 'records', fields, ...b });

/** A record as a `records` setting holds it. */
export type RecordValue = Readonly<Record<string, string | number | boolean | undefined>>;

type ScalarValue<T> = T extends { kind: 'boolean' }
  ? boolean
  : T extends { kind: 'text' } | { kind: 'colour' }
    ? string
    : T extends { kind: 'enum'; values: readonly (infer V)[] }
      ? V
      : number;
/** The value a type holds: what `settings.at` answers. */
export type ValueOf<T extends SettingType> = T extends { kind: 'records' }
  ? readonly RecordValue[]
  : T extends { kind: 'list'; of: infer O }
    ? ScalarValue<O>[]
    : ScalarValue<T>;

const COLOUR = /^#[0-9a-fA-F]{6}$/;

const wholeIn = (value: unknown, min: number, max: number): string[] =>
  typeof value !== 'number' || !Number.isInteger(value)
    ? ['must be a whole number']
    : value < min || value > max
      ? [`must be between ${min} and ${max}`]
      : [];

function scalarProblems(type: ScalarType, value: unknown): string[] {
  switch (type.kind) {
    case 'int':
    case 'bps':
    case 'paise':
    case 'duration':
      return wholeIn(value, type.min, type.max);
    case 'hourOfDay':
      return wholeIn(value, 0, 23);
    case 'boolean':
      return typeof value === 'boolean' ? [] : ['must be true or false'];
    case 'text':
      if (typeof value !== 'string') return ['must be text'];
      if (value.trim().length === 0 || value.length > type.maxLength)
        return [`must be 1 to ${type.maxLength} characters`];
      return type.pattern && !new RegExp(type.pattern).test(value) ? ['is not in the format'] : [];
    case 'enum':
      return typeof value === 'string' && type.values.includes(value)
        ? []
        : [`must be one of ${type.values.join(', ')}`];
    case 'colour':
      return typeof value === 'string' && COLOUR.test(value) ? [] : ['must be a #rrggbb colour'];
  }
}

function recordProblems(type: RecordsType, value: unknown, i: number): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return [`item ${i + 1} must be a record`];
  const record = value as Record<string, unknown>;
  const names = new Set(type.fields.map((f) => f.name));
  const unknown = Object.keys(record).filter((name) => !names.has(name));
  if (unknown.length > 0) return [`item ${i + 1} has an unknown field ${unknown[0]}`];
  return type.fields.flatMap((field) => {
    const v = record[field.name];
    if (v === undefined) return field.optional ? [] : [`item ${i + 1} needs ${field.name}`];
    return scalarProblems(field.type, v).map((p) => `item ${i + 1} ${field.name} ${p}`);
  });
}

/** A records value: each record fits its fields, and the unique fields hold no value twice. */
function recordsProblems(type: RecordsType, value: unknown): string[] {
  if (!Array.isArray(value)) return ['must be a list'];
  if (value.length > type.maxItems) return [`holds at most ${type.maxItems} items`];
  const problems = value.flatMap((item, i) => recordProblems(type, item, i));
  if (problems.length > 0) return problems;
  return type.unique.flatMap((name) => {
    const values = (value as Record<string, unknown>[])
      .map((r) => r[name])
      .filter((v) => v !== undefined);
    const twice = values.find((v, i) => values.indexOf(v) !== i);
    return twice === undefined ? [] : [`${name} ${String(twice)} appears twice`];
  });
}

/** C1: why a value does not fit its type; empty when it does. */
export function problemsOf(type: SettingType, value: unknown): string[] {
  if (type.kind === 'records') return recordsProblems(type, value);
  if (type.kind !== 'list') return scalarProblems(type, value);
  if (!Array.isArray(value)) return ['must be a list'];
  if (value.length > type.maxItems) return [`holds at most ${type.maxItems} items`];
  return value.flatMap((item, i) => scalarProblems(type.of, item).map((p) => `item ${i + 1} ${p}`));
}

/** A value with its records' fields in one order: jsonb keeps keys in its own order (§2). */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(record)
      .filter((k) => record[k] !== undefined)
      .sort()
      .map((k) => [k, canonical(record[k])]),
  );
};

/** Two values compared by content: scalars, lists, and records whatever their fields' order. */
export const sameValue = (a: unknown, b: unknown): boolean =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
