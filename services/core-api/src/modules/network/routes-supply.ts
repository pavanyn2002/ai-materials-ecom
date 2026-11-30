// Supply-chain routes (docs/design/supply-chain.md §4). A brand's owners claim it, mark its
// restricted lines and authorise distributors and dealers on their own organisation only
// (org-scoped); a partner reads what it holds; a distributor reads the dealers it serves with its
// own prices only; Ops decide brand claims. Every route is rate-limited per person (NET-3).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { GSTIN_PATTERN } from './rules';
import type { NetworkService } from './service';
import type { Authorisation, Brand, ProductFacts } from './supply';
import {
  AUTHORISATION_ROLES,
  BRAND_STATUSES,
  DEALER_TIER,
  GST_STATE_CODE,
  MAX_RESTRICTED_LINES,
  MAX_STATES,
  TRADEMARK_NUMBER,
} from './supply-rules';

/**
 * NET-3: every route is rate-limited per person, not per address (people on mobile networks share
 * addresses): writes about one every two seconds, reads four times that. Authorising a partner
 * looks a GSTIN up, so its limit also bounds probing which GSTINs are registered.
 */
const perPerson = (request: FastifyRequest) => {
  const principal = request.principal as { userId?: string } | null;
  return principal?.userId ? `supply:${principal.userId}` : request.ip;
};
/** NET-3: the writes a person may make a minute on each route. */
export const SUPPLY_WRITES_PER_MINUTE = 30;
const writeLimit = (max: number) => ({ max, timeWindow: '1 minute', keyGenerator: perPerson });
const READ_LIMIT = { max: 120, timeWindow: '1 minute', keyGenerator: perPerson };
const OWNER_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
  rateLimit: READ_LIMIT,
} as const;
const OPS_READ = {
  auth: { permission: 'network:read', kinds: ['staff'] },
  rateLimit: READ_LIMIT,
} as const;
const tags = ['supply-chain'];

const ulid = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const OrgParams = z.object({ orgId: ulid('org') });
const BrandParams = OrgParams.extend({ brandId: ulid('brn') });
const AuthorisationParams = BrandParams.extend({ authorisationId: ulid('bau') });
const Note = z.string().trim().min(3).max(1000);
const When = z.iso.datetime();
const StateCodes = z
  .array(z.string().regex(GST_STATE_CODE, 'a GST state code'))
  .min(1)
  .max(MAX_STATES);

const BrandDto = z.object({
  id: z.string(),
  orgId: z.string(),
  name: z.string(),
  trademarkNumber: z.string(),
  status: z.enum(BRAND_STATUSES),
  restrictedProductIds: z.array(z.string()),
  /** The restricted lines' product pages, for the brand's own screens. */
  restrictedLines: z.array(
    z.object({ productId: z.string(), slug: z.string(), title: z.string() }),
  ),
  statusNote: z.string().nullable(),
  decidedAt: When.nullable(),
  createdAt: When,
});

const AuthorisationDto = z.object({
  id: z.string(),
  brandId: z.string(),
  partner: z.object({
    orgId: z.string(),
    legalName: z.string(),
    gstin: z.string().nullable(),
    kind: z.string(),
  }),
  role: z.enum(AUTHORISATION_ROLES),
  stateCodes: z.array(z.string()),
  tier: z.string().nullable(),
  status: z.enum(['active', 'revoked']),
  createdAt: When,
  revokedAt: When.nullable(),
  revokeNote: z.string().nullable(),
});

const HeldDto = z.object({
  id: z.string(),
  brandId: z.string(),
  brandName: z.string(),
  role: z.enum(AUTHORISATION_ROLES),
  stateCodes: z.array(z.string()),
  tier: z.string().nullable(),
  since: When,
});

const PriceListDto = z.object({
  brandId: z.string(),
  tier: z.string(),
  brandDiscountBps: z.number().int().nullable(),
  products: z.array(z.object({ productId: z.string(), discountBps: z.number().int() })),
});

