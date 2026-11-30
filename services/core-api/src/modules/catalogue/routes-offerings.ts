// Services, work items and collections (docs/design/catalogue.md §4, slice B). Ops manages them
// with catalogue:manage; the storefront reads active services and published collections.
import { requirePrincipal } from '@platform/authz';
import { registerServicePageRoutes } from './routes-service-pages';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  COLLECTION_MAX_TAGS,
  RULE_MAX_BRANDS,
  RULE_MAX_VALUES,
  SEARCH_SORTS,
  STYLE_TERM_CODE,
} from '../growth';
import { TRADE_CODE } from '../network';
import {
  CategoryId,
  cardOut,
  ProductCard,
  ProductId,
  PUBLIC,
  Slug,
  WarrantyFields,
  When,
} from './dto';
import { MAX_COLLECTION_PRODUCTS, SAC, SERVICE_CODE, WORK_UNITS } from './rules';
import type { CatalogueService, Collection, Service, WorkItem } from './service';

const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const WorkItemId = z.string().regex(new RegExp(`^wki_${ULID}$`), 'a work item id');
const CollectionId = z.string().regex(new RegExp(`^col_${ULID}$`), 'a collection id');
const Code = z.string().regex(SERVICE_CODE, 'lowercase snake_case');
const STATUSES = ['active', 'archived'] as const;
const COLLECTION_STATUSES = ['draft', 'published', 'archived'] as const;
const StyleTag = z.string().regex(STYLE_TERM_CODE, 'a style or room code');

const ServiceBody = z.object({
  name: z.string().trim().min(2).max(80),
  trade: z.string().regex(TRADE_CODE, 'a trade code'),
  sacCode: z.string().regex(SAC, 'a SAC code (99xxxx)'),
  description: z.string().trim().max(2000).default(''),
  position: z.number().int().min(0).max(10_000).default(0),
  ...WarrantyFields,
});
const WorkItemBody = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).default(''),
  position: z.number().int().min(0).max(10_000).default(0),
});
/**
 * A smart collection's rule (recommendations.md RC5): search's own query, by the category's slug,
 * with `filters` sent as `f.<key>` and `limit` as `size`; resolved with `inStock=true`. Its shape
 * here, its fit with the live tree on save (422 RULE_INVALID names each bad key or value).
 */
const Rule = z.object({
  category: Slug,
  brands: z.array(z.string().max(100)).max(RULE_MAX_BRANDS).default([]),
  filters: z
    .record(
      z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
      z.array(z.string().max(100)).max(RULE_MAX_VALUES),
    )
    .default({}),
  /** Paise, inclusive. */
  minPrice: z
    .string()
    .regex(/^\d{1,12}$/)
    .nullable()
    .default(null),
  /** Paise, exclusive. */
  maxPrice: z
    .string()
    .regex(/^\d{1,12}$/)
    .nullable()
    .default(null),
  sort: z.enum(SEARCH_SORTS).nullable().default(null),
  limit: z.number().int().min(1).max(100),
});

const CollectionBody = z.object({
  slug: Slug,
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).default(''),
  productIds: z
    .array(ProductId)
    .max(MAX_COLLECTION_PRODUCTS)
    .refine((ids) => new Set(ids).size === ids.length, 'each product once')
    .default([]),
  /** The category pages it shows on, above the results (marketplace-operations.md M3). */
  categoryIds: z.array(CategoryId).max(20).default([]),
  /** Growth's style and room codes it suits (style-quiz.md ST1). */
  styles: z.array(StyleTag).max(COLLECTION_MAX_TAGS).default([]),
  rooms: z.array(StyleTag).max(COLLECTION_MAX_TAGS).default([]),
  /** A smart collection's rule, with no products; null or absent for a curated one. */
  rule: Rule.nullable().default(null),
});

const WorkItemDto = z.object({
  id: z.string(),
  serviceCode: z.string(),
  name: z.string(),
  unit: z.enum(WORK_UNITS),
  description: z.string(),
  includesMaterials: z.boolean(),
  status: z.enum(STATUSES),
  position: z.number().int(),
});
const ServiceDto = z.object({
  code: z.string(),
  name: z.string(),
  trade: z.string(),
  sacCode: z.string(),
  description: z.string(),
  status: z.enum(STATUSES),
  position: z.number().int(),
  /** The workmanship warranty (warranties.md §2): both or neither. */
  warrantyMonths: z.number().int().nullable(),
  warrantyTerms: z.string().nullable(),
  workItems: z.array(WorkItemDto),
});
const CollectionDto = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.enum(COLLECTION_STATUSES),
  productIds: z.array(z.string()),
  categoryIds: z.array(z.string()),
  styles: z.array(z.string()),
  rooms: z.array(z.string()),
  rule: Rule.nullable(),
  /** A smart collection whose category or facets no longer fit its rule (§7): it finds nothing. */
  ruleStale: z.boolean(),
  publishedAt: When.nullable(),
  updatedAt: When,
});

