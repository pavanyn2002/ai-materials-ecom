// A supplier's distribution of a period (docs/design/supplier-statements.md S11; plan
// TD-18): sales by origin (branch), buyers and repeat buyers, discounts and slow stock. The
// orders and their roll-up are seller analytics' own (`insights.ts`, `insights-rules.ts`), keyed
// by origin, so the origins add up to its totals. Counts of buyers only: never who they are.
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, gt, gte, inArray, lt, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { Insights } from './insights';
import { addDays, istStart, rollUp, type OrderRollup, type Period } from './insights-rules';
import type { OrderLine } from './rules';
import { commerceLocations, commercePriceItems, materialsOrders, offerOnSale } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import { DISTRIBUTION_ENABLED, SLOW_STOCK_DAYS } from './supplier-statement-settings';

/** Slow offers listed, largest value first; the totals cover all of them. */
export const SLOW_LISTED = 50;

export interface Discounts {
  /** The supplier's own promotions' discounts on the period's kept orders, before GST. */
  sellerPaise: bigint;
  /** {Brand}-funded promotions on them: not the supplier's cost. */
  platformPaise: bigint;
  /** Lines sold at a trade tier's discount. */
  tierLines: number;
  /** Orders with any of the three. */
  orders: number;
}

/** S11: the discounts on orders not cancelled, from their frozen lines. */
export function discountsOf(
  orders: readonly { cancelled: boolean; lines: readonly OrderLine[] }[],
): Discounts {
  const out: Discounts = { sellerPaise: 0n, platformPaise: 0n, tierLines: 0, orders: 0 };
  for (const order of orders) {
    if (order.cancelled) continue;
    let any = false;
    for (const line of order.lines) {
      const seller = BigInt(line.sellerDiscountPaise ?? '0');
      const platform = BigInt(line.discountPaise ?? '0');
      const tier = (line.tierDiscountBps ?? 0) > 0;
      out.sellerPaise += seller;
      out.platformPaise += platform;
      if (tier) out.tierLines += 1;
      if (seller > 0n || platform > 0n || tier) any = true;
    }
    if (any) out.orders += 1;
  }
  return out;
}

/**
 * S11: of the period's buyers, those who had bought from the supplier before: more than one paid
 * checkout up to the period's end. `checkouts` counts each buyer's paid checkouts until then.
 */
export function repeatBuyers(
  inPeriod: ReadonlySet<string>,
  checkouts: ReadonlyMap<string, number>,
): { buyers: number; repeat: number } {
  let repeat = 0;
  for (const key of inPeriod) if ((checkouts.get(key) ?? 0) > 1) repeat += 1;
  return { buyers: inPeriod.size, repeat };
}

export interface SlowOffer {
  offerId: string;
  variantId: string;
  locationId: string | null;
  units: number;
  valuePaise: bigint;
}

/** S11: offers with stock on hand, older than the window, none of which sold in it. */
export function slowStock(
  offers: readonly {
    id: string;
    variantId: string;
    locationId: string | null;
    stockOnHand: number;
    pricePaise: bigint;
  }[],
  sold: ReadonlySet<string>,
): { offers: number; units: number; valuePaise: bigint; listed: SlowOffer[] } {
  const slow = offers
    .filter((o) => o.stockOnHand > 0 && !sold.has(o.id))
    .map((o) => ({
      offerId: o.id,
      variantId: o.variantId,
      locationId: o.locationId,
      units: o.stockOnHand,
      valuePaise: BigInt(o.stockOnHand) * o.pricePaise,
    }))
    .sort((x, y) => (y.valuePaise > x.valuePaise ? 1 : y.valuePaise < x.valuePaise ? -1 : 0));
  return {
    offers: slow.length,
    units: slow.reduce((acc, o) => acc + o.units, 0),
    valuePaise: slow.reduce((acc, o) => acc + o.valuePaise, 0n),
    listed: slow.slice(0, SLOW_LISTED),
  };
}

