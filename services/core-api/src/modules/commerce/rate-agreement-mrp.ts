// An agreed price against the MRP the supplier declares (offers.md O10, R3-16; Legal Metrology):
// the price with GST and the levies in the offer's unit, as checkout charges it, never above the
// offer's MRP. Asked when an agreement is proposed and confirmed, when a call-off is drafted and
// when it is placed (rate-agreements.md A3, A5; TD-27 review M3), since the MRP and the GST rate
// may change while an agreement stands.
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { inArray } from 'drizzle-orm';
import { mrpLevies, mrpPrice } from './offer-rules';
import type { CommercePorts } from './ports';
import { commercePriceItems } from './schema';

export function rateMrpCheck(deps: { db: Db; clock: Clock; ports: CommercePorts }) {
  const { db, clock, ports } = deps;

  /** The offers among these whose unit price, as agreed, is above their MRP now. */
  return async function aboveMrp(
    items: readonly { offerId: string; unitPaise: bigint }[],
  ): Promise<Set<string>> {
    const ids = [...new Set(items.map((i) => i.offerId))];
    if (ids.length === 0) return new Set();
    const offers = new Map(
      (await db.select().from(commercePriceItems).where(inArray(commercePriceItems.id, ids))).map(
        (o) => [o.id, o],
      ),
    );
    const variants = new Map(
      (await ports.variants([...new Set([...offers.values()].map((o) => o.variantId))])).map(
        (v) => [v.id, v],
      ),
    );
    const now = clock.now();
    const leviesOf = mrpLevies(ports.levyCharges?.bind(ports), now);
    const above = new Set<string>();
    for (const item of items) {
      const offer = offers.get(item.offerId);
      const variant = offer ? variants.get(offer.variantId) : undefined;
      if (!offer || !variant || offer.mrpPaise === null) continue;
      const rate = await ports.gstRateBps(variant.hsn, now);
      const levies = await leviesOf(variant.hsn, offer.unit);
      if (mrpPrice(item.unitPaise, rate ?? null, levies, offer.unit).totalPaise > offer.mrpPaise) {
        above.add(item.offerId);
      }
    }
    return above;
  };
}

export type RateMrpCheck = ReturnType<typeof rateMrpCheck>;
