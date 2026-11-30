// Curated collections (docs/design/catalogue.md §2, §3, slice B): Ops picks products by style or
// room. Published only when every product is active; the storefront then skips any product
// archived later rather than unpublishing the collection. Ops place one on category pages
// (marketplace-operations.md M3). A smart collection holds a search rule instead of products,
// checked against the live tree when saved and published (recommendations.md RC5).
import { AppError, newId, stateMachine } from '@platform/kernel';
import { and, arrayContains, asc, desc, eq, inArray } from 'drizzle-orm';
import { COLLECTION_MAX_TAGS, ruleCheck, type CollectionRule, type RuleProblem } from '../growth';
import type { SettingsReader } from '../settings';
import { MAX_PLACED, SMART_LIMIT_MAX, SMART_LIMIT_MIN } from './settings';
import { catalogueCollections, catalogueProducts, type CollectionStatus } from './schema';
import { isUniqueViolation, notFound, type Actor, type Store, type Tree, type Tx } from './store';

export type Collection = typeof catalogueCollections.$inferSelect;

export interface CollectionInput {
  slug: string;
  title: string;
  description: string;
  productIds: string[];
  /** The category pages it shows on; none by default. */
  categoryIds?: string[] | undefined;
  /** Growth's style and room codes (style-quiz.md ST1); none by default. */
  styles?: string[] | undefined;
  rooms?: string[] | undefined;
  /** A smart collection's rule (RC5); then it holds no products. */
  rule?: CollectionRule | null | undefined;
}

/** A saved rule's limit is not checked again against the settings (catalogue/settings.ts). */
const ANY_LIMIT = { min: 0, max: Number.MAX_SAFE_INTEGER };

export const COLLECTION = stateMachine<CollectionStatus>('catalogue collection', {
  draft: ['published', 'archived'],
  published: ['draft', 'archived'],
  archived: ['draft'],
});

