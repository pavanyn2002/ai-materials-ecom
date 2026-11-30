// The Settings console's rules (docs/design/configuration.md §4.1, R2-72): the registry's groups
// as navigation, each value in words, a drafted value read from its form by its registry type
// (bps as a percentage, hours of the day as a time, dated starts in India time), what the viewer
// may do with a row, and the API's refusals as codes. core-api checks everything again. Pure:
// unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { errorCode, errorText, SETTING_PROBLEMS } from './messages';
import { rupees, rupeesInput } from './money';
import { moment } from './orders';
import { personLabel, type Names } from './people';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type SettingDefinition = Json<'/admin/settings/registry'>['settings'][number];
export type SettingType = SettingDefinition['type'];
export type ScalarType = Exclude<SettingType, { kind: 'list' } | { kind: 'records' }>;
/** A list of flat records (the GST state list, adaptability.md §4.1), edited as JSON. */
export type RecordsType = Extract<SettingType, { kind: 'records' }>;
export type SettingListing = Json<'/admin/settings'>['settings'][number];
export type SettingScope = SettingListing['scopes'][number];
export type SettingRow = Json<'/admin/settings/approvals'>['drafts'][number];

/** As core-api takes them (routes-admin.ts). */
export const SETTING_KEY = /^[a-z][a-z0-9_.]{2,99}$/;
export const VALUE_ID = /^cfv_[0-9A-HJKMNP-TV-Z]{26}$/;
/** C4: a dated value starts at least this long after now. */
export const DATED_LEAD_MS = 5 * 60_000;
const MAX_NOTE = 500;
const IST_OFFSET_MS = 330 * 60_000;
const GROUP_SEPARATOR = ' › ';

// ---- Navigation -------------------------------------------------------------------------------

/** A group's path segment: "Storefront › Shared carts" → "storefront-shared-carts". */
export const groupSlug = (group: string) =>
  group
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export interface NavGroup {
  name: string;
  group: string;
  slug: string;
  count: number;
}

/** The registry's areas in the order it declares them, each with its groups ("Area › Group"). */
export function areasOf(
  definitions: readonly Pick<SettingDefinition, 'group'>[],
): { area: string; groups: NavGroup[] }[] {
  const areas = new Map<string, Map<string, NavGroup>>();
  for (const { group } of definitions) {
    const [area = group, ...rest] = group.split(GROUP_SEPARATOR);
    const groups = areas.get(area) ?? new Map<string, NavGroup>();
    const known = groups.get(group);
    groups.set(group, {
      name: rest.join(GROUP_SEPARATOR) || area,
      group,
      slug: groupSlug(group),
      count: (known?.count ?? 0) + 1,
    });
    areas.set(area, groups);
  }
  return [...areas].map(([area, groups]) => ({ area, groups: [...groups.values()] }));
}

// ---- Values in words --------------------------------------------------------------------------

/** 19 → "19:00". */
export const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
/** 1250 → "12.5". */
export const bpsToPercent = (bps: number) => String(bps / 100);

const unitText = (unit: 'minutes' | 'hours' | 'days', n: number) =>
  n === 1 ? unit.slice(0, -1) : unit;

function scalarText(type: ScalarType, value: unknown): string {
  if (type.kind === 'boolean') return value === true ? 'On' : value === false ? 'Off' : '—';
  if (typeof value !== 'number') return typeof value === 'string' ? value : '—';
  switch (type.kind) {
    case 'bps':
      return `${bpsToPercent(value)}%`;
    case 'paise':
      return rupees(String(value));
    case 'duration':
      return `${value} ${unitText(type.unit, value)}`;
    case 'hourOfDay':
      return `${hourText(value)} IST`;
    default:
      return String(value);
  }
}

