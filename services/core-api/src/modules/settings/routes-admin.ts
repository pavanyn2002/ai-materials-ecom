// The Settings console's routes (docs/design/configuration.md §4): the registry it is generated
// from, each key's value in force, history, approvals, and the lifecycle steps. Drafting checks the
// key's own edit permission in the service (C5); every route here also names one for Ops (O1).
import { cityScopeOf, requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { VALUE_STATUSES, type SettingsActor } from './activation-rules';
import type { CachedRow } from './cache';
import {
  editPermission,
  needsTwo,
  SCOPE_DIMENSIONS,
  SETTING_KINDS,
  SETTING_TIMINGS,
  SETTING_UNITS,
  type SettingDefinition,
} from './registry';
import type { ConfigValue } from './schema';
import type { Settings } from './service';

const READ = { auth: { permission: 'config:read', kinds: ['staff'] } } as const;
const tags = ['settings'];

const Bounds = { min: z.number().int(), max: z.number().int() };
const ScalarType = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('int'), ...Bounds }),
  z.object({ kind: z.literal('bps'), ...Bounds }),
  /** Whole paise (₹1 = 100). */
  z.object({ kind: z.literal('paise'), ...Bounds }),
  z.object({
    kind: z.literal('duration'),
    unit: z.enum(['minutes', 'hours', 'days']),
    ...Bounds,
  }),
  z.object({ kind: z.literal('hourOfDay') }),
  z.object({ kind: z.literal('boolean') }),
  z.object({
    kind: z.literal('text'),
    maxLength: z.number().int(),
    pattern: z.string().optional(),
  }),
  z.object({ kind: z.literal('enum'), values: z.array(z.string()) }),
  /** A `#rrggbb` colour. */
  z.object({ kind: z.literal('colour') }),
]);
const SettingTypeDto = z.union([
  ScalarType,
  z.object({ kind: z.literal('list'), of: ScalarType, maxItems: z.number().int() }),
  /** A list of flat records (adaptability.md §4.1); `unique` fields hold no value twice. */
  z.object({
    kind: z.literal('records'),
    fields: z.array(
      z.object({ name: z.string(), type: ScalarType, optional: z.boolean().optional() }),
    ),
    unique: z.array(z.string()),
    maxItems: z.number().int(),
  }),
]);

export const DefinitionDto = z.object({
  key: z.string(),
  type: SettingTypeDto,
  unit: z.enum(SETTING_UNITS),
  default: z.unknown(),
  kind: z.enum(SETTING_KINDS),
  timing: z.enum(SETTING_TIMINGS),
  /** As enforced: two whenever the registry or C5 says so. */
  approval: z.enum(['one', 'two']),
  edit: z.string(),
  scopes: z.array(z.enum(SCOPE_DIMENSIONS)),
  public: z.boolean(),
  policy: z.string().nullable(),
  tags: z.array(z.string()),
  group: z.string(),
  label: z.string(),
  help: z.string(),
});

export const ValueDto = z.object({
  id: z.string(),
  key: z.string(),
  scope: z.string(),
  value: z.unknown(),
  validFrom: z.iso.datetime().nullable(),
  status: z.enum(VALUE_STATUSES),
  approval: z.enum(['one', 'two']),
  citation: z.string().nullable(),
  note: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  activatedBy: z.string().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  closedBy: z.string().nullable(),
  closedAt: z.iso.datetime().nullable(),
});

const ActiveDto = z.object({
  id: z.string(),
  value: z.unknown(),
  validFrom: z.iso.datetime(),
  activatedBy: z.string(),
  activatedAt: z.iso.datetime(),
});

const KeyParams = z.object({ key: z.string().regex(/^[a-z][a-z0-9_.]{2,99}$/) });
const IdParams = z.object({ id: z.string().regex(/^cfv_[0-9A-HJKMNP-TV-Z]{26}$/) });
const At = z.iso.datetime({ offset: true }).optional();

const iso = (d: Date | null) => d?.toISOString() ?? null;

