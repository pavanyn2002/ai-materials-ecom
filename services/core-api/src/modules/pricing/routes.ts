// Pricing configuration routes for Ops (docs/design/pricing.md §5). Staff only; reads need
// pricing:read, changes need pricing:manage and are audited.
import { requirePrincipal } from '@platform/authz';
import { Paise, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  platformFee,
  PRICING_VERSION,
  priceServiceQuote,
  releaseBreakdown,
  toWire,
} from './compute';
import { registerLevyRoutes } from './routes-levies';
import type { PricingService } from './service';

const READ = { auth: { permission: 'pricing:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'pricing:manage', kinds: ['staff'] } } as const;

const Scope = z.string().regex(/^(default|(category|service|party):[A-Za-z0-9_.-]{1,64})$/);
const Bps = z.number().int().min(0).max(10_000);
const PaiseString = z.string().regex(/^\d{1,15}$/);
const When = z.iso.datetime();

const Rule = z.object({
  id: z.string(),
  kind: z.enum(['commission', 'platform_fee']),
  scope: z.string(),
  rateBps: z.number().int().nullable(),
  amountPaise: Paise.nullable(),
  effectiveFrom: When,
  createdBy: z.string(),
});
const TaxRate = z.object({ code: z.string(), rateBps: z.number().int(), effectiveFrom: When });
const TradeTier = z.object({
  tier: z.string(),
  scope: z.string(),
  discountBps: z.number().int(),
  effectiveFrom: When,
});

const iso = (d: Date) => d.toISOString();
const ruleOut = (r: Awaited<ReturnType<PricingService['addRule']>>) => ({
  id: r.id,
  kind: r.kind,
  scope: r.scope,
  rateBps: r.rateBps,
  amountPaise: r.amountPaise?.toString() ?? null,
  effectiveFrom: iso(r.effectiveFrom),
  createdBy: r.createdBy,
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerPricingRoutes(app: ZodApp, pricing: PricingService): void {
  // Levies besides GST and their rates (adaptability.md §4.2; R3-15).
  registerLevyRoutes(app, pricing);

  app.get(
    '/admin/pricing/rules',
    {
      config: READ,
      schema: {
        operationId: 'listPricingRules',
        tags: ['pricing'],
        querystring: z.object({
          kind: z.enum(['commission', 'platform_fee']).optional(),
          scope: Scope.optional(),
        }),
        response: { 200: z.object({ rules: z.array(Rule) }) },
      },
    },
    async (request) => ({ rules: (await pricing.listRules(request.query)).map(ruleOut) }),
  );

  app.post(
    '/admin/pricing/rules',
    {
      config: MANAGE,
      schema: {
        operationId: 'addPricingRule',
        tags: ['pricing'],
        body: z.object({
          kind: z.enum(['commission', 'platform_fee']),
          scope: Scope,
          rateBps: Bps.optional(),
          amountPaise: PaiseString.optional(),
          /** Omitted: from now (a rule previewed to start when added, adaptability.md §10.2). */
          effectiveFrom: When.optional(),
        }),
        response: { 201: Rule },
      },
    },
    async (request, reply) => {
      const { amountPaise, effectiveFrom, ...rest } = request.body;
      const rule = await pricing.addRule(
        {
          ...rest,
          ...(amountPaise === undefined ? {} : { amountPaise: BigInt(amountPaise) }),
          ...(effectiveFrom === undefined ? {} : { effectiveFrom: new Date(effectiveFrom) }),
        },
        actorOf(request),
      );
      return reply.code(201).send(ruleOut(rule));
    },
  );

  app.get(
    '/admin/pricing/tax-rates',
    {
      config: READ,
      schema: {
        operationId: 'listTaxRates',
        tags: ['pricing'],
        querystring: z.object({
          code: z
            .string()
            .regex(/^\d{2,8}$/)
            .optional(),
        }),
        response: { 200: z.object({ taxRates: z.array(TaxRate) }) },
      },
    },
    async (request) => ({
      taxRates: (await pricing.listTaxRates(request.query.code)).map((r) => ({
        code: r.code,
        rateBps: r.rateBps,
        effectiveFrom: iso(r.effectiveFrom),
      })),
    }),
  );

  app.post(
    '/admin/pricing/tax-rates',
    {
      config: MANAGE,
      schema: {
        operationId: 'addTaxRate',
        tags: ['pricing'],
        body: z.object({
          code: z.string().regex(/^\d{2,8}$/),
          // A rate the register has in force from that date (tax.gst.allowed_rates_bps).
          rateBps: Bps,
          effectiveFrom: When,
        }),
        response: { 201: TaxRate },
      },
    },
    async (request, reply) => {
      const row = await pricing.addTaxRate(
        { ...request.body, effectiveFrom: new Date(request.body.effectiveFrom) },
        actorOf(request),
      );
      return reply
        .code(201)
        .send({ code: row.code, rateBps: row.rateBps, effectiveFrom: iso(row.effectiveFrom) });
    },
  );

  app.get(
    '/admin/pricing/trade-tiers',
    {
      config: READ,
      schema: {
        operationId: 'listTradeTiers',
        tags: ['pricing'],
        response: { 200: z.object({ tradeTiers: z.array(TradeTier) }) },
      },
    },
    async () => ({
      tradeTiers: (await pricing.listTradeTiers()).map((t) => ({
        tier: t.tier,
        scope: t.scope,
        discountBps: t.discountBps,
        effectiveFrom: iso(t.effectiveFrom),
      })),
    }),
  );

  app.post(
    '/admin/pricing/trade-tiers',
    {
      config: MANAGE,
      schema: {
        operationId: 'addTradeTier',
        tags: ['pricing'],
        body: z.object({
          tier: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
          scope: Scope,
          discountBps: Bps,
          effectiveFrom: When,
        }),
        response: { 201: TradeTier },
      },
    },
    async (request, reply) => {
      const row = await pricing.addTradeTier(
        { ...request.body, effectiveFrom: new Date(request.body.effectiveFrom) },
        actorOf(request),
      );
      return reply.code(201).send({
        tier: row.tier,
        scope: row.scope,
        discountBps: row.discountBps,
        effectiveFrom: iso(row.effectiveFrom),
      });
    },
  );

  // Tiers by volume (docs/design/trade-extras.md E5): each day a business whose 90-day spend meets
  // a rule for a better tier moves up to it.
  const VolumeRule = z.object({
    tier: z.string(),
    minSpendPaise: Paise,
    effectiveFrom: When,
    createdBy: z.string(),
  });
  const volumeOut = (r: {
    tier: string;
    minSpendPaise: bigint;
    effectiveFrom: Date;
    createdBy: string;
  }) => ({
    tier: r.tier,
    minSpendPaise: String(r.minSpendPaise),
    effectiveFrom: iso(r.effectiveFrom),
    createdBy: r.createdBy,
  });

  app.get(
    '/admin/pricing/trade-volume-rules',
    {
      config: READ,
      schema: {
        operationId: 'listTradeVolumeRules',
        tags: ['pricing'],
        response: { 200: z.object({ rules: z.array(VolumeRule) }) },
      },
    },
    async () => ({ rules: (await pricing.listVolumeRules()).map(volumeOut) }),
  );

  app.post(
    '/admin/pricing/trade-volume-rules',
    {
      config: MANAGE,
      schema: {
        operationId: 'addTradeVolumeRule',
        tags: ['pricing'],
        body: z.object({
          tier: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
          /** The 90-day paid goods spend that earns the tier, in paise (more than 0). */
          minSpendPaise: z.string().regex(/^[1-9]\d{0,14}$/),
          effectiveFrom: When,
        }),
        response: { 201: VolumeRule },
      },
    },
    async (request, reply) => {
      const row = await pricing.addVolumeRule(
        {
          tier: request.body.tier,
          minSpendPaise: BigInt(request.body.minSpendPaise),
          effectiveFrom: new Date(request.body.effectiveFrom),
        },
        actorOf(request),
      );
      return reply.code(201).send(volumeOut(row));
    },
  );

  // Lets Ops check configuration before it takes effect: a quote and its release, priced with
  // the rules in force at `at` (default now).
  app.post(
    '/admin/pricing/preview',
    {
      config: READ,
      schema: {
        operationId: 'previewPricing',
        tags: ['pricing'],
        body: z.object({
          scopes: z.array(Scope).min(1).max(5),
          sacCode: z.string().regex(/^\d{2,8}$/),
          lineAmountsPaise: z.array(PaiseString).min(1).max(200),
          gstClassification: z.enum(['registered', 'unregistered']),
          interstate: z.boolean(),
          payee: z.object({
            hasPan: z.boolean(),
            individualOrHuf: z.boolean(),
            grossThisYearPaise: PaiseString,
          }),
          at: When.optional(),
        }),
        response: {
          200: z.object({
            pricingVersion: z.number().int(),
            quote: z.record(z.string(), z.unknown()),
            release: z.record(z.string(), z.unknown()),
            rules: z.array(z.string()),
          }),
        },
      },
    },
    async (request) => {
      const body = request.body;
      const at = body.at ? new Date(body.at) : new Date();
      const tax = pricing.taxParams(at);
      const [commission, feeRule, rate, levies] = await Promise.all([
        pricing.commission(body.scopes, at),
        pricing.platformFeeRule(body.scopes, at),
        pricing.taxRate(body.sacCode, at),
        pricing.levyCharges('services', body.sacCode, null, at),
      ]);
      if (!levies) {
        throw new AppError('TAX_RATE_MISSING', 500, `A levy on ${body.sacCode} has no rate.`);
      }
      // R3-15: the quote shows any levy besides GST in force on the SAC (none as shipped).
      const quote = priceServiceQuote({
        lineAmountsPaise: body.lineAmountsPaise.map(BigInt),
        gstClassification: body.gstClassification,
        sacRateBps: BigInt(rate.rateBps),
        interstate: body.interstate,
        levies,
      });
      const fee = platformFee(feeRule?.fee, quote.taxablePaise, tax.feeGstBps);
      const release = releaseBreakdown({
        payeeRef: 'org_preview',
        payeeKind: 'vendor',
        gstClassification: body.gstClassification,
        taxablePaise: quote.taxablePaise,
        supplyGstPaise: quote.gstPaise,
        commissionBps: BigInt(commission.rateBps),
        fee,
        interstate: body.interstate,
        tax,
        payee: { ...body.payee, grossThisYearPaise: BigInt(body.payee.grossThisYearPaise) },
      });
      return {
        pricingVersion: PRICING_VERSION,
        quote: toWire({ ...quote, fee }) as Record<string, unknown>,
        release: toWire(release) as Record<string, unknown>,
        rules: [commission.id, ...(feeRule ? [feeRule.rule.id] : [])],
      };
    },
  );
}
