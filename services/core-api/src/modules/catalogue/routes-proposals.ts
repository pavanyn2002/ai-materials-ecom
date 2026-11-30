// Product proposals over HTTP (docs/design/marketplace-operations.md §4, M4): a seller's owner
// proposes from Seller Hub, sees and withdraws its own; Ops work the queue. Only a seller
// organisation proposes, acting on itself.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { AttributeValues, CategoryId, Slug, When } from './dto';
import type { Proposal } from './proposals';
import { HSN, MAX_IMAGES, PROPOSAL_PHOTOS_CEILING } from './rules';
import type { CatalogueService } from './service';

const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const SELLER = {
  auth: { permission: 'org:offers:manage', kinds: ['user'], orgScoped: true },
} as const;
const tags = ['catalogue'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const ProposalId = z.string().regex(new RegExp(`^cpr_${ULID}$`), 'a proposal id');
const OrgParams = z.object({ orgId: z.string().regex(new RegExp(`^org_${ULID}$`)) });
const STATUSES = ['open', 'accepted', 'rejected', 'withdrawn'] as const;
const MediaId = z.string().regex(new RegExp(`^med_${ULID}$`), 'a media id');

const ProposalBody = z.object({
  title: z.string().trim().min(2).max(200),
  /** As long as an upload row's (seller-hub.md S4), so any unmatched row can be proposed. */
  brand: z.string().trim().min(1).max(120),
  model: z.string().trim().min(1).max(200),
  categoryId: CategoryId.optional(),
  hsn: z.string().regex(HSN, 'an HSN code').optional(),
  gtin: z
    .string()
    .regex(/^\d{8,14}$/, 'a GTIN of 8 to 14 digits')
    .optional(),
  note: z.string().trim().max(500).optional(),
  /** The seller's own product photos (operations-gaps.md §3). */
  photoIds: z.array(MediaId).max(PROPOSAL_PHOTOS_CEILING).optional(),
  /** The product's details, held to `categoryId`'s schema (listing-extraction.md E3). */
  attributes: AttributeValues.optional(),
  /**
   * FG-04: the BIS licence (`CM/L-…`) or registration (`R-…`) and its last day; needed when the
   * category is under a BIS Quality Control Order (catalogue.md I4).
   */
  bisNumber: z.string().trim().min(1).max(40).optional(),
  bisValidUntil: z.iso.date().optional(),
  /** The AI suggestion the proposal began as (E4) and the fields kept as it drafted them. */
  ai: z
    .object({
      callId: z.string().regex(new RegExp(`^aic_${ULID}$`), 'an AI call id'),
      fields: z
        .array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/))
        .max(64)
        .default([]),
    })
    .optional(),
});

const ProposalDto = z.object({
  id: z.string(),
  sellerOrgId: z.string(),
  title: z.string(),
  brand: z.string(),
  model: z.string(),
  categoryId: z.string().nullable(),
  hsn: z.string().nullable(),
  gtin: z.string().nullable(),
  note: z.string().nullable(),
  /** The seller's photos; Ops read them through Media (staff with catalogue:manage). */
  photoIds: z.array(z.string()),
  /** The product's details as the seller sent them (listing-extraction.md E3). */
  attributes: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
  ),
  /** The AI suggestion it began as, labelled for Ops (R2 plan §5.1); null when typed. */
  ai: z
    .object({
      aiGenerated: z.literal(true),
      callId: z.string(),
      model: z.string(),
      promptVersion: z.string(),
      /** The fields the seller kept as drafted; the others the seller typed or changed. */
      fields: z.array(z.string()),
    })
    .nullable(),
  /** FG-04: the BIS licence or registration and its last day, as the seller gave them. */
  bisNumber: z.string().nullable(),
  bisValidUntil: z.iso.date().nullable(),
  status: z.enum(STATUSES),
  /** The draft product it became. */
  productId: z.string().nullable(),
  decisionNote: z.string().nullable(),
  decidedAt: When.nullable(),
  createdAt: When,
});