const workItemOut = (w: WorkItem): z.infer<typeof WorkItemDto> => ({
  id: w.id,
  serviceCode: w.serviceCode,
  name: w.name,
  unit: w.unit,
  description: w.description,
  includesMaterials: w.includesMaterials,
  status: w.status,
  position: w.position,
});
const serviceOut = (s: Service, items: readonly WorkItem[]): z.infer<typeof ServiceDto> => ({
  code: s.code,
  name: s.name,
  trade: s.trade,
  sacCode: s.sacCode,
  description: s.description,
  status: s.status,
  position: s.position,
  warrantyMonths: s.warrantyMonths,
  warrantyTerms: s.warrantyTerms,
  workItems: items.map(workItemOut),
});
const collectionOut = (c: Collection, ruleStale = false): z.infer<typeof CollectionDto> => ({
  id: c.id,
  slug: c.slug,
  title: c.title,
  description: c.description,
  status: c.status,
  productIds: c.productIds,
  categoryIds: c.categoryIds,
  styles: c.styles,
  rooms: c.rooms,
  rule: c.rule,
  ruleStale,
  publishedAt: c.publishedAt?.toISOString() ?? null,
  updatedAt: c.updatedAt.toISOString(),
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

function registerServiceRoutes(app: ZodApp, catalogue: CatalogueService): void {
  const { services } = catalogue;
  const one = async (code: string) => {
    const found = (await services.listServices()).find((s) => s.service.code === code);
    if (!found) throw new Error(`service ${code} vanished`);
    return serviceOut(found.service, found.workItems);
  };
  const tags = ['catalogue'];

  app.get(
    '/admin/catalogue/services',
    {
      config: READ,
      schema: {
        operationId: 'listCatalogueServices',
        tags,
        response: { 200: z.object({ services: z.array(ServiceDto) }) },
      },
    },
    async () => ({
      services: (await services.listServices()).map((s) => serviceOut(s.service, s.workItems)),
    }),
  );

  app.post(
    '/admin/catalogue/services',
    {
      config: MANAGE,
      schema: {
        operationId: 'createCatalogueService',
        tags,
        body: ServiceBody.extend({ code: Code }),
        response: { 201: ServiceDto },
      },
    },
    async (request, reply) => {
      const { code, ...input } = request.body;
      await services.createService(code, input, actorOf(request));
      return reply.code(201).send(await one(code));
    },
  );

  app.put(
    '/admin/catalogue/services/:code',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateCatalogueService',
        tags,
        params: z.object({ code: Code }),
        body: ServiceBody,
        response: { 200: ServiceDto },
      },
    },
    async (request) => {
      await services.updateService(request.params.code, request.body, actorOf(request));
      return one(request.params.code);
    },
  );

  app.post(
    '/admin/catalogue/services/:code/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'setCatalogueServiceStatus',
        tags,
        params: z.object({ code: Code }),
        body: z.object({ status: z.enum(STATUSES) }),
        response: { 200: ServiceDto },
      },
    },
    async (request) => {
      const { code } = request.params;
      await services.setServiceStatus(code, request.body.status, actorOf(request));
      return one(code);
    },
  );

  app.post(
    '/admin/catalogue/services/:code/work-items',
    {
      config: MANAGE,
      schema: {
        operationId: 'createCatalogueWorkItem',
        tags,
        params: z.object({ code: Code }),
        body: WorkItemBody.extend({
          unit: z.enum(WORK_UNITS),
          includesMaterials: z.boolean(),
        }),
        response: { 201: WorkItemDto },
      },
    },
    async (request, reply) => {
      const item = await services.createWorkItem(
        request.params.code,
        request.body,
        actorOf(request),
      );
      return reply.code(201).send(workItemOut(item));
    },
  );

  app.put(
    '/admin/catalogue/work-items/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateCatalogueWorkItem',
        tags,
        params: z.object({ id: WorkItemId }),
        body: WorkItemBody.extend({ status: z.enum(STATUSES) }),
        response: { 200: WorkItemDto },
      },
    },
    async (request) =>
      workItemOut(await services.updateWorkItem(request.params.id, request.body, actorOf(request))),
  );

  app.get(
    '/v1/catalogue/services',
    {
      config: PUBLIC,
      schema: {
        operationId: 'listServicesPublic',
        tags,
        response: {
          200: z.object({
            services: z.array(ServiceDto.omit({ sacCode: true, status: true })),
          }),
        },
      },
    },
    async () => ({
      services: (await services.listServices())
        .filter(({ service }) => service.status === 'active')
        .map(({ service, workItems }) => {
          const {
            sacCode: _sac,
            status: _status,
            ...rest
          } = serviceOut(
            service,
            workItems.filter((w) => w.status === 'active'),
          );
          return rest;
        }),
    }),
  );
}

