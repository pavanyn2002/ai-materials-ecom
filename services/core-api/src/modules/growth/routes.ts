// Growth's routes (docs/design/growth.md §4): a person's own code and the referrals it made, an
// organisation's (trade account's or vendor's) code and points, using a code within a week of
// joining, redeeming points as an owned coupon; Ops' review of referrals and the programme.
import { requirePrincipal } from '@platform/authz';
import { Paise, PositivePaise, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { settingsActorOf } from '../settings';
import { REFERRAL_CODE, REFERRAL_KINDS, REFERRAL_STATUSES, type ReferralKind } from './rules';
import type { Referral } from './schema';
import type { CodeOwner, Growth } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const ORG_READ = { auth: { permission: 'org:read', orgScoped: true } } as const;
const ORG_MANAGE = { auth: { permission: 'org:manage', orgScoped: true } } as const;
const STAFF_READ = { auth: { permission: 'growth:read', kinds: ['staff'] } } as const;
const STAFF_MANAGE = { auth: { permission: 'growth:manage', kinds: ['staff'] } } as const;
const tags = ['growth'];

const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const OrgParams = z.object({ orgId: Id('org') });
const When = z.iso.datetime();
const ClaimBody = z.object({
  code: z.string().trim().toUpperCase().regex(REFERRAL_CODE, 'an 8-character referral code'),
});

const ReferralDto = z.object({
  id: z.string(),
  kind: z.enum(REFERRAL_KINDS),
  status: z.enum(REFERRAL_STATUSES),
  createdAt: When,
  updatedAt: When,
});
const CodeDto = z.object({
  code: z.string(),
  kind: z.enum(REFERRAL_KINDS),
  /** The people or organisations it referred: states only, nothing about who they are. */
  referrals: z.array(ReferralDto),
  /**
   * What a referral earns now (G6): a coupon worth `rewardPaise` on an order of at least
   * `minOrderPaise` (customers: each of the two; vendors: the referrer), or `points` for each
   * of the two trade accounts. The referred party's first order must reach `qualifyingOrderPaise`.
   */
  terms: z.object({
    rewardPaise: Paise.nullable(),
    minOrderPaise: Paise.nullable(),
    points: z.number().int().nullable(),
    qualifyingOrderPaise: Paise.nullable(),
  }),
});
const SettingsBody = z.object({
  customerRewardPaise: PositivePaise,
  customerMinOrderPaise: Paise,
  vendorRewardPaise: PositivePaise,
  vendorMinOrderPaise: Paise,
  tradeReferralPoints: z.number().int().min(0).max(100_000),
  earnPointsPer100: z.number().int().min(0).max(100),
  pointValuePaise: z.string().regex(/^[1-9]\d{0,3}$/),
  pointsExpiryMonths: z.number().int().min(1).max(60),
  minRedeemPoints: z.number().int().min(1).max(1_000_000),
});
const SettingsDto = SettingsBody.extend({ version: z.number().int() });
const OpsReferralDto = ReferralDto.extend({
  referrerUserId: z.string(),
  referrerOrgId: z.string().nullable(),
  referredUserId: z.string(),
  referredOrgId: z.string().nullable(),
  qualifiedBy: z.string().nullable(),
  referrerCouponId: z.string().nullable(),
  referredCouponId: z.string().nullable(),
  flag: z.string().nullable(),
  voidReason: z.string().nullable(),
  version: z.number().int(),
});

const settingsOut = (s: Awaited<ReturnType<Growth['settings']>>): z.infer<typeof SettingsDto> => ({
  version: s.version,
  customerRewardPaise: String(s.customerRewardPaise),
  customerMinOrderPaise: String(s.customerMinOrderPaise),
  vendorRewardPaise: String(s.vendorRewardPaise),
  vendorMinOrderPaise: String(s.vendorMinOrderPaise),
  tradeReferralPoints: s.tradeReferralPoints,
  earnPointsPer100: s.earnPointsPer100,
  pointValuePaise: String(s.pointValuePaise),
  pointsExpiryMonths: s.pointsExpiryMonths,
  minRedeemPoints: s.minRedeemPoints,
});

const referralOut = (r: Pick<Referral, 'id' | 'kind' | 'status' | 'createdAt' | 'updatedAt'>) => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

const opsOut = (r: Referral): z.infer<typeof OpsReferralDto> => ({
  ...referralOut(r),
  referrerUserId: r.referrerUserId,
  referrerOrgId: r.referrerOrgId,
  referredUserId: r.referredUserId,
  referredOrgId: r.referredOrgId,
  qualifiedBy: r.qualifiedBy,
  referrerCouponId: r.referrerCouponId,
  referredCouponId: r.referredCouponId,
  flag: r.flag,
  voidReason: r.voidReason,
  version: r.version,
});

/** The signed-in person and the organisations they belong to, with their kinds. */
function member(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'People only.');
  return { userId: principal.userId, memberships: principal.memberships };
}

