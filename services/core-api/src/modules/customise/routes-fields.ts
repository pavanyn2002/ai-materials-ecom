// Custom fields' values over HTTP (docs/design/adaptability.md §6.1; R3-24). Ops: per record type,
// under that record type's own read and write permissions (O1), each field's staff permissions
// checked in the service. Customers and vendors: their own records only, the fields their audience
// reads or writes. Every answer is stripped on the server; a write naming a field the caller may
// not write is refused whole (`CUSTOM_FIELD_FORBIDDEN`). The forms (R3-25) build on these. TP-20:
// fields come in their display order; Ops' read names the revision each answer was given under;
// each record's answers have a history (who, when, what: a personal field's value never shown); the
// customer's own changes stop at the record's cut-off (`CUSTOM_FIELD_LOCKED`).
import { requirePrincipal } from '@platform/authz';
import { CustomFieldValue } from '@platform/contracts';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { ANSWER_BY, ANSWER_CHANGE } from './answer-schema';
import { positionOf } from './field-answers';
import { FIELD_NAME, FIELD_TYPES, PERSONAL_DATA } from './field-kind';
import { FILTER_OPS } from './field-sql';
import { mayWrite, type FieldDef, type FieldViewer } from './field-values';
import type { CustomFields, FieldActor, PartyCaller, PlaceCondition } from './fields';

const tags = ['custom-fields'];

const RecordId = z.string().regex(/^[a-z]{3}_[0-9A-HJKMNP-TV-Z]{26}$/);
const FieldName = z.string().regex(FIELD_NAME);
const Labels = z.record(z.string(), z.string());

export const CustomFieldDto = z.object({
  /** `<recordType>.<field>`. */
  key: z.string(),
  /** The name values are keyed by. */
  field: z.string(),
  itemId: z.string(),
  revision: z.number().int(),
  label: z.string(),
  labels: Labels,
  help: z.string().nullable(),
  /** The display order, lowest first (TP-20); fields come sorted by it, then by key. */
  position: z.number().int(),
  type: z.enum(FIELD_TYPES),
  validation: z.object({
    required: z.boolean(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    minLength: z.number().int().nullable(),
    maxLength: z.number().int().nullable(),
    options: z.array(z.object({ value: z.string(), label: z.string(), labels: Labels })),
    maxItems: z.number().int().nullable(),
    pattern: z.string().nullable(),
  }),
  personalData: z.enum(PERSONAL_DATA),
  serviceCodes: z.array(z.string()),
  requiredWhen: z.array(z.string()),
  filterable: z.boolean(),
  exportable: z.boolean(),
  /** Whether this caller may write it. */
  writable: z.boolean(),
});

const Values = z.record(z.string(), CustomFieldValue);
const ValuesBody = z.object({
  /** Field name → value; null clears it. */
  values: z
    .record(FieldName, CustomFieldValue)
    .refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 50, '1 to 50 fields'),
});
const RecordFields = z.object({ values: Values, fields: z.array(CustomFieldDto) });

/** G6: the revision an answer was given under (Ops only). */
const AnsweredDto = z.object({
  itemId: z.string(),
  revision: z.number().int(),
  at: z.iso.datetime(),
  /** A newer revision of the field is in force than the one answered. */
  editedSince: z.boolean(),
  /** The label the question had when answered, when it differs from today's. */
  labelThen: z.string().nullable(),
});
const StaffRecordFields = RecordFields.extend({
  /** By field name, for answered fields given since TP-20. */
  answered: z.record(z.string(), AnsweredDto),
});

/** G8: one change to a record's answers. */
const HistoryEntryDto = z.object({
  field: z.string(),
  label: z.string(),
  itemId: z.string(),
  revision: z.number().int(),
  at: z.iso.datetime(),
  by: z.enum(ANSWER_BY),
  /** The person, for staff only; null for customers and vendors, and for the system. */
  byId: z.string().nullable(),
  change: z.enum(ANSWER_CHANGE),
  /** The value set, for a field holding no personal data; null otherwise. */
  value: CustomFieldValue,
  /** A value was set that is not shown (personal data: only "changed" is kept). */
  redacted: z.boolean(),
});
const History = z.object({ changes: z.array(HistoryEntryDto) });

