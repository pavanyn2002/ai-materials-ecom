// Supplier price levels (docs/design/price-levels.md; TD-28): a seller's own ladders, set
// whole and versioned, for the products and brands it has offers of (L1); and, for line pricing,
// each line's ladder (the product's, else its brand's, L3) with the buyer's spend with each seller
// (L5), read in two bounded queries per cart whatever its size.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, count, eq, gte, inArray, isNull, notInArray, or, sql, sum } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { CommercePorts, VariantFacts } from './ports';
import {
  brandKey,
  ladderFor,
  slabProblems,
  type LadderScope,
  type Slab,
  type SlabProblem,
} from './price-level-rules';
import {
  priceLevelLimits,
  PRICE_LEVEL_SPEND_DAYS,
  PRICE_LEVELS_ENABLED,
} from './price-level-settings';
import { commercePriceItems, materialsOrders } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import { commercePriceLadders, type PriceLadder, type SlabRow } from './schema-price-levels';
import type { Actor, OrderStore } from './store';

const DAY_MS = 86_400_000;

/** A ladder with its slabs as numbers. */
export interface Ladder {
  id: string;
  scope: LadderScope;
  slabs: Slab[];
}

/** What a seller may set ladders for: the products and brands of its offers. */
export interface Offered {
  products: { productId: string; slug: string; title: string; brand: string }[];
  brands: { key: string; name: string }[];
}

/** A ladder to save (L1): one product or one brand, its slabs, and the version read. */
export type LadderInput = (
  { scope: 'product'; productId: string } | { scope: 'brand'; brand: string }
) & { slabs: Slab[]; version: number };

/** What line pricing asks: the buyer, and each goods line's seller, product and brand. */
export interface LevelQuery {
  /** The business the cart is bought for (L5); null for the customer's own purchase. */
  buyerOrgId: string | null;
  /** The customer, for a personal purchase's spend; null leaves personal spend at nothing. */
  customerId: string | null;
  lines: readonly { sellerOrgId: string; productId: string; brand: string }[];
}

/** For each asked line, in order: its ladder (none without one) and the buyer's spend. */
export interface LineLevels {
  ladders: (Ladder | undefined)[];
  spend: (bigint | undefined)[];
  spendDays: number;
}

export const slabsOf = (rows: readonly SlabRow[]): Slab[] =>
  rows.map((r) => ({
    name: r.name,
    minQuantity: r.minQuantity,
    minSpendPaise: BigInt(r.minSpendPaise),
    discountBps: r.discountBps,
  }));

const ladderOf = (row: PriceLadder): Ladder => ({
  id: row.id,
  scope: row.scope,
  slabs: slabsOf(row.slabs),
});

const invalid = (problems: SlabProblem[]) =>
  new AppError('PRICE_LEVEL_INVALID', 422, 'A slab is not right; see each problem.', {
    problems,
  });
const changed = (version: number) =>
  new AppError(
    'PRICE_LEVEL_CHANGED',
    409,
    'The ladder was changed since you read it; read it again.',
    { version },
  );
const off = () => new AppError('PRICE_LEVELS_OFF', 409, 'Price levels are switched off for now.');

