// Commerce and Logistics wired together (logistics.md §6, offers.md §6; marketplace-orders.md
// §6): the shipments seller orders book, R1-12's `DeliveryEstimates` from the carrier's transit
// days, and Logistics' lead-days port read from the sellers' offers.
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, inArray, max } from 'drizzle-orm';
import type { Logistics } from '../logistics';
import { DEFAULT_LEAD_DAYS } from './offer-rules';
import { cityServiceArea, type DeliveryEstimates } from './ports';
import { commercePriceItems, offerOnSale } from './schema';

/** What seller orders need of Logistics: quotes, shipments, its holidays, whether a carrier is set. */
export type MarketplaceLogistics = Pick<
  Logistics,
  'quotes' | 'shipments' | 'settings' | 'provider'
>;

/** G4: a buy box waits this long for freight quotes before ranking without the late ones. */
const FREIGHT_DEADLINE_MS = 2_500;

const unavailable = (error: unknown) =>
  error instanceof AppError && error.code === 'LOGISTICS_UNAVAILABLE';

/**
 * offers.md §6: a located origin's transit days to the destination's PIN code from the carrier,
 * asked once per PIN code. A city-wide offer (no PIN code), a destination without one, no carrier,
 * or a carrier that is down fall back to the city rule (Q2), so the buy box always answers.
 */
export function logisticsDelivery(logistics: MarketplaceLogistics): DeliveryEstimates {
  return {
    async transitDays(origins, to) {
      const byCity = await cityServiceArea.transitDays(origins, to);
      if (!logistics.provider || !to.pincode) return byCity;
      const pincodes = [...new Set(origins.flatMap((o) => (o.pincode ? [o.pincode] : [])))];
      let days: (number | null)[];
      try {
        days = await logistics.quotes.transitDays(
          pincodes.map((pincode) => ({ pincode })),
          to.pincode,
        );
      } catch (error) {
        if (unavailable(error)) return byCity;
        throw error;
      }
      const byPincode = new Map(pincodes.map((pincode, i) => [pincode, days[i] ?? null]));
      return new Map(
        origins.map((o) => [
          o.key,
          o.pincode ? (byPincode.get(o.pincode) ?? null) : (byCity.get(o.key) ?? null),
        ]),
      );
    },
    /**
     * G4: the carrier's quote for each offer's goods, all at once within a deadline; any failure
     * (the carrier down, a product without a parcel size, a refused input) is a missing quote,
     * so a PIN code never fails the buy box.
     */
    async freight(origins, toPincode) {
      if (!logistics.provider) return new Map();
      const quoted = await Promise.all(
        origins.map(async (o) => {
          const quote = logistics.quotes
            .quoteConsignment(toPincode, {
              sellerOrgId: o.sellerOrgId,
              pickupPincode: o.pickupPincode,
              leadDays: o.leadDays,
              declaredValuePaise: o.declaredValuePaise,
              items: [{ variantId: o.variantId, quantity: o.quantity }],
            })
            .then((q) => (q.serviceable && q.freight ? q.freight.freightPaise : null))
            .catch(() => null);
          const deadline = new Promise<null>((resolve) => {
            setTimeout(() => resolve(null), FREIGHT_DEADLINE_MS).unref?.();
          });
          return [o.key, await Promise.race([quote, deadline])] as const;
        }),
      );
      return new Map(quoted);
    },
  };
}

/**
 * Logistics' lead-days port (logistics.md Q4): the slowest active offer of the seller among these
 * variants, so a consignment is ready when its slowest item is; 1 day when it has none.
 */
export function offerLeadDays(db: Db) {
  return async (sellerOrgId: string, variantIds: readonly string[]): Promise<number> => {
    if (variantIds.length === 0) return DEFAULT_LEAD_DAYS;
    const [row] = await db
      .select({ days: max(commercePriceItems.leadDays) })
      .from(commercePriceItems)
      .where(
        and(
          eq(commercePriceItems.sellerOrgId, sellerOrgId),
          offerOnSale(),
          inArray(commercePriceItems.variantId, [...new Set(variantIds)]),
        ),
      );
    return row?.days ?? DEFAULT_LEAD_DAYS;
  };
}