export const definitionOut = (d: SettingDefinition): z.infer<typeof DefinitionDto> => ({
  key: d.key,
  type: d.type as z.infer<typeof SettingTypeDto>,
  unit: d.unit,
  default: d.default,
  kind: d.kind,
  timing: d.timing,
  approval: needsTwo(d) ? 'two' : 'one',
  edit: editPermission(d),
  scopes: [...d.scopes],
  public: d.public,
  policy: d.policy ?? null,
  tags: [...(d.tags ?? [])],
  group: d.group,
  label: d.label,
  help: d.help,
});

export const valueOut = (r: ConfigValue): z.infer<typeof ValueDto> => ({
  id: r.id,
  key: r.key,
  scope: r.scope,
  value: r.value,
  validFrom: iso(r.validFrom),
  status: r.status,
  approval: r.approval,
  citation: r.citation,
  note: r.note,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
  activatedBy: r.activatedBy,
  activatedAt: iso(r.activatedAt),
  closedBy: r.closedBy,
  closedAt: iso(r.closedAt),
});

const activeOut = (r: CachedRow | null) =>
  r && {
    id: r.id,
    value: r.value,
    validFrom: r.validFrom.toISOString(),
    activatedBy: r.activatedBy,
    activatedAt: r.activatedAt.toISOString(),
  };

/**
 * Staff acting on the register; also the S3 wrappers' and the definition register's actor. What
 * they change applies to every city, so staff scoped to cities are refused as the city registry
 * refuses them (cities.md I9; R3-11 ADAPT-3).
 */
export const settingsActorOf = (request: FastifyRequest): SettingsActor => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  if (cityScopeOf(principal) !== null) {
    throw new AppError(
      'SCOPE_WIDER',
      403,
      'This applies to every city: staff who work in every city change it.',
    );
  }
  return { id: principal.userId, permissions: principal.permissions, requestId: request.id };
};

