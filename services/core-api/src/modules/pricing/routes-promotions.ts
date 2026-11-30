// Promotions for Ops (docs/design/promotions.md §6): staff only; reading needs pricing:read,
// writing and running them promotions:manage, each change audited by the service.
import { requirePrincipal } from '@platform/authz';
import { Paise, PositivePaise, type FastifyRequest, type ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  COUPON_CODE,
  EMI_TENURES_CEILING,
  MAX_BENEFIT_BPS,
  PROMOTION_KINDS,
  PROMOTION_STATUSES,
} from './promotion-rules';
import type { Promotion } from './promotion-schema';
import type { PromotionInput, Promotions, PromotionView } from './promotions';

const READ = { auth: { permission: 'pricing:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'promotions:manage', kinds: ['staff'] } } as const;
const tags = ['promotions'];

const When = z.iso.datetime();
const Params = z.object({ id: z.string().regex(/^prm_[0-9A-HJKMNP-TV-Z]{26}$/) });
const Scope = z.object({
  categories: z
    .array(z.string().regex(/^cat_[0-9A-HJKMNP-TV-Z]{26}$/))
    .max(50)
    .optional(),
  brands: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
});
const Benefit = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('percent'),
    bps: z.number().int().min(1).max(MAX_BENEFIT_BPS),
    capPaise: PositivePaise.nullable(),
  }),
  z.object({ kind: z.literal('amount'), paise: PositivePaise }),
  /** No-cost EMI (financing.md §4): the interest of the plan lengths it covers. */
  z.object({
    kind: z.literal('subvention'),
    /**
     * From 3, 6, 9, 12, 18 and 24 months, each once, at most `pricing.promotions.max_emi_tenures`
     * (checked with the rest of the terms).
     */
    tenures: z.array(z.number().int().min(1).max(60)).min(1).max(EMI_TENURES_CEILING),
  }),
]);
const Input = z.object({
  name: z.string().trim().min(3).max(80),
  kind: z.enum(PROMOTION_KINDS),
  code: z.string().trim().toUpperCase().regex(COUPON_CODE).nullable(),
  benefit: Benefit,
  minGoodsPaise: Paise,
  scope: Scope,
  startsAt: When,
  endsAt: When,
  budgetPaise: PositivePaise,
  perCustomer: z.number().int().min(1).max(100),
  totalUses: z.number().int().min(1).max(10_000_000).nullable(),
  ownerRef: z
    .string()
    .regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/)
    .nullable(),
});
const Dto = Input.extend({
  id: z.string(),
  code: z.string().nullable(),
  status: z.enum(PROMOTION_STATUSES),
  reservedPaise: Paise,
  spentPaise: Paise,
  uses: z.number().int(),
  version: z.number().int(),
  createdBy: z.string(),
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
      : body.benefit.kind === 'subvention'
        ? { kind: 'subvention', tenures: [...body.benefit.tenures] }
        : { kind: 'amount', paise: BigInt(body.benefit.paise) },
  minGoodsPaise: BigInt(body.minGoodsPaise),
  scope: {
    ...(body.scope.categories ? { categories: body.scope.categories } : {}),
    ...(body.scope.brands ? { brands: body.scope.brands } : {}),
  },
  startsAt: new Date(body.startsAt),
  endsAt: new Date(body.endsAt),
  budgetPaise: BigInt(body.budgetPaise),
  perCustomer: body.perCustomer,
  totalUses: body.totalUses,
  ownerRef: body.ownerRef,
});