function registerCollectionRoutes(app: ZodApp, catalogue: CatalogueService): void {
  const { collections } = catalogue;
  const tags = ['catalogue'];

  app.get(
    '/admin/catalogue/collections',
    {
      config: READ,
      schema: {
        operationId: 'listCatalogueCollections',
        tags,
        response: { 200: z.object({ collections: z.array(CollectionDto) }) },
      },
    },
    async () => ({
      collections: await Promise.all(
        (await collections.list()).map(async (c) => collectionOut(c, await collections.stale(c))),
      ),
    }),
  );

  app.get(
    '/admin/catalogue/collections/:id',
    {
      config: READ,
      schema: {
        operationId: 'getCatalogueCollection',
        tags,
        params: z.object({ id: CollectionId }),
        response: { 200: CollectionDto },
      },
    },
    async (request) => {
      const collection = await collections.get(request.params.id);
      return collectionOut(collection, await collections.stale(collection));
    },
  );

  app.post(
    '/admin/catalogue/collections',
    {
      config: MANAGE,
      schema: {
        operationId: 'createCatalogueCollection',
        tags,
        body: CollectionBody,
        response: { 201: CollectionDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(collectionOut(await collections.create(request.body, actorOf(request)))),
  );

  app.put(
    '/admin/catalogue/collections/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateCatalogueCollection',
        tags,
        params: z.object({ id: CollectionId }),
        body: CollectionBody,
        response: { 200: CollectionDto },
      },
    },
    async (request) =>
      collectionOut(await collections.update(request.params.id, request.body, actorOf(request))),
  );

  app.post(
    '/admin/catalogue/collections/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'setCatalogueCollectionStatus',
        tags,
        params: z.object({ id: CollectionId }),
        body: z.object({ status: z.enum(COLLECTION_STATUSES) }),
        response: { 200: CollectionDto },
      },
    },
    async (request) =>
      collectionOut(
        await collections.transition(request.params.id, request.body.status, actorOf(request)),
      ),
  );

  const CollectionPage = z.object({
    slug: z.string(),
    title: z.string(),
    description: z.string(),
    /** For ordering by a visitor's style profile (style-quiz.md §5, ST5). */
    styles: z.array(z.string()),
    rooms: z.array(z.string()),
    /** A smart collection's rule, which the web resolves through search (RC5); then no products. */
    rule: Rule.nullable(),
    products: z.array(ProductCard),
  });

  app.get(
    '/v1/catalogue/collections',
    {
      config: PUBLIC,
      schema: {
        operationId: 'listPlacedCollections',
        tags,
        /** The category page's collections (M3), by the category's slug. */
        querystring: z.object({ category: Slug }),
        response: { 200: z.object({ collections: z.array(CollectionPage) }) },
      },
    },
    async (request) => ({
      collections: (await catalogue.publicPlacements(request.query.category)).map(
        ({ collection, items }) => ({
          slug: collection.slug,
          title: collection.title,
          description: collection.description,
          styles: collection.styles,
          rooms: collection.rooms,
          rule: collection.rule,
          products: items.map(cardOut),
        }),
      ),
    }),
  );

  app.get(
    '/v1/catalogue/collections/:slug',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getCollectionPage',
        tags,
        params: z.object({ slug: Slug }),
        response: { 200: CollectionPage },
      },
    },
    async (request) => {
      const { collection, items } = await catalogue.publicCollection(request.params.slug);
      return {
        slug: collection.slug,
        title: collection.title,
        description: collection.description,
        styles: collection.styles,
        rooms: collection.rooms,
        rule: collection.rule,
        products: items.map(cardOut),
      };
    },
  );
}

export function registerCatalogueOfferingRoutes(app: ZodApp, catalogue: CatalogueService): void {
  registerServiceRoutes(app, catalogue);
  registerServicePageRoutes(app, catalogue);
  registerCollectionRoutes(app, catalogue);
}
