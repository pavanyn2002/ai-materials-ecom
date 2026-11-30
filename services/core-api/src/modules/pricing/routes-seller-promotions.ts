// A seller's own promotions in Seller Hub (docs/design/seller-promotions.md §6): organisation-
// scoped routes, so a seller reads and runs only its own (S6). Reading takes `org:orders:read` as
// its offers do; writing and running them `org:offers:manage`, since a discount is a price
// decision. Each change is audited by the service; another seller's promotion looks absent, and a
// promotion may name only the seller's own offers.
import { requirePrincipal } from '@platform/authz';
import { Paise, PositivePaise, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { COUPON_CODE, MAX_BENEFIT_BPS, PROMOTION_STATUSES } from './promotion-rules';
import type { Promotion } from './promotion-schema';
import type { PromotionInput, PromotionOwner, Promotions, PromotionView } from './promotions';
import {
  MAX_SELLER_SCOPE_OFFERS,
  SELLER_PROMOTION_KINDS,
  sellerCodePrefix,
} from './seller-promotion-rules';

// People only, as Seller Hub's other routes (routes-proposals.ts): never an API key or a service.
const READ = { auth: { permission: 'org:orders:read', orgScoped: true, kinds: ['user'] } } as const;
const MANAGE = {
  auth: { permission: 'org:offers:manage', orgScoped: true, kinds: ['user'] },
} as const;
const tags = ['seller-promotions'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const When = z.iso.datetime();
const OrgParams = z.object({ orgId: z.string().regex(new RegExp(`^org_${ULID}$`)) });
const Params = OrgParams.extend({ id: z.string().regex(new RegExp(`^prm_${ULID}$`)) });
const Benefit = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('percent'),
    bps: z.number().int().min(1).max(MAX_BENEFIT_BPS),
    capPaise: PositivePaise.nullable(),
  }),
  z.object({ kind: z.literal('amount'), paise: PositivePaise }),
]);
const Input = z.object({
  name: z.string().trim().min(3).max(80),
  kind: z.enum(SELLER_PROMOTION_KINDS),
  code: z.string().trim().toUpperCase().regex(COUPON_CODE).nullable(),
  /** Off the value before GST (S3); a percentage may be capped. */
  benefit: Benefit,
  /** The least value before GST of the covered goods in a cart. */
  minGoodsPaise: Paise,
  /** The seller's own offers it covers; empty for all of them. */
  offerIds: z.array(z.string().regex(new RegExp(`^cpi_${ULID}$`))).max(MAX_SELLER_SCOPE_OFFERS),
  startsAt: When,
  endsAt: When,
  /** The most the seller gives away with it, before GST. */
  budgetPaise: PositivePaise,
  perCustomer: z.number().int().min(1).max(100),
  totalUses: z.number().int().min(1).max(10_000_000).nullable(),
});
const Dto = Input.extend({
  id: z.string(),
  sellerOrgId: z.string(),
  code: z.string().nullable(),
  status: z.enum(PROMOTION_STATUSES),
  reservedPaise: Paise,
  spentPaise: Paise,
  uses: z.number().int(),
  version: z.number().int(),
  createdAt: When,
});

const inputOf = (body: z.infer<typeof Input>): PromotionInput => ({
  name: body.name,
  kind: body.kind,
  code: body.code,
  benefit:
    body.benefit.kind === 'percent'
      ? {
          kind: 'percent',
          bps: body.benefit.bps,
          capPaise: body.benefit.capPaise === null ? null : BigInt(body.benefit.capPaise),
        }
      : { kind: 'amount', paise: BigInt(body.benefit.paise) },
  minGoodsPaise: BigInt(body.minGoodsPaise),
  scope: body.offerIds.length > 0 ? { offers: [...body.offerIds] } : {},
  startsAt: new Date(body.startsAt),
  endsAt: new Date(body.endsAt),
  budgetPaise: BigInt(body.budgetPaise),
  perCustomer: body.perCustomer,
  totalUses: body.totalUses,
  ownerRef: null,
});

