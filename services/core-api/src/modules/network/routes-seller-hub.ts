// Seller Hub's routes in the network module (docs/design/seller-hub.md §4): the seller's category
// requests, the upload template, the bulk upload and the listing facts, the seller's readiness
// (§3.1, plan TD-08b), and Ops' category queue and decisions. Owners act on their active
// organisation (S1).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  CATEGORY_APPROVAL_STATUSES,
  CATEGORY_DECISIONS,
  MAX_DECISION_NOTE,
  MAX_REQUEST_NOTE,
} from './category-rules';
import { isPermittedOrigin, MISSING_CODES, READINESS_PAGES } from './readiness-rules';
import { MAX_UPLOAD_ROWS, type SellerCategory, type SellerHub } from './seller-hub';
import { AUTHORISATION_ROLES, BRAND_STATUSES } from './supply-rules';

const OWNER_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
} as const;
const OWNER_MANAGE = {
  auth: { permission: 'org:network:manage', kinds: ['user'], orgScoped: true },
} as const;
const OFFERS_READ = {
  auth: { permission: 'org:orders:read', kinds: ['user'], orgScoped: true },
} as const;
const OFFERS_MANAGE = {
  auth: { permission: 'org:offers:manage', kinds: ['user'], orgScoped: true },
} as const;
const OPS_READ = { auth: { permission: 'network:read', kinds: ['staff'] } } as const;
const OPS_MANAGE = { auth: { permission: 'network:manage', kinds: ['staff'] } } as const;
const tags = ['seller-hub'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const OrgId = z.string().regex(new RegExp(`^org_${ULID}$`));
const CategoryId = z.string().regex(new RegExp(`^cat_${ULID}$`));
const OrgParams = z.object({ orgId: OrgId });
const OrgCategoryParams = OrgParams.extend({ categoryId: CategoryId });
const When = z.iso.datetime();
const iso = (d: Date | null) => d?.toISOString() ?? null;

const ProblemDto = z.object({ field: z.string(), code: z.string(), message: z.string() });

const SellerCategoryDto = z.object({
  orgId: z.string(),
  categoryId: z.string(),
  /** Null when the category is gone from the catalogue. */
  name: z.string().nullable(),
  slug: z.string().nullable(),
  status: z.enum(CATEGORY_APPROVAL_STATUSES),
  note: z.string().nullable(),
  decisionNote: z.string().nullable(),
  requestedAt: When,
  decidedAt: When.nullable(),
  updatedAt: When,
});

const categoryOut = (
  row: SellerCategory,
  category: { name: string; slug: string } | undefined,
): z.infer<typeof SellerCategoryDto> => ({
  orgId: row.orgId,
  categoryId: row.categoryId,
  name: category?.name ?? null,
  slug: category?.slug ?? null,
  status: row.status,
  note: row.note,
  decisionNote: row.decisionNote,
  requestedAt: row.requestedAt.toISOString(),
  decidedAt: iso(row.decidedAt),
  updatedAt: row.updatedAt.toISOString(),
});

/** A spreadsheet cell: one line, so a cell can never start a row of the sync file. */
const Cell = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\r\n]*$/, 'one line');
const Optional = (max: number) => Cell(max).optional();

/** One row of the seller's file, as Seller Hub read it (§4.1). */
const UploadRowBody = z.object({
  line: z.number().int().min(2).max(1_000_000),
  sellerSku: Optional(60),
  sku: Optional(40),
  gtin: Optional(20),
  brand: Optional(120),
  model: Optional(200),
  attributes: z
    .record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), Cell(200))
    .refine((cells) => Object.keys(cells).length <= 60, 'at most 60 attributes')
    .default({}),
  locationCode: Cell(20),
  price: Cell(20),
  mrp: Optional(20),
  stock: Optional(12),
  leadDays: Optional(4),
  minQuantity: Optional(10),
  maxQuantity: Optional(10),
  unit: Optional(10),
  lowStockAt: Optional(12),
  status: Optional(12),
});

