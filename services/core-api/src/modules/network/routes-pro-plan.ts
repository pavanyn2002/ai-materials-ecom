// The Pro subscription's routes (docs/design/pro-subscription.md §4): the business's plan for its
// members, the trial, subscribing and cancelling for its owners (Pro's money permissions), the
// seats Identity asks for, and Ops' plan page. Every route is rate-limited.
import { requirePrincipal } from '@platform/authz';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  Paise,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { settingsActorOf } from '../settings';
import type { PlanSettings, PlanState, ProActor, ProPlan } from './pro-plan';
import { TEAM_CAP } from './pro-settings';

const LIMIT = { max: 30, timeWindow: '1 minute' } as const;
const READ_LIMIT = { max: 120, timeWindow: '1 minute' } as const;
const PLAN_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
  rateLimit: READ_LIMIT,
} as const;
const PLAN_MANAGE = {
  auth: { permission: 'org:money:manage', kinds: ['user'], orgScoped: true },
  rateLimit: LIMIT,
} as const;
const tags = ['network'];

const OrgParams = z.object({ orgId: z.string().regex(/^org_[0-9A-HJKMNP-TV-Z]{26}$/) });
/** Paise in a request (the Pro plan's settings and the price shown), as up to 13 digits. */
const PaiseIn = z.string().regex(/^\d{1,13}$/);
const When = z.iso.datetime();
const Status = z.enum(['trialing', 'pending', 'authorised', 'active', 'halted', 'cancelled']);

const EntitlementsDto = z.object({
  plan: z.enum(['free', 'pro']),
  seats: z.number().int(),
  advancedTemplates: z.boolean(),
  priority: z.boolean(),
  bulkInvoicing: z.boolean(),
});

const PlanDto = z.object({
  plan: z.enum(['free', 'pro']),
  /**
   * Why Pro now: its trial, what it paid, the grace while a charge is retried (P1), or `included`
   * where the deployment gives every vendor Pro unbilled (platform-mode.md, company).
   */
  basis: z.enum(['trial', 'paid', 'grace', 'included']).nullable(),
  status: Status.nullable(),
  trialAvailable: z.boolean(),
  trialEndsAt: When.nullable(),
  paidThrough: When.nullable(),
  /** The aggregator's page to authorise the mandate, while the subscription waits for it. */
  authUrl: z.string().nullable(),
  /** On sale now with its GST; null until Ops set a price. */
  price: z
    .object({
      taxablePaise: Paise,
      gstRateBps: z.number().int(),
      gstPaise: Paise,
      totalPaise: Paise,
    })
    .nullable(),
  subscribedTotalPaise: Paise.nullable(),
  entitlements: EntitlementsDto,
  charges: z.array(
    z.object({
      chargeId: z.string(),
      invoiceId: z.string(),
      amountPaise: Paise,
      periodStart: When,
      periodEnd: When,
      chargedAt: When,
    }),
  ),
});

const iso = (at: Date | null) => at?.toISOString() ?? null;

const planOut = (s: PlanState): z.infer<typeof PlanDto> => ({
  plan: s.plan,
  basis: s.basis,
  status: s.status,
  trialAvailable: s.trialAvailable,
  trialEndsAt: iso(s.trialEndsAt),
  paidThrough: iso(s.paidThrough),
  authUrl: s.authUrl,
  price: s.price
    ? {
        taxablePaise: s.price.taxablePaise.toString(),
        gstRateBps: s.price.gstRateBps,
        gstPaise: s.price.gstPaise.toString(),
        totalPaise: s.price.totalPaise.toString(),
      }
    : null,
  subscribedTotalPaise: s.subscribedTotalPaise?.toString() ?? null,
  entitlements: s.entitlements,
  charges: s.charges.map((c) => ({
    chargeId: c.chargeId,
    invoiceId: c.invoiceId,
    amountPaise: c.amountPaise.toString(),
    periodStart: c.periodStart.toISOString(),
    periodEnd: c.periodEnd.toISOString(),
    chargedAt: c.chargedAt.toISOString(),
  })),
});

const SettingsDto = z.object({
  monthlyPricePaise: PaiseIn,
  trialDays: z.number().int().min(1).max(90),
  graceDays: z.number().int().min(0).max(14),
  freeSeats: z.number().int().min(1).max(TEAM_CAP),
  proSeats: z.number().int().min(1).max(TEAM_CAP),
});

const settingsOut = (s: PlanSettings): z.infer<typeof SettingsDto> => ({
  ...s,
  monthlyPricePaise: s.monthlyPricePaise.toString(),
});

const actorOf = (request: FastifyRequest): ProActor => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Members only.');
  return { userId: principal.userId, requestId: request.id };
};

