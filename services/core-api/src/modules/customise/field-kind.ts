// Custom fields' definitions (docs/design/adaptability.md §6.1, D-ADAPT-9, CD-1; R3-24): the
// `custom_field` kind on the definition register, keyed `<recordType>.<field>`, and the record
// types that take custom fields. A record type is a core-api table with a `custom` jsonb column;
// the list is wired in src/custom-records.ts, one line per table. Never a money or tax table (A4):
// the kind refuses such a key, and a record type naming one stops the boot. Pure.
import { CUSTOM_FIELD_PERSONAL_DATA } from '@platform/contracts';
import { isPermission, type Permission } from '@platform/authz';
import { VETTED_PATTERNS } from '@platform/templating';
import { z } from 'zod';
import { APPROVAL_POLICY_KIND } from './approval-policy';
import { defineItemKind, type ItemContext, type ItemKind } from './kinds';

export const FIELD_TYPES = [
  'text',
  'long_text',
  'integer',
  'decimal',
  /** Paise, for display only: never summed into a document or a posting. */
  'money',
  'boolean',
  'date',
  'select',
  'multiselect',
  'email',
  'phone',
  'url',
  'pincode',
  /** A Media id. */
  'attachment',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const PERSONAL_DATA = CUSTOM_FIELD_PERSONAL_DATA;
export type PersonalData = (typeof PERSONAL_DATA)[number];

/** What a customer or a vendor may do with a field on their own record. */
export const AUDIENCE_ACCESS = ['none', 'read', 'write'] as const;
export type AudienceAccess = (typeof AUDIENCE_ACCESS)[number];
export type Audience = 'customer' | 'vendor';

/** §6.1's limits. */
export const MAX_FIELDS_PER_RECORD_TYPE = 50;
export const MAX_FILTERABLE_PER_RECORD_TYPE = 10;
export const MAX_VALUE_BYTES = 4 * 1024;
export const MAX_RECORD_BYTES = 64 * 1024;
/** A text field's length when its validation sets none. */
export const DEFAULT_TEXT_LENGTH = 200;
/** A filterable text field's longest `maxLength`: its index entries stay under btree's limit. */
export const MAX_FILTERABLE_TEXT_LENGTH = 1000;
/**
 * A value of a filterable field indexed as text is at most this many bytes (UTF-8): btree refuses
 * entries over 2704 bytes, and a refused entry would fail the record's write (a 1000-character
 * text in a three-byte script would be one).
 */
export const MAX_INDEXED_VALUE_BYTES = 2400;

/** TP-20 (G6): where a field sits among its record type's fields; ties go by key. */
export const MIN_POSITION = 0;
export const MAX_POSITION = 999;
export const DEFAULT_POSITION = 500;

/** A field's name within its record type; short enough for its index's name. */
export const FIELD_NAME = /^[a-z][a-z0-9_]{1,31}$/;
/** `<recordType>.<field>`. */
export const FIELD_KEY = /^[a-z][a-z0-9_]{1,39}\.[a-z][a-z0-9_]{1,31}$/;

/**
 * A core-api table that takes custom fields (§6.1). Column names are SQL names on that table; a
 * null column means the record has no such party or fact.
 */
export interface CustomRecordType {
  /** The table, which is also the record type in keys, routes and events. */
  name: string;
  label: string;
  idColumn: string;
  /** The record's state, for `requiredWhen`, and the states it may be in. */
  stateColumn: string;
  states: readonly string[];
  /** The service code, for a field's `serviceCodes` scope. */
  serviceColumn: string | null;
  /** The city and PIN code, for staff scoped to cities (cities.md C7). */
  placeColumns: { city: string; pincode: string } | null;
  /** The person whose record it is: their data export and erasure find their values by it. */
  subjectColumn: string | null;
  /** The customer audience: the user whose record it is. */
  customerColumn: string | null;
  /** The vendor audience: the organisation working on it. */
  vendorOrgColumn: string | null;
  /**
   * The vendor audience reads and writes the record's fields only with these organisation
   * permissions, the record's own module's (projects: read and quote; orders: read and manage);
   * null exactly when there is no vendor audience.
   */
  vendorRead: Permission | null;
  vendorWrite: Permission | null;
  /**
   * The states in which the vendor sees the record at all (an order once it is paid, C3); null:
   * every state.
   */
  vendorStates: readonly string[] | null;
  /**
   * TP-20 (G8): the states in which the customer still changes their own answers (a project
   * before its contract); null or absent: any state. Staff and the vendor are not bound by it.
   */
  customerEditStates?: readonly string[] | null;
  /** Staff read and write the record's fields only with these, and each field's own. */
  staffRead: Permission;
  staffWrite: Permission;
}

/**
 * A4 and D-ADAPT-9: money, tax and statutory records never take custom fields, whatever the
 * registry says (invoices, holds, breakdowns, milestones' money, the ledger, payouts, POS bills,
 * tax tables, toolkit invoices, checkouts and statements).
 */
const MONEY_OR_TAX =
  /(^|_)(invoices?|invoice_lines|holds?|breakdowns?|ledger|postings?|payouts?|refunds?|settlements?|statements?|receipts?|billing|tax|taxes|levy|levies|withholding|tds|tcs|gst|disbursals?|checkouts?|bills|returns|milestones|links|number_blocks|series)(_|$)/;
export const isMoneyOrTaxTable = (table: string): boolean =>
  MONEY_OR_TAX.test(table) || table.startsWith('pos_') || table.startsWith('ledger');

/** Why a registry cannot be used; the boot fails on any (a wiring mistake). */
export function recordTypeProblems(records: readonly CustomRecordType[]): string[] {
  const seen = new Set<string>();
  return records.flatMap((r) => {
    const problems: string[] = [];
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(r.name)) problems.push(`${r.name}: not a table name`);
    if (isMoneyOrTaxTable(r.name)) problems.push(`${r.name}: a money or tax table (A4)`);
    if (seen.has(r.name)) problems.push(`${r.name}: listed twice`);
    seen.add(r.name);
    const columns = [
      r.idColumn,
      r.stateColumn,
      r.serviceColumn,
      r.subjectColumn,
      r.customerColumn,
      r.vendorOrgColumn,
      r.placeColumns?.city,
      r.placeColumns?.pincode,
    ];
    for (const c of columns) {
      if (c !== null && c !== undefined && !/^[a-z][a-z0-9_]{0,62}$/.test(c)) {
        problems.push(`${r.name}: ${c} is not a column name`);
      }
    }
    const vendor = r.vendorOrgColumn !== null;
    if (vendor !== (r.vendorRead !== null) || vendor !== (r.vendorWrite !== null)) {
      problems.push(`${r.name}: vendor permissions exactly when it has a vendor`);
    }
    if (r.vendorStates !== null && (!vendor || r.vendorStates.some((s) => !r.states.includes(s)))) {
      problems.push(`${r.name}: vendor states must be its own states, for its vendor`);
    }
    const edits = r.customerEditStates ?? null;
    if (edits !== null && (!r.customerColumn || edits.some((s) => !r.states.includes(s)))) {
      problems.push(`${r.name}: customer edit states must be its own states, for its customer`);
    }
    return problems;
  });
}

