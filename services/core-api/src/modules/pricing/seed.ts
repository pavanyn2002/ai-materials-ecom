// Local GST rates (pricing.md §6): what a fresh local database needs to quote, such as freight's
// SAC so the mock carrier's quotes work (logistics.md Q6). A code that already has a rate is left
// alone: rates are append-only and effective-dated, so seeding never changes one.
import type { PricingService } from './service';

export async function seedTaxRates(
  pricing: PricingService,
  rates: readonly { code: string; rateBps: number }[],
  actor: { userId: string },
  at: Date,
): Promise<number> {
  let added = 0;
  for (const { code, rateBps } of rates) {
    if ((await pricing.listTaxRates(code)).length > 0) continue;
    await pricing.addTaxRate({ code, rateBps, effectiveFrom: at }, actor);
    added += 1;
  }
  return added;
}

/**
 * A default commission for synthetic data (the demo seed): without any commission rule a release,
 * a split or a milestone's completion stops with PRICING_RULE_MISSING, by design ("never a silent
 * zero", pricing.md). A default that is already there, at any rate, is left alone. Returns the
 * number added (0 or 1).
 */
export async function seedDefaultCommission(
  pricing: Pick<PricingService, 'listRules' | 'addRule'>,
  rateBps: number,
  actor: { userId: string },
): Promise<number> {
  const existing = await pricing.listRules({ kind: 'commission', scope: 'default' });
  if (existing.length > 0) return 0;
  await pricing.addRule({ kind: 'commission', scope: 'default', rateBps }, actor);
  return 1;
}
