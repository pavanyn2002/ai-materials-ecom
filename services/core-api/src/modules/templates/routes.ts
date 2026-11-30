// Templates HTTP routes for two scopes, platform (staff) and organisation (members), plus the
// internal feed Communications bootstraps from.
import { requirePrincipal, type RouteAuth } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import type { Owner, TemplateService } from './service';
import { TEMPLATE_VERSION_STATUSES, type templates, type templateVersions } from './schema';
import { TEMPLATE_TYPES } from './types';

const Id = z.string().max(64);
const Json = z.record(z.string(), z.unknown());

const Summary = z.object({
  id: z.string(),
  type: z.string(),
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  ownerKind: z.string(),
  latestVersion: z.number().int(),
  publishedVersion: z.number().int().nullable(),
  /** A platform template on the Pro plan only (pro-subscription.md §1). */
  advanced: z.boolean(),
  updatedAt: z.iso.datetime(),
});

const Detail = Summary.extend({
  versions: z.array(
    z.object({
      version: z.number().int(),
      status: z.enum(TEMPLATE_VERSION_STATUSES),
      createdAt: z.iso.datetime(),
      publishedAt: z.iso.datetime().nullable(),
    }),
  ),
  latest: z.object({
    version: z.number().int(),
    status: z.enum(TEMPLATE_VERSION_STATUSES),
    content: Json,
    variablesSchema: Json,
  }),
});

const Rendered = z.object({
  version: z.number().int(),
  type: z.enum(TEMPLATE_TYPES),
  /** Documents (plan, contract, checklist, macro, view): the rendered document. */
  document: z.record(z.string(), z.unknown()).optional(),
  /** Messages: each channel's text. */
  channels: z
    .object({
      email: z.object({ subject: z.string(), body: z.string() }).optional(),
      sms: z.object({ body: z.string() }).optional(),
      whatsapp: z.object({ body: z.string() }).optional(),
      push: z.object({ title: z.string(), body: z.string() }).optional(),
    })
    .optional(),
});

const summary = (row: typeof templates.$inferSelect): z.infer<typeof Summary> => ({
  id: row.id,
  type: row.type,
  key: row.key,
  name: row.name,
  description: row.description,
  ownerKind: row.ownerKind,
  latestVersion: row.latestVersion,
  publishedVersion: row.publishedVersion,
  advanced: row.advanced,
  updatedAt: row.updatedAt.toISOString(),
});

/** `versions` always includes the latest version: create and save write it in one transaction. */
function detail(
  row: typeof templates.$inferSelect,
  versions: (typeof templateVersions.$inferSelect)[],
) {
  const latest = versions.find((v) => v.version === row.latestVersion) as (typeof versions)[number];
  return {
    ...summary(row),
    versions: versions.map((v) => ({
      version: v.version,
      status: v.status,
      createdAt: v.createdAt.toISOString(),
      publishedAt: v.publishedAt?.toISOString() ?? null,
    })),
    latest: {
      version: latest.version,
      status: latest.status,
      content: latest.content,
      variablesSchema: latest.variablesSchema,
    },
  };
}

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  const userId = principal.kind === 'service' ? principal.clientId : principal.userId;
  return { userId, requestId: request.id };
};

interface Scope {
  base: string;
  tag: string;
  prefix: string;
  params: z.ZodObject;
  read: RouteAuth;
  manage: RouteAuth;
  publish: RouteAuth;
  owner: (request: FastifyRequest) => Owner;
}

const SCOPES: Scope[] = [
  {
    base: '/v1/platform/templates',
    tag: 'templates',
    prefix: 'Platform',
    params: z.object({}),
    read: { permission: 'templates:read', kinds: ['staff'] },
    manage: { permission: 'templates:manage', kinds: ['staff'] },
    publish: { permission: 'templates:publish', kinds: ['staff'] },
    owner: () => ({ kind: 'platform', id: '' }),
  },
  {
    base: '/v1/orgs/:orgId/templates',
    tag: 'templates',
    prefix: 'Org',
    params: z.object({ orgId: Id }),
    read: { permission: 'org:templates:read', orgScoped: true },
    manage: { permission: 'org:templates:manage', orgScoped: true },
    publish: { permission: 'org:templates:manage', orgScoped: true },
    owner: (request) => ({ kind: 'org', id: (request.params as { orgId: string }).orgId }),
  },
];

