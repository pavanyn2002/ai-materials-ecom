// The Customise console's routes (docs/design/adaptability.md §3): the kinds this release declares
// with their body schemas, items and their revisions, the drafts waiting, and the lifecycle steps.
// Drafting checks the kind's own permission in the service (A2); every route names one (O1).
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import { settingsActorOf } from '../settings';
import { ITEM_STATUSES, type ItemActor } from './activation-rules';
import { ITEM_PERMISSIONS, jsonSchemaOf, KEY_PATTERN, KIND_PATTERN, type ItemKind } from './kinds';
import { kindPreviewed } from './preview-rules';
import type { ConfigItem } from './schema';
import type { Customise } from './service';

const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
const tags = ['customise'];

export const ItemKindDto = z.object({
  kind: z.string(),
  label: z.string(),
  help: z.string(),
  permission: z.enum(ITEM_PERMISSIONS),
  statutory: z.boolean(),
  dated: z.boolean(),
  /** A6 (§10.2): a two-person revision is activated only after a fresh preview of it. */
  previewed: z.boolean(),
  /** The body's JSON Schema, for the console's generic form; null when it cannot be said. */
  schema: z.unknown(),
});

export const ItemDto = z.object({
  id: z.string(),
  kind: z.string(),
  key: z.string(),
  revision: z.number().int(),
  /** The revision active when this one was drafted; it activates only over that one. */
  baseRevision: z.number().int().nullable(),
  body: z.unknown(),
  bodySha256: z.string(),
  status: z.enum(ITEM_STATUSES),
  /** A second person activates it (D-ADAPT-3). */
  twoPerson: z.boolean(),
  validFrom: z.iso.datetime().nullable(),
  citation: z.string().nullable(),
  note: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  activatedBy: z.string().nullable(),
  activatedAt: z.iso.datetime().nullable(),
  closedBy: z.string().nullable(),
  closedAt: z.iso.datetime().nullable(),
  /** Why the release no longer takes it (A5). */
  disabledReason: z.string().nullable(),
  /** The configuration import that drafted it (§10.1); null when a person here did. */
  packageId: z.string().nullable(),
});

const Kind = z.string().regex(KIND_PATTERN);
const Key = z.string().regex(KEY_PATTERN);
const IdParams = z.object({ id: z.string().regex(/^cfi_[0-9A-HJKMNP-TV-Z]{26}$/) });

const iso = (d: Date | null) => d?.toISOString() ?? null;

export const kindOut = (k: ItemKind): z.infer<typeof ItemKindDto> => ({
  kind: k.kind,
  label: k.label,
  help: k.help,
  permission: k.permission,
  statutory: k.statutory === true,
  dated: k.dated === true,
  previewed: kindPreviewed(k),
  schema: jsonSchemaOf(k),
});

export const itemOut = (r: ConfigItem): z.infer<typeof ItemDto> => ({
  id: r.id,
  kind: r.kind,
  key: r.key,
  revision: r.revision,
  baseRevision: r.baseRevision,
  body: r.body,
  bodySha256: r.bodySha256,
  status: r.status,
  twoPerson: r.twoPerson,
  validFrom: iso(r.validFrom),
  citation: r.citation,
  note: r.note,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
  activatedBy: r.activatedBy,
  activatedAt: iso(r.activatedAt),
  closedBy: r.closedBy,
  closedAt: iso(r.closedAt),
  disabledReason: r.disabledReason,
  packageId: r.packageId,
});

/** Staff who work in every city (definitions apply to every city: SCOPE_WIDER, ADAPT-3). */
const actorOf = (request: FastifyRequest): ItemActor => settingsActorOf(request);

export function registerCustomiseAdminRoutes(app: ZodApp, customise: Customise): void {
  app.get(
    '/admin/customise/kinds',
    {
      config: READ,
      schema: {
        operationId: 'listItemKinds',
        tags,
        response: { 200: z.object({ kinds: z.array(ItemKindDto) }) },
      },
    },
    async () => ({ kinds: customise.kinds().map(kindOut) }),
  );

  app.get(
    '/admin/customise/items',
    {
      config: READ,
      schema: {
        operationId: 'listItems',
        tags,
        querystring: z.object({
          kind: Kind.optional(),
          /** Default: drafts, active and disabled items (not history). */
          status: z.enum(ITEM_STATUSES).optional(),
        }),
        response: { 200: z.object({ items: z.array(ItemDto) }) },
      },
    },
    async (request) => ({
      items: (await customise.list(request.query)).map(itemOut),
    }),
  );

  app.get(
    '/admin/customise/approvals',
    {
      config: READ,
      schema: {
        operationId: 'listItemApprovals',
        tags,
        querystring: z.object({
          /** The next page: the `nextCursor` of the page before. */
          cursor: z
            .string()
            .regex(/^[1-9]\d{0,5}$/)
            .optional(),
        }),
        response: {
          200: z.object({ drafts: z.array(ItemDto), nextCursor: z.string().nullable() }),
        },
      },
    },
    async (request) => {
      const offset = request.query.cursor ? Number(request.query.cursor) : 0;
      const page = await customise.approvals(offset);
      return {
        drafts: page.drafts.map(itemOut),
        nextCursor: page.more ? String(offset + page.drafts.length) : null,
      };
    },
  );

  app.get(
    '/admin/customise/history/:kind/:key',
    {
      config: READ,
      schema: {
        operationId: 'getItemHistory',
        tags,
        params: z.object({ kind: Kind, key: Key }),
        response: { 200: z.object({ items: z.array(ItemDto) }) },
      },
    },
    async (request) => ({
      items: (await customise.history(request.params.kind, request.params.key)).map(itemOut),
    }),
  );

  app.get(
    '/admin/customise/items/:id',
    {
      config: READ,
      schema: { operationId: 'getItem', tags, params: IdParams, response: { 200: ItemDto } },
    },
    async (request) => itemOut(await customise.item(request.params.id)),
  );

  app.post(
    '/admin/customise/items',
    {
      config: READ,
      schema: {
        operationId: 'createItem',
        tags,
        body: z.object({
          kind: Kind,
          key: Key,
          body: z.unknown(),
          validFrom: z.iso.datetime({ offset: true }).optional(),
          citation: z.string().max(500).optional(),
          note: z.string().max(500).optional(),
        }),
        response: { 201: ItemDto },
      },
    },
    async (request, reply) => {
      const { validFrom, ...input } = request.body;
      const row = await customise.create(
        { ...input, validFrom: validFrom ? new Date(validFrom) : undefined },
        actorOf(request),
      );
      return reply.code(201).send(itemOut(row));
    },
  );

  const step = (
    action: 'activate' | 'reject' | 'withdraw',
    operationId: string,
    permission: 'customise:read' | 'config:activate',
  ) =>
    app.post(
      `/admin/customise/items/:id/${action}`,
      {
        config: { auth: { permission, kinds: ['staff'] } },
        schema: { operationId, tags, params: IdParams, response: { 200: ItemDto } },
      },
      async (request) => itemOut(await customise[action](request.params.id, actorOf(request))),
    );
  // Activating a retire request retires the revision it names (ADAPT-1).
  step('activate', 'activateItem', 'config:activate');
  step('reject', 'rejectItem', 'config:activate');
  // The author withdraws a draft; retiring an active item needs config:activate (the service),
  // and answers a retire request (a draft) when the revision took two people (ADAPT-1).
  step('withdraw', 'withdrawItem', 'customise:read');
}
