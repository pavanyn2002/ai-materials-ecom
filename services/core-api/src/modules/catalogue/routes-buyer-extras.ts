// Missing-product requests, duplicate products and their merge over HTTP (docs/design/
// buyer-extras.md §4; FG-13). A signed-in person asks and reads their own requests; Ops read
// the queue and the likely duplicates (`catalogue:read`) and answer or merge (`catalogue:manage`);
// anyone reads where a merged product's page now lives.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  PRODUCT_REQUEST_STATUSES,
  REQUEST_BRAND_MAX,
  REQUEST_DESCRIPTION_MAX,
  REQUEST_LINK_MAX,
  REQUEST_NAME_MAX,
  REQUEST_NAME_MIN,
} from './product-request-rules';
import { PUBLIC, Slug } from './dto';
import type { ProductRequest } from './product-requests';
import type { CatalogueService } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const tags = ['catalogue'];

const ulid = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const When = z.iso.datetime();

/** A person may ask a few times an hour; the open limit (DL11) is the setting's. */
const askLimit = {
  max: 20,
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) => {
    const principal = request.principal as { userId?: string } | null;
    return principal?.userId ? `product-request:${principal.userId}` : request.ip;
  },
};

const ProductRequestDto = z.object({
  id: z.string(),
  name: z.string(),
  brand: z.string().nullable(),
  categoryId: z.string().nullable(),
  description: z.string().nullable(),
  link: z.string().nullable(),
  status: z.enum(PRODUCT_REQUEST_STATUSES).describe('Open, or answered: added or declined'),
  /** The product added for it, and its page. */
  productId: z.string().nullable(),
  productSlug: z.string().nullable(),
  decisionNote: z.string().nullable(),
  decidedAt: When.nullable(),
  createdAt: When,
});

const requestOut = (
  r: ProductRequest,
  productSlug: string | null,
): z.infer<typeof ProductRequestDto> => ({
  id: r.id,
  name: r.name,
  brand: r.brand,
  categoryId: r.categoryId,
  description: r.description,
  link: r.link,
  status: r.status,
  productId: r.productId,
  productSlug,
  decisionNote: r.decisionNote,
  decidedAt: r.decidedAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

const AskBody = z.object({
  name: z.string().trim().min(REQUEST_NAME_MIN).max(REQUEST_NAME_MAX),
  brand: z.string().trim().max(REQUEST_BRAND_MAX).nullish(),
  categoryId: ulid('cat').nullish(),
  description: z.string().trim().max(REQUEST_DESCRIPTION_MAX).nullish(),
  link: z.string().trim().max(REQUEST_LINK_MAX).nullish(),
});

const DecisionBody = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('added'), productId: ulid('prd') }),
  z.object({ decision: z.literal('declined'), note: z.string().trim().min(3).max(500) }),
]);

const DuplicateDto = z.object({
  id: z.string(),
  slug: z.string(),
  categoryId: z.string(),
  brand: z.string(),
  title: z.string(),
  status: z.string().describe('The product’s state: draft or active'),
  updatedAt: When,
});

const MergeResultDto = z.object({
  keptId: z.string(),
  duplicateId: z.string(),
  moved: z.number().int(),
  discontinued: z.number().int(),
  offersMoved: z.number().int(),
  offersLeft: z.number().int(),
});

const userOf = (request: FastifyRequest) =>
  (requirePrincipal(request) as { userId: string }).userId;
const actorOf = (request: FastifyRequest) => ({ userId: userOf(request), requestId: request.id });

export function registerCatalogueLeftoverRoutes(app: ZodApp, catalogue: CatalogueService): void {
  const { productRequests, merge } = catalogue;

  app.get(
    '/v1/catalogue/product-requests',
    {
      config: USER,
      schema: {
        operationId: 'myProductRequests',
        tags,
        response: { 200: z.object({ requests: z.array(ProductRequestDto) }) },
      },
    },
    async (request) => ({
      requests: (await productRequests.mine(userOf(request))).map((r) =>
        requestOut(r.request, r.productSlug),
      ),
    }),
  );

  app.post(
    '/v1/catalogue/product-requests',
    {
      config: { ...USER, rateLimit: askLimit },
      schema: {
        operationId: 'askForProduct',
        tags,
        /** DL11: 409 `REQUEST_LIMIT`; 422 `CATEGORY_NOT_FOUND`, `LINK_INVALID`. */
        body: AskBody,
        response: { 201: ProductRequestDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const row = await productRequests.ask(actor.userId, request.body, actor);
      return reply.code(201).send(requestOut(row, null));
    },
  );

  app.get(
    '/admin/catalogue/product-requests',
    {
      config: READ,
      schema: {
        operationId: 'adminProductRequests',
        tags,
        querystring: z.object({ status: z.enum(PRODUCT_REQUEST_STATUSES).optional() }),
        response: { 200: z.object({ requests: z.array(ProductRequestDto) }) },
      },
    },
    async (request) => ({
      requests: (await productRequests.queue(request.query.status)).map((r) =>
        requestOut(r.request, r.productSlug),
      ),
    }),
  );

  app.post(
    '/admin/catalogue/product-requests/:requestId/decision',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminDecideProductRequest',
        tags,
        params: z.object({ requestId: ulid('mpq') }),
        /** DL11: 409 `REQUEST_ANSWERED`; 422 `PRODUCT_NOT_FOUND`. */
        body: DecisionBody,
        response: { 200: ProductRequestDto },
      },
    },
    async (request) => {
      const row = await productRequests.decide(
        request.params.requestId,
        request.body,
        actorOf(request),
      );
      return requestOut(row, null);
    },
  );

  app.get(
    '/admin/catalogue/duplicates',
    {
      config: READ,
      schema: {
        operationId: 'adminCatalogueDuplicates',
        tags,
        response: { 200: z.object({ groups: z.array(z.array(DuplicateDto)) }) },
      },
    },
    async () => ({
      groups: (await merge.duplicates()).map((group) =>
        group.map((p) => ({
          id: p.id,
          slug: p.slug,
          categoryId: p.categoryId,
          brand: p.brand,
          title: p.title,
          status: p.status,
          updatedAt: p.updatedAt.toISOString(),
        })),
      ),
    }),
  );

  app.post(
    '/admin/catalogue/products/:id/merge',
    {
      config: MANAGE,
      schema: {
        operationId: 'adminMergeProduct',
        tags,
        params: z.object({ id: ulid('prd') }),
        /**
         * DL12: merges `duplicateId` into this product; 409 `MERGE_INVALID` with `problem`
         * (`same_product`, `other_category`, `already_merged`, `kept_archived`), `PRODUCT_MERGED`.
         */
        body: z.object({ duplicateId: ulid('prd') }),
        response: { 200: MergeResultDto },
      },
    },
    async (request) => merge.merge(request.params.id, request.body.duplicateId, actorOf(request)),
  );

  app.get(
    '/v1/catalogue/product-redirects/:slug',
    {
      config: PUBLIC,
      schema: {
        operationId: 'catalogueProductRedirect',
        tags,
        params: z.object({ slug: Slug }),
        response: { 200: z.object({ slug: z.string() }) },
      },
    },
    async (request) => {
      const slug = await merge.redirectOf(request.params.slug);
      if (!slug) throw new AppError('NOT_FOUND', 404, 'No such product.');
      return { slug };
    },
  );
}
