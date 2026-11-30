// B2B price lists (docs/design/supply-chain.md S6, S7): a distributor keeps, per brand it is
// authorised for and per dealer tier, a discount for the brand and for named products. Each save is
// a new version (pricing.md I4); the line's discount is its product's, else the brand's, else none.
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, desc, eq, inArray, lte } from 'drizzle-orm';
import { pricingB2bPriceListItems, pricingB2bPriceLists, type B2bPriceListRow } from './b2b-schema';

/** What the lists ask of Network and Catalogue (§6), wired in app.ts. */
export interface B2bPorts {
  /** Network: the organisation is an active distributor of the verified brand. */
  isDistributor(orgId: string, brandId: string): Promise<boolean>;
  /** Network and Catalogue: of these products, those that are not the brand's own. */
  foreignProducts(brandId: string, productIds: readonly string[]): Promise<string[]>;
  /** Catalogue: each product's page and title, for the distributor's screen. */
  productFacts(
    productIds: readonly string[],
  ): Promise<Map<string, { slug: string; title: string }>>;
}

/**
 * NET-4: the most a B2B list takes off, 90%. A dealer's line at 100% off would be goods for
 * nothing, through the seller-funded discount; a distributor's typo is refused, never priced.
 */
export const MAX_B2B_DISCOUNT_BPS = 9_000;

export interface B2bListInput {
  brandDiscountBps: number | null;
  products: readonly { productId: string; discountBps: number }[];
}

export interface B2bList {
  brandId: string;
  tier: string;
  brandDiscountBps: number | null;
  products: { productId: string; discountBps: number }[];
  effectiveFrom: Date;
}

export interface B2bActor {
  userId: string;
  requestId?: string | undefined;
}

/**
 * S6: a product's own discount, else the brand's; absent when the list prices neither. At most
 * `MAX_B2B_DISCOUNT_BPS` (NET-4), also from a list saved above it before the cap.
 */
export function listDiscount(
  list: Pick<B2bList, 'brandDiscountBps' | 'products'>,
  productId: string,
): number | undefined {
  const own = list.products.find((p) => p.productId === productId);
  const bps = own ? own.discountBps : list.brandDiscountBps;
  return bps === null ? undefined : Math.min(bps, MAX_B2B_DISCOUNT_BPS);
}

/** The latest version per brand and tier, from versions newest first. */
const latest = (rows: readonly B2bPriceListRow[]) => {
  const seen = new Map<string, B2bPriceListRow>();
  for (const row of rows) {
    const key = `${row.brandId}|${row.tier}`;
    if (!seen.has(key)) seen.set(key, row);
  }
  return [...seen.values()];
};