const UploadResultDto = z.object({
  line: z.number().int(),
  sellerSku: z.string().nullable(),
  matchedBy: z.enum(['sku', 'gtin', 'brand_model']).nullable(),
  variantId: z.string().nullable(),
  sku: z.string().nullable(),
  title: z.string().nullable(),
  categoryId: z.string().nullable(),
  outcome: z.enum(['create', 'update', 'unchanged', 'created', 'updated', 'failed', 'unmatched']),
  offerId: z.string().nullable(),
  problems: z.array(ProblemDto),
});

const TemplateDto = z.object({
  category: z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    active: z.boolean(),
    leaf: z.boolean(),
  }),
  /** Its variant attributes, in order: one template column each. */
  attributes: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      type: z.string(),
      unit: z.string().nullable(),
      options: z.array(z.string()).nullable(),
      required: z.boolean(),
    }),
  ),
});

const FactsDto = z.object({
  variants: z.array(
    z.object({
      variantId: z.string(),
      sku: z.string(),
      productId: z.string(),
      productSlug: z.string(),
      title: z.string(),
      brand: z.string(),
      productStatus: z.enum(['draft', 'active', 'archived']),
      variantStatus: z.enum(['active', 'discontinued']),
      sellable: z.boolean(),
      categoryId: z.string(),
      categoryName: z.string(),
      /** Whether the seller is approved to sell in it (S2). */
      categoryApproved: z.boolean(),
      images: z.object({ ready: z.number().int(), total: z.number().int() }),
      gtin: z.string().nullable(),
      mrpPaise: z.string().nullable(),
      gstRateBps: z.number().int().nullable(),
      problems: z.array(ProblemDto),
    }),
  ),
});

const QueueDto = z.object({
  requests: z.array(
    SellerCategoryDto.extend({
      legalName: z.string(),
      partyStatus: z.enum(['draft', 'in_review', 'verified', 'rejected', 'suspended']),
    }),
  ),
});

const PARTY_STATUSES = ['draft', 'in_review', 'verified', 'rejected', 'suspended'] as const;
const PAYOUT_STATES = [
  'none',
  'created',
  'activated',
  'needs_clarification',
  'suspended',
  'outdated',
] as const;

/** A category in readiness: its id and name (null when gone from the catalogue). */
const ReadinessCategoryDto = z.object({ categoryId: z.string(), name: z.string().nullable() });

/**
 * §3.1 (TD-08b): what the seller has done and what is missing, from the state Network and
 * Commerce keep. Verification is read, never run, here.
 */
const ReadinessDto = z.object({
  /** Eligible (verified, payout account active), a permitted origin and an approved category. */
  ready: z.boolean(),
  /** Null until the business applies. Only the bank account's last four digits are kept (I7). */
  party: z
    .object({
      status: z.enum(PARTY_STATUSES),
      legalName: z.string(),
      panVerified: z.boolean(),
      gstin: z.string().nullable(),
      gstinVerified: z.boolean(),
      registeredAddress: z.boolean(),
      payoutStatus: z.enum(PAYOUT_STATES),
      bankLast4: z.string().nullable(),
    })
    .nullable(),
  categories: z.object({
    approved: z.array(ReadinessCategoryDto),
    requested: z.array(ReadinessCategoryDto),
    /** Rejected or revoked, with Ops' note. */
    refused: z.array(
      ReadinessCategoryDto.extend({
        status: z.enum(['rejected', 'revoked']),
        decisionNote: z.string().nullable(),
      }),
    ),
  }),
  /**
   * Its pickup addresses: each one's place (its city is its coverage, offers.md Q2), whether the
   * carrier has someone to ask for, whether it is a permitted origin (open, with that contact),
   * and its offers on sale by how far their stock counts can be trusted now (offers.md §3.1).
   */
  origins: z.array(
    z.object({
      locationId: z.string(),
      code: z.string(),
      name: z.string(),
      city: z.string(),
      stateCode: z.string(),
      pincode: z.string(),
      status: z.enum(['active', 'closed']),
      pickupContact: z.boolean(),
      permitted: z.boolean(),
      stock: z.object({
        confirmed: z.number().int(),
        stale: z.number().int(),
        unconfirmed: z.number().int(),
        untracked: z.number().int(),
      }),
    }),
  ),
  /** Brands it claimed (supply-chain.md S1), newest first. */
  brands: z.array(
    z.object({ brandId: z.string(), name: z.string(), status: z.enum(BRAND_STATUSES) }),
  ),
  /** The active authorisations it holds of verified brands, with their states (S3). */
  authorisations: z.array(
    z.object({
      brandId: z.string(),
      brand: z.string(),
      role: z.enum(AUTHORISATION_ROLES),
      stateCodes: z.array(z.string()),
      tier: z.string().nullable(),
    }),
  ),
  /**
   * What is left, in the order the seller does it, each with the Seller Hub page that fixes it;
   * a pickup address's own items name it, and `stock_unconfirmed` counts its offers.
   */
  missing: z.array(
    z.object({
      code: z.enum(MISSING_CODES),
      page: z.enum(READINESS_PAGES),
      locationId: z.string().nullable(),
      count: z.number().int().nullable(),
    }),
  ),
});