/** A key's record type and field name, or null when it is not `<recordType>.<field>`. */
export function keyParts(key: string): { recordType: string; field: string } | null {
  if (!FIELD_KEY.test(key)) return null;
  const [recordType, field] = key.split('.') as [string, string];
  return { recordType, field };
}

const Label = z.string().trim().min(1).max(80);
/** Labels in other languages, by language code (a runtime language too, §9). */
const Labels = z
  .record(z.string().regex(/^[a-z]{2}$/), Label)
  .refine((l) => Object.keys(l).length <= 10, 'at most 10 languages')
  .default({});
const PermissionName = z.string().refine(isPermission, 'not a permission');
const OptionValue = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/);

const Validation = z
  .object({
    /** Required in every state, for whoever may write it. */
    required: z.boolean().default(false),
    /** Numbers: integer, decimal, money (paise). */
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    /** Text: its length in characters. */
    minLength: z.number().int().min(0).max(MAX_VALUE_BYTES).optional(),
    maxLength: z.number().int().min(1).max(MAX_VALUE_BYTES).optional(),
    /** Select and multiselect. */
    options: z
      .array(z.object({ value: OptionValue, label: Label, labels: Labels }))
      .min(1)
      .max(100)
      .optional(),
    /** Multiselect: how many may be chosen. */
    maxItems: z.number().int().min(1).max(100).optional(),
    /** Text: a vetted pattern only (templates.md T7). */
    pattern: z
      .string()
      .refine((p) => VETTED_PATTERNS.includes(p), `one of ${VETTED_PATTERNS.join(', ')}`)
      .optional(),
  })
  .default({ required: false });

const NUMERIC: readonly FieldType[] = ['integer', 'decimal', 'money'];
const TEXTUAL: readonly FieldType[] = ['text', 'long_text'];
const CHOICE: readonly FieldType[] = ['select', 'multiselect'];
/** Types an index cannot usefully serve. */
const NOT_FILTERABLE: readonly FieldType[] = ['long_text', 'attachment'];

