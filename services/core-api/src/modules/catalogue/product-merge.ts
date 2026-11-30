// Duplicate products (docs/design/buyer-extras.md DL12–DL14; FG-13): Ops see likely duplicates
// and merge one into another. In one transaction, both products locked (the lower id first, so two
// merges of a pair cannot deadlock): the duplicate's variants move to the kept product, a twin of
// one of its active variants is discontinued and its offers moved by Commerce, collections and the
// brand's restricted lines name the kept product, and the duplicate is archived with
// `merged_into_id`. Both versions move on and both products' events go out (I8).
import { AppError, type Clock } from '@platform/kernel';
import { and, asc, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import {
  duplicateGroups,
  MAX_REDIRECT_HOPS,
  mergeProblem,
  pairTwins,
  replaceInList,
} from './merge-rules';
import { regroup } from './spec-groups';
import {
  catalogueCollections,
  catalogueProducts,
  catalogueProductTextures,
  catalogueVariants,
} from './schema';
import { notFound, type Actor, type Product, type Store, type Tx } from './store';

/** What a merge asks of other modules, in the merge's transaction (wired in catalogue-wiring.ts). */
export interface MergePorts {
  /**
   * Commerce: each pair's offers moved from the duplicate's variant to its twin, except those that
   * would collide with the seller's own offer of the twin at that place or that hold reserved
   * stock (DL13); how many moved and how many stayed.
   */
  moveOffers?(
    tx: Tx,
    pairs: readonly { from: string; to: string }[],
  ): Promise<{ moved: number; left: number }>;
  /** Network: a brand's restricted lines naming the duplicate name the kept product instead. */
  replaceRestricted?(tx: Tx, duplicateId: string, keptId: string): Promise<void>;
}

export interface MergeResult {
  keptId: string;
  duplicateId: string;
  /** Variants moved to the kept product, twins among them. */
  moved: number;
  /** Twins discontinued (DL13). */
  discontinued: number;
  offersMoved: number;
  offersLeft: number;
}

export function createProductMerge(store: Store, ports: MergePorts, clock: Clock) {
  const { db } = store;

  async function lockBoth(tx: Tx, a: string, b: string): Promise<Map<string, Product>> {
    const rows = await tx
      .select()
      .from(catalogueProducts)
      .where(inArray(catalogueProducts.id, [a, b]))
      .orderBy(asc(catalogueProducts.id))
      .for('update');
    return new Map(rows.map((r) => [r.id, r]));
  }

  return {
    /** DL10 (D10): likely duplicates, by category, brand and title once keyed. */
    async duplicates() {
      const rows = await db
        .select({
          id: catalogueProducts.id,
          slug: catalogueProducts.slug,
          categoryId: catalogueProducts.categoryId,
          brand: catalogueProducts.brand,
          title: catalogueProducts.title,
          status: catalogueProducts.status,
          mergedIntoId: catalogueProducts.mergedIntoId,
          updatedAt: catalogueProducts.updatedAt,
        })
        .from(catalogueProducts)
        .where(
          and(
            isNull(catalogueProducts.mergedIntoId),
            inArray(catalogueProducts.status, ['draft', 'active']),
          ),
        );
      return duplicateGroups(rows);
    },

    /** DL12, DL13: merges `duplicateId` into `keptId`. */
    async merge(keptId: string, duplicateId: string, actor: Actor): Promise<MergeResult> {
      return db.transaction(async (tx) => {
        const locked = await lockBoth(tx, keptId, duplicateId);
        const kept = locked.get(keptId);
        const duplicate = locked.get(duplicateId);
        if (!kept || !duplicate) throw notFound('product');
        const problem = mergeProblem(kept, duplicate);
        if (problem) {
          throw new AppError('MERGE_INVALID', 409, 'These products cannot be merged.', { problem });
        }
        const tree = await store.tree(tx);
        const axes = tree
          .effective(kept.categoryId)
          .attributes.filter((a) => a.level === 'variant')
          .map((a) => a.key);
        const variants = await tx
          .select()
          .from(catalogueVariants)
          .where(inArray(catalogueVariants.productId, [keptId, duplicateId]))
          .for('update');
        const pairs = pairTwins(
          variants.filter((v) => v.productId === keptId),
          variants.filter((v) => v.productId === duplicateId),
          axes,
        );
        const twins = pairs.filter((p) => p.twinId !== null);
        // D12: the variant guard lets this transaction alone move variants between products.
        await tx.execute(sql`select set_config('catalogue.merge', 'on', true)`);
        const now = clock.now();
        const [{ last } = { last: null }] = await tx
          .select({ last: max(catalogueVariants.position) })
          .from(catalogueVariants)
          .where(eq(catalogueVariants.productId, keptId));
        // The duplicate's variants join the kept product after its own, in their order.
        const ordered = variants
          .filter((v) => v.productId === duplicateId)
          .sort((a, b) => a.position - b.position);
        let position = (last ?? -1) + 1;
        for (const v of ordered) {
          const twin = twins.some((p) => p.variantId === v.id);
          await tx
            .update(catalogueVariants)
            .set({
              productId: keptId,
              position: position++,
              ...(twin ? { status: 'discontinued' as const } : {}),
              updatedAt: now,
            })
            .where(eq(catalogueVariants.id, v.id));
        }
        // A variant's own textures follow it; the duplicate's product-wide ones stay with it.
        if (ordered.length > 0) {
          await tx
            .update(catalogueProductTextures)
            .set({ productId: keptId })
            .where(
              inArray(
                catalogueProductTextures.variantId,
                ordered.map((v) => v.id),
              ),
            );
        }
        const offers =
          twins.length > 0 && ports.moveOffers
            ? await ports.moveOffers(
                tx,
                twins.map((p) => ({ from: p.variantId, to: p.twinId! })),
              )
            : { moved: 0, left: 0 };
        // Collections name the kept product, once.
        const collections = await tx
          .select({ id: catalogueCollections.id, productIds: catalogueCollections.productIds })
          .from(catalogueCollections)
          .where(sql`${duplicateId} = any(${catalogueCollections.productIds})`);
        for (const c of collections) {
          await tx
            .update(catalogueCollections)
            .set({ productIds: replaceInList(c.productIds, duplicateId, keptId), updatedAt: now })
            .where(eq(catalogueCollections.id, c.id));
        }
        await ports.replaceRestricted?.(tx, duplicateId, keptId);
        const [archived] = await tx
          .update(catalogueProducts)
          .set({
            status: 'archived',
            mergedIntoId: keptId,
            mergedAt: now,
            mergedBy: actor.userId,
            version: duplicate.version + 1,
            updatedAt: now,
          })
          .where(eq(catalogueProducts.id, duplicateId))
          .returning();
        const [grown] = await tx
          .update(catalogueProducts)
          .set({ version: kept.version + 1, updatedAt: now })
          .where(eq(catalogueProducts.id, keptId))
          .returning();
        // The moved variants' spec groups follow their new product (alternatives.md §2).
        await regroup(tx, tree, [keptId]);
        const result: MergeResult = {
          keptId,
          duplicateId,
          moved: ordered.length,
          discontinued: twins.length,
          offersMoved: offers.moved,
          offersLeft: offers.left,
        };
        await store.audit(
          tx,
          actor,
          'catalogue.product.merged',
          { type: 'catalogue_product', id: duplicateId },
          { ...result, collections: collections.length },
        );
        await store.productChanged(tx, archived!, actor);
        await store.productChanged(tx, grown!, actor);
        return result;
      });
    },

    /** DL14: the slug a merged product's slug now lives at; undefined when it was not merged. */
    async redirectOf(slug: string): Promise<string | undefined> {
      let [row] = await db
        .select({ slug: catalogueProducts.slug, mergedIntoId: catalogueProducts.mergedIntoId })
        .from(catalogueProducts)
        .where(eq(catalogueProducts.slug, slug));
      if (!row?.mergedIntoId) return undefined;
      for (let hop = 0; hop < MAX_REDIRECT_HOPS && row?.mergedIntoId; hop++) {
        [row] = await db
          .select({ slug: catalogueProducts.slug, mergedIntoId: catalogueProducts.mergedIntoId })
          .from(catalogueProducts)
          .where(eq(catalogueProducts.id, row.mergedIntoId));
      }
      return row && !row.mergedIntoId ? row.slug : undefined;
    },
  };
}

export type ProductMerge = ReturnType<typeof createProductMerge>;