export function createSupplierDistribution(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  insights: Pick<Insights, 'ordersIn'>;
}) {
  const { db, clock, settings, insights } = deps;

  return {
    async distribution(orgId: string, period: Period) {
      const now = clock.now();
      const scope = `party:${orgId}`;
      if (!settings.at(DISTRIBUTION_ENABLED, now, scope)) {
        throw new AppError('DISTRIBUTION_OFF', 409, 'Distribution is not available here.');
      }
      const slowDays = settings.at(SLOW_STOCK_DAYS, now, scope);
      const { orders, refunds, rows } = await insights.ordersIn(orgId, period);
      const originOf = new Map(rows.map((r) => [r.order.id, r.order.locationId]));
      const places = await db
        .select({ id: commerceLocations.id, name: commerceLocations.name })
        .from(commerceLocations)
        .where(eq(commerceLocations.sellerOrgId, orgId));
      const names = new Map(places.map((p) => [p.id, p.name]));

      // By origin: seller analytics' own roll-up over each origin's orders.
      const keys = [...new Set(rows.map((r) => r.order.locationId))];
      const byOrigin = keys
        .map((locationId) => {
          const mine = orders.filter((o) => originOf.get(o.id) === locationId);
          const ids = new Set(mine.map((o) => o.id));
          const totals: OrderRollup = rollUp(
            mine,
            refunds.filter((r) => ids.has(r.orderId)),
          ).totals;
          return { locationId, name: locationId ? (names.get(locationId) ?? null) : null, totals };
        })
        .sort((x, y) => (x.name ?? '').localeCompare(y.name ?? ''));
      const totals = rollUp(orders, refunds).totals;

      // Buyers: a business by its organisation, a person by themselves; counts only.
      const buyerKey = sql<string>`coalesce(${commerceCheckouts.buyerOrgId}, ${materialsOrders.customerId})`;
      const end = istStart(addDays(period.to, 1));
      const history = await db
        .select({
          key: buyerKey,
          checkouts: sql<number>`count(distinct ${materialsOrders.checkoutId})::int`,
          inPeriod: sql<number>`(count(*) filter (where ${commerceCheckouts.paidAt} >= ${istStart(period.from).toISOString()}::timestamptz))::int`,
        })
        .from(materialsOrders)
        .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
        .where(
          and(
            eq(materialsOrders.kind, 'marketplace'),
            eq(materialsOrders.sellerOrgId, orgId),
            eq(commerceCheckouts.status, 'paid'),
            lt(commerceCheckouts.paidAt, end),
          ),
        )
        .groupBy(buyerKey);
      const buyers = repeatBuyers(
        new Set(history.filter((h) => h.inPeriod > 0).map((h) => h.key)),
        new Map(history.map((h) => [h.key, h.checkouts])),
      );

      const discounts = discountsOf(
        rows.map((r) => ({ cancelled: r.order.cancelReason !== null, lines: r.order.lines })),
      );

      // Slow stock: as of now, whatever the period.
      const since = new Date(now.getTime() - slowDays * 86_400_000);
      const offers = await db
        .select({
          id: commercePriceItems.id,
          variantId: commercePriceItems.variantId,
          locationId: commercePriceItems.locationId,
          stockOnHand: commercePriceItems.stockOnHand,
          pricePaise: commercePriceItems.pricePaise,
        })
        .from(commercePriceItems)
        .where(
          and(
            eq(commercePriceItems.sellerOrgId, orgId),
            eq(commercePriceItems.stockTracked, true),
            gt(commercePriceItems.stockOnHand, 0),
            lt(commercePriceItems.createdAt, since),
            offerOnSale(),
          ),
        );
      // The offers sold since then, worked out in the database: the orders' lines stay there.
      const soldOffer = sql<string>`l.value->>'priceItemId'`;
      const recent =
        offers.length === 0
          ? []
          : await db
              .selectDistinct({ priceItemId: soldOffer })
              .from(materialsOrders)
              .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
              .innerJoin(sql`jsonb_array_elements(${materialsOrders.lines}) as l(value)`, sql`true`)
              .where(
                and(
                  eq(materialsOrders.kind, 'marketplace'),
                  eq(materialsOrders.sellerOrgId, orgId),
                  eq(commerceCheckouts.status, 'paid'),
                  gte(commerceCheckouts.paidAt, since),
                  inArray(materialsOrders.status, [
                    'paid',
                    'confirmed',
                    'dispatched',
                    'delivered',
                    'claimed',
                    'returning',
                    'released',
                  ]),
                ),
              );
      const sold = new Set(recent.map((r) => r.priceItemId));
      return {
        period: { from: period.from, to: period.to },
        totals,
        byOrigin,
        buyers,
        discounts,
        slowStock: { days: slowDays, ...slowStock(offers, sold) },
      };
    },
  };
}

export type SupplierDistribution = ReturnType<typeof createSupplierDistribution>;
