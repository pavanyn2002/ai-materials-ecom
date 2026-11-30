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