export const CustomFieldBody = z
  .object({
    label: Label,
    labels: Labels,
    help: z.string().trim().max(300).optional(),
    /** TP-20 (G6): the order fields are asked and shown in, lowest first; ties by key. */
    position: z.number().int().min(MIN_POSITION).max(MAX_POSITION).default(DEFAULT_POSITION),
    type: z.enum(FIELD_TYPES),
    validation: Validation,
    /** DPDP: mandatory, never defaulted (D-ADAPT-9). */
    personalData: z.enum(PERSONAL_DATA),
    /** Staff holding any of these read it (and the record type's own read permission). */
    staffRead: z.array(PermissionName).min(1).max(10),
    /** Staff holding any of these write it; empty: staff never write it. */
    staffWrite: z.array(PermissionName).max(10).default([]),
    audiences: z
      .object({
        customer: z.enum(AUDIENCE_ACCESS).default('none'),
        vendor: z.enum(AUDIENCE_ACCESS).default('none'),
      })
      .default({ customer: 'none', vendor: 'none' }),
    /** Only records of these services have it; empty: every record of the type. */
    serviceCodes: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/))
      .max(50)
      .default([]),
    /** Required while the record is in one of these states. */
    requiredWhen: z
      .array(z.string().regex(/^[a-z][a-z_]{1,39}$/))
      .max(20)
      .default([]),
    filterable: z.boolean().default(false),
    /** In Ops' CSV export (R3-25). */
    exportable: z.boolean().default(false),
    /** Its values leave core-api in `customise.field_value.set.v1` (CD-2; two people). */
    exposeInEvents: z.boolean().default(false),
    /** A revision that deletes the field: its values are purged (two people, §6.1). */
    deleted: z.boolean().default(false),
  })
  .superRefine((body, ctx) => {
    const v = body.validation;
    const wrong = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: ['validation', path], message });
    if (!CHOICE.includes(body.type) && v.options) wrong('options', 'only for select fields');
    if (CHOICE.includes(body.type) && !v.options) wrong('options', 'a select field needs options');
    if (v.options && new Set(v.options.map((o) => o.value)).size !== v.options.length) {
      wrong('options', 'option values repeat');
    }
    if (body.type !== 'multiselect' && v.maxItems !== undefined) wrong('maxItems', 'multiselect');
    if (!NUMERIC.includes(body.type) && (v.min !== undefined || v.max !== undefined)) {
      wrong('min', 'only for number fields');
    }
    if (v.min !== undefined && v.max !== undefined && v.min > v.max) wrong('min', 'above max');
    if (
      !TEXTUAL.includes(body.type) &&
      (v.minLength !== undefined || v.maxLength !== undefined || v.pattern !== undefined)
    ) {
      wrong('maxLength', 'only for text fields');
    }
    if (v.minLength !== undefined && v.maxLength !== undefined && v.minLength > v.maxLength) {
      wrong('minLength', 'above maxLength');
    }
    if (body.filterable && NOT_FILTERABLE.includes(body.type)) {
      ctx.addIssue({ code: 'custom', path: ['filterable'], message: `not for ${body.type}` });
    }
    // A btree entry holds about 2.7 kB: a long text is no index key.
    if (
      body.filterable &&
      body.type === 'text' &&
      (v.maxLength ?? DEFAULT_TEXT_LENGTH) > MAX_FILTERABLE_TEXT_LENGTH
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['filterable'],
        message: `a filterable text field is at most ${MAX_FILTERABLE_TEXT_LENGTH} characters`,
      });
    }
  });
export type CustomFieldBody = z.output<typeof CustomFieldBody>;

const RANK: Record<PersonalData, number> = { none: 0, direct: 1, sensitive: 2 };

/**
 * D-ADAPT-3: two people for a sensitive field, a field exposed in events, a direct field shown to
 * customers or vendors, a deletion, and a lowered personal-data tag (its values would leave the
 * person's export and erasure).
 */
export function fieldNeedsTwo(body: CustomFieldBody, previous: CustomFieldBody | null): boolean {
  const shown = body.audiences.customer !== 'none' || body.audiences.vendor !== 'none';
  return (
    body.deleted ||
    body.personalData === 'sensitive' ||
    body.exposeInEvents ||
    (body.personalData === 'direct' && shown) ||
    (previous !== null && RANK[previous.personalData] > RANK[body.personalData])
  );
}

/** A body in force, or null; `inForce` answers what the register holds. */
const bodyIn = (ctx: ItemContext, kind: string, key: string): CustomFieldBody | null =>
  (ctx.inForce(kind, key) as CustomFieldBody | null) ?? null;

