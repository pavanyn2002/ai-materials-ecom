// In-stock alternatives (docs/design/alternatives.md §3, A1, A2): the interchangeable products
// offered now at the same place and quantity, within a tenth of the item's price, the soonest
// first. Each is judged by the buy box exactly as its own product page would.
import type { BuyBoxOffer, BuyBoxQuery } from './buy-box';
import { onlyMomentary, type ExclusionReason, type Ranked } from './offer-rules';
import type { AlternativeVariant, CommercePorts } from './ports';
import { ALTERNATIVES_BAND, ALTERNATIVES_SHOWN } from './settings';
import type { SettingsReader } from '../settings';

export interface Alternative {
  variant: AlternativeVariant;
  offer: Ranked<BuyBoxOffer>;
}

export type BuyBoxReader = {
  forVariant(query: BuyBoxQuery): Promise<{
    winner: Ranked<BuyBoxOffer> | null;
    excluded: { offer: BuyBoxOffer; reasons: ExclusionReason[] }[];
  }>;
};

/**
 * The item's reference price (§3): its own winner at the place; else the cheapest offer it has
 * there that only stock or the quantity hold back (an offer in another city, closed or from an
 * ineligible seller is not one); none, and there is nothing to compare against.
 */
function referenceOf(box: Awaited<ReturnType<BuyBoxReader['forVariant']>>) {
  if (box.winner) return box.winner;
  const offers = box.excluded.filter((e) => onlyMomentary(e.reasons)).map((e) => e.offer);
  return offers.reduce<BuyBoxOffer | null>(
    (low, o) => (low === null || o.pricePaise < low.pricePaise ? o : low),
    null,
  );
}

export function createAlternatives(deps: {
  buyBox: BuyBoxReader;
  ports: Pick<CommercePorts, 'specAlternatives'>;
  settings: SettingsReader;
}) {
  return {
    async for(query: BuyBoxQuery): Promise<Alternative[]> {
      const reference = referenceOf(await deps.buyBox.forVariant(query));
      if (!reference) return [];
      // Q1: how far from the item's price an alternative may be, and how many are shown.
      const band = BigInt(deps.settings.at(ALTERNATIVES_BAND));
      const low = (reference.pricePaise * (10_000n - band)) / 10_000n;
      const high = (reference.pricePaise * (10_000n + band)) / 10_000n;
      const found: Alternative[] = [];
      // One at a time: each may ask Logistics for freight, which has its own budget.
      for (const variant of await deps.ports.specAlternatives(query.variantId)) {
        const { winner } = await deps.buyBox.forVariant({ ...query, variantId: variant.variantId });
        // A2: offered now and priceable, sold in the same unit, within the band.
        if (!winner || winner.gstRateBps === null || winner.unit !== reference.unit) continue;
        if (winner.pricePaise < low || winner.pricePaise > high) continue;
        found.push({ variant, offer: winner });
      }
      return found
        .sort(
          (a, b) =>
            a.offer.deliveryDays - b.offer.deliveryDays ||
            (a.offer.pricePaise < b.offer.pricePaise
              ? -1
              : a.offer.pricePaise > b.offer.pricePaise
                ? 1
                : 0),
        )
        .slice(0, deps.settings.at(ALTERNATIVES_SHOWN));
    },
  };
}

export type Alternatives = ReturnType<typeof createAlternatives>;