export function registerTemplateRoutes(app: ZodApp, service: TemplateService): void {
  for (const scope of SCOPES) {
    const Item = scope.params.extend({ templateId: Id });
    const itemId = (request: FastifyRequest) =>
      (request.params as { templateId: string }).templateId;
    const op = (name: string) => `${name.replace('$', scope.prefix)}`;

    app.get(
      scope.base,
      {
        config: { auth: scope.read },
        schema: {
          operationId: op('list$Templates'),
          tags: [scope.tag],
          params: scope.params,
          querystring: z.object({ type: z.enum(TEMPLATE_TYPES).optional() }),
          response: { 200: z.object({ templates: z.array(Summary) }) },
        },
      },
      async (request) => {
        const { type } = request.query as { type?: (typeof TEMPLATE_TYPES)[number] };
        return { templates: (await service.list(scope.owner(request), { type })).map(summary) };
      },
    );

    app.post(
      scope.base,
      {
        config: { auth: scope.manage },
        schema: {
          operationId: op('create$Template'),
          tags: [scope.tag],
          params: scope.params,
          body: z.object({
            type: z.enum(TEMPLATE_TYPES),
            key: z.string().regex(/^[a-z0-9][a-z0-9_.-]{1,80}$/),
            name: z.string().trim().min(2).max(120),
            description: z.string().max(500).optional(),
            content: Json,
            variablesSchema: Json,
          }),
          response: { 201: Summary },
        },
      },
      async (request, reply) => {
        const row = await service.create(
          scope.owner(request),
          request.body as never,
          actorOf(request),
        );
        return reply.code(201).send(summary(row));
      },
    );

    app.get(
      `${scope.base}/:templateId`,
      {
        config: { auth: scope.read },
        schema: {
          operationId: op('get$Template'),
          tags: [scope.tag],
          params: Item,
          response: { 200: Detail },
        },
      },
      async (request) => {
        const { template, versions } = await service.get(scope.owner(request), itemId(request));
        return detail(template, versions);
      },
    );

    app.put(
      `${scope.base}/:templateId/draft`,
      {
        config: { auth: scope.manage },
        schema: {
          operationId: op('save$TemplateDraft'),
          tags: [scope.tag],
          params: Item,
          body: z.object({
            name: z.string().trim().min(2).max(120).optional(),
            description: z.string().max(500).optional(),
            content: Json,
            variablesSchema: Json,
          }),
          response: { 200: Summary },
        },
      },
      async (request) =>
        summary(
          await service.updateDraft(
            scope.owner(request),
            itemId(request),
            request.body as never,
            actorOf(request),
          ),
        ),
    );

    for (const action of ['publish', 'unpublish'] as const) {
      app.post(
        `${scope.base}/:templateId/${action}`,
        {
          config: { auth: scope.publish },
          schema: {
            operationId: op(`${action}$Template`),
            tags: [scope.tag],
            params: Item,
            response: { 200: Summary },
          },
        },
        async (request) =>
          summary(await service[action](scope.owner(request), itemId(request), actorOf(request))),
      );
    }

    app.post(
      `${scope.base}/:templateId/render`,
      {
        config: { auth: scope.read },
        schema: {
          operationId: op('render$Template'),
          tags: [scope.tag],
          params: Item,
          body: z.object({ version: z.number().int().positive().optional(), variables: Json }),
          response: { 200: Rendered },
        },
      },
      async (request) =>
        service.render(
          scope.owner(request),
          itemId(request),
          request.body as never,
          actorOf(request).userId,
        ),
    );
  }

  // Pro (pro-app.md §4): the quote templates a vendor may use, and duplicate-and-edit.
  const ORG_READ = { permission: 'org:templates:read', orgScoped: true } as const;
  const ORG_MANAGE = { permission: 'org:templates:manage', orgScoped: true } as const;
  const OrgParams = z.object({ orgId: Id });
  app.get(
    '/v1/orgs/:orgId/templates/library',
    {
      config: { auth: ORG_READ },
      schema: {
        operationId: 'orgTemplateLibrary',
        tags: ['templates'],
        params: OrgParams,
        querystring: z.object({ type: z.enum(TEMPLATE_TYPES) }),
        response: {
          200: z.object({
            templates: z.array(
              Summary.extend({
                /** The version a render uses: published, or an own template's latest draft. */
                version: z.number().int(),
                /** Null for a locked template: its name is listed, its content is Pro's (NET-2). */
                content: Json.nullable(),
                /** Advanced and the business not on Pro now: listed, not usable (P6). */
                locked: z.boolean(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      templates: (await service.library(request.params.orgId, request.query.type)).map(
        ({ template, version, content, locked }) => ({
          ...summary(template),
          version,
          content,
          locked,
        }),
      ),
    }),
  );

  app.put(
    '/v1/platform/templates/:templateId/advanced',
    {
      config: {
        auth: { permission: 'templates:manage', kinds: ['staff'] },
        rateLimit: { max: 30, timeWindow: '1 minute' },
      },
      schema: {
        operationId: 'setPlatformTemplateAdvanced',
        tags: ['templates'],
        params: z.object({ templateId: Id }),
        body: z.object({ advanced: z.boolean() }),
        response: { 200: Summary },
      },
    },
    async (request) =>
      summary(
        await service.setAdvanced(
          request.params.templateId,
          request.body.advanced,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/templates/:templateId/duplicate',
    {
      config: { auth: ORG_MANAGE },
      schema: {
        operationId: 'duplicateOrgTemplate',
        tags: ['templates'],
        params: OrgParams.extend({ templateId: Id }),
        body: z.object({
          key: z.string().regex(/^[a-z0-9][a-z0-9_.-]{1,80}$/),
          name: z.string().trim().min(2).max(120),
        }),
        response: { 201: Summary },
      },
    },
    async (request, reply) => {
      const row = await service.duplicate(
        request.params.orgId,
        request.params.templateId,
        request.body,
        actorOf(request),
      );
      return reply.code(201).send(summary(row));
    },
  );

  app.get(
    '/internal/templates/published',
    {
      config: { auth: { permission: 'templates:read', kinds: ['service'] } },
      schema: {
        operationId: 'listPublishedTemplates',
        tags: ['internal'],
        querystring: z.object({ type: z.enum(TEMPLATE_TYPES) }),
        response: {
          200: z.object({
            templates: z.array(
              z.object({
                id: z.string(),
                key: z.string(),
                type: z.string(),
                version: z.number().int(),
                content: Json,
                variablesSchema: Json,
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({ templates: await service.listPublished(request.query.type) }),
  );
}