const out = (p: Promotion | PromotionView): z.infer<typeof Dto> => ({
  id: p.id,
  sellerOrgId: p.sellerOrgId ?? '',
  name: p.name,
  kind: p.kind === 'coupon' ? 'coupon' : 'automatic',
  code: p.code,
  benefit:
    p.benefitKind === 'percent'
      ? { kind: 'percent', bps: p.benefitBps!, capPaise: p.capPaise?.toString() ?? null }
      : { kind: 'amount', paise: (p.benefitPaise ?? 0n).toString() },
  minGoodsPaise: p.minGoodsPaise.toString(),
  offerIds: p.scope.offers ?? [],
  startsAt: p.startsAt.toISOString(),
  endsAt: p.endsAt.toISOString(),
  budgetPaise: p.budgetPaise.toString(),
  reservedPaise: p.reservedPaise.toString(),
  spentPaise: p.spentPaise.toString(),
  perCustomer: p.perCustomer,
  totalUses: p.totalUses,
  status: p.status,
  uses: p.uses,
  version: p.version,
  createdAt: p.createdAt.toISOString(),
});

export interface SellerPromotionRouteDeps {
  promotions: Promotions;
  /** S2: of these offers, the ones that are the seller's own (Commerce's, wired in app.ts). */
  ownOffers(sellerOrgId: string, offerIds: readonly string[]): Promise<ReadonlySet<string>>;
}

export function registerSellerPromotionRoutes(app: ZodApp, deps: SellerPromotionRouteDeps): void {
  const { promotions } = deps;
  const owner = (orgId: string): PromotionOwner => ({ funder: 'seller', sellerOrgId: orgId });
  const actorOf = (request: FastifyRequest) => ({
    userId: (requirePrincipal(request) as { userId: string }).userId,
    requestId: request.id,
  });
  /** S2: every offer named is the seller's own; another's is refused by name. */
  async function checked(orgId: string, body: z.infer<typeof Input>): Promise<PromotionInput> {
    const own = await deps.ownOffers(orgId, body.offerIds);
    const others = body.offerIds.filter((id) => !own.has(id));
    if (others.length > 0) {
      throw new AppError('PROMOTION_INVALID', 422, 'A promotion covers only your own offers.', {
        offerIds: others,
      });
    }
    return inputOf(body);
  }

  app.get(
    '/v1/orgs/:orgId/promotions',
    {
      config: READ,
      schema: {
        operationId: 'sellerPromotions',
        tags,
        params: OrgParams,
        response: {
          200: z.object({
            /** S8: the four characters the seller's coupon codes start with. */
            codePrefix: z.string(),
            promotions: z.array(Dto),
          }),
        },
      },
    },
    async (request) => ({
      codePrefix: sellerCodePrefix(request.params.orgId),
      promotions: (await promotions.listOfSeller(request.params.orgId)).map(out),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/promotions/:id',
    {
      config: READ,
      schema: { operationId: 'sellerPromotion', tags, params: Params, response: { 200: Dto } },
    },
    async (request) => out(await promotions.get(request.params.id, owner(request.params.orgId))),
  );

  app.post(
    '/v1/orgs/:orgId/promotions',
    {
      config: MANAGE,
      schema: {
        operationId: 'createSellerPromotion',
        tags,
        params: OrgParams,
        body: Input,
        response: { 201: Dto },
      },
    },
    async (request, reply) => {
      const { orgId } = request.params;
      const input = await checked(orgId, request.body);
      return reply
        .code(201)
        .send(out(await promotions.create(input, actorOf(request), owner(orgId))));
    },
  );

  app.put(
    '/v1/orgs/:orgId/promotions/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateSellerPromotion',
        tags,
        params: Params,
        body: Input.extend({ version: z.number().int().min(1) }),
        response: { 200: Dto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      const { version, ...body } = request.body;
      const input = await checked(orgId, body);
      return out(await promotions.update(id, input, version, actorOf(request), owner(orgId)));
    },
  );

  app.post(
    '/v1/orgs/:orgId/promotions/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'moveSellerPromotion',
        tags,
        params: Params,
        body: z.object({
          move: z.enum(['activate', 'pause', 'resume', 'end']),
          version: z.number().int().min(1),
        }),
        response: { 200: Dto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      return out(
        await promotions.move(
          id,
          request.body.move,
          request.body.version,
          actorOf(request),
          owner(orgId),
        ),
      );
    },
  );
}