const SearchBody = z.object({
  filters: z
    .array(
      z.object({
        field: FieldName,
        op: z.enum(FILTER_OPS),
        value: z.union([CustomFieldValue, z.array(CustomFieldValue).max(50)]),
      }),
    )
    .min(1)
    .max(10),
  /** The page after this record id (the `next` of the page before). */
  after: z.string().max(64).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
const SearchPageDto = z.object({
  records: z.array(z.object({ id: z.string(), values: Values })),
  next: z.string().nullable(),
});

export const fieldOut = (def: FieldDef, viewer: FieldViewer): z.infer<typeof CustomFieldDto> => {
  const v = def.body.validation;
  return {
    key: def.key,
    field: def.field,
    itemId: def.itemId,
    revision: def.revision,
    label: def.body.label,
    labels: def.body.labels,
    help: def.body.help ?? null,
    position: positionOf(def),
    type: def.body.type,
    validation: {
      required: v.required,
      min: v.min ?? null,
      max: v.max ?? null,
      minLength: v.minLength ?? null,
      maxLength: v.maxLength ?? null,
      options: v.options ?? [],
      maxItems: v.maxItems ?? null,
      pattern: v.pattern ?? null,
    },
    personalData: def.body.personalData,
    serviceCodes: def.body.serviceCodes,
    requiredWhen: def.body.requiredWhen,
    filterable: def.body.filterable,
    exportable: def.body.exportable,
    writable: mayWrite(def, viewer),
  };
};

const staffOf = (request: FastifyRequest): { viewer: FieldViewer; actor: FieldActor } => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  return {
    viewer: { kind: 'staff', permissions: principal.permissions },
    actor: { type: 'staff', id: principal.userId, requestId: request.id },
  };
};

const partyOf = (request: FastifyRequest): { caller: PartyCaller; actor: FieldActor } => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Customers and vendors.');
  return {
    caller: {
      userId: principal.userId,
      activeOrgId: principal.activeOrg?.id ?? null,
      permissions: principal.permissions,
    },
    actor: { type: 'user', id: principal.userId, requestId: request.id },
  };
};

/** `projects` → `Projects`, `quick_jobs` → `QuickJobs`: operation ids per record type. */
const pascal = (name: string) =>
  name
    .split('_')
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');

/** Ops' routes, one set per record type under its own permissions (O1). */
export function registerCustomFieldAdminRoutes(
  app: ZodApp,
  fields: CustomFields,
  /** The caller's city condition (cities.md C7), when scoped. */
  placeOf: (request: FastifyRequest) => PlaceCondition | undefined,
): void {
  for (const record of fields.recordTypes()) {
    const base = `/admin/custom-fields/${record.name}`;
    const name = pascal(record.name);
    const READ = { auth: { permission: record.staffRead, kinds: ['staff'] } } as const;
    const WRITE = { auth: { permission: record.staffWrite, kinds: ['staff'] } } as const;

    app.get(
      `${base}/definitions`,
      {
        config: READ,
        schema: {
          operationId: `list${name}CustomFields`,
          tags,
          querystring: z.object({ serviceCode: z.string().max(40).optional() }),
          response: { 200: z.object({ fields: z.array(CustomFieldDto) }) },
        },
      },
      async (request) => {
        const { viewer } = staffOf(request);
        const defs = fields.definitions(record.name, viewer, request.query.serviceCode);
        return { fields: defs.map((d) => fieldOut(d, viewer)) };
      },
    );

    app.get(
      `${base}/:id`,
      {
        config: READ,
        schema: {
          operationId: `get${name}CustomFieldValues`,
          tags,
          params: z.object({ id: RecordId }),
          response: { 200: StaffRecordFields },
        },
      },
      async (request) => {
        const { viewer } = staffOf(request);
        const read = await fields.read(record.name, request.params.id, viewer);
        return {
          values: read.values,
          fields: read.fields.map((d) => fieldOut(d, viewer)),
          answered: read.answered,
        };
      },
    );

    app.get(
      `${base}/:id/history`,
      {
        config: READ,
        schema: {
          operationId: `list${name}CustomFieldHistory`,
          tags,
          params: z.object({ id: RecordId }),
          response: { 200: History },
        },
      },
      async (request) => {
        const { viewer } = staffOf(request);
        return { changes: await fields.history(record.name, request.params.id, viewer) };
      },
    );

    app.patch(
      `${base}/:id`,
      {
        config: WRITE,
        schema: {
          operationId: `set${name}CustomFieldValues`,
          tags,
          params: z.object({ id: RecordId }),
          body: ValuesBody,
          response: { 200: z.object({ values: Values }) },
        },
      },
      async (request) => {
        const { viewer, actor } = staffOf(request);
        const values = await fields.write({
          recordType: record.name,
          recordId: request.params.id,
          caller: viewer,
          values: request.body.values,
          actor,
        });
        return { values };
      },
    );

    app.post(
      `${base}/search`,
      {
        config: READ,
        schema: {
          operationId: `search${name}ByCustomFields`,
          tags,
          body: SearchBody,
          response: { 200: SearchPageDto },
        },
      },
      async (request) => {
        const { viewer } = staffOf(request);
        return fields.search(record.name, viewer, request.body, placeOf(request));
      },
    );
  }
}

