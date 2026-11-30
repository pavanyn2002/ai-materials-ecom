// The listings module over HTTP (docs/design/listing-extraction.md §4): a seller's AI suggestion
// (org-scoped, rate-limited, always 200 with a draft or the reason there is none), and Ops' flags
// and jargon dictionary under the catalogue's permissions.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { aiAnswer, aiAnswerSchema } from '../ai';
import { ATTRIBUTE_KEY, AttributeDefSchema } from '../catalogue';
import { MAX_EXTRACTION_PHOTOS } from './prompt';
import { REFUSAL_REASONS } from './rules';
import { FLAG_CHECKS, FLAG_STATUSES, type JargonRow, type ListingFlag } from './schema';
import type { Listings } from './service';

const SELLER = {
  auth: { permission: 'org:offers:manage', kinds: ['user'], orgScoped: true } as const,
  // Each suggestion is a model call: a person's few a minute, the day's under the quota (G1).
  // Counted per person, as Media's uploads: Seller Hub's server calls for every seller.
  rateLimit: {
    max: 20,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal;
      return principal && principal.kind !== 'service' ? principal.userId : request.ip;
    },
  },
};
const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const tags = ['listings'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string, what: string) =>
  z.string().regex(new RegExp(`^${prefix}_${ULID}$`), what);
const OrgParams = z.object({ orgId: Id('org', 'an organisation id') });
const When = z.iso.datetime();

const AttributeValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);

const SuggestionDto = z.object({
  categoryId: z.string(),
  title: z.string().nullable(),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  /** Each value fits the category (E2); `raw` is what the source said, `term` the seller's word. */
  attributes: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      level: z.enum(['product', 'variant']),
      value: AttributeValue,
      raw: z.string(),
      via: z.enum(['option', 'jargon', 'unit', 'as_is']),
      term: z.string().nullable(),
    }),
  ),
  /** What fits nowhere, with the reason; never a value (E2). */
  refused: z.array(
    z.object({
      key: z.string(),
      label: z.string().nullable(),
      raw: z.string(),
      reason: z.enum(REFUSAL_REASONS),
      message: z.string(),
    }),
  ),
  missing: z.array(z.object({ key: z.string(), label: z.string() })),
  /** The category's attributes, for the review form. */
  schema: z.array(AttributeDefSchema),
  /** Photos the checks would flag, so the seller can replace them first. */
  photoIssues: z.array(z.object({ mediaId: z.string(), checks: z.array(z.enum(FLAG_CHECKS)) })),
});

const FlagDto = z.object({
  id: z.string(),
  subjectKind: z.enum(['offer', 'proposal']),
  subjectId: z.string(),
  sellerOrgId: z.string(),
  productId: z.string().nullable(),
  check: z.enum(FLAG_CHECKS),
  mediaId: z.string().nullable(),
  /** What was found: a price against its median (paise as strings), or a photo's measurements. */
  detail: z.object({
    label: z.string(),
    pricePaise: z.string().optional(),
    medianPaise: z.string().optional(),
    sellers: z.number().int().optional(),
    ratio: z.number().optional(),
    unit: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    sharpness: z.number().optional(),
  }),
  status: z.enum(FLAG_STATUSES),
  openedAt: When,
  decidedAt: When.nullable(),
  note: z.string().nullable(),
});

const flagOut = (f: ListingFlag): z.infer<typeof FlagDto> => ({
  id: f.id,
  subjectKind: f.subjectKind,
  subjectId: f.subjectId,
  sellerOrgId: f.sellerOrgId,
  productId: f.productId,
  check: f.check,
  mediaId: f.mediaId,
  detail: f.detail,
  status: f.status,
  openedAt: f.openedAt.toISOString(),
  decidedAt: f.decidedAt?.toISOString() ?? null,
  note: f.note,
});

const JargonBody = z.object({
  /** Absent or null: every category. */
  categoryId: Id('cat', 'a category id').nullable().optional(),
  attributeKey: z.string().regex(ATTRIBUTE_KEY, 'lowercase snake_case'),
  term: z.string().trim().min(1).max(60),
  value: z.string().trim().min(1).max(100),
});