export function createCollectionService(
  store: Store,
  checkStyleTags?: (styles: readonly string[], rooms: readonly string[]) => Promise<void>,
  settings?: SettingsReader,
) {
  const { db, clock } = store;
  /** `storefront.collections.max_placed` (S3). */
  const placedMost = () => settings?.at(MAX_PLACED) ?? MAX_PLACED.default;

  /** RC5 against the live tree, within `limits`. */
  function ruleProblems(tree: Tree, rule: CollectionRule, limits: { min: number; max: number }) {
    const category = [...tree.byId.values()].find((c) => c.slug === rule.category);
    const effective = category ? tree.effective(category.id) : undefined;
    const live = effective?.active
      ? { facets: effective.attributes.filter((a) => a.facet) }
      : undefined;
    return ruleCheck(rule, live, limits);
  }

  /** §7 `rule_stale`: a saved rule keeps the limit it was saved under; only the tree is checked
   * again, when publishing and on every public read. */
  const staleProblems = (tree: Tree, collection: Collection) =>
    collection.rule ? ruleProblems(tree, collection.rule, ANY_LIMIT) : [];

  function refuse(problems: RuleProblem[]) {
    if (problems.length > 0) {
      throw new AppError('RULE_INVALID', 422, 'The rule does not fit the category.', { problems });
    }
  }

  /** A rule being saved: within the settings' bounds now. */
  async function checkRule(rule: CollectionRule | null | undefined, productIds: readonly string[]) {
    if (!rule) return;
    if (productIds.length > 0) {
      const message = 'A smart collection holds a rule, not products.';
      throw new AppError('COLLECTION_INVALID', 422, message);
    }
    refuse(
      ruleProblems(await store.tree(), rule, {
        min: settings?.at(SMART_LIMIT_MIN) ?? SMART_LIMIT_MIN.default,
        max: settings?.at(SMART_LIMIT_MAX) ?? SMART_LIMIT_MAX.default,
      }),
    );
  }

  /** RC6: what a public read shows; a stale smart collection would widen in search, so it goes. */
  async function shown<T extends { collection: Collection }>(items: T[]): Promise<T[]> {
    if (!items.some((item) => item.collection.rule)) return items;
    const tree = await store.tree();
    return items.filter((item) => staleProblems(tree, item.collection).length === 0);
  }

  /** ST1: tags only from Growth's active styles and rooms. */
  async function checkTags(input: CollectionInput) {
    const styles = [...new Set(input.styles ?? [])];
    const rooms = [...new Set(input.rooms ?? [])];
    if (styles.length > COLLECTION_MAX_TAGS || rooms.length > COLLECTION_MAX_TAGS) {
      const message = `At most ${COLLECTION_MAX_TAGS} styles and ${COLLECTION_MAX_TAGS} rooms.`;
      throw new AppError('COLLECTION_INVALID', 422, message);
    }
    if (styles.length + rooms.length === 0) return;
    if (!checkStyleTags) throw new AppError('STYLE_TAG_UNKNOWN', 422, 'Styles are unavailable.');
    await checkStyleTags(styles, rooms);
  }

  /** I11: every product exists; a published collection holds only active products. */
  async function checkProducts(tx: Tx, productIds: readonly string[], publishing: boolean) {
    if (productIds.length === 0) {
      if (publishing) throw new AppError('COLLECTION_EMPTY', 422, 'Add products first.');
      return;
    }
    const rows = await tx
      .select({ id: catalogueProducts.id, status: catalogueProducts.status })
      .from(catalogueProducts)
      .where(inArray(catalogueProducts.id, [...productIds]));
    const missing = productIds.filter((id) => !rows.some((row) => row.id === id));
    if (missing.length > 0) {
      throw new AppError('PRODUCT_UNKNOWN', 422, 'Some products do not exist.', { missing });
    }
    const inactive = rows.filter((row) => row.status !== 'active').map((row) => row.id);
    if (publishing && inactive.length > 0) {
      const message = 'Publish only active products.';
      throw new AppError('COLLECTION_INVALID', 422, message, { inactive });
    }
  }

  /** Placements name categories that exist (M3). */
  async function checkCategories(categoryIds: readonly string[]) {
    if (categoryIds.length === 0) return;
    const tree = await store.tree();
    const unknown = categoryIds.filter((id) => !tree.byId.has(id));
    if (unknown.length > 0) {
      throw new AppError('CATEGORY_UNKNOWN', 422, 'Some categories do not exist.', { unknown });
    }
  }

  const columnsOf = (input: CollectionInput) => ({
    slug: input.slug,
    title: input.title,
    description: input.description,
    productIds: input.productIds,
    categoryIds: [...new Set(input.categoryIds ?? [])],
    styles: [...new Set(input.styles ?? [])],
    rooms: [...new Set(input.rooms ?? [])],
    rule: input.rule ?? null,
  });

  /** A collection's products that are still active, in its order. */
  async function activeProducts(collection: Collection) {
    const products =
      collection.productIds.length === 0
        ? []
        : await db
            .select()
            .from(catalogueProducts)
            .where(inArray(catalogueProducts.id, collection.productIds));
    return collection.productIds
      .map((id) => products.find((p) => p.id === id && p.status === 'active'))
      .filter((p) => p !== undefined);
  }

  async function lock(tx: Tx, id: string): Promise<Collection> {
    const [row] = await tx
      .select()
      .from(catalogueCollections)
      .where(eq(catalogueCollections.id, id))
      .for('update');
    if (!row) throw notFound('collection');
    return row;
  }

  async function record(tx: Tx, action: string, row: Collection, actor: Actor) {
    const view = {
      slug: row.slug,
      title: row.title,
      status: row.status,
      productIds: row.productIds,
      categoryIds: row.categoryIds,
      styles: row.styles,
      rooms: row.rooms,
      rule: row.rule,
    };
    await store.audit(tx, actor, action, { type: 'catalogue_collection', id: row.id }, view);
    return row;
  }

  async function uniqueSlug<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('SLUG_TAKEN', 409, 'Another collection has this slug.');
      }
      throw error;
    }
  }

  return {
    list: () => db.select().from(catalogueCollections).orderBy(asc(catalogueCollections.slug)),

    /** §7: a smart collection whose category or facets changed under its rule (`rule_stale`). */
    async stale(collection: Collection): Promise<boolean> {
      if (!collection.rule) return false;
      return staleProblems(await store.tree(), collection).length > 0;
    },

    async get(id: string): Promise<Collection> {
      const [row] = await db
        .select()
        .from(catalogueCollections)
        .where(eq(catalogueCollections.id, id));
      if (!row) throw notFound('collection');
      return row;
    },

    async create(input: CollectionInput, actor: Actor): Promise<Collection> {
      await checkCategories(input.categoryIds ?? []);
      await checkTags(input);
      await checkRule(input.rule, input.productIds);
      return uniqueSlug(() =>
        db.transaction(async (tx) => {
          await checkProducts(tx, input.productIds, false);
          const now = clock.now();
          const [row] = await tx
            .insert(catalogueCollections)
            .values({
              id: newId('col'),
              ...columnsOf(input),
              status: 'draft',
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          return record(tx, 'catalogue.collection.created', row as Collection, actor);
        }),
      );
    },

    async update(id: string, input: CollectionInput, actor: Actor): Promise<Collection> {
      await checkCategories(input.categoryIds ?? []);
      await checkTags(input);
      await checkRule(input.rule, input.productIds);
      return uniqueSlug(() =>
        db.transaction(async (tx) => {
          const current = await lock(tx, id);
          await checkProducts(tx, input.productIds, current.status === 'published' && !input.rule);
          const [row] = await tx
            .update(catalogueCollections)
            .set({ ...columnsOf(input), updatedAt: clock.now() })
            .where(eq(catalogueCollections.id, id))
            .returning();
          return record(tx, 'catalogue.collection.updated', row as Collection, actor);
        }),
      );
    },

    async transition(id: string, to: CollectionStatus, actor: Actor): Promise<Collection> {
      return db.transaction(async (tx) => {
        const current = await lock(tx, id);
        COLLECTION.assert(current.status, to);
        // RC5: a smart collection publishes on a rule that still fits, instead of I11's products.
        if (to === 'published' && current.rule) refuse(staleProblems(await store.tree(), current));
        else if (to === 'published') await checkProducts(tx, current.productIds, true);
        const now = clock.now();
        const [row] = await tx
          .update(catalogueCollections)
          .set({
            status: to,
            updatedAt: now,
            ...(to === 'published' && !current.publishedAt ? { publishedAt: now } : {}),
          })
          .where(eq(catalogueCollections.id, id))
          .returning();
        return record(tx, 'catalogue.collection.status_changed', row as Collection, actor);
      });
    },

    /** A published collection with its products that are still active, in order. */
    async published(slug: string) {
      const [collection] = await db
        .select()
        .from(catalogueCollections)
        .where(eq(catalogueCollections.slug, slug));
      if (!collection || collection.status !== 'published') throw notFound('collection');
      if ((await shown([{ collection }])).length === 0) throw notFound('collection');
      return { collection, products: await activeProducts(collection) };
    },

    /** M3: the published collections placed on a category's page, each with active products. */
    async placedOn(categoryId: string) {
      const rows = await db
        .select()
        .from(catalogueCollections)
        .where(
          and(
            eq(catalogueCollections.status, 'published'),
            arrayContains(catalogueCollections.categoryIds, [categoryId]),
          ),
        )
        .orderBy(desc(catalogueCollections.publishedAt), asc(catalogueCollections.slug))
        // A few more than shown, as one whose products all left is skipped.
        .limit(placedMost() * 3);
      const placed = await Promise.all(
        rows.map(async (collection) => ({
          collection,
          products: await activeProducts(collection),
        })),
      );
      // A smart one is resolved by search on the page (RC6); a curated one needs a product left.
      return (await shown(placed))
        .filter((p) => p.products.length > 0 || p.collection.rule !== null)
        .slice(0, placedMost());
    },
  };
}

export type CollectionService = ReturnType<typeof createCollectionService>;
