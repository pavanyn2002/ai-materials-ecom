// Configuration packages' routes (docs/design/adaptability.md §10.1, R3-36): export the
// definitions and settings in force as a file; import one; read an import against what is here;
// accept or exclude each item; activate the accepted items in one transaction; or discard the
// import. Reading and exporting need `customise:read` (settings also `config:read`, the service's
// check: an import's settings' differences are shown only to its holders); changing needs `customise:manage`, and each item's own permission and two-person rule
// are the service's (A2). Ops' screens: /settings/packages (FG-11).
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { settingsActorOf } from '../settings';
import {
  ENTRY_CHANGES,
  ENTRY_DECISIONS,
  IMPORT_STATUSES,
  MAX_PACKAGE_BYTES,
} from './package-rules';
import type { ConfigPackages, ImportView } from './packages';

const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'customise:manage', kinds: ['staff'] } } as const;
/** Exports and imports read or write every definition at once: a person's pace. */
const HEAVY = { rateLimit: { max: 30, timeWindow: '1 minute' } } as const;
const tags = ['customise'];

const KIND = '[a-z][a-z0-9_]{1,39}';
const ImportParams = z.object({ id: z.string().regex(/^cpi_[0-9A-HJKMNP-TV-Z]{26}$/) });
const EntryParams = ImportParams.extend({ entryId: z.string().regex(/^[1-9]\d{0,3}$/) });

const DependencyDto = z.object({ kind: z.string(), key: z.string() });
const FieldChangeDto = z.object({
  path: z.string(),
  /** Absent: the field is added. */
  before: z.unknown().optional(),
  /** Absent: the field is removed. */
  after: z.unknown().optional(),
});