const ServedDealerDto = z.object({
  brandId: z.string(),
  brandName: z.string(),
  dealer: z.object({ orgId: z.string(), legalName: z.string(), gstin: z.string().nullable() }),
  tier: z.string().nullable(),
  /** The states both the distributor and the dealer are authorised in. */
  stateCodes: z.array(z.string()),
  /** The distributor's own list for the dealer's tier; null when it has none (list prices). */
  priceList: PriceListDto.nullable(),
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

const brandOut = (
  b: Brand,
  facts: ReadonlyMap<string, ProductFacts>,
): z.infer<typeof BrandDto> => ({
  id: b.id,
  orgId: b.orgId,
  name: b.name,
  trademarkNumber: b.trademarkNumber,
  status: b.status,
  restrictedProductIds: b.restrictedProductIds,
  restrictedLines: b.restrictedProductIds.flatMap((productId) => {
    const product = facts.get(productId);
    return product ? [{ productId, slug: product.slug, title: product.title }] : [];
  }),
  statusNote: b.statusNote,
  decidedAt: iso(b.decidedAt),
  createdAt: b.createdAt.toISOString(),
});

const authorisationOut = (a: Authorisation): z.infer<typeof AuthorisationDto> => ({
  id: a.id,
  brandId: a.brandId,
  partner: { orgId: a.partnerOrgId, ...a.partner },
  role: a.role,
  stateCodes: a.stateCodes,
  tier: a.tier,
  status: a.status,
  createdAt: a.createdAt.toISOString(),
  revokedAt: iso(a.revokedAt),
  revokeNote: a.revokeNote,
});

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

export function registerSupplyRoutes(
  app: ZodApp,
  network: NetworkService,
  writesPerMinute = SUPPLY_WRITES_PER_MINUTE,
): void {
  const { supply } = network;
  const WRITE_LIMIT = writeLimit(writesPerMinute);
  const OWNER_MANAGE = {
    auth: { permission: 'org:network:manage', kinds: ['user'], orgScoped: true },
    rateLimit: WRITE_LIMIT,
  } as const;
  const OPS_MANAGE = {
    auth: { permission: 'network:manage', kinds: ['staff'] },
    rateLimit: WRITE_LIMIT,
  } as const;
  /** Brands out, with their restricted lines' pages read once. */
  const brandsOut = async (brands: readonly Brand[]) => {
    const facts = await supply.lineFacts([
      ...new Set(brands.flatMap((b) => b.restrictedProductIds)),
    ]);
    return brands.map((b) => brandOut(b, facts));
  };
  const oneOut = async (brand: Brand) => (await brandsOut([brand]))[0]!;

  app.get(
    '/v1/orgs/:orgId/brands',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'listOwnBrands',
        tags,
        params: OrgParams,
        response: { 200: z.object({ brands: z.array(BrandDto) }) },
      },
    },
    async (request) => ({
      brands: await brandsOut(await supply.brandsOf(request.params.orgId)),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/brands',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'claimBrand',
        tags,
        params: OrgParams,
        body: z.object({
          name: z.string().trim().min(2).max(80),
          trademarkNumber: z.string().regex(TRADEMARK_NUMBER, 'a trade mark number'),
        }),
        response: { 201: BrandDto },
      },
    },
    async (request, reply) => {
      const brand = await supply.claimBrand(request.params.orgId, request.body, actorOf(request));
      return reply.code(201).send(await oneOut(brand));
    },
  );

  app.put(
    '/v1/orgs/:orgId/brands/:brandId/restricted-lines',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'setRestrictedLines',
        tags,
        params: BrandParams,
        body: z.object({ productIds: z.array(ulid('prd')).max(MAX_RESTRICTED_LINES) }),
        response: { 200: BrandDto },
      },
    },
    async (request) =>
      oneOut(
        await supply.setRestrictedLines(
          request.params.orgId,
          request.params.brandId,
          request.body.productIds,
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/brands/:brandId/authorisations',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'listBrandAuthorisations',
        tags,
        params: BrandParams,
        response: { 200: z.object({ authorisations: z.array(AuthorisationDto) }) },
      },
    },
    async (request) => ({
      authorisations: (
        await supply.authorisationsOf(request.params.orgId, request.params.brandId)
      ).map(authorisationOut),
    }),
  );

  app.post(
    '/v1/orgs/:orgId/brands/:brandId/authorisations',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'authoriseBrandPartner',
        tags,
        params: BrandParams,
        body: z.object({
          gstin: z.string().regex(GSTIN_PATTERN, 'a GSTIN'),
          role: z.enum(AUTHORISATION_ROLES),
          stateCodes: StateCodes,
          /** Dealers only: the tier distributors' B2B lists price it at. */
          tier: z.string().regex(DEALER_TIER, 'a tier name').nullable().optional(),
        }),
        response: { 201: AuthorisationDto },
      },
    },
    async (request, reply) => {
      const saved = await supply.authorise(
        request.params.orgId,
        request.params.brandId,
        request.body,
        actorOf(request),
      );
      return reply.code(201).send(authorisationOut(saved));
    },
  );

  app.post(
    '/v1/orgs/:orgId/brands/:brandId/authorisations/:authorisationId/revoke',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'revokeBrandAuthorisation',
        tags,
        params: AuthorisationParams,
        body: z.object({ note: Note }),
        response: { 200: AuthorisationDto },
      },
    },
    async (request) =>
      authorisationOut(
        await supply.revoke(
          request.params.orgId,
          request.params.brandId,
          request.params.authorisationId,
          request.body.note,
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/supply/authorisations',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'listHeldAuthorisations',
        tags,
        params: OrgParams,
        response: { 200: z.object({ authorisations: z.array(HeldDto) }) },
      },
    },
    async (request) => ({
      authorisations: (await supply.heldBy(request.params.orgId)).map((a) => ({
        id: a.id,
        brandId: a.brandId,
        brandName: a.brandName,
        role: a.role,
        stateCodes: a.stateCodes,
        tier: a.tier,
        since: a.createdAt.toISOString(),
      })),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/supply/dealers',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'listServedDealers',
        tags,
        params: OrgParams,
        response: { 200: z.object({ dealers: z.array(ServedDealerDto) }) },
      },
    },
    async (request) => ({ dealers: await supply.dealersOf(request.params.orgId) }),
  );

  app.get(
    '/admin/network/brands',
    {
      config: OPS_READ,
      schema: {
        operationId: 'opsListBrands',
        tags,
        querystring: z.object({ status: z.enum(BRAND_STATUSES).optional() }),
        response: {
          200: z.object({
            brands: z.array(z.object({ brand: BrandDto, ownerName: z.string() })),
          }),
        },
      },
    },
    async (request) => {
      const rows = await supply.opsBrands(request.query.status);
      const brands = await brandsOut(rows.map((r) => r.brand));
      return { brands: rows.map((r, i) => ({ brand: brands[i]!, ownerName: r.ownerName })) };
    },
  );

  app.post(
    '/admin/network/brands/:brandId/decision',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'opsDecideBrand',
        tags,
        params: z.object({ brandId: ulid('brn') }),
        body: z.object({ decision: z.enum(['approve', 'reject', 'revoke']), note: Note }),
        response: { 200: BrandDto },
      },
    },
    async (request) =>
      oneOut(
        await supply.decideBrand(
          request.params.brandId,
          request.body.decision,
          request.body.note,
          actorOf(request),
        ),
      ),
  );
}
