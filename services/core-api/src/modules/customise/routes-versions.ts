// Versions' routes (docs/design/adaptability.md §10.3; R3-38): the configuration versions, newest
// first; one read whole; and a rollback to one, as drafts. `customise:read` opens them (Ops,
// Finance, admins); setting values are shown only to a holder of `config:read`, as settings' own
// routes and packages show them. A rollback needs `customise:manage` (admins, as an import does)
// and is made by staff who work in every city (the registers apply everywhere, ADAPT-3), each
// draft under its own register's permission too (the service).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { settingsActorOf, type VersionedValue } from '../settings';
import { ROLLBACK_SKIPS, VERSION_SOURCES } from './version-rules';
import type { ConfigVersions, VersionSummaryRow } from './versions';

const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'customise:manage', kinds: ['staff'] } } as const;
const tags = ['customise'];

const IdParams = z.object({ id: z.string().regex(/^cvr_[0-9A-HJKMNP-TV-Z]{26}$/) });

const ValueDto = z.object({
  rowId: z.string(),
  key: z.string(),
  scope: z.string(),
  /** Null to a reader without `config:read`. */
  value: z.unknown(),
  validFrom: z.iso.datetime(),
  /** What its scope read before it: what a rollback past it restores. */
  before: z.object({ rowId: z.string().nullable(), value: z.unknown() }).nullable(),
});

const ItemDto = z.object({
  itemId: z.string(),
  kind: z.string(),
  key: z.string(),
  revision: z.number().int(),
  action: z.enum(['activated', 'retired']),
  /** The revision in force before it; null when none was. */
  before: z.object({ itemId: z.string(), revision: z.number().int() }).nullable(),
});

const SummaryDto = z.object({
  id: z.string(),
  number: z.number().int(),
  label: z.string(),
  source: z.enum(VERSION_SOURCES),
  /** The configuration import a package version activated. */
  packageId: z.string().nullable(),
  settingCount: z.number().int(),
  itemCount: z.number().int(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  /** The newest version: what is in force. */
  current: z.boolean(),
});

const VersionDto = SummaryDto.extend({
  settings: z.array(ValueDto),
  items: z.array(ItemDto),
  /** Whether setting values are shown (`config:read`). */
  valuesShown: z.boolean(),
});

const RollbackDto = z.object({
  version: z.object({ id: z.string(), number: z.number().int() }),
  drafts: z.array(
    z.discriminatedUnion('type', [
      z.object({
        type: z.literal('setting'),
        id: z.string(),
        key: z.string(),
        scope: z.string(),
        validFrom: z.iso.datetime().nullable(),
        twoPerson: z.boolean(),
      }),
      z.object({
        type: z.literal('item'),
        id: z.string(),
        kind: z.string(),
        key: z.string(),
        revision: z.number().int(),
        twoPerson: z.boolean(),
      }),
    ]),
  ),
  /** What it did not draft, and why. */
  left: z.array(
    z.object({
      type: z.enum(['setting', 'item']),
      kind: z.string().nullable(),
      key: z.string(),
      scope: z.string().nullable(),
      reason: z.enum(ROLLBACK_SKIPS),
      note: z.string(),
    }),
  ),
});

const summaryOut = (
  row: VersionSummaryRow,
  current: number | null,
): z.infer<typeof SummaryDto> => ({
  id: row.id,
  number: row.number,
  label: row.label,
  source: row.source,
  packageId: row.packageId,
  settingCount: row.settingCount,
  itemCount: row.itemCount,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
  current: row.number === current,
});

/** A setting's entry without its values, for a reader who may not read settings. */
const hidden = (v: VersionedValue): VersionedValue => ({
  ...v,
  value: null,
  before: v.before && { rowId: v.before.rowId, value: null },
});

const mayReadValues = (request: FastifyRequest): boolean => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  return principal.permissions.includes('config:read');
};

export function registerVersionRoutes(app: ZodApp, versions: ConfigVersions): void {
  app.get(
    '/admin/customise/versions',
    {
      config: READ,
      schema: {
        operationId: 'listConfigVersions',
        tags,
        querystring: z.object({
          /** The next page: the `nextCursor` of the page before. */
          cursor: z
            .string()
            .regex(/^[1-9]\d{0,5}$/)
            .optional(),
        }),
        response: {
          200: z.object({
            versions: z.array(SummaryDto),
            /** The newest version's number; null before any. */
            current: z.number().int().nullable(),
            nextCursor: z.string().nullable(),
          }),
        },
      },
    },
    async (request) => {
      const offset = request.query.cursor ? Number(request.query.cursor) : 0;
      const page = await versions.list(offset);
      return {
        versions: page.versions.map((v) => summaryOut(v, page.current)),
        current: page.current,
        nextCursor: page.more ? String(offset + page.versions.length) : null,
      };
    },
  );

  app.get(
    '/admin/customise/versions/:id',
    {
      config: READ,
      schema: {
        operationId: 'getConfigVersion',
        tags,
        params: IdParams,
        response: { 200: VersionDto },
      },
    },
    async (request) => {
      const shown = mayReadValues(request);
      const { version, current } = await versions.get(request.params.id);
      const { settings, items, ...rest } = version;
      const counts = { settingCount: settings.length, itemCount: items.length };
      return {
        ...summaryOut({ ...rest, ...counts }, current),
        settings: shown ? settings : settings.map(hidden),
        items,
        valuesShown: shown,
      };
    },
  );

  app.post(
    '/admin/customise/versions/:id/rollback',
    {
      config: MANAGE,
      schema: {
        operationId: 'rollBackConfigVersion',
        tags,
        params: IdParams,
        body: z.object({
          /** When dated drafts start (at least five minutes on, C4); default an hour on. */
          validFrom: z.iso.datetime({ offset: true }).optional(),
        }),
        response: { 201: RollbackDto },
      },
    },
    async (request, reply) => {
      const { validFrom } = request.body;
      const result = await versions.rollback(request.params.id, settingsActorOf(request), {
        validFrom: validFrom ? new Date(validFrom) : undefined,
      });
      return reply.code(201).send(result);
    },
  );
}