const EntryDto = z.object({
  id: z.string(),
  kind: z.string(),
  key: z.string(),
  revision: z.number().int(),
  checksum: z.string(),
  environmentSpecific: z.boolean(),
  requires: z.array(DependencyDto),
  /** Why it cannot be accepted here. */
  problems: z.array(z.string()),
  change: z.enum(ENTRY_CHANGES),
  /** Why it is a conflict. */
  reason: z.string().nullable(),
  local: z
    .object({ id: z.string(), revision: z.number().int().nullable(), checksum: z.string() })
    .nullable(),
  localDrafts: z.array(z.object({ id: z.string(), createdBy: z.string() })),
  diff: z.object({ changes: z.array(FieldChangeDto), truncated: z.boolean() }),
  twoPerson: z.boolean().nullable(),
  unmet: z.array(DependencyDto),
  decision: z.enum(ENTRY_DECISIONS).nullable(),
  draft: z
    .object({
      id: z.string(),
      /** A definition item's or a setting value's state, or `unknown` once the draft is gone. */
      status: z
        .string()
        .describe(
          'The draft’s state: a definition item’s or a setting value’s (two machines), or unknown',
        ),
    })
    .nullable(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
});

const ImportSummaryDto = z.object({
  id: z.string(),
  packageId: z.string(),
  packageVersion: z.number().int(),
  producedAt: z.iso.datetime(),
  producedBy: z.string(),
  release: z.string(),
  environment: z.string(),
  kinds: z.array(z.string()),
  sha256: z.string(),
  status: z.enum(IMPORT_STATUSES),
  importedBy: z.string(),
  importedAt: z.iso.datetime(),
  activatedBy: z.string().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  closedBy: z.string().nullable(),
  closedAt: z.iso.datetime().nullable(),
});
const ImportDto = ImportSummaryDto.extend({ entries: z.array(EntryDto) });

const iso = (d: Date | null) => d?.toISOString() ?? null;

type Summary = Omit<ImportView, 'entries'>;
const summaryOut = (r: Summary): z.infer<typeof ImportSummaryDto> => ({
  id: r.id,
  packageId: r.packageId,
  packageVersion: r.packageVersion,
  producedAt: r.producedAt.toISOString(),
  producedBy: r.producedBy,
  release: r.release,
  environment: r.environment,
  kinds: r.kinds,
  sha256: r.sha256,
  status: r.status,
  importedBy: r.importedBy,
  importedAt: r.importedAt.toISOString(),
  activatedBy: r.activatedBy,
  activatedAt: iso(r.activatedAt),
  closedBy: r.closedBy,
  closedAt: iso(r.closedAt),
});
const importOut = (r: ImportView): z.infer<typeof ImportDto> => ({
  ...summaryOut(r),
  entries: r.entries,
});

const list = (text: string | undefined) =>
  text
    ? text
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    : [];

export function registerConfigPackageRoutes(app: ZodApp, packages: ConfigPackages): void {
  app.get(
    '/admin/customise/packages/export',
    {
      config: { ...READ, ...HEAVY },
      schema: {
        operationId: 'exportConfigPackage',
        tags,
        querystring: z.object({
          /** Comma-separated kinds; `setting` for commercial and brand settings. */
          kinds: z.string().regex(new RegExp(`^${KIND}(,${KIND}){0,49}$`)),
          /** Comma-separated keys within those kinds; every key when absent. */
          keys: z.string().max(8000).optional(),
          /** Also this deployment's own items (endpoints, staff named by id). */
          includeEnvironment: z.enum(['true', 'false']).optional(),
        }),
        response: {
          200: z.object({
            fileName: z.string(),
            /** SHA-256 of `content`, the file's text. */
            sha256: z.string(),
            content: z.string(),
            left: z.array(z.object({ kind: z.string(), key: z.string(), reason: z.string() })),
          }),
        },
      },
    },
    async (request) =>
      packages.export(
        {
          kinds: list(request.query.kinds),
          keys: list(request.query.keys),
          includeEnvironment: request.query.includeEnvironment === 'true',
        },
        settingsActorOf(request),
      ),
  );

  app.get(
    '/admin/customise/packages',
    {
      config: READ,
      schema: {
        operationId: 'listConfigImports',
        tags,
        response: { 200: z.object({ imports: z.array(ImportSummaryDto) }) },
      },
    },
    async () => ({ imports: (await packages.list()).map(summaryOut) }),
  );

  app.post(
    '/admin/customise/packages',
    {
      config: { ...MANAGE, ...HEAVY },
      bodyLimit: MAX_PACKAGE_BYTES * 2,
      schema: {
        operationId: 'importConfigPackage',
        tags,
        /** The package file's text, as exported: its SHA-256 is recorded. */
        body: z.object({ content: z.string().min(2).max(MAX_PACKAGE_BYTES) }),
        response: { 201: ImportDto },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(importOut(await packages.import(request.body.content, settingsActorOf(request)))),
  );

  app.get(
    '/admin/customise/packages/:id',
    {
      config: READ,
      schema: {
        operationId: 'getConfigImport',
        tags,
        params: ImportParams,
        response: { 200: ImportDto },
      },
    },
    async (request) => importOut(await packages.get(request.params.id, settingsActorOf(request))),
  );

  app.post(
    '/admin/customise/packages/:id/entries/:entryId/accept',
    {
      config: MANAGE,
      schema: {
        operationId: 'acceptConfigImportEntry',
        tags,
        params: EntryParams,
        body: z.object({
          /** A conflict (a change made here) is replaced only when this is true. */
          confirmConflict: z.boolean().optional(),
        }),
        response: { 200: ImportDto },
      },
    },
    async (request) =>
      importOut(
        await packages.accept(request.params.id, request.params.entryId, settingsActorOf(request), {
          confirmConflict: request.body.confirmConflict,
        }),
      ),
  );

  app.post(
    '/admin/customise/packages/:id/entries/:entryId/exclude',
    {
      config: MANAGE,
      schema: {
        operationId: 'excludeConfigImportEntry',
        tags,
        params: EntryParams,
        response: { 200: ImportDto },
      },
    },
    async (request) =>
      importOut(
        await packages.exclude(request.params.id, request.params.entryId, settingsActorOf(request)),
      ),
  );

  const step = (action: 'activate' | 'discard', operationId: string) =>
    app.post(
      `/admin/customise/packages/:id/${action}`,
      {
        config: MANAGE,
        schema: { operationId, tags, params: ImportParams, response: { 200: ImportDto } },
      },
      async (request) =>
        importOut(await packages[action](request.params.id, settingsActorOf(request))),
    );
  // Each item's own permission and second person are the service's checks (A2, D-ADAPT-3).
  step('activate', 'activateConfigImport');
  step('discard', 'discardConfigImport');
}
