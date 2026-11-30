// AMC plans' routes (docs/design/amc-plans.md §4): the plans offered in a city, a customer's own
// plans (buy, pay, cancel, renew), and Ops' catalogue, prices per city and subscriptions. A
// visit's time is chosen on quick jobs' own routes (`/v1/quick-jobs/:id/slots`, `/schedule`).
import { requirePrincipal } from '@platform/authz';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  IsoDate,
  Paise,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { QUICK_JOB_STATUSES } from '@platform/contracts/statuses';
import type { Amc } from './amc';
import type { AmcCatalogue } from './amc-catalogue';
import {
  AMC_STATUSES,
  CANCELLED_BY,
  MAX_NAME,
  MAX_SUMMARY,
  MAX_VISITS,
  MIN_VISITS,
  PLAN_STATUSES,
} from './amc-rules';
import type { AmcPlan, AmcPrice } from './amc-schema';
import type { Actor } from './service';

const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;
const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const READ = { auth: { permission: 'aftersales:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'aftersales:manage', kinds: ['staff'] } } as const;
const PLANS = { auth: { permission: 'aftersales:plans:manage', kinds: ['staff'] } } as const;
const tags = ['amc'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
const PlanParams = z.object({ id: Id('amp') });
const Params = z.object({ id: Id('amc') });
const When = z.iso.datetime();

/** Paise in a request, as digits (a leading zero allowed); responses use the shared Paise. */
const PaiseIn = z.string().regex(/^\d{1,15}$/);
const City = z.string().trim().min(2).max(60);
const Reason = z.string().trim().min(3).max(500);

const Share = z.object({
  visitNo: z.number().int(),
  taxablePaise: Paise,
  gstPaise: Paise,
  feePaise: Paise,
  feeGstPaise: Paise,
  /** What the visit's hold takes. */
  sharePaise: Paise,
  /**
   * CP7 (consumer-protection-2026.md): the share in its lines, the work with GST and {Brand}'s
   * platform fee with its GST.
   */
  workPaise: Paise.optional(),
  platformFeePaise: Paise.optional(),
});

/** CP7: what the year's visits add up to, line by line. */
const ChargeDto = z.object({
  /** The visits' work, with GST. */
  workPaise: Paise,
  /** {Brand}'s platform fee on the visits, with its GST. */
  platformFeePaise: Paise,
  totalPaise: Paise,
});
type Lines = { workPaise: bigint; platformFeePaise: bigint; sharePaise: bigint };
const chargeOf = (lines: readonly Lines[]): z.infer<typeof ChargeDto> => {
  const sum = (pick: (l: Lines) => bigint) => String(lines.reduce((t, l) => t + pick(l), 0n));
  return {
    workPaise: sum((l) => l.workPaise),
    platformFeePaise: sum((l) => l.platformFeePaise),
    totalPaise: sum((l) => l.sharePaise),
  };
};

const OfferDto = z.object({
  id: z.string(),
  /** Sent back with a purchase: a plan changed meanwhile is 409 `PLAN_CHANGED`. */
  version: z.number().int(),
  name: z.string(),
  summary: z.string(),
  serviceCode: z.string(),
  visitsPerYear: z.number().int(),
  city: z.string(),
  /** The year's taxable price; the visits' shares add GST and the platform fee (A1). */
  taxablePaise: Paise,
  visits: z.array(Share),
  /** What the customer pays for the year: the visits' shares together. */
  totalPaise: Paise,
  /** CP7: the year's work and platform fee, each with GST, and their total. */
  charge: ChargeDto.optional(),
});

const PriceDto = z.object({ city: z.string(), taxablePaise: Paise, updatedAt: When });
const PlanDto = z.object({
  id: z.string(),
  name: z.string(),
  summary: z.string(),
  serviceCode: z.string(),
  packageId: z.string(),
  visitsPerYear: z.number().int(),
  status: z.enum(PLAN_STATUSES),
  version: z.number().int(),
  prices: z.array(PriceDto),
  updatedAt: When,
});

const VisitDto = z.object({
  jobId: z.string(),
  visitNo: z.number().int(),
  dueOn: IsoDate,
  /** From this day the customer may choose its time (A3). */
  opensOn: IsoDate,
  /** The visit's quick job's status. */
  status: z.enum(QUICK_JOB_STATUSES),
  startsAt: When.nullable(),
  completedAt: When.nullable(),
  releasedAt: When.nullable(),
  sharePaise: Paise,
  /** CP7: the share in its lines, each with GST. */
  workPaise: Paise.optional(),
  platformFeePaise: Paise.optional(),
});

const SubscriptionDto = z.object({
  id: z.string(),
  planId: z.string(),
  name: z.string(),
  serviceCode: z.string(),
  visitsPerYear: z.number().int(),
  addressId: z.string(),
  city: z.string(),
  startsOn: IsoDate,
  endsOn: IsoDate,
  status: z.enum(AMC_STATUSES),
  cancelReason: z.string().nullable(),
  cancelledBy: z.enum(CANCELLED_BY).nullable(),
  renewedFrom: z.string().nullable(),
  /** A4: paid into the holds, released to vendors, refunded to source, still held. */
  money: z.object({
    paidPaise: Paise,
    releasedPaise: Paise,
    refundedPaise: Paise,
    heldPaise: Paise,
  }),
  visits: z.array(VisitDto),
  /** CP7: the visits' work and platform fee, each with GST, and their total. */
  charge: ChargeDto.optional(),
  /** Q7: the renewal window, and the renewal bought, if any. */
  renewal: z.object({ from: IsoDate, until: IsoDate, renewalId: z.string().nullable() }),
  createdAt: When,
});
const StaffSubscriptionDto = SubscriptionDto.extend({
  customerId: z.string(),
  intentId: z.string(),
  version: z.number().int(),
});
const CheckoutDto = z.object({
  subscription: SubscriptionDto,
  intentId: z.string(),
  checkout: z.record(z.string(), z.unknown()),
});
const CancelledDto = SubscriptionDto.extend({
  cancelled: z.object({ visitsRefunded: z.number().int(), refundPaise: Paise }),
});

const iso = (d: Date | null) => d?.toISOString() ?? null;

const planOut = (d: { plan: AmcPlan; prices: AmcPrice[] }): z.infer<typeof PlanDto> => ({
  id: d.plan.id,
  name: d.plan.name,
  summary: d.plan.summary,
  serviceCode: d.plan.serviceCode,
  packageId: d.plan.packageId,
  visitsPerYear: d.plan.visitsPerYear,
  status: d.plan.status,
  version: d.plan.version,
  prices: d.prices.map((p) => ({
    city: p.city,
    taxablePaise: String(p.taxablePaise),
    updatedAt: p.updatedAt.toISOString(),
  })),
  updatedAt: d.plan.updatedAt.toISOString(),
});

type Detail = Awaited<ReturnType<Amc['get']>>;
const subscriptionOut = (d: Detail): z.infer<typeof SubscriptionDto> => {
  const s = d.subscription;
  return {
    id: s.id,
    planId: s.planId,
    name: s.name,
    serviceCode: s.serviceCode,
    visitsPerYear: s.visits,
    addressId: s.addressId,
    city: s.city,
    startsOn: s.startsOn,
    endsOn: s.endsOn,
    status: s.status,
    cancelReason: s.cancelReason,
    cancelledBy: s.cancelledBy,
    renewedFrom: s.renewedFrom,
    money: {
      paidPaise: String(d.money.paid),
      releasedPaise: String(d.money.released),
      refundedPaise: String(d.money.refunded),
      heldPaise: String(d.money.held),
    },
    visits: d.visits.map((v) => ({
      jobId: v.jobId,
      visitNo: v.visitNo,
      dueOn: v.dueOn,
      opensOn: v.opensOn,
      status: v.status,
      startsAt: iso(v.startsAt),
      completedAt: iso(v.completedAt),
      releasedAt: iso(v.releasedAt),
      sharePaise: String(v.sharePaise),
      workPaise: String(v.workPaise),
      platformFeePaise: String(v.platformFeePaise),
    })),
    charge: chargeOf(d.visits),
    renewal: d.renewal,
    createdAt: s.createdAt.toISOString(),
  };
};
const staffOut = (d: Detail): z.infer<typeof StaffSubscriptionDto> => ({
  ...subscriptionOut(d),
  customerId: d.subscription.customerId,
  intentId: d.subscription.intentId,
  version: d.subscription.version,
});

const actorOf = (request: FastifyRequest): Actor => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return {
    type: principal.kind === 'staff' ? 'staff' : 'user',
    id: principal.userId,
    requestId: request.id,
  };
};

const PlanBody = z.object({
  name: z.string().trim().min(1).max(MAX_NAME),
  summary: z.string().trim().max(MAX_SUMMARY),
  serviceCode: z.string().trim().min(1).max(60),
  packageId: Id('pkg'),
  visitsPerYear: z.number().int().min(MIN_VISITS).max(MAX_VISITS),
});

export function registerAmcRoutes(app: ZodApp, deps: { amc: Amc; catalogue: AmcCatalogue }): void {
  const { amc, catalogue } = deps;

  app.get(
    '/v1/amc/plans',
    {
      config: PUBLIC,
      schema: {
        operationId: 'amcPlans',
        tags,
        querystring: z.object({ city: City }),
        response: { 200: z.object({ plans: z.array(OfferDto) }) },
      },
    },
    async (request) => ({
      plans: (await catalogue.offered(request.query.city)).map(({ plan, price, quote }) => ({
        id: plan.id,
        version: plan.version,
        name: plan.name,
        summary: plan.summary,
        serviceCode: plan.serviceCode,
        visitsPerYear: plan.visitsPerYear,
        city: price.city,
        taxablePaise: String(price.taxablePaise),
        visits: quote.shares.map((s) => ({
          visitNo: s.visitNo,
          taxablePaise: String(s.taxablePaise),
          gstPaise: String(s.gstPaise),
          feePaise: String(s.feePaise),
          feeGstPaise: String(s.feeGstPaise),
          sharePaise: String(s.sharePaise),
          workPaise: String(s.taxablePaise + s.gstPaise),
          platformFeePaise: String(s.feePaise + s.feeGstPaise),
        })),
        totalPaise: String(quote.paidPaise),
        charge: chargeOf(
          quote.shares.map((s) => ({
            workPaise: s.taxablePaise + s.gstPaise,
            platformFeePaise: s.feePaise + s.feeGstPaise,
            sharePaise: s.sharePaise,
          })),
        ),
      })),
    }),
  );

  // The customer's own plans (§4): anyone else's answers 404.
  app.post(
    '/v1/amc/subscriptions',
    {
      config: USER,
      schema: {
        operationId: 'buyAmcPlan',
        tags,
        headers: IdempotencyHeaders,
        /**
         * 422 `NOT_OFFERED` where the site's city has no price; 409 `PRICE_CHANGED`,
         * `PLAN_CHANGED`, `PLAN_OVERLAPS` (a live plan of the service at the address).
         */
        body: z.object({
          planId: Id('amp'),
          planVersion: z.number().int().min(1),
          addressId: Id('adr'),
          expectedPaise: PaiseIn,
        }),
        response: { 201: CheckoutDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const opened = await amc.buy(
        actor.id!,
        { ...request.body, expectedPaise: BigInt(request.body.expectedPaise) },
        idempotencyKeyOf(request),
        actor,
      );
      return reply.code(201).send({
        subscription: subscriptionOut(await amc.get(actor.id!, opened.subscriptionId)),
        intentId: opened.intentId,
        checkout: opened.checkout,
      });
    },
  );

  app.get(
    '/v1/amc/subscriptions',
    {
      config: USER,
      schema: {
        operationId: 'myAmcPlans',
        tags,
        response: { 200: z.object({ subscriptions: z.array(SubscriptionDto) }) },
      },
    },
    async (request) => ({
      subscriptions: (await amc.mine(actorOf(request).id!)).map(subscriptionOut),
    }),
  );

  app.get(
    '/v1/amc/subscriptions/:id',
    {
      config: USER,
      schema: {
        operationId: 'myAmcPlan',
        tags,
        params: Params,
        response: { 200: SubscriptionDto },
      },
    },
    async (request) => subscriptionOut(await amc.get(actorOf(request).id!, request.params.id)),
  );

  app.post(
    '/v1/amc/subscriptions/:id/pay',
    {
      config: USER,
      schema: {
        operationId: 'payAmcPlan',
        tags,
        params: Params,
        response: {
          200: z.object({ intentId: z.string(), checkout: z.record(z.string(), z.unknown()) }),
        },
      },
    },
    async (request) => amc.pay(actorOf(request).id!, request.params.id),
  );

  app.post(
    '/v1/amc/subscriptions/:id/cancel',
    {
      config: USER,
      schema: {
        operationId: 'cancelAmcPlan',
        tags,
        params: Params,
        body: z.object({ reason: Reason }),
        response: { 200: CancelledDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const d = await amc.cancelByCustomer(
        actor.id!,
        request.params.id,
        request.body.reason,
        actor,
      );
      return {
        ...subscriptionOut(d),
        cancelled: {
          visitsRefunded: d.cancelled.visitsRefunded,
          refundPaise: String(d.cancelled.refundPaise),
        },
      };
    },
  );

  app.post(
    '/v1/amc/subscriptions/:id/renew',
    {
      config: USER,
      schema: {
        operationId: 'renewAmcPlan',
        tags,
        params: Params,
        headers: IdempotencyHeaders,
        /** 409 `RENEWAL_CLOSED` outside the window, `RENEWAL_EXISTS`, `PRICE_CHANGED`. */
        body: z.object({ expectedPaise: PaiseIn, planVersion: z.number().int().min(1) }),
        response: { 201: CheckoutDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const opened = await amc.renew(
        actor.id!,
        request.params.id,
        {
          expectedPaise: BigInt(request.body.expectedPaise),
          planVersion: request.body.planVersion,
        },
        idempotencyKeyOf(request),
        actor,
      );
      return reply.code(201).send({
        subscription: subscriptionOut(await amc.get(actor.id!, opened.subscriptionId)),
        intentId: opened.intentId,
        checkout: opened.checkout,
      });
    },
  );

  // Ops: the catalogue and its prices (aftersales:plans:manage), subscriptions (aftersales:*).
  app.get(
    '/admin/amc/plans',
    {
      config: READ,
      schema: {
        operationId: 'amcPlanCatalogue',
        tags,
        response: { 200: z.object({ plans: z.array(PlanDto) }) },
      },
    },
    async () => ({ plans: (await catalogue.list()).map(planOut) }),
  );

  app.post(
    '/admin/amc/plans',
    {
      config: PLANS,
      schema: {
        operationId: 'createAmcPlan',
        tags,
        /** 422 `PACKAGE_INVALID` unless the package is a quick job of the service. */
        body: PlanBody,
        response: { 201: PlanDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(planOut(await catalogue.create(request.body, actorOf(request)))),
  );

  app.put(
    '/admin/amc/plans/:id',
    {
      config: PLANS,
      schema: {
        operationId: 'updateAmcPlan',
        tags,
        params: PlanParams,
        body: PlanBody.omit({ serviceCode: true })
          .partial()
          .extend({ version: z.number().int().min(1), status: z.enum(PLAN_STATUSES).optional() }),
        response: { 200: PlanDto },
      },
    },
    async (request) =>
      planOut(await catalogue.update(request.params.id, request.body, actorOf(request))),
  );

  app.put(
    '/admin/amc/plans/:id/prices/:city',
    {
      config: PLANS,
      schema: {
        operationId: 'setAmcPlanPrice',
        tags,
        params: PlanParams.extend({ city: City }),
        /** The year's taxable price in the city, at least ₹1 a visit (422 `PRICE_TOO_LOW`). */
        body: z.object({ taxablePaise: PaiseIn }),
        response: { 200: PlanDto },
      },
    },
    async (request) =>
      planOut(
        await catalogue.setPrice(
          request.params.id,
          request.params.city,
          BigInt(request.body.taxablePaise),
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/admin/amc/subscriptions',
    {
      config: READ,
      schema: {
        operationId: 'amcSubscriptions',
        tags,
        querystring: z.object({
          status: z.enum(AMC_STATUSES).optional(),
          customerId: z.string().startsWith('usr_').max(40).optional(),
        }),
        response: { 200: z.object({ subscriptions: z.array(StaffSubscriptionDto) }) },
      },
    },
    async (request) => ({
      subscriptions: (await amc.adminList(request.query)).map(staffOut),
    }),
  );

  app.get(
    '/admin/amc/subscriptions/:id',
    {
      config: READ,
      schema: {
        operationId: 'amcSubscription',
        tags,
        params: Params,
        response: { 200: StaffSubscriptionDto },
      },
    },
    async (request) => staffOut(await amc.adminGet(request.params.id)),
  );

  app.post(
    '/admin/amc/subscriptions/:id/cancel',
    {
      config: MANAGE,
      schema: {
        operationId: 'cancelAmcSubscription',
        tags,
        params: Params,
        body: z.object({ reason: Reason }),
        response: { 200: StaffSubscriptionDto },
      },
    },
    async (request) =>
      staffOut(await amc.cancelByStaff(request.params.id, request.body.reason, actorOf(request))),
  );
}