/** A records value by its records' keys: "39 entries: 01, 02, …". */
function recordsText(type: RecordsType, value: unknown): string {
  if (!Array.isArray(value) || value.length === 0) return 'None';
  const key = type.unique[0] ?? type.fields[0]?.name ?? '';
  const keys = value.map((r) => String((r as Record<string, unknown> | null)?.[key] ?? '?'));
  return `${value.length} ${value.length === 1 ? 'entry' : 'entries'}: ${keys.join(', ')}`;
}

/** A value as people read it: "12.5%", "14 days", "19:00 IST", "On", "a, b". */
export function valueText(type: SettingType, value: unknown): string {
  if (type.kind === 'records') return recordsText(type, value);
  if (type.kind !== 'list') return scalarText(type, value);
  return Array.isArray(value) && value.length > 0
    ? value.map((item) => scalarText(type.of, item)).join(', ')
    : 'None';
}

/** A setting's whole-number value (bps, paise, a count), or null when missing or not one. */
export const wholeValue = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** A list of whole numbers (like the GST rates in force), or null when it is not one. */
export const wholeValues = (value: unknown): number[] | null =>
  Array.isArray(value) && value.every((v) => wholeValue(v) !== null) ? (value as number[]) : null;

/** What the field accepts, under it. */
export function boundsText(type: SettingType): string {
  switch (type.kind) {
    case 'int':
      return `A whole number from ${type.min} to ${type.max}.`;
    case 'bps':
      return `A percentage from ${bpsToPercent(type.min)}% to ${bpsToPercent(type.max)}%, up to two decimals.`;
    case 'paise':
      return `An amount in rupees from ${rupees(String(type.min))} to ${rupees(String(type.max))}, up to two decimals.`;
    case 'duration':
      return `A whole number of ${type.unit} from ${type.min} to ${type.max}.`;
    case 'hourOfDay':
      return 'A whole hour, India time.';
    case 'boolean':
      return 'On or off.';
    case 'text':
      return `Up to ${type.maxLength} characters.`;
    case 'enum':
      return `One of ${type.values.join(', ')}.`;
    case 'colour':
      return 'A colour; text on it is checked for contrast where it is used.';
    case 'list':
      return `Up to ${type.maxItems} items; leave a box empty to drop it. Each: ${boundsText(type.of)}`;
    case 'records': {
      const fields = type.fields.map((f) => (f.optional ? `${f.name} (optional)` : f.name));
      return `A JSON list of up to ${type.maxItems} entries, each with ${fields.join(', ')}; no two share ${type.unique.join(' or ')}.`;
    }
  }
}

/**
 * Who did something: the viewer, the system's seeded rows, or another staff member by name where
 * the page looked names up, else a short label ("Staff · ending 67CD") rather than their raw id.
 */
export const who = (id: string, me: string, names: Names = new Map()) =>
  id === me ? 'You' : id === 'system' ? 'The system' : personLabel(id, names);

/** Where the value in force came from (C6): the shipped default, or a row and who activated it. */
export function sourceText(scope: Pick<SettingScope, 'source' | 'row'>, me: string): string {
  if (scope.source === 'default' || !scope.row) return 'Shipped default';
  return `Set by ${who(scope.row.activatedBy, me)}, in force since ${moment(scope.row.validFrom)}`;
}