export function createB2bPriceLists(deps: { db: Db; clock: Clock; ports: B2bPorts }) {
  const { db, clock, ports } = deps;

  async function withItems(rows: readonly B2bPriceListRow[]): Promise<B2bList[]> {
    if (rows.length === 0) return [];
    const items = await db
      .select()
      .from(pricingB2bPriceListItems)
      .where(
        inArray(
          pricingB2bPriceListItems.listId,
          rows.map((r) => r.id),
        ),
      );
    return rows.map((r) => ({
      brandId: r.brandId,
      tier: r.tier,
      brandDiscountBps: r.brandDiscountBps,
      products: items
        .filter((i) => i.listId === r.id)
        .map((i) => ({ productId: i.productId, discountBps: i.discountBps }))
        .sort((a, b) => a.productId.localeCompare(b.productId)),
      effectiveFrom: r.effectiveFrom,
    }));
  }

  /** The versions in force at `at` for the seller, optionally one brand and tier. */
  async function current(
    sellerOrgId: string,
    at: Date,
    key?: { brandId: string; tier: string },
  ): Promise<B2bList[]> {
    const rows = await db
      .select()
      .from(pricingB2bPriceLists)
      .where(
        and(
          eq(pricingB2bPriceLists.sellerOrgId, sellerOrgId),
          lte(pricingB2bPriceLists.effectiveFrom, at),
          key ? eq(pricingB2bPriceLists.brandId, key.brandId) : undefined,
          key ? eq(pricingB2bPriceLists.tier, key.tier) : undefined,
        ),
      )
      .orderBy(desc(pricingB2bPriceLists.effectiveFrom), desc(pricingB2bPriceLists.id));
    return withItems(latest(rows));
  }

  return {
    /** The products' pages and titles (Catalogue's). */
    productFacts: (productIds: readonly string[]) => ports.productFacts(productIds),

    /** The distributor's lists in force now, by brand and tier. */
    lists: (sellerOrgId: string) => current(sellerOrgId, clock.now()),

    /** S6: the discount on each of these products for the tier; unpriced products are absent. */
    async discounts(
      sellerOrgId: string,
      brandId: string,
      tier: string,
      productIds: readonly string[],
    ): Promise<Map<string, number>> {
      const [list] = await current(sellerOrgId, clock.now(), { brandId, tier });
      const found = new Map<string, number>();
      if (!list) return found;
      for (const productId of productIds) {
        const bps = listDiscount(list, productId);
        if (bps !== undefined) found.set(productId, bps);
      }
      return found;
    },

    /**
     * S7: the distributor saves its list for a brand and tier, whole, as a new version from now.
     * Refused unless it is the brand's authorised distributor and every product is the brand's.
     */
    async setList(
      sellerOrgId: string,
      brandId: string,
      tier: string,
      input: B2bListInput,
      actor: B2bActor,
    ): Promise<B2bList> {
      if (!(await ports.isDistributor(sellerOrgId, brandId))) {
        const message = 'Only the brand’s authorised distributors keep its B2B prices.';
        throw new AppError('NOT_A_DISTRIBUTOR', 403, message);
      }
      const discounts = [input.brandDiscountBps ?? 0, ...input.products.map((p) => p.discountBps)];
      if (discounts.some((bps) => bps > MAX_B2B_DISCOUNT_BPS)) {
        throw new AppError('B2B_DISCOUNT_TOO_HIGH', 422, 'A B2B discount is at most 90%.', {
          maxBps: MAX_B2B_DISCOUNT_BPS,
        });
      }
      const productIds = input.products.map((p) => p.productId);
      if (new Set(productIds).size !== productIds.length) {
        throw new AppError('PRODUCT_REPEATED', 422, 'Name each product once.');
      }
      const foreign = await ports.foreignProducts(brandId, productIds);
      if (foreign.length > 0) {
        throw new AppError('PRODUCT_NOT_OF_BRAND', 422, 'Only the brand’s own products.', {
          productIds: foreign,
        });
      }
      const now = clock.now();
      const id = newId('bpl');
      await db.transaction(async (tx) => {
        await tx.insert(pricingB2bPriceLists).values({
          id,
          sellerOrgId,
          brandId,
          tier,
          brandDiscountBps: input.brandDiscountBps,
          effectiveFrom: now,
          createdBy: actor.userId,
          createdAt: now,
        });
        if (input.products.length > 0) {
          await tx
            .insert(pricingB2bPriceListItems)
            .values(input.products.map((p) => ({ listId: id, ...p })));
        }
        await writeAudit(
          tx,
          {
            actor: { type: 'user', id: actor.userId },
            action: 'pricing.b2b_price_list.set',
            aggregate: { type: 'pricing_b2b_price_list', id: `${sellerOrgId}:${brandId}:${tier}` },
            after: {
              listId: id,
              brandDiscountBps: input.brandDiscountBps,
              products: input.products.length,
            },
            ...(actor.requestId ? { requestId: actor.requestId } : {}),
          },
          clock,
        );
      });
      return {
        brandId,
        tier,
        brandDiscountBps: input.brandDiscountBps,
        products: [...input.products].sort((a, b) => a.productId.localeCompare(b.productId)),
        effectiveFrom: now,
      };
    },
  };
}

export type B2bPriceLists = ReturnType<typeof createB2bPriceLists>;