export function createPriceLevels(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: Pick<CommercePorts, 'variants'>;
  store: Pick<OrderStore, 'audit'>;
}) {
  const { db, clock, settings, ports, store } = deps;

  /** L1: the products and brands of the seller's offers (withdrawn ones too: they may return). */
  async function offered(sellerOrgId: string): Promise<Offered> {
    const rows = await db
      .selectDistinct({ variantId: commercePriceItems.variantId })
      .from(commercePriceItems)
      .where(eq(commercePriceItems.sellerOrgId, sellerOrgId));
    const variants: VariantFacts[] =
      rows.length === 0 ? [] : await ports.variants(rows.map((r) => r.variantId));
    const products = new Map<string, Offered['products'][number]>();
    const brands = new Map<string, string>();
    for (const v of variants) {
      if (!products.has(v.productId)) {
        products.set(v.productId, {
          productId: v.productId,
          slug: v.productSlug,
          title: v.title,
          brand: v.brand,
        });
      }
      const key = brandKey(v.brand);
      if (key && !brands.has(key)) brands.set(key, v.brand.trim());
    }
    return {
      products: [...products.values()].sort((a, b) => a.title.localeCompare(b.title)),
      brands: [...brands.entries()]
        .map(([key, name]) => ({ key, name }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    };
  }

  return {
    offered,

    /** The settings a seller's page shows. */
    limits: () => priceLevelLimits(settings),

    /** The seller's own ladders, products first, then brands. */
    async ladders(sellerOrgId: string): Promise<PriceLadder[]> {
      return db
        .select()
        .from(commercePriceLadders)
        .where(eq(commercePriceLadders.sellerOrgId, sellerOrgId))
        .orderBy(
          sql`${commercePriceLadders.scope} desc`,
          asc(commercePriceLadders.target),
          asc(commercePriceLadders.id),
        );
    },

    /** L1, L9: one ladder set whole, naming the version read (0 for a new one). */
    async set(sellerOrgId: string, input: LadderInput, actor: Actor): Promise<PriceLadder> {
      if (!settings.at(PRICE_LEVELS_ENABLED)) throw off();
      const limits = priceLevelLimits(settings);
      const problems = slabProblems(input.slabs, limits);
      if (problems.length > 0) throw invalid(problems);
      const known = await offered(sellerOrgId);
      let target: string;
      let brandName: string | null = null;
      if (input.scope === 'product') {
        if (!known.products.some((p) => p.productId === input.productId)) {
          throw new AppError('PRODUCT_NOT_OFFERED', 422, 'You have no offer of that product.');
        }
        target = input.productId;
      } else {
        target = brandKey(input.brand);
        const brand = known.brands.find((b) => b.key === target);
        if (!brand) {
          throw new AppError('BRAND_NOT_OFFERED', 422, 'You have no offer of that brand.');
        }
        brandName = brand.name;
      }
      const slabs: SlabRow[] = input.slabs.map((s) => ({
        name: s.name.trim(),
        minQuantity: s.minQuantity,
        minSpendPaise: String(s.minSpendPaise),
        discountBps: s.discountBps,
      }));
      return db.transaction(async (tx) => {
        const now = clock.now();
        // One seller's saves in turn, so the count and the version hold.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`plv:${sellerOrgId}`}))`);
        const [row] = await tx
          .select()
          .from(commercePriceLadders)
          .where(
            and(
              eq(commercePriceLadders.sellerOrgId, sellerOrgId),
              eq(commercePriceLadders.scope, input.scope),
              eq(commercePriceLadders.target, target),
            ),
          );
        const current = row?.version ?? 0;
        if (input.version !== current) throw changed(current);
        let saved: PriceLadder;
        if (row) {
          [saved] = (await tx
            .update(commercePriceLadders)
            .set({ slabs, brandName, version: current + 1, updatedBy: actor.id, updatedAt: now })
            .where(eq(commercePriceLadders.id, row.id))
            .returning()) as [PriceLadder];
        } else {
          const [{ n }] = (await tx
            .select({ n: count() })
            .from(commercePriceLadders)
            .where(eq(commercePriceLadders.sellerOrgId, sellerOrgId))) as [{ n: number }];
          if (n >= limits.maxLadders) {
            throw new AppError(
              'PRICE_LEVELS_LIMIT',
              409,
              `At most ${limits.maxLadders} price ladders; delete one first.`,
            );
          }
          [saved] = (await tx
            .insert(commercePriceLadders)
            .values({
              id: newId('plv'),
              sellerOrgId,
              scope: input.scope,
              target,
              brandName,
              slabs,
              version: 1,
              createdBy: actor.id,
              createdAt: now,
              updatedBy: actor.id,
              updatedAt: now,
            })
            .returning()) as [PriceLadder];
        }
        await store.audit(
          tx,
          actor,
          'commerce.price_ladder.set',
          { type: 'price_ladder', id: saved.id },
          { sellerOrgId, scope: saved.scope, slabs: slabs.length, version: saved.version },
        );
        return saved;
      });
    },

    /** L1, L9: a ladder deleted, naming the version read; another seller's is 404. */
    async remove(sellerOrgId: string, ladderId: string, version: number, actor: Actor) {
      if (!settings.at(PRICE_LEVELS_ENABLED)) throw off();
      await db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(commercePriceLadders)
          .where(
            and(
              eq(commercePriceLadders.id, ladderId),
              eq(commercePriceLadders.sellerOrgId, sellerOrgId),
            ),
          )
          .for('update');
        if (!row) throw new AppError('NOT_FOUND', 404, 'No such price ladder.');
        if (row.version !== version) throw changed(row.version);
        await tx.delete(commercePriceLadders).where(eq(commercePriceLadders.id, ladderId));
        await store.audit(
          tx,
          actor,
          'commerce.price_ladder.deleted',
          { type: 'price_ladder', id: ladderId },
          { sellerOrgId, scope: row.scope, version: row.version },
        );
      });
    },

    /**
     * L2, L3, L5: each line's ladder and the buyer's spend with its seller, in one query for the
     * ladders and one for the spend. Off (L9), no line has a ladder.
     */
    async forLines(query: LevelQuery): Promise<LineLevels> {
      const spendDays = settings.at(PRICE_LEVEL_SPEND_DAYS);
      const none: LineLevels = {
        ladders: query.lines.map(() => undefined),
        spend: query.lines.map(() => undefined),
        spendDays,
      };
      if (query.lines.length === 0 || !settings.at(PRICE_LEVELS_ENABLED)) return none;
      const sellers = [...new Set(query.lines.map((l) => l.sellerOrgId))];
      const products = [...new Set(query.lines.map((l) => l.productId))];
      const brands = [...new Set(query.lines.map((l) => brandKey(l.brand)).filter(Boolean))];
      const rows = await db
        .select()
        .from(commercePriceLadders)
        .where(
          and(
            inArray(commercePriceLadders.sellerOrgId, sellers),
            or(
              and(
                eq(commercePriceLadders.scope, 'product'),
                inArray(commercePriceLadders.target, products),
              ),
              brands.length === 0
                ? sql`false`
                : and(
                    eq(commercePriceLadders.scope, 'brand'),
                    inArray(commercePriceLadders.target, brands),
                  ),
            ),
          ),
        );
      if (rows.length === 0) return none;
      const byKey = new Map(
        rows.map((r) => [`${r.sellerOrgId}|${r.scope}|${r.target}`, ladderOf(r)]),
      );
      const ladders = query.lines.map((l) =>
        ladderFor(
          byKey.get(`${l.sellerOrgId}|product|${l.productId}`),
          byKey.get(`${l.sellerOrgId}|brand|${brandKey(l.brand)}`),
        ),
      );
      // Spend only matters to sellers whose ladders have a spend threshold.
      const spenders = [
        ...new Set(
          query.lines.flatMap((l, i) =>
            ladders[i]?.slabs.some((s) => s.minSpendPaise > 0n) ? [l.sellerOrgId] : [],
          ),
        ),
      ];
      const spent = await spendWith(spenders, query, spendDays);
      return {
        ladders,
        spend: query.lines.map((l, i) =>
          ladders[i] ? (spent.get(l.sellerOrgId) ?? 0n) : undefined,
        ),
        spendDays,
      };
    },
  };

  /** L5: what the buyer bought from each seller in the window, before GST, in one query. */
  async function spendWith(
    sellers: readonly string[],
    query: Pick<LevelQuery, 'buyerOrgId' | 'customerId'>,
    days: number,
  ): Promise<Map<string, bigint>> {
    if (sellers.length === 0) return new Map();
    const buyer = query.buyerOrgId
      ? eq(commerceCheckouts.buyerOrgId, query.buyerOrgId)
      : query.customerId
        ? and(
            isNull(commerceCheckouts.buyerOrgId),
            eq(commerceCheckouts.customerId, query.customerId),
          )
        : undefined;
    if (!buyer) return new Map();
    const since = new Date(clock.now().getTime() - days * DAY_MS);
    const rows = await db
      .select({
        sellerOrgId: materialsOrders.sellerOrgId,
        paise: sum(materialsOrders.taxablePaise),
      })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(materialsOrders.checkoutId, commerceCheckouts.id))
      .where(
        and(
          buyer,
          eq(commerceCheckouts.status, 'paid'),
          gte(commerceCheckouts.paidAt, since),
          eq(materialsOrders.kind, 'marketplace'),
          eq(materialsOrders.sample, false),
          inArray(materialsOrders.sellerOrgId, [...sellers]),
          notInArray(materialsOrders.status, ['cancelled', 'refunded']),
        ),
      )
      .groupBy(materialsOrders.sellerOrgId);
    return new Map(rows.map((r) => [r.sellerOrgId, BigInt(r.paise ?? 0)]));
  }
}

export type PriceLevels = ReturnType<typeof createPriceLevels>;