export const STATUS: Record<
  SettingRow['status'],
  { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  draft: { label: 'Waiting for approval', tone: 'warning' },
  active: { label: 'Active', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

/** "One person, at once" · "Two people, from a date" · plus "statutory" when it is. */
export function decisionText(definition: SettingDefinition): string {
  const people = definition.approval === 'two' ? 'Two people decide' : 'One person decides';
  const when = definition.timing === 'dated' ? 'from a chosen date' : 'in force at once';
  return `${people}, ${when}${definition.kind === 'statutory' ? ', with a citation' : ''}.`;
}

// ---- India time -------------------------------------------------------------------------------

/** A `datetime-local` value (seconds optional) read as India time → ISO; null when not a real moment. */
export function istToIso(local: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?$/.exec(local);
  if (!match) return null;
  const minute = match[1]!;
  const at = Date.parse(`${minute}${match[2] ?? ':00'}+05:30`);
  // Round-trips, so "2026-02-30T10:00" is refused instead of rolling into March.
  return Number.isNaN(at) || isoToIst(new Date(at).toISOString()) !== minute
    ? null
    : new Date(at).toISOString();
}

/** An instant as a `datetime-local` value in India time. */
export const isoToIst = (iso: string) =>
  new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 16);

/** C4: the earliest start a dated value's field offers, five minutes on. */
export const earliestStart = (now: Date) =>
  isoToIst(new Date(now.getTime() + DATED_LEAD_MS).toISOString());

// ---- Reading a drafted value ------------------------------------------------------------------

type Parsed = { ok: true; value: unknown } | { ok: false };
const NOPE: Parsed = { ok: false };
const yes = (value: unknown): Parsed => ({ ok: true, value });

/** "12.5", ".5" or "5." → basis points; null unless a plain number with at most two decimals. */
export function percentToBps(text: string): number | null {
  const match = /^(?=\.?\d)(\d{0,5})(?:\.(\d{0,2}))?$/.exec(text.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null;
}

/** "50,000", "₹1,500.5" or "0" → paise, by digits, never floats; null unless at most two decimals. */
export function rupeesToPaise(text: string): number | null {
  const clean = text
    .trim()
    .replace(/^(?:₹|rs\.?)\s*/i, '')
    .replace(/,/g, '');
  // 13 digits of rupees keeps the paise within safe integers.
  const match = /^(?=\.?\d)(\d{0,13})(?:\.(\d{0,2}))?$/.exec(clean);
  return match ? Number(`${match[1]}${(match[2] ?? '').padEnd(2, '0')}`) : null;
}

/** 5_000_000 → "50000" as a rupee field holds it. */
export const paiseToRupees = (paise: number) => rupeesInput(String(paise));

/** "19:00" → 19; null unless a whole hour. */
export function parseHour(text: string): number | null {
  const match = /^(\d{2}):00(?::00)?$/.exec(text.trim());
  const hour = match ? Number(match[1]) : NaN;
  return hour >= 0 && hour <= 23 ? hour : null;
}

const whole = (text: string, min: number, max: number): Parsed => {
  if (!/^-?\d+$/.test(text)) return NOPE;
  const n = Number(text);
  return n >= min && n <= max ? yes(n) : NOPE;
};

/** One input's text as its type's value, within the registry's bounds. */
export function parseScalar(type: ScalarType, raw: string): Parsed {
  const text = raw.trim();
  switch (type.kind) {
    case 'int':
    case 'duration':
      return whole(text, type.min, type.max);
    case 'bps': {
      const bps = percentToBps(text);
      return bps !== null && bps >= type.min && bps <= type.max ? yes(bps) : NOPE;
    }
    case 'paise': {
      const paise = rupeesToPaise(text);
      return paise !== null && paise >= type.min && paise <= type.max ? yes(paise) : NOPE;
    }
    case 'hourOfDay': {
      const hour = parseHour(text);
      return hour === null ? NOPE : yes(hour);
    }
    case 'boolean':
      return text === 'true' ? yes(true) : text === 'false' ? yes(false) : NOPE;
    case 'text':
      if (text.length === 0 || text.length > type.maxLength) return NOPE;
      // Anchored as the browser's `pattern` attribute is.
      return type.pattern && !new RegExp(`^(?:${type.pattern})$`).test(text) ? NOPE : yes(text);
    case 'enum':
      return type.values.includes(text) ? yes(text) : NOPE;
    case 'colour':
      return /^#[0-9a-fA-F]{6}$/.test(text) ? yes(text.toLowerCase()) : NOPE;
  }
}

/** A records value typed as JSON: a list of objects within the bound; core-api checks each field. */
function parseRecords(type: RecordsType, raw: string): Parsed {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return NOPE;
  }
  const records =
    Array.isArray(value) &&
    value.length <= type.maxItems &&
    value.every((r) => typeof r === 'object' && r !== null && !Array.isArray(r));
  return records ? yes(value) : NOPE;
}

/** The form's `value` inputs as the setting's value: one for a scalar, the non-empty ones for a list. */
export function parseValue(type: SettingType, raws: readonly string[]): Parsed {
  if (type.kind === 'records') return parseRecords(type, raws[0] ?? '');
  if (type.kind !== 'list') return parseScalar(type, raws[0] ?? '');
  const items = raws.map((raw) => raw.trim()).filter(Boolean);
  if (items.length > type.maxItems) return NOPE;
  const parsed = items.map((item) => parseScalar(type.of, item));
  return parsed.every((p) => p.ok) ? yes(parsed.map((p) => (p as { value: unknown }).value)) : NOPE;
}

export interface DraftBody {
  value: unknown;
  validFrom?: string;
  citation?: string;
  note?: string;
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** What the form held, so a refused save gives it back instead of the value in force. */
export interface TypedDraft {
  value: string[];
  validFrom: string;
  citation: string;
  note: string;
}

export const typedFrom = (form: FormData): TypedDraft => ({
  value: form.getAll('value').map((v) => (typeof v === 'string' ? v : '')),
  validFrom: text(form, 'validFrom'),
  citation: text(form, 'citation'),
  note: text(form, 'note'),
});

/**
 * The new value's request from its form, or the code of what is wrong: the value for its type,
 * a start (India time, at least five minutes on) for dated keys, a citation for statutory ones.
 */
export function draftFrom(
  definition: Pick<SettingDefinition, 'type' | 'timing' | 'kind'>,
  form: FormData,
  now: Date,
): { ok: true; body: DraftBody } | { ok: false; error: string } {
  const parsed = parseValue(
    definition.type,
    form.getAll('value').map((v) => (typeof v === 'string' ? v : '')),
  );
  if (!parsed.ok) return { ok: false, error: 'setting_value' };
  const body: DraftBody = { value: parsed.value };
  if (definition.timing === 'dated') {
    const validFrom = istToIso(text(form, 'validFrom'));
    if (!validFrom) return { ok: false, error: 'setting_valid_from' };
    if (Date.parse(validFrom) < now.getTime() + DATED_LEAD_MS) {
      return { ok: false, error: 'SETTING_DATE_TOO_SOON' };
    }
    body.validFrom = validFrom;
  }
  const citation = text(form, 'citation');
  if (citation.length > MAX_NOTE || (definition.kind === 'statutory' && !citation)) {
    return { ok: false, error: 'setting_citation' };
  }
  if (citation) body.citation = citation;
  const note = text(form, 'note');
  if (note.length > MAX_NOTE) return { ok: false, error: 'setting_note' };
  if (note) body.note = note;
  return { ok: true, body };
}

// ---- Who may do what --------------------------------------------------------------------------

/** §4: the key's edit permission, and Finance's for statutory keys. */
export const mayEdit = (
  definition: Pick<SettingDefinition, 'edit' | 'kind'>,
  permissions: readonly string[],
) =>
  permissions.includes(definition.edit) &&
  (definition.kind !== 'statutory' || permissions.includes('config:tax:manage'));

export interface RowMoves {
  activate: boolean;
  reject: boolean;
  withdraw: boolean;
  /** A two-person draft the viewer wrote: someone else activates it (C5). */
  ownDraft: boolean;
}

/** §3, C5: the buttons a row offers this viewer. core-api decides again. */
export function rowMoves(
  row: Pick<SettingRow, 'status' | 'approval' | 'createdBy' | 'activatedBy' | 'validFrom'>,
  definition: Pick<SettingDefinition, 'edit' | 'kind'>,
  staff: { userId: string; permissions: readonly string[] },
  now: Date,
): RowMoves {
  // The console's activate and reject steps need config:activate (actions.ts), so only its holders see them.
  const activates =
    mayEdit(definition, staff.permissions) && staff.permissions.includes('config:activate');
  const two = row.approval === 'two';
  if (row.status === 'draft') {
    const ownDraft = two && row.createdBy === staff.userId;
    return {
      activate: activates && !ownDraft,
      reject: activates,
      withdraw: row.createdBy === staff.userId,
      ownDraft,
    };
  }
  const startsLater = row.validFrom !== null && Date.parse(row.validFrom) > now.getTime();
  return {
    activate: false,
    reject: false,
    withdraw:
      row.status === 'active' &&
      startsLater &&
      activates &&
      !(two && row.activatedBy === staff.userId),
    ownDraft: false,
  };
}

// ---- After an action --------------------------------------------------------------------------

/** The API's refusal as a code for the page; a lifecycle clash reads as the setting's. */
export function settingsError(error: unknown): string {
  const code = errorCode(error);
  return code === 'INVALID_TRANSITION' ? 'setting_state' : code;
}

export type SettingProblem = keyof typeof SETTING_PROBLEMS;

/** core-api's 422 `problems` (settings/types.ts, registry.ts) by their wording, first match wins. */
const PROBLEM_WORDS: [RegExp, SettingProblem][] = [
  [/citation/, 'citation'],
  [/validFrom/, 'start'],
  [/scope/, 'scope'],
  [/holds at most|must be a list/, 'items'],
  [/format/, 'format'],
  [/characters|must be text/, 'length'],
  [/one of|true or false/, 'choice'],
  [/whole number|between/, 'bounds'],
];

/** The first of a 422's `problems` as a short code; undefined for any other refusal. */
export function problemOf(error: unknown): SettingProblem | undefined {
  const problems = (error as { error?: { details?: { problems?: unknown } } } | undefined)?.error
    ?.details?.problems;
  const first = Array.isArray(problems) ? problems.find((p) => typeof p === 'string') : undefined;
  return typeof first === 'string'
    ? PROBLEM_WORDS.find(([words]) => words.test(first))?.[1]
    : undefined;
}

/** The part of the form a refusal is about, so that field is marked; null for the whole form. */
export type DraftField = 'value' | 'validFrom' | 'citation' | 'note' | null;

export function fieldOf(code: string, problem?: SettingProblem): DraftField {
  if (problem === 'citation' || code === 'setting_citation') return 'citation';
  if (
    problem === 'start' ||
    /^(setting_valid_from|SETTING_DATE_TOO_SOON|SETTING_CONFLICT)$/.test(code)
  )
    return 'validFrom';
  if (code === 'setting_note') return 'note';
  if (problem === 'scope') return null;
  return code === 'setting_value' || code === 'SETTING_INVALID' ? 'value' : null;
}

/** A refused save, for its form: what went wrong in words, where, and what was typed. */
export interface SaveRefusal {
  message: string;
  field: DraftField;
  typed: TypedDraft;
}

export function saveRefusal(
  code: string,
  typed: TypedDraft,
  problem?: SettingProblem,
): SaveRefusal {
  const words = errorText(code) ?? '';
  return {
    message: problem ? `${words} ${SETTING_PROBLEMS[problem]}` : words,
    field: fieldOf(code, problem),
    typed,
  };
}

/** How fresh core-api's copy of the values in force is (C9, `GET /admin/settings/status`). */
export function freshnessText(ageMs: number | null): string {
  if (ageMs === null) return 'The platform has not loaded the values in force yet.';
  const minutes = Math.floor(ageMs / 60_000);
  const ago =
    minutes < 1 ? 'less than a minute' : minutes === 1 ? '1 minute' : `${minutes} minutes`;
  return `The platform last checked the values in force ${ago} ago.`;
}

/** Where a console form returns: a console path, never anywhere else. */
export function settingsPath(value: unknown): string {
  // A segment never starts with a dot, so `..` cannot climb out.
  return typeof value === 'string' && /^\/settings(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(value)
    ? value
    : '/settings';
}