const out = (p: Promotion | PromotionView): z.infer<typeof Dto> => ({
  id: p.id,
  name: p.name,
  kind: p.kind,
  code: p.code,
  benefit:
    p.benefitKind === 'percent'
      ? { kind: 'percent', bps: p.benefitBps!, capPaise: p.capPaise?.toString() ?? null }
      : p.benefitKind === 'subvention'
        ? { kind: 'subvention', tenures: p.emiTenures ?? [] }
        : { kind: 'amount', paise: p.benefitPaise!.toString() },
  minGoodsPaise: p.minGoodsPaise.toString(),
  scope: p.scope,
  startsAt: p.startsAt.toISOString(),
  endsAt: p.endsAt.toISOString(),
  budgetPaise: p.budgetPaise.toString(),
  reservedPaise: p.reservedPaise.toString(),
  spentPaise: p.spentPaise.toString(),
  perCustomer: p.perCustomer,
  totalUses: p.totalUses,
  ownerRef: p.ownerRef,
  status: p.status,
  uses: p.uses,
  version: p.version,
  createdBy: p.createdBy,
  createdAt: p.createdAt.toISOString(),
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerPromotionRoutes(app: ZodApp, promotions: Promotions): void {
  app.get(
    '/v1/me/coupons',
    {
      config: { auth: { authenticated: true, kinds: ['user'] } },
      schema: {
        operationId: 'myCoupons',
        tags,
        response: {
          200: z.object({
            /** The person's own coupons still to use: typed in the cart like any code. */
            coupons: z.array(
              z.object({
                code: z.string(),
                name: z.string(),
                amountPaise: Paise,
                minGoodsPaise: Paise,
                endsAt: When,
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      coupons: (await promotions.ownedBy(actorOf(request).userId)).map((c) => ({
        code: c.code!,
        name: c.name,
        amountPaise: (c.benefitPaise ?? 0n).toString(),
        minGoodsPaise: c.minGoodsPaise.toString(),
        endsAt: c.endsAt.toISOString(),
      })),
    }),
  );

  app.get(
    '/admin/pricing/promotions',
    {
      config: READ,
      schema: {
        operationId: 'listPromotions',
        tags,
        /** Reward coupons (one customer's each, from referrals and points) are listed apart. */
        querystring: z.object({ owned: z.enum(['true', 'false']).optional() }),
        response: { 200: z.object({ promotions: z.array(Dto) }) },
      },
    },
    async (request) => ({
      promotions: (await promotions.list({ owned: request.query.owned === 'true' })).map(out),
    }),
  );

  app.get(
    '/admin/pricing/promotions/:id',
    {
      config: READ,
      schema: { operationId: 'getPromotion', tags, params: Params, response: { 200: Dto } },
    },
    async (request) => out(await promotions.get(request.params.id)),
  );

  app.post(
    '/admin/pricing/promotions',
    {
      config: MANAGE,
      schema: {
        operationId: 'createPromotion',
        tags,
        body: Input,
        response: { 201: Dto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(out(await promotions.create(inputOf(request.body), actorOf(request)))),
  );

  app.put(
    '/admin/pricing/promotions/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updatePromotion',
        tags,
        params: Params,
        body: Input.extend({ version: z.number().int().min(1) }),
        response: { 200: Dto },
      },
    },
    async (request) => {
      const { version, ...body } = request.body;
      return out(
        await promotions.update(request.params.id, inputOf(body), version, actorOf(request)),
      );
    },
  );

  // S8 (seller-promotions.md): Ops end a seller's promotion, with a reason; nothing else.
  app.post(
    '/admin/pricing/seller-promotions/:id/end',
    {
      config: MANAGE,
      schema: {
        operationId: 'endSellerPromotion',
        tags,
        params: Params,
        body: z.object({ reason: z.string().trim().min(3).max(500) }),
        response: {
          200: z.object({
            id: z.string(),
            status: z.enum(PROMOTION_STATUSES),
            version: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      const ended = await promotions.endForSeller(
        request.params.id,
        request.body.reason,
        actorOf(request),
      );
      return { id: ended.id, status: ended.status, version: ended.version };
    },
  );

  app.post(
    '/admin/pricing/promotions/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'movePromotion',
        tags,
        params: Params,
        body: z.object({
          move: z.enum(['activate', 'pause', 'resume', 'end']),
          version: z.number().int().min(1),
        }),
        response: { 200: Dto },
      },
    },
    async (request) =>
      out(
        await promotions.move(
          request.params.id,
          request.body.move,
          request.body.version,
          actorOf(request),
        ),
      ),
  );
}