export function registerProPlanRoutes(app: ZodApp, pro: ProPlan): void {
  app.get(
    '/v1/orgs/:orgId/network/pro',
    {
      config: PLAN_READ,
      schema: { operationId: 'proPlan', tags, params: OrgParams, response: { 200: PlanDto } },
    },
    async (request) => planOut(await pro.state(request.params.orgId)),
  );

  app.post(
    '/v1/orgs/:orgId/network/pro/trial',
    {
      config: PLAN_MANAGE,
      schema: {
        operationId: 'startProTrial',
        tags,
        params: OrgParams,
        response: { 201: PlanDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(planOut(await pro.startTrial(request.params.orgId, actorOf(request)))),
  );

  app.post(
    '/v1/orgs/:orgId/network/pro/subscribe',
    {
      config: PLAN_MANAGE,
      schema: {
        operationId: 'subscribePro',
        tags,
        params: OrgParams,
        headers: IdempotencyHeaders,
        body: z.object({
          /** The total a month the vendor was shown (P3): 409 `PRICE_CHANGED` otherwise. */
          expectedTotalPaise: PaiseIn,
        }),
        response: { 200: PlanDto },
      },
    },
    async (request) => {
      const key = idempotencyKeyOf(request);
      if (!key) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 400, 'Send an Idempotency-Key.');
      return planOut(
        await pro.subscribe(
          request.params.orgId,
          { expectedTotalPaise: BigInt(request.body.expectedTotalPaise) },
          key,
          actorOf(request),
        ),
      );
    },
  );

  app.post(
    '/v1/orgs/:orgId/network/pro/cancel',
    {
      config: PLAN_MANAGE,
      schema: {
        operationId: 'cancelPro',
        tags,
        params: OrgParams,
        body: z.object({ reason: z.string().trim().max(300).optional() }),
        response: { 200: PlanDto },
      },
    },
    async (request) =>
      planOut(
        await pro.cancel(request.params.orgId, request.body.reason || null, actorOf(request)),
      ),
  );

  app.get(
    '/internal/network/orgs/:orgId/entitlements',
    {
      config: {
        auth: { permission: 'network:entitlements:read', kinds: ['service'] },
        rateLimit: { max: 600, timeWindow: '1 minute' },
      },
      schema: {
        operationId: 'proEntitlements',
        tags: ['internal'],
        params: OrgParams,
        response: { 200: z.object({ plan: z.enum(['free', 'pro']), seats: z.number().int() }) },
      },
    },
    async (request) => {
      const { plan, seats } = await pro.entitlements(request.params.orgId);
      return { plan, seats };
    },
  );

  app.get(
    '/admin/network/pro',
    {
      config: {
        auth: { permission: 'network:read', kinds: ['staff'] },
        rateLimit: READ_LIMIT,
      },
      schema: {
        operationId: 'adminProPlan',
        tags,
        querystring: z.object({ status: Status.optional() }),
        response: {
          200: z.object({
            settings: SettingsDto,
            version: z.number().int(),
            gstRateBps: z.number().int(),
            counts: z.record(z.string(), z.number().int()),
            subscriptions: z.array(
              z.object({
                orgId: z.string(),
                status: Status,
                plan: z.enum(['free', 'pro']),
                basis: z.enum(['trial', 'paid', 'grace']).nullable(),
                trialEndsAt: When.nullable(),
                paidThrough: When.nullable(),
                totalPaise: Paise.nullable(),
                updatedAt: When,
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const page = await pro.admin(request.query);
      return {
        settings: settingsOut(page.settings),
        version: page.version,
        gstRateBps: page.gstRateBps,
        counts: page.counts,
        subscriptions: page.subscriptions.map(({ row, basis }) => ({
          orgId: row.orgId,
          status: row.status,
          plan: basis ? ('pro' as const) : ('free' as const),
          basis,
          trialEndsAt: iso(row.trialEndsAt),
          paidThrough: iso(row.paidThrough),
          totalPaise: row.totalPaise?.toString() ?? null,
          updatedAt: row.updatedAt.toISOString(),
        })),
      };
    },
  );

  app.put(
    '/admin/network/pro',
    {
      config: {
        auth: { permission: 'network:manage', kinds: ['staff'] },
        rateLimit: LIMIT,
      },
      schema: {
        operationId: 'updateAdminProPlan',
        tags,
        body: SettingsDto.extend({ version: z.number().int().min(0) }),
        response: { 200: z.object({ settings: SettingsDto, version: z.number().int() }) },
      },
    },
    async (request) => {
      const { version, ...input } = request.body;
      await pro.updatePlan(
        { ...input, monthlyPricePaise: BigInt(input.monthlyPricePaise) },
        version,
        settingsActorOf(request),
      );
      const page = await pro.admin({});
      return {
        settings: settingsOut(page.settings),
        version: page.version,
      };
    },
  );
}