export function registerSettingsAdminRoutes(app: ZodApp, settings: Settings): void {
  app.get(
    '/admin/settings/registry',
    {
      config: READ,
      schema: {
        operationId: 'getSettingsRegistry',
        tags,
        response: { 200: z.object({ settings: z.array(DefinitionDto) }) },
      },
    },
    async () => ({ settings: settings.definitions().map(definitionOut) }),
  );

  // Ops' SLA page (ops-operations.md §5): the keys tagged `sla` and their values in force, for the
  // staff who work to them (support and Ops hold projects:read) without the whole register.
  app.get(
    '/admin/settings/slas',
    {
      config: { auth: { permission: 'projects:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listSlaSettings',
        tags,
        response: {
          200: z.object({
            definitions: z.array(DefinitionDto),
            settings: z.array(
              z.object({
                key: z.string(),
                scopes: z.array(z.object({ scope: z.string(), value: z.unknown() })),
              }),
            ),
          }),
        },
      },
    },
    async () => {
      const slas = settings.definitions().filter((d) => d.tags?.includes('sla'));
      const keys = new Set(slas.map((d) => d.key));
      const listed = await settings.list({});
      return {
        definitions: slas.map(definitionOut),
        settings: listed.settings
          .filter((s) => keys.has(s.definition.key))
          .map((s) => ({
            key: s.definition.key,
            scopes: s.scopes.map((v) => ({ scope: v.scope, value: v.value })),
          })),
      };
    },
  );

  app.get(
    '/admin/settings',
    {
      config: READ,
      schema: {
        operationId: 'listSettings',
        tags,
        querystring: z.object({
          group: z.string().max(200).optional(),
          q: z.string().max(100).optional(),
          at: At,
        }),
        response: {
          200: z.object({
            at: z.iso.datetime(),
            settings: z.array(
              z.object({
                key: z.string(),
                scopes: z.array(
                  z.object({
                    scope: z.string(),
                    value: z.unknown(),
                    /** `default`: no active row, the shipped default applies (C6). */
                    source: z.enum(['default', 'row']),
                    row: ActiveDto.nullable(),
                    next: ActiveDto.nullable(),
                  }),
                ),
                drafts: z.array(ValueDto),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const { group, q, at } = request.query;
      const listed = await settings.list({ group, q, at: at ? new Date(at) : undefined });
      return {
        at: listed.at.toISOString(),
        settings: listed.settings.map((s) => ({
          key: s.definition.key,
          scopes: s.scopes.map((v) => ({
            scope: v.scope,
            value: v.value,
            source: v.row ? ('row' as const) : ('default' as const),
            row: activeOut(v.row),
            next: activeOut(v.next),
          })),
          drafts: s.drafts.map(valueOut),
        })),
      };
    },
  );

  app.get(
    '/admin/settings/approvals',
    {
      config: READ,
      schema: {
        operationId: 'listSettingApprovals',
        tags,
        querystring: z.object({
          /** The next page: the `nextCursor` of the page before. */
          cursor: z
            .string()
            .regex(/^[1-9]\d{0,5}$/)
            .optional(),
        }),
        response: {
          200: z.object({ drafts: z.array(ValueDto), nextCursor: z.string().nullable() }),
        },
      },
    },
    async (request) => {
      const offset = request.query.cursor ? Number(request.query.cursor) : 0;
      const page = await settings.approvals(offset);
      return {
        drafts: page.drafts.map(valueOut),
        nextCursor: page.more ? String(offset + page.drafts.length) : null,
      };
    },
  );

  app.get(
    '/admin/settings/status',
    {
      config: READ,
      schema: {
        operationId: 'getSettingsStatus',
        tags,
        response: {
          200: z.object({
            /** When this instance last knew its copy was current (C9); null before the first load. */
            checkedAt: z.iso.datetime().nullable(),
            ageMs: z.number().int().nullable(),
            /** Active rows whose value no longer fits the key's type: still in force, to correct. */
            invalid: z.array(
              z.object({
                id: z.string(),
                key: z.string(),
                scope: z.string(),
                problems: z.array(z.string()),
              }),
            ),
          }),
        },
      },
    },
    async () => {
      const health = settings.health();
      return { ...health, checkedAt: iso(health.checkedAt), invalid: [...health.invalid] };
    },
  );

  app.get(
    '/admin/settings/:key/history',
    {
      config: READ,
      schema: {
        operationId: 'getSettingHistory',
        tags,
        params: KeyParams,
        querystring: z.object({ scope: z.string().max(200).optional() }),
        response: { 200: z.object({ values: z.array(ValueDto) }) },
      },
    },
    async (request) => ({
      values: (await settings.history(request.params.key, request.query.scope)).map(valueOut),
    }),
  );

  app.post(
    '/admin/settings/:key/values',
    {
      config: READ,
      schema: {
        operationId: 'createSettingValue',
        tags,
        params: KeyParams,
        body: z.object({
          scope: z.string().max(200).optional(),
          value: z.unknown(),
          validFrom: z.iso.datetime({ offset: true }).optional(),
          citation: z.string().max(500).optional(),
          note: z.string().max(500).optional(),
        }),
        response: { 201: ValueDto },
      },
    },
    async (request, reply) => {
      const { validFrom, ...body } = request.body;
      const row = await settings.create(
        request.params.key,
        { ...body, validFrom: validFrom ? new Date(validFrom) : undefined },
        settingsActorOf(request),
      );
      return reply.code(201).send(valueOut(row));
    },
  );

  const step = (
    action: 'activate' | 'reject' | 'withdraw',
    operationId: string,
    permission: 'config:read' | 'config:activate',
  ) =>
    app.post(
      `/admin/settings/values/:id/${action}`,
      {
        config: { auth: { permission, kinds: ['staff'] } },
        schema: { operationId, tags, params: IdParams, response: { 200: ValueDto } },
      },
      async (request) =>
        valueOut(await settings[action](request.params.id, settingsActorOf(request))),
    );
  step('activate', 'activateSettingValue', 'config:activate');
  step('reject', 'rejectSettingValue', 'config:activate');
  // The author withdraws a draft; the service checks who may withdraw an active row (§3).
  step('withdraw', 'withdrawSettingValue', 'config:read');
}
