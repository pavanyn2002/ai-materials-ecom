// Pricing configuration and rule resolution (docs/design/pricing.md §5, §6). Formulas live in
// compute.ts; this file reads and appends the effective-dated configuration they run on.
import { auditLog, writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { ruleDraftKey, type PreviewGate } from '../customise';
import type { SettingsReader } from '../settings';
import type { FeeRule } from './compute';
import { createLevyRates } from './levy-rates';
import { pricingRules, taxRates, tradeTiers, tradeVolumeRules, type RuleKind } from './schema';
import { assertGstRateAllowed, taxParamsAt } from './settings';
import { rulesInForce } from './volume-rules';

export interface Actor {
  userId: string;
  requestId?: string;
}

export type PricingRule = typeof pricingRules.$inferSelect;
export type TaxRate = typeof taxRates.$inferSelect;
export type TradeTier = typeof tradeTiers.$inferSelect;
export type VolumeRuleRow = typeof tradeVolumeRules.$inferSelect;

export interface RuleInput {
  kind: RuleKind;
  scope: string;
  rateBps?: number | undefined;
  amountPaise?: bigint | undefined;
  /** Unset: from now, when it is added (a rule previewed to start then, adaptability.md §10.2). */
  effectiveFrom?: Date | undefined;
}

const isUniqueViolation = (error: unknown): boolean =>
  (error as { cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';

/** First scope in the caller's order that has a row wins; within it, the latest effective row. */
export function pickByScope<T extends { scope: string }>(
  rows: readonly T[],
  scopes: readonly string[],
) {
  for (const scope of scopes) {
    const row = rows.find((candidate) => candidate.scope === scope);
    if (row) return row;
  }
  return undefined;
}

/** A commission or platform-fee rule as `ruleAt` reads it: a row, or a proposed one (§10.2). */
export interface RuleRow {
  kind: RuleKind;
  scope: string;
  rateBps: number | null;
  amountPaise: bigint | null;
  effectiveFrom: Date;
}

/**
 * `resolveRule` over rows in memory (a preview's, adaptability.md §10.2): of `kind`, in force at
 * `at`, the first scope in the caller's order that has one, its latest.
 */
export function ruleAt<R extends RuleRow>(
  rows: readonly R[],
  kind: RuleKind,
  scopes: readonly string[],
  at: Date,
): R | undefined {
  const inForce = rows
    .filter((r) => r.kind === kind && r.effectiveFrom <= at && scopes.includes(r.scope))
    .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
  return pickByScope(inForce, scopes);
}

export function createPricingService({
  db,
  clock,
  settings,
  previewGate,
  logger,
}: {
  db: Db;
  clock: Clock;
  /** The register's tax rates and the GST rates staff may enter (configuration.md §5). */
  settings: SettingsReader;
  /**
   * A6 (adaptability.md §10.2): a commission or platform-fee rule is added only after a fresh
   * preview of that exact rule; unset (tools, unit tests), none is asked for.
   */
  previewGate?: PreviewGate | undefined;
  /** The alarm for a missing commission rule: the caller is refused (422), Ops must still hear. */
  logger?: Pick<Logger, 'error'> | false | undefined;
}) {
  type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

  async function audit(tx: Tx, actor: Actor, action: string, id: string, after: unknown) {
    await writeAudit(
      tx,
      {
        actor: { type: 'user', id: actor.userId },
        action,
        aggregate: { type: 'pricing_config', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  /**
   * A6: a preview adds each rule it names once. A rule "from now" takes the time it is added, so
   * no unique start stops a retried or repeated add (R3-37 review); the lock orders two at once.
   */
  async function assertPreviewUnused(tx: Tx, previewId: string, kind: string, scope: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`preview:${previewId}`}))`);
    const [used] = await tx
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, 'pricing.rule.added'),
          sql`${auditLog.after}->>'previewId' = ${previewId}`,
          sql`${auditLog.after}->>'kind' = ${kind}`,
          sql`${auditLog.after}->>'scope' = ${scope}`,
        ),
      )
      .limit(1);
    if (used) {
      throw new AppError(
        'PREVIEW_USED',
        409,
        'This preview has already added this rule. Preview the change again to add another.',
      );
    }
  }

  /** Past prices never change (I4): configuration takes effect now or later. */
  function notInPast(effectiveFrom: Date) {
    if (effectiveFrom.getTime() < clock.now().getTime() - 60_000) {
      throw new AppError(
        'EFFECTIVE_IN_PAST',
        422,
        'A change takes effect now or later, not before.',
      );
    }
  }

  async function insertOnce<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('CONFLICT', 409, 'A change for that key and time already exists.');
      }
      throw error;
    }
  }

  async function resolveRule(kind: RuleKind, scopes: readonly string[], at: Date) {
    const rows = await db
      .select()
      .from(pricingRules)
      .where(
        and(
          eq(pricingRules.kind, kind),
          inArray(pricingRules.scope, [...scopes]),
          lte(pricingRules.effectiveFrom, at),
        ),
      )
      .orderBy(desc(pricingRules.effectiveFrom));
    return pickByScope(rows, scopes);
  }

  return {
    resolveRule,

    // Levies besides GST and their rates per HSN or SAC (adaptability.md §4.2; R3-15).
    ...createLevyRates({ db, clock, settings }),

    /** The statutory rates and their rows at `at` (configuration.md C3). */
    taxParams: (at: Date) => taxParamsAt(settings, at),

    /** Commission must be configured; a missing rule is never a silent zero (design §6). */
    async commission(
      scopes: readonly string[],
      at: Date,
    ): Promise<PricingRule & { rateBps: number }> {
      const rule = await resolveRule('commission', scopes, at);
      if (!rule || rule.rateBps === null) {
        if (logger) logger.error({ scopes }, 'commission rule missing');
        throw new AppError(
          'PRICING_RULE_MISSING',
          // Configuration for staff to add, not a fault of the service: refused (422) as a
          // missing HSN rate is at checkout, and alarmed in the log.
          422,
          `No commission rule for ${scopes.join(', ')}.`,
        );
      }
      return { ...rule, rateBps: rule.rateBps };
    },

    /** Platform fees are optional: no rule, no fee. */
    async platformFeeRule(scopes: readonly string[], at: Date) {
      const rule = await resolveRule('platform_fee', scopes, at);
      if (!rule) return undefined;
      const fee: FeeRule =
        rule.rateBps !== null
          ? { rateBps: BigInt(rule.rateBps) }
          : { amountPaise: rule.amountPaise ?? 0n };
      return { rule, fee };
    },

    async taxRate(code: string, at: Date): Promise<TaxRate> {
      const [row] = await db
        .select()
        .from(taxRates)
        .where(and(eq(taxRates.code, code), lte(taxRates.effectiveFrom, at)))
        .orderBy(desc(taxRates.effectiveFrom))
        .limit(1);
      if (!row) throw new AppError('TAX_RATE_MISSING', 422, `No GST rate for code ${code}.`);
      return row;
    },

    /**
     * The GST rate for a goods HSN: the full code, then its first 6, then its first 4 digits
     * (design §6). Catalogue's publish check and the price use this same rule.
     */
    async hsnRate(hsn: string, at: Date): Promise<TaxRate | undefined> {
      const codes = [...new Set([hsn, hsn.slice(0, 6), hsn.slice(0, 4)])].filter(
        (code) => code.length >= 4,
      );
      const rows = await db
        .select()
        .from(taxRates)
        .where(and(inArray(taxRates.code, codes), lte(taxRates.effectiveFrom, at)))
        .orderBy(desc(taxRates.effectiveFrom));
      for (const code of codes) {
        const row = rows.find((candidate) => candidate.code === code);
        if (row) return row;
      }
      return undefined;
    },

    async tierDiscountBps(tier: string, scopes: readonly string[], at: Date): Promise<number> {
      const rows = await db
        .select()
        .from(tradeTiers)
        .where(
          and(
            eq(tradeTiers.tier, tier),
            inArray(tradeTiers.scope, [...scopes]),
            lte(tradeTiers.effectiveFrom, at),
          ),
        )
        .orderBy(desc(tradeTiers.effectiveFrom));
      return pickByScope(rows, scopes)?.discountBps ?? 0;
    },

    listRules(filter: { kind?: RuleKind | undefined; scope?: string | undefined }) {
      return db
        .select()
        .from(pricingRules)
        .where(
          and(
            filter.kind ? eq(pricingRules.kind, filter.kind) : undefined,
            filter.scope ? eq(pricingRules.scope, filter.scope) : undefined,
          ),
        )
        .orderBy(pricingRules.kind, pricingRules.scope, desc(pricingRules.effectiveFrom));
    },

    listTaxRates(code?: string) {
      return db
        .select()
        .from(taxRates)
        .where(code ? eq(taxRates.code, code) : undefined)
        .orderBy(taxRates.code, desc(taxRates.effectiveFrom));
    },

    listTradeTiers() {
      return db
        .select()
        .from(tradeTiers)
        .orderBy(tradeTiers.tier, tradeTiers.scope, desc(tradeTiers.effectiveFrom));
    },

    async addRule(input: RuleInput, actor: Actor): Promise<PricingRule> {
      if ((input.rateBps === undefined) === (input.amountPaise === undefined)) {
        throw new AppError('PRICING_INPUT_INVALID', 422, 'Give either rateBps or amountPaise.');
      }
      if (input.kind === 'commission' && input.rateBps === undefined) {
        throw new AppError('PRICING_INPUT_INVALID', 422, 'Commission is a rate (rateBps).');
      }
      const effectiveFrom = input.effectiveFrom ?? clock.now();
      notInPast(effectiveFrom);
      return insertOnce(() =>
        db.transaction(async (tx) => {
          // A6: commission and fees are money; the rule as previewed, no older than 24 hours.
          const previewId = previewGate
            ? await previewGate(
                tx,
                ruleDraftKey({
                  kind: input.kind,
                  scope: input.scope,
                  rateBps: input.rateBps ?? null,
                  amountPaise: input.amountPaise?.toString() ?? null,
                  effectiveFrom: input.effectiveFrom?.toISOString() ?? null,
                }),
              )
            : null;
          if (previewId) await assertPreviewUnused(tx, previewId, input.kind, input.scope);
          const [row] = await tx
            .insert(pricingRules)
            .values({
              id: newId('prr'),
              kind: input.kind,
              scope: input.scope,
              rateBps: input.rateBps ?? null,
              amountPaise: input.amountPaise ?? null,
              effectiveFrom,
              createdBy: actor.userId,
              createdAt: clock.now(),
            })
            .returning();
          if (!row) throw new Error('insert returned no row');
          await audit(tx, actor, 'pricing.rule.added', row.id, {
            kind: row.kind,
            scope: row.scope,
            rateBps: row.rateBps,
            amountPaise: row.amountPaise?.toString() ?? null,
            effectiveFrom: row.effectiveFrom.toISOString(),
            ...(previewId ? { previewId } : {}),
          });
          return row;
        }),
      );
    },

    async addTaxRate(
      input: { code: string; rateBps: number; effectiveFrom: Date },
      actor: Actor,
    ): Promise<TaxRate> {
      notInPast(input.effectiveFrom);
      assertGstRateAllowed(settings, input.rateBps, input.effectiveFrom);
      return insertOnce(() =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .insert(taxRates)
            .values({ ...input, createdBy: actor.userId, createdAt: clock.now() })
            .returning();
          if (!row) throw new Error('insert returned no row');
          await audit(tx, actor, 'pricing.tax_rate.added', `tax:${row.code}`, {
            rateBps: row.rateBps,
            effectiveFrom: row.effectiveFrom.toISOString(),
          });
          return row;
        }),
      );
    },

    async addTradeTier(
      input: { tier: string; scope: string; discountBps: number; effectiveFrom: Date },
      actor: Actor,
    ): Promise<TradeTier> {
      notInPast(input.effectiveFrom);
      return insertOnce(() =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .insert(tradeTiers)
            .values({ ...input, createdBy: actor.userId, createdAt: clock.now() })
            .returning();
          if (!row) throw new Error('insert returned no row');
          await audit(tx, actor, 'pricing.trade_tier.added', `tier:${row.tier}:${row.scope}`, {
            discountBps: row.discountBps,
            effectiveFrom: row.effectiveFrom.toISOString(),
          });
          return row;
        }),
      );
    },

    listVolumeRules() {
      return db
        .select()
        .from(tradeVolumeRules)
        .orderBy(tradeVolumeRules.tier, desc(tradeVolumeRules.effectiveFrom));
    },

    /** E5: a tier's 90-day spend threshold from a time on; the tier must have a default discount. */
    async addVolumeRule(
      input: { tier: string; minSpendPaise: bigint; effectiveFrom: Date },
      actor: Actor,
    ): Promise<VolumeRuleRow> {
      notInPast(input.effectiveFrom);
      const [known] = await db
        .select({ tier: tradeTiers.tier })
        .from(tradeTiers)
        .where(and(eq(tradeTiers.tier, input.tier), eq(tradeTiers.scope, 'default')))
        .limit(1);
      if (!known) {
        const message = `Tier ${input.tier} has no default discount; add one first.`;
        throw new AppError('TIER_UNKNOWN', 422, message);
      }
      return insertOnce(() =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .insert(tradeVolumeRules)
            .values({ ...input, createdBy: actor.userId, createdAt: clock.now() })
            .returning();
          if (!row) throw new Error('insert returned no row');
          await audit(tx, actor, 'pricing.volume_rule.added', `volume:${row.tier}`, {
            minSpendPaise: String(row.minSpendPaise),
            effectiveFrom: row.effectiveFrom.toISOString(),
          });
          return row;
        }),
      );
    },

    /**
     * E5 for Network's daily move: the volume rules in force at `at`, and each tier's default
     * discount in force then (its `default` scope).
     */
    async volumeRules(at: Date) {
      const [rules, tiers] = await Promise.all([
        db.select().from(tradeVolumeRules).where(lte(tradeVolumeRules.effectiveFrom, at)),
        db
          .select()
          .from(tradeTiers)
          .where(and(eq(tradeTiers.scope, 'default'), lte(tradeTiers.effectiveFrom, at)))
          .orderBy(desc(tradeTiers.effectiveFrom)),
      ]);
      const defaultDiscountBps = new Map<string, number>();
      for (const t of tiers) {
        if (!defaultDiscountBps.has(t.tier)) defaultDiscountBps.set(t.tier, t.discountBps);
      }
      return { rules: rulesInForce(rules, at), defaultDiscountBps };
    },
  };
}

export type PricingService = ReturnType<typeof createPricingService>;
