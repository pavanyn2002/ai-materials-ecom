// Levies on the pricing page (docs/design/adaptability.md §4.2; R3-15): the levies `tax.levies.list`
// has in force and each levy's rates per HSN or SAC, read with pricing:read; a new rate is
// Finance's (config:tax:manage), cited, from the start of the next IST day or later, appended and
// audited. The list itself changes on the settings register (two people, cited) or by a rule pack.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  LEVY_APPLIES_TO,
  LEVY_COMPUTATIONS,
  LEVY_PATTERNS,
  MAX_LEVY_RATE_BPS,
  type LevyDefinition,
} from './levies';
import { MAX_LEVY_CITATION, type LevyRate } from './levy-rates';
import type { PricingService } from './service';

const READ = { auth: { permission: 'pricing:read', kinds: ['staff'] } } as const;
/**
 * RL-1: Finance adds a handful of rates a day; per person, far beyond that, so a session cannot
 * write the append-only table in bulk.
 */
const FINANCE = {
  auth: { permission: 'config:tax:manage', kinds: ['staff'] },
  rateLimit: {
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) =>
      request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
  },
} as const;

const When = z.iso.datetime();
const LevyCode = z.string().regex(new RegExp(LEVY_PATTERNS.code));
const HsnSac = z.string().regex(/^\d{4,8}$/);
/** Paise per unit, 0 to MAX_LEVY_SPECIFIC_PAISE (100,000,000,000), as `tax_levy_rates`' CHECK. */
const SpecificPaise = z.string().regex(/^(\d{1,11}|100000000000)$/);

const Levy = z.object({
  code: z.string(),
  name: z.string(),
  invoiceLabel: z.string(),
  computation: z.enum(LEVY_COMPUTATIONS),
  base: z.string(),
  appliesTo: z.enum(LEVY_APPLIES_TO),
  ledgerKey: z.string(),
  returnColumn: z.string(),
});
const LevyRateOut = z.object({
  id: z.string(),
  levyCode: z.string(),
  code: z.string(),
  rateBps: z.number().int(),
  /** Paise per unit of `uqc`; null for a percentage only. */
  specificPaise: z.string().nullable(),
  uqc: z.string().nullable(),
  effectiveFrom: When,
  /** The notification or CA advice the rate comes from. */
  citation: z.string(),
  createdBy: z.string(),
});

const levyOut = (l: LevyDefinition) => ({
  code: l.code,
  name: l.name,
  invoiceLabel: l.invoiceLabel,
  computation: l.computation,
  base: l.base,
  appliesTo: l.appliesTo,
  ledgerKey: l.ledgerKey,
  returnColumn: l.returnColumn,
});
const rateOut = (r: LevyRate) => ({
  id: r.id,
  levyCode: r.levyCode,
  code: r.code,
  rateBps: r.rateBps,
  specificPaise: r.specificPaise === null ? null : String(r.specificPaise),
  uqc: r.uqc,
  effectiveFrom: r.effectiveFrom.toISOString(),
  citation: r.citation,
  createdBy: r.createdBy,
});

export function registerLevyRoutes(app: ZodApp, pricing: PricingService): void {
  app.get(
    '/admin/pricing/levies',
    {
      config: READ,
      schema: {
        operationId: 'listLevies',
        tags: ['pricing'],
        querystring: z.object({ levyCode: LevyCode.optional(), code: HsnSac.optional() }),
        response: {
          200: z.object({
            /** The levies in force now, GST first as listed; and the row they came from. */
            levies: z.array(Levy),
            settingRowId: z.string().nullable(),
            /** Every rate version, newest first per levy and code (at most 500). */
            rates: z.array(LevyRateOut),
          }),
        },
      },
    },
    async (request) => {
      const { levies, rowId } = pricing.leviesInForce();
      const rates = await pricing.listLevyRates(request.query);
      return { levies: levies.map(levyOut), settingRowId: rowId, rates: rates.map(rateOut) };
    },
  );

  app.post(
    '/admin/pricing/levy-rates',
    {
      config: FINANCE,
      schema: {
        operationId: 'addLevyRate',
        tags: ['pricing'],
        body: z.object({
          levyCode: LevyCode,
          code: HsnSac,
          rateBps: z.number().int().min(0).max(MAX_LEVY_RATE_BPS),
          /** Paise per unit of `uqc`, for a levy charged per unit. */
          specificPaise: SpecificPaise.optional(),
          uqc: z.string().regex(new RegExp(LEVY_PATTERNS.uqc)).optional(),
          /** From 00:00 IST of a later day: never the day it is added (one person adds it). */
          effectiveFrom: When,
          /** The notification or CA advice the rate comes from. */
          citation: z.string().trim().min(1).max(MAX_LEVY_CITATION),
        }),
        response: { 201: LevyRateOut },
      },
    },
    async (request, reply) => {
      const { specificPaise, uqc, effectiveFrom, ...rest } = request.body;
      const row = await pricing.addLevyRate(
        {
          ...rest,
          ...(specificPaise === undefined ? {} : { specificPaise: BigInt(specificPaise) }),
          ...(uqc === undefined ? {} : { uqc }),
          effectiveFrom: new Date(effectiveFrom),
        },
        {
          userId: (requirePrincipal(request) as { userId: string }).userId,
          requestId: request.id,
        },
      );
      return reply.code(201).send(rateOut(row));
    },
  );
}