/** Points are a trade account's (§4). */
function tradeOnly(request: FastifyRequest, orgId: string): void {
  if (orgKind(request, orgId) !== 'trade') {
    throw new AppError('POINTS_NOT_FOR_ORG', 409, 'Points are for trade accounts.');
  }
}

/** An organisation's referral kind: trade accounts and vendors take part (§1). */
function orgKind(request: FastifyRequest, orgId: string): ReferralKind {
  const kind = member(request).memberships.find((m) => m.orgId === orgId)?.kind;
  if (kind === 'trade_buyer') return 'trade';
  if (kind === 'vendor') return 'vendor';
  throw new AppError('REFERRAL_NOT_FOR_ORG', 409, 'Referrals are for trade accounts and vendors.');
}

const actorOf = (request: FastifyRequest) => ({
  userId: member(request).userId,
  requestId: request.id,
});

export function registerGrowthRoutes(app: ZodApp, growth: Growth): void {
  async function codeView(owner: CodeOwner) {
    const [code, referrals, s] = await Promise.all([
      growth.codeFor(owner),
      growth.referralsOf(owner),
      growth.settings(),
    ]);
    return {
      code: code.code,
      kind: code.ownerKind,
      referrals: referrals.map(referralOut),
      terms:
        code.ownerKind === 'trade'
          ? {
              rewardPaise: null,
              minOrderPaise: null,
              points: s.tradeReferralPoints,
              qualifyingOrderPaise: String(s.customerMinOrderPaise),
            }
          : code.ownerKind === 'vendor'
            ? {
                rewardPaise: String(s.vendorRewardPaise),
                minOrderPaise: String(s.vendorMinOrderPaise),
                points: null,
                qualifyingOrderPaise: null,
              }
            : {
                rewardPaise: String(s.customerRewardPaise),
                minOrderPaise: String(s.customerMinOrderPaise),
                points: null,
                qualifyingOrderPaise: String(s.customerMinOrderPaise),
              },
    };
  }

  const orgOwner = (request: FastifyRequest, orgId: string): CodeOwner => {
    const kind = orgKind(request, orgId);
    return { kind: kind === 'trade' ? 'trade' : 'vendor', orgId, userId: member(request).userId };
  };

  app.get(
    '/v1/me/referral',
    { config: USER, schema: { operationId: 'myReferral', tags, response: { 200: CodeDto } } },
    async (request) => codeView({ kind: 'customer', userId: member(request).userId }),
  );

  app.post(
    '/v1/me/referral/claim',
    {
      config: USER,
      schema: {
        operationId: 'claimReferral',
        tags,
        body: ClaimBody,
        response: { 200: ReferralDto },
      },
    },
    async (request) => {
      const me = member(request);
      const row = await growth.claim(
        request.body.code,
        {
          kind: 'customer',
          userId: me.userId,
          orgId: null,
          memberOf: me.memberships.map((m) => m.orgId),
        },
        actorOf(request),
      );
      return referralOut(row);
    },
  );

  app.get(
    '/v1/orgs/:orgId/referral',
    {
      config: ORG_READ,
      schema: { operationId: 'orgReferral', tags, params: OrgParams, response: { 200: CodeDto } },
    },
    async (request) => codeView(orgOwner(request, request.params.orgId)),
  );

  app.post(
    '/v1/orgs/:orgId/referral/claim',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'claimOrgReferral',
        tags,
        params: OrgParams,
        body: ClaimBody,
        response: { 200: ReferralDto },
      },
    },
    async (request) => {
      const me = member(request);
      const { orgId } = request.params;
      const row = await growth.claim(
        request.body.code,
        {
          kind: orgKind(request, orgId),
          userId: me.userId,
          orgId,
          memberOf: me.memberships.map((m) => m.orgId),
        },
        actorOf(request),
      );
      return referralOut(row);
    },
  );

  app.get(
    '/v1/orgs/:orgId/points',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgPoints',
        tags,
        params: OrgParams,
        response: {
          200: z.object({
            balance: z.number().int(),
            /** What each point is worth, and the fewest a redemption takes. */
            pointValuePaise: Paise,
            minRedeemPoints: z.number().int(),
            nextExpiry: z.object({ points: z.number().int(), at: When }).nullable(),
            movements: z.array(
              z.object({
                id: z.string(),
                delta: z.number().int(),
                reason: z.string(),
                ref: z.string(),
                expiresAt: When.nullable(),
                createdAt: When,
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      tradeOnly(request, request.params.orgId);
      const p = await growth.points(request.params.orgId);
      return {
        balance: p.balance,
        pointValuePaise: String(p.settings.pointValuePaise),
        minRedeemPoints: p.settings.minRedeemPoints,
        nextExpiry: p.nextExpiry && {
          points: p.nextExpiry.points,
          at: p.nextExpiry.at.toISOString(),
        },
        movements: p.movements.map((m) => ({
          id: m.id,
          delta: m.delta,
          reason: m.reason,
          ref: m.ref,
          expiresAt: m.expiresAt?.toISOString() ?? null,
          createdAt: m.createdAt.toISOString(),
        })),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/points/redeem',
    {
      config: ORG_MANAGE,
      schema: {
        operationId: 'redeemOrgPoints',
        tags,
        params: OrgParams,
        body: z.object({ points: z.number().int().min(1).max(1_000_000) }),
        response: {
          201: z.object({
            couponCode: z.string(),
            points: z.number().int(),
            amountPaise: Paise,
            /** The coupon needs a cart of at least this (G4: points pay at most a fifth). */
            minGoodsPaise: Paise,
            endsAt: When,
          }),
        },
      },
    },
    async (request, reply) => {
      tradeOnly(request, request.params.orgId);
      const done = await growth.redeem(request.params.orgId, request.body.points, actorOf(request));
      return reply.code(201).send({
        couponCode: done.code,
        points: done.points,
        amountPaise: String(done.amountPaise),
        minGoodsPaise: String(done.minGoodsPaise),
        endsAt: done.endsAt.toISOString(),
      });
    },
  );

  app.get(
    '/admin/growth/referrals',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'listReferrals',
        tags,
        querystring: z.object({ status: z.enum(REFERRAL_STATUSES).optional() }),
        response: { 200: z.object({ referrals: z.array(OpsReferralDto) }) },
      },
    },
    async (request) => ({ referrals: (await growth.list(request.query.status)).map(opsOut) }),
  );

  app.post(
    '/admin/growth/referrals/:id/void',
    {
      config: STAFF_MANAGE,
      schema: {
        operationId: 'voidReferral',
        tags,
        params: z.object({ id: Id('rfl') }),
        body: z.object({ reason: z.string().trim().min(3).max(500) }),
        response: { 200: OpsReferralDto },
      },
    },
    async (request) =>
      opsOut(await growth.void(request.params.id, request.body.reason, staffActor(request))),
  );

  app.post(
    '/admin/growth/referrals/:id/approve',
    {
      config: STAFF_MANAGE,
      schema: {
        operationId: 'approveReferral',
        tags,
        params: z.object({ id: Id('rfl') }),
        response: { 200: OpsReferralDto },
      },
    },
    async (request) => opsOut(await growth.approve(request.params.id, staffActor(request))),
  );

  app.get(
    '/admin/growth/settings',
    {
      config: STAFF_READ,
      schema: { operationId: 'growthSettings', tags, response: { 200: SettingsDto } },
    },
    async () => settingsOut(await growth.settings()),
  );

  app.put(
    '/admin/growth/settings',
    {
      config: STAFF_MANAGE,
      schema: {
        operationId: 'updateGrowthSettings',
        tags,
        body: SettingsBody.extend({ version: z.number().int().min(0) }),
        response: { 200: SettingsDto },
      },
    },
    async (request) => {
      const { version, ...b } = request.body;
      return settingsOut(
        await growth.updateSettings(
          {
            customerRewardPaise: BigInt(b.customerRewardPaise),
            customerMinOrderPaise: BigInt(b.customerMinOrderPaise),
            vendorRewardPaise: BigInt(b.vendorRewardPaise),
            vendorMinOrderPaise: BigInt(b.vendorMinOrderPaise),
            tradeReferralPoints: b.tradeReferralPoints,
            earnPointsPer100: b.earnPointsPer100,
            pointValuePaise: BigInt(b.pointValuePaise),
            pointsExpiryMonths: b.pointsExpiryMonths,
            minRedeemPoints: b.minRedeemPoints,
          },
          version,
          settingsActorOf(request),
        ),
      );
    },
  );
}

const staffActor = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});