const JargonDto = z.object({
  id: z.string(),
  categoryId: z.string().nullable(),
  attributeKey: z.string(),
  term: z.string(),
  value: z.string(),
  /** `system` for the seeded entries. */
  updatedBy: z.string(),
  updatedAt: When,
});

const jargonOut = (j: JargonRow): z.infer<typeof JargonDto> => ({
  id: j.id,
  categoryId: j.categoryId,
  attributeKey: j.attributeKey,
  term: j.term,
  value: j.value,
  updatedBy: j.updatedBy,
  updatedAt: j.updatedAt.toISOString(),
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

/** Only a seller organisation lists products (seller-hub.md S1). */
function sellerActor(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user' || principal.activeOrg?.kind !== 'seller') {
    throw new AppError('NOT_A_SELLER', 403, 'Only sellers list products.');
  }
  return actorOf(request);
}

export function registerListingRoutes(app: ZodApp, listings: Listings): void {
  app.post(
    '/v1/orgs/:orgId/listings/extract',
    {
      config: SELLER,
      schema: {
        operationId: 'extractListing',
        tags,
        params: OrgParams,
        body: z.object({
          categoryId: Id('cat', 'a category id'),
          /** The seller's own `product_brochure` (a PDF). */
          brochureId: Id('med', 'a media id').optional(),
          /** The seller's own `product_photo`s, processed. */
          photoIds: z.array(Id('med', 'a media id')).max(MAX_EXTRACTION_PHOTOS).optional(),
          note: z.string().trim().max(500).optional(),
        }),
        response: { 200: aiAnswerSchema(SuggestionDto) },
      },
    },
    async (request) =>
      aiAnswer(await listings.extract(request.params.orgId, request.body, sellerActor(request))),
  );

  app.get(
    '/admin/listings/flags',
    {
      config: READ,
      schema: {
        operationId: 'listListingFlags',
        tags,
        querystring: z.object({
          status: z.enum(FLAG_STATUSES).optional(),
          check: z.enum(FLAG_CHECKS).optional(),
          subjectId: z
            .string()
            .regex(new RegExp(`^(cpi|cpr)_${ULID}$`), 'an offer or proposal id')
            .optional(),
        }),
        response: { 200: z.object({ flags: z.array(FlagDto) }) },
      },
    },
    async (request) => ({
      flags: (await listings.flags.list(request.query)).map(flagOut),
    }),
  );

  app.post(
    '/admin/listings/flags/:id/dismiss',
    {
      config: MANAGE,
      schema: {
        operationId: 'dismissListingFlag',
        tags,
        params: z.object({ id: Id('lfl', 'a flag id') }),
        body: z.object({ note: z.string().trim().min(3).max(500) }),
        response: { 200: FlagDto },
      },
    },
    async (request) =>
      flagOut(await listings.flags.dismiss(request.params.id, request.body.note, actorOf(request))),
  );

  app.get(
    '/admin/listings/jargon',
    {
      config: READ,
      schema: {
        operationId: 'listListingJargon',
        tags,
        response: { 200: z.object({ entries: z.array(JargonDto) }) },
      },
    },
    async () => ({ entries: (await listings.jargon.list()).map(jargonOut) }),
  );

  app.post(
    '/admin/listings/jargon',
    {
      config: MANAGE,
      schema: {
        operationId: 'createListingJargon',
        tags,
        body: JargonBody,
        response: { 201: JargonDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(jargonOut(await listings.jargon.create(request.body, actorOf(request)))),
  );

  app.put(
    '/admin/listings/jargon/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateListingJargon',
        tags,
        params: z.object({ id: Id('ljg', 'a jargon entry id') }),
        body: JargonBody,
        response: { 200: JargonDto },
      },
    },
    async (request) =>
      jargonOut(await listings.jargon.update(request.params.id, request.body, actorOf(request))),
  );

  app.delete(
    '/admin/listings/jargon/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'deleteListingJargon',
        tags,
        params: z.object({ id: Id('ljg', 'a jargon entry id') }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await listings.jargon.remove(request.params.id, actorOf(request));
      return reply.code(204).send(null);
    },
  );
}