type Readiness = Awaited<ReturnType<SellerHub['readiness']['of']>>;

const named = ({ row, category }: Readiness['categories'][number]) => ({
  categoryId: row.categoryId,
  name: category?.name ?? null,
});

const readinessOut = (r: Readiness): z.infer<typeof ReadinessDto> => {
  const by = (status: string) => r.categories.filter(({ row }) => row.status === status);
  return {
    ready: r.ready,
    party: r.party && {
      status: r.party.status,
      legalName: r.party.legalName,
      panVerified: r.party.panVerifiedAt !== null,
      gstin: r.party.gstin,
      gstinVerified: r.party.gstinVerifiedAt !== null,
      registeredAddress: r.party.registeredAddress !== null,
      payoutStatus: r.party.payoutStatus,
      bankLast4: r.party.bankLast4,
    },
    categories: {
      approved: by('approved').map(named),
      requested: by('requested').map(named),
      refused: r.categories.flatMap((c) =>
        c.row.status === 'rejected' || c.row.status === 'revoked'
          ? [{ ...named(c), status: c.row.status, decisionNote: c.row.decisionNote }]
          : [],
      ),
    },
    origins: r.origins.map(({ hasPickupContact, ...o }) => ({
      ...o,
      pickupContact: hasPickupContact,
      permitted: isPermittedOrigin({ status: o.status, hasPickupContact }),
    })),
    brands: r.brands.map((b) => ({ brandId: b.id, name: b.name, status: b.status })),
    authorisations: r.held.map((a) => ({
      brandId: a.brandId,
      brand: a.brandName,
      role: a.role,
      stateCodes: a.stateCodes,
      tier: a.tier,
    })),
    missing: r.missing,
  };
};

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