/** What the record type allows of a body (A5: states and parties are code). */
function recordProblems(body: CustomFieldBody, record: CustomRecordType): string[] {
  const problems: string[] = [];
  if (body.audiences.customer !== 'none' && !record.customerColumn) {
    problems.push(`${record.name} has no customer to show a field to`);
  }
  if (body.audiences.vendor !== 'none' && !record.vendorOrgColumn) {
    problems.push(`${record.name} has no vendor to show a field to`);
  }
  if (body.serviceCodes.length > 0 && !record.serviceColumn) {
    problems.push(`${record.name} has no service to scope a field to`);
  }
  const unknown = body.requiredWhen.filter((s) => !record.states.includes(s));
  if (unknown.length > 0) {
    problems.push(`${record.name} has no state ${unknown.join(', ')}`);
  }
  return problems;
}

/** §6.1's limits across a record type's fields, counted only for a field new to them. */
function limitProblems(
  kind: string,
  body: CustomFieldBody,
  recordType: string,
  ctx: ItemContext,
): string[] {
  const own = bodyIn(ctx, kind, ctx.key);
  const others = ctx
    .keysInForce(kind)
    .filter((k) => k !== ctx.key && k.startsWith(`${recordType}.`))
    .map((k) => bodyIn(ctx, kind, k))
    .filter((b): b is CustomFieldBody => b !== null && !b.deleted);
  const problems: string[] = [];
  if (!own && others.length >= MAX_FIELDS_PER_RECORD_TYPE) {
    problems.push(`${recordType} has ${MAX_FIELDS_PER_RECORD_TYPE} fields already`);
  }
  const filterable = others.filter((b) => b.filterable).length;
  if (body.filterable && !own?.filterable && filterable >= MAX_FILTERABLE_PER_RECORD_TYPE) {
    problems.push(`${recordType} has ${MAX_FILTERABLE_PER_RECORD_TYPE} filterable fields already`);
  }
  if (typeChanges(body, ctx.previous)) {
    problems.push(
      'a field’s type does not change, even after it is retired: delete it (its values are purged) or add a field under a new name',
    );
  }
  return problems;
}

/**
 * Whether a body changes its key's type from the newest revision ever activated (in force or
 * retired since): values of the old type would be read as the new one. Allowed only after a
 * revision that deleted the field, whose values the activation job purges.
 */
function typeChanges(body: CustomFieldBody, previous: unknown): boolean {
  if (previous === null || typeof previous !== 'object') return false;
  const last = previous as { type?: unknown; deleted?: unknown };
  return last.deleted !== true && last.type !== undefined && last.type !== body.type;
}

/** The `custom_field` kind over the record types this release has (src/custom-records.ts). */
export function customFieldKind(records: readonly CustomRecordType[]) {
  const problems = recordTypeProblems(records);
  if (problems.length > 0) throw new Error(`Custom record types: ${problems.join('; ')}`);
  const byName = new Map(records.map((r) => [r.name, r]));
  const kind = 'custom_field';
  return defineItemKind({
    kind,
    label: 'Custom field',
    help: 'An extra fact on a project, job, lead, ticket, business or order.',
    schema: CustomFieldBody,
    permission: 'customise:manage',
    keyPattern: FIELD_KEY,
    twoPerson: fieldNeedsTwo,
    // A field a policy, an automation or an enquiry line reads is changed there first (ADAPT-1).
    keptWhileNamed: true,
    validate(body, ctx) {
      const parts = keyParts(ctx.key);
      if (!parts) return ['the key is <recordType>.<field>'];
      if (isMoneyOrTaxTable(parts.recordType)) {
        return [`custom fields are never on money or tax records (${parts.recordType})`];
      }
      const record = byName.get(parts.recordType);
      if (!record) return [`${parts.recordType} does not take custom fields`];
      return [
        ...recordProblems(body, record),
        ...limitProblems(kind, body, record.name, ctx),
        ...policyReadProblems(body, ctx),
      ];
    },
  });
}

/**
 * R3-11 ADAPT-2: a field an approval policy in force reads is never one its customer or vendor
 * writes, or they would choose who approves their own request. Checked as a revision is drafted
 * and activated; at boot it is the policy that no longer fits (A5).
 */
function policyReadProblems(body: CustomFieldBody, ctx: ItemContext): string[] {
  if (ctx.standing || (body.audiences.customer !== 'write' && body.audiences.vendor !== 'write')) {
    return [];
  }
  const policies = (ctx.namedBy?.('custom_field', ctx.key) ?? []).filter(
    (d) => d.kind === APPROVAL_POLICY_KIND,
  );
  return policies.length === 0
    ? []
    : [
        `audiences: the approval policy for ${policies.map((p) => p.key).join(', ')} reads this field, so the customer and vendor do not write it`,
      ];
}

export type CustomFieldKind = ItemKind<typeof CustomFieldBody>;