/** Customers' and vendors' routes: their own records' fields, by audience. */
export function registerCustomFieldRoutes(app: ZodApp, fields: CustomFields): void {
  const names = fields.recordTypes().map((r) => r.name);
  if (names.length === 0) return;
  const RecordType = z.enum(names as [string, ...string[]]);
  const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;

  app.get(
    '/v1/custom-fields/:recordType/definitions',
    {
      config: USER,
      schema: {
        operationId: 'listCustomFieldsForAudience',
        tags,
        params: z.object({ recordType: RecordType }),
        querystring: z.object({
          audience: z.enum(['customer', 'vendor']),
          /** A service's request questions (projects.md Q3): fields scoped to it, and general ones. */
          serviceCode: z.string().max(40).optional(),
        }),
        response: { 200: z.object({ fields: z.array(CustomFieldDto) }) },
      },
    },
    async (request) => {
      const principal = requirePrincipal(request);
      const record = fields.recordTypes().find((r) => r.name === request.params.recordType)!;
      // A vendor's fields are for members holding the record type's vendor read permission.
      if (
        request.query.audience === 'vendor' &&
        (record.vendorRead === null ||
          principal.kind !== 'user' ||
          !principal.activeOrg ||
          !principal.permissions.includes(record.vendorRead))
      ) {
        throw new AppError('FORBIDDEN', 403, 'Your role does not read these records.');
      }
      const viewer: FieldViewer = { kind: 'party', audiences: [request.query.audience] };
      const defs = fields.definitions(
        request.params.recordType,
        viewer,
        request.query.serviceCode ?? null,
      );
      return { fields: defs.map((d) => fieldOut(d, viewer)) };
    },
  );

  app.get(
    '/v1/custom-fields/:recordType/:id',
    {
      config: USER,
      schema: {
        operationId: 'getMyCustomFieldValues',
        tags,
        params: z.object({ recordType: RecordType, id: RecordId }),
        response: { 200: RecordFields },
      },
    },
    async (request) => {
      const { caller } = partyOf(request);
      const read = await fields.read(request.params.recordType, request.params.id, caller);
      return {
        values: read.values,
        fields: read.fields.map((d) => fieldOut(d, read.writer)),
      };
    },
  );

  app.get(
    '/v1/custom-fields/:recordType/:id/history',
    {
      config: USER,
      schema: {
        operationId: 'getMyCustomFieldHistory',
        tags,
        params: z.object({ recordType: RecordType, id: RecordId }),
        response: { 200: History },
      },
    },
    async (request) => {
      const { caller } = partyOf(request);
      return {
        changes: await fields.history(request.params.recordType, request.params.id, caller),
      };
    },
  );

  app.patch(
    '/v1/custom-fields/:recordType/:id',
    {
      config: USER,
      schema: {
        operationId: 'setMyCustomFieldValues',
        tags,
        params: z.object({ recordType: RecordType, id: RecordId }),
        body: ValuesBody,
        response: { 200: z.object({ values: Values }) },
      },
    },
    async (request) => {
      const { caller, actor } = partyOf(request);
      const values = await fields.write({
        recordType: request.params.recordType,
        recordId: request.params.id,
        caller,
        values: request.body.values,
        actor,
      });
      return { values };
    },
  );
}