export function registerSellerHubRoutes(app: ZodApp, hub: SellerHub): void {
  const { categories, listings, readiness } = hub;

  app.get(
    '/v1/orgs/:orgId/network/readiness',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'sellerReadiness',
        tags,
        params: OrgParams,
        /** 422 `NOT_A_SELLER` for a business that applied as another kind. */
        response: { 200: ReadinessDto },
      },
    },
    async (request) => readinessOut(await readiness.of(request.params.orgId)),
  );

  app.get(
    '/v1/orgs/:orgId/network/categories',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'sellerCategories',
        tags,
        params: OrgParams,
        response: { 200: z.object({ categories: z.array(SellerCategoryDto) }) },
      },
    },
    async (request) => ({
      categories: (await categories.list(request.params.orgId)).map(({ row, category }) =>
        categoryOut(row, category),
      ),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/network/categories',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'requestSellerCategory',
        tags,
        params: OrgParams,
        body: z.object({
          categoryId: CategoryId,
          note: z.string().trim().max(MAX_REQUEST_NOTE).optional(),
        }),
        response: { 201: SellerCategoryDto },
      },
    },
    async (request, reply) => {
      const { categoryId, note } = request.body;
      const row = await categories.request(
        request.params.orgId,
        categoryId,
        note || null,
        actorOf(request),
      );
      return reply.code(201).send(categoryOut(row, await categories.nameOf(categoryId)));
    },
  );

  app.post(
    '/v1/orgs/:orgId/network/categories/:categoryId/withdraw',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'withdrawSellerCategory',
        tags,
        params: OrgCategoryParams,
        response: { 200: SellerCategoryDto },
      },
    },
    async (request) => {
      const { orgId, categoryId } = request.params;
      const row = await categories.withdraw(orgId, categoryId, actorOf(request));
      return categoryOut(row, await categories.nameOf(categoryId));
    },
  );

  app.get(
    '/v1/orgs/:orgId/listings/template',
    {
      config: OFFERS_READ,
      schema: {
        operationId: 'sellerListingTemplate',
        tags,
        params: OrgParams,
        querystring: z.object({ categoryId: CategoryId }),
        response: { 200: TemplateDto },
      },
    },
    async (request) => {
      const { attributes, ...category } = await listings.template(request.query.categoryId);
      return { category, attributes };
    },
  );

  app.post(
    '/v1/orgs/:orgId/listings/upload',
    {
      config: OFFERS_MANAGE,
      schema: {
        operationId: 'uploadSellerListings',
        tags,
        params: OrgParams,
        body: z.object({
          rows: z.array(UploadRowBody).min(1).max(MAX_UPLOAD_ROWS),
          /** S5: true checks only. */
          dryRun: z.boolean().default(true),
        }),
        response: { 200: z.object({ results: z.array(UploadResultDto) }) },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const results = await listings.upload(
        request.params.orgId,
        request.body.rows,
        request.body.dryRun,
        {
          type: actor.type === 'staff' ? 'staff' : 'user',
          id: actor.id,
          requestId: actor.requestId,
        },
      );
      return { results };
    },
  );

  app.get(
    '/v1/orgs/:orgId/listings/facts',
    {
      config: OFFERS_READ,
      schema: {
        operationId: 'sellerListingFacts',
        tags,
        params: OrgParams,
        response: { 200: FactsDto },
      },
    },
    async (request) => ({
      variants: (await listings.facts(request.params.orgId)).map(
        ({ categoryPath: _path, mrpPaise, ...facts }) => ({
          ...facts,
          mrpPaise: mrpPaise === null ? null : String(mrpPaise),
        }),
      ),
    }),
  );

  app.get(
    '/admin/network/categories',
    {
      config: OPS_READ,
      schema: {
        operationId: 'listSellerCategoryRequests',
        tags,
        querystring: z.object({
          status: z.enum(CATEGORY_APPROVAL_STATUSES).optional(),
          orgId: OrgId.optional(),
        }),
        response: { 200: QueueDto },
      },
    },
    async (request) => ({
      requests: (await categories.queue(request.query)).map(
        ({ row, category, legalName, partyStatus }) => ({
          ...categoryOut(row, category),
          legalName,
          partyStatus,
        }),
      ),
    }),
  );

  app.post(
    '/admin/network/parties/:orgId/categories/:categoryId/decision',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'decideSellerCategory',
        tags,
        params: OrgCategoryParams,
        body: z.object({
          decision: z.enum(CATEGORY_DECISIONS),
          note: z.string().trim().min(3).max(MAX_DECISION_NOTE),
        }),
        response: { 200: SellerCategoryDto },
      },
    },
    async (request) => {
      const { orgId, categoryId } = request.params;
      const row = await categories.decide(
        orgId,
        categoryId,
        request.body.decision,
        request.body.note,
        actorOf(request),
      );
      return categoryOut(row, await categories.nameOf(categoryId));
    },
  );
}