const proposalOut = (p: Proposal): z.infer<typeof ProposalDto> => ({
  id: p.id,
  sellerOrgId: p.sellerOrgId,
  title: p.title,
  brand: p.brand,
  model: p.model,
  categoryId: p.categoryId,
  hsn: p.hsn,
  gtin: p.gtin,
  note: p.note,
  photoIds: p.photoIds,
  attributes: p.attributes,
  ai: p.aiCallId
    ? {
        aiGenerated: true as const,
        callId: p.aiCallId,
        model: p.aiModel ?? '',
        promptVersion: p.aiPromptVersion ?? '',
        fields: p.aiFields,
      }
    : null,
  bisNumber: p.bisNumber,
  bisValidUntil: p.bisValidUntil,
  status: p.status,
  productId: p.productId,
  decisionNote: p.decisionNote,
  decidedAt: p.decidedAt?.toISOString() ?? null,
  createdAt: p.createdAt.toISOString(),
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

/** Only a seller organisation proposes products (seller-hub.md Q6). */
function sellerActor(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user' || principal.activeOrg?.kind !== 'seller') {
    throw new AppError('NOT_A_SELLER', 403, 'Only sellers propose products.');
  }
  return actorOf(request);
}

export function registerProposalRoutes(app: ZodApp, catalogue: CatalogueService): void {
  const { proposals } = catalogue;

  app.post(
    '/v1/orgs/:orgId/proposals',
    {
      config: SELLER,
      schema: {
        operationId: 'proposeProduct',
        tags,
        params: OrgParams,
        body: ProposalBody,
        response: { 201: ProposalDto },
      },
    },
    async (request, reply) => {
      const actor = sellerActor(request);
      const row = await proposals.submit(request.params.orgId, request.body, actor);
      return reply.code(201).send(proposalOut(row));
    },
  );

  app.get(
    '/v1/orgs/:orgId/proposals',
    {
      config: SELLER,
      schema: {
        operationId: 'listMyProposals',
        tags,
        params: OrgParams,
        response: { 200: z.object({ proposals: z.array(ProposalDto) }) },
      },
    },
    async (request) => {
      sellerActor(request);
      return { proposals: (await proposals.ofSeller(request.params.orgId)).map(proposalOut) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/proposals/:id/withdraw',
    {
      config: SELLER,
      schema: {
        operationId: 'withdrawMyProposal',
        tags,
        params: OrgParams.extend({ id: ProposalId }),
        response: { 200: ProposalDto },
      },
    },
    async (request) =>
      proposalOut(
        await proposals.withdraw(request.params.orgId, request.params.id, sellerActor(request)),
      ),
  );

  app.get(
    '/admin/catalogue/proposals',
    {
      config: READ,
      schema: {
        operationId: 'listCatalogueProposals',
        tags,
        querystring: z.object({ status: z.enum(STATUSES).optional() }),
        response: { 200: z.object({ proposals: z.array(ProposalDto) }) },
      },
    },
    async (request) => ({
      proposals: (await proposals.list(request.query.status)).map(proposalOut),
    }),
  );

  app.get(
    '/admin/catalogue/proposals/:id',
    {
      config: READ,
      schema: {
        operationId: 'getCatalogueProposal',
        tags,
        params: z.object({ id: ProposalId }),
        response: { 200: ProposalDto },
      },
    },
    async (request) => proposalOut(await proposals.get(request.params.id)),
  );

  app.post(
    '/admin/catalogue/proposals/:id/accept',
    {
      config: MANAGE,
      schema: {
        operationId: 'acceptCatalogueProposal',
        tags,
        params: z.object({ id: ProposalId }),
        /** The draft product's leaf category, slug and HSN; Ops complete it through the import. */
        body: z.object({
          categoryId: CategoryId,
          slug: Slug,
          hsn: z.string().regex(HSN, 'an HSN code'),
          title: z.string().trim().min(3).max(200).optional(),
          /** Ops' spelling of the brand, at most a product's 100 characters. */
          brand: z.string().trim().max(100).optional(),
          note: z.string().trim().max(500).optional(),
          /** The proposal's photos that become the product's images, in order (O5). */
          // They become the product's images: at most a product's.
          imageIds: z.array(MediaId).max(MAX_IMAGES).optional(),
        }),
        response: { 200: ProposalDto },
      },
    },
    async (request) =>
      proposalOut(await proposals.accept(request.params.id, request.body, actorOf(request))),
  );

  app.post(
    '/admin/catalogue/proposals/:id/reject',
    {
      config: MANAGE,
      schema: {
        operationId: 'rejectCatalogueProposal',
        tags,
        params: z.object({ id: ProposalId }),
        body: z.object({ note: z.string().trim().min(3).max(500) }),
        response: { 200: ProposalDto },
      },
    },
    async (request) =>
      proposalOut(await proposals.reject(request.params.id, request.body.note, actorOf(request))),
  );
}
