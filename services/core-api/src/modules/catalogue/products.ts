// Products and their variants (docs/design/catalogue.md §2, §3): drafts may be incomplete, an
// active product never is (I1–I5). Writes lock the product, check its version, and share-lock
// its category so the category cannot gain a child meanwhile (I6).
import { AppError, newId, stateMachine } from '@platform/kernel';
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import {
  ancestry,
  istDate,
  productProblems,
  qualityScore,
  type Attributes,
  type NetQuantityUnit,
  type Problem,
  type ProductDraft,
  type WarrantyTermsInput,
  assertWarrantyTerms,
} from './rules';
import {
  catalogueCategories,
  catalogueProducts,
  catalogueVariants,
  type ProductStatus,
} from './schema';
import {
  isUniqueViolation,
  notFound,
  type Actor,
  type Product,
  type Store,
  type Tree,
  type Tx,
  type Variant,
} from './store';
import { regroup } from './spec-groups';
import type { MergePorts } from './product-merge';
import type { SettingsReader } from '../settings';
import { QUALITY_DESCRIPTION, QUALITY_IMAGES, WARRANTY_MAX_MONTHS } from './settings';

export interface CataloguePorts {
  /** Pricing's GST rate for an HSN or SAC code, by the code or its 6- or 4-digit prefix (I5). */
  gstRate(code: string, at: Date): Promise<unknown>;
  /** A seller's own product photos among these (operations-gaps.md §3). */
  productPhotos(orgId: string, ids: readonly string[]): Promise<Set<string>>;
  /** O5: the chosen photos made into new public catalogue images, in order. */
  adoptProductPhotos(ids: readonly string[], createdBy: string): Promise<string[]>;
  /** The images adopted for an accept that failed, deleted. */
  discardAdopted(ids: readonly string[]): Promise<void>;
  /**
   * The AI gateway's record of a listing suggestion (listing-extraction.md E4): its model and
   * prompt version when it was a successful `listing_extract` call by this person for this
   * organisation and category in the last day; else undefined. Without it no proposal says it
   * began as AI.
   */
  listingDraft?(
    callId: string,
    userId: string,
    orgId: string,
    categoryId: string,
  ): Promise<{ model: string; promptVersion: string } | undefined>;
  /** The listing checks (listing-extraction.md §6): told after a proposal is sent or decided. */
  proposalChanged?(proposalId: string): Promise<void>;
  /**
   * Commerce's offers and Network's restricted lines in a merge's transaction (buyer-extras.md
   * DL13, FG-13); without them (a catalogue built alone) only the catalogue's own rows move.
   */
  merge?: MergePorts | undefined;
  /** Network: whether a trade is active (services-and-pages.md S3). */
  activeTrade(code: string): Promise<boolean>;
  /**
   * Growth: refuses style or room codes not on its active lists (style-quiz.md ST1). Without it
   * (a catalogue built alone) collections take no tags.
   */
  checkStyleTags?(styles: readonly string[], rooms: readonly string[]): Promise<void>;
  /** Media's catalogue images: the ids it does not return are not usable here. */
  publicImages(
    ids: readonly string[],
  ): Promise<
    { id: string; ready: boolean; url: string | null; variants: Record<string, string> }[]
  >;
  /**
   * Media's product textures for the visualiser (room-visualiser.md V3), alike. Without it (a
   * catalogue built alone) no image texture can be set or shown.
   */
  publicTextures?(
    ids: readonly string[],
  ): Promise<
    { id: string; ready: boolean; url: string | null; variants: Record<string, string> }[]
  >;
}

export interface VariantInput {
  sku: string;
  attributes: Attributes;
  gtin: string | null;
  mrpPaise: bigint | null;
  netQuantity: string | null;
  netQuantityUnit: NetQuantityUnit | null;
  /** One unit as packed for transport (logistics.md §2); the size is all three or none. */
  shippingWeightGrams: number | null;
  shippingLengthMm: number | null;
  shippingWidthMm: number | null;
  shippingHeightMm: number | null;
}

export interface ProductInput extends Omit<ProductDraft, 'variants'>, WarrantyTermsInput {
  categoryId: string;
  slug: string;
  variants: VariantInput[];
}

export const PRODUCT = stateMachine<ProductStatus>('catalogue product', {
  draft: ['active', 'archived'],
  active: ['draft', 'archived'],
  archived: ['draft'],
});

const PAGE = 50;

const toDraft = (
  product: Product | ProductInput,
  variants: readonly VariantInput[],
): ProductDraft => ({
  title: product.title,
  brand: product.brand,
  description: product.description,
  hsn: product.hsn,
  attributes: product.attributes,
  imageIds: product.imageIds,
  genericName: product.genericName,
  manufacturerName: product.manufacturerName,
  manufacturerAddress: product.manufacturerAddress,
  countryOfOrigin: product.countryOfOrigin,
  importerName: product.importerName,
  importerAddress: product.importerAddress,
  consumerCare: product.consumerCare,
  bisNumber: product.bisNumber,
  bisValidUntil: product.bisValidUntil,
  variants: variants.map((v) => ({
    sku: v.sku,
    attributes: v.attributes,
    gtin: v.gtin,
    mrpPaise: v.mrpPaise,
    netQuantity: v.netQuantity,
    netQuantityUnit: v.netQuantityUnit,
  })),
});

function assertLeaf(tree: Tree, categoryId: string): Tree {
  if (tree.childrenOf(categoryId).length > 0) {
    throw new AppError('CATEGORY_NOT_LEAF', 422, 'Products live in leaf categories only.');
  }
  return tree;
}

const activeOnly = (variants: readonly Variant[]) => variants.filter((v) => v.status === 'active');

function invalid(problems: Problem[]): AppError {
  const message = `Not publishable: ${problems[0]?.message ?? 'fix the listed problems.'}`;
  return new AppError('PRODUCT_INVALID', 422, message, { problems });
}

const auditView = (p: Product, variants: readonly VariantInput[]) => ({
  categoryId: p.categoryId,
  slug: p.slug,
  status: p.status,
  version: p.version,
  title: p.title,
  hsn: p.hsn,
  bisNumber: p.bisNumber,
  skus: variants.map((v) => v.sku),
});

export function createProductService(
  store: Store,
  ports: CataloguePorts,
  settings?: SettingsReader,
) {
  const { db, clock } = store;
  /** I7's thresholds in force (S3). */
  const thresholds = () => ({
    minDescription: settings?.at(QUALITY_DESCRIPTION) ?? QUALITY_DESCRIPTION.default,
    goodImages: settings?.at(QUALITY_IMAGES) ?? QUALITY_IMAGES.default,
  });
  /** The longest warranty in force (adaptability.md §7); a product saved earlier keeps its own. */
  const maxWarrantyMonths = () => settings?.at(WARRANTY_MAX_MONTHS) ?? WARRANTY_MAX_MONTHS.default;

  /** Every reason the product cannot be active, including the HSN's GST rate (I5). */
  async function problemsOf(draft: ProductDraft, categoryId: string, tree: Tree) {
    const now = clock.now();
    const problems = productProblems(draft, tree.effective(categoryId), istDate(now));
    if (!(await ports.gstRate(draft.hsn, now))) {
      problems.push({
        field: 'hsn',
        code: 'hsn_rate_missing',
        message: `No GST rate for HSN ${draft.hsn}.`,
      });
    }
    return problems;
  }

  /**
   * The category takes products: a leaf (I6). It and its ancestors are share-locked against a
   * concurrent child, and against a change of the spec keys the product's group is made from.
   */
  async function leaf(tx: Tx, categoryId: string): Promise<Tree> {
    const [category] = await tx
      .select({ id: catalogueCategories.id })
      .from(catalogueCategories)
      .where(eq(catalogueCategories.id, categoryId))
      .for('share');
    if (!category) throw notFound('category');
    const tree = assertLeaf(await store.tree(tx), categoryId);
    const above = ancestry(tree.byId, categoryId)
      .map((c) => c.id)
      .filter((id) => id !== categoryId);
    if (above.length === 0) return tree;
    await tx
      .select({ id: catalogueCategories.id })
      .from(catalogueCategories)
      .where(inArray(catalogueCategories.id, above))
      .orderBy(asc(catalogueCategories.id))
      .for('share');
    // An ancestor's keys may have changed before its lock was ours: read the tree again.
    return assertLeaf(await store.tree(tx), categoryId);
  }

  async function checkImages(imageIds: readonly string[]) {
    const found = new Set((await ports.publicImages(imageIds)).map((image) => image.id));
    const unusable = imageIds.filter((id) => !found.has(id));
    if (unusable.length > 0) {
      const message = 'Use catalogue images uploaded by staff.';
      throw new AppError('CATALOGUE_IMAGE_INVALID', 422, message, { imageIds: unusable });
    }
  }

  async function variantsOf(productIds: readonly string[], tx: Db | Tx = db) {
    if (productIds.length === 0) return [];
    return (
      tx
        .select()
        .from(catalogueVariants)
        .where(inArray(catalogueVariants.productId, [...productIds]))
        // Active first ('active' < 'discontinued'), then in display order.
        .orderBy(
          asc(catalogueVariants.status),
          asc(catalogueVariants.position),
          asc(catalogueVariants.sku),
        )
    );
  }

  /** Upserts the listed variants by SKU and discontinues the rest (I2: never deleted, never moved). */
  async function writeVariants(tx: Tx, productId: string, inputs: readonly VariantInput[]) {
    const now = clock.now();
    const existing = await variantsOf([productId], tx);
    const listed = new Set(inputs.map((v) => v.sku));
    for (const [position, input] of inputs.entries()) {
      const values = { ...input, status: 'active' as const, position, updatedAt: now };
      const current = existing.find((v) => v.sku === input.sku);
      if (current) {
        await tx.update(catalogueVariants).set(values).where(eq(catalogueVariants.id, current.id));
        continue;
      }
      try {
        await tx
          .insert(catalogueVariants)
          .values({ id: newId('var'), productId, createdAt: now, ...values });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new AppError('SKU_TAKEN', 409, `SKU ${input.sku} belongs to another product.`);
      }
    }
    for (const gone of existing.filter((v) => !listed.has(v.sku) && v.status === 'active')) {
      await tx
        .update(catalogueVariants)
        .set({ status: 'discontinued', updatedAt: now })
        .where(eq(catalogueVariants.id, gone.id));
    }
  }

  async function record(
    tx: Tx,
    action: string,
    product: Product,
    actor: Actor,
    extra: Record<string, unknown> = {},
  ) {
    // Its variants' spec groups follow what was written (alternatives.md §2).
    await regroup(tx, await store.tree(tx), [product.id]);
    const variants = activeOnly(await variantsOf([product.id], tx));
    const aggregate = { type: 'catalogue_product', id: product.id };
    await store.audit(tx, actor, action, aggregate, { ...auditView(product, variants), ...extra });
    await store.productChanged(tx, product, actor);
    return product;
  }

  async function lock(tx: Tx, id: string): Promise<Product> {
    const [row] = await tx
      .select()
      .from(catalogueProducts)
      .where(eq(catalogueProducts.id, id))
      .for('update');
    if (!row) throw notFound('product');
    // DL12 (FG-13): a merged duplicate is archived for good; its page redirects to the kept one.
    if (row.mergedIntoId) {
      throw new AppError('PRODUCT_MERGED', 409, 'This product was merged into another.', {
        mergedIntoId: row.mergedIntoId,
      });
    }
    return row;
  }

  const columns = ({ variants: _variants, ...input }: ProductInput) => input;

  /** A new draft in the caller's transaction (a proposal accepted makes one with it, M4). */
  async function insert(tx: Tx, input: ProductInput, actor: Actor): Promise<Product> {
    await leaf(tx, input.categoryId);
    const now = clock.now();
    const [row] = await tx
      .insert(catalogueProducts)
      .values({
        id: newId('prd'),
        ...columns(input),
        status: 'draft',
        version: 1,
        createdBy: actor.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const product = row as Product;
    await writeVariants(tx, product.id, input.variants);
    return record(tx, 'catalogue.product.created', product, actor);
  }

  async function create(input: ProductInput, actor: Actor): Promise<Product> {
    assertWarrantyTerms(input, maxWarrantyMonths());
    await checkImages(input.imageIds);
    try {
      return await db.transaction((tx) => insert(tx, input, actor));
    } catch (error) {
      if (isUniqueViolation(error, 'catalogue_products_slug_unique')) {
        throw new AppError('SLUG_TAKEN', 409, 'Another product has this slug.');
      }
      throw error;
    }
  }

  async function update(id: string, version: number, input: ProductInput, actor: Actor) {
    assertWarrantyTerms(input, maxWarrantyMonths());
    await checkImages(input.imageIds);
    try {
      return await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        if (current.version !== version) {
          throw new AppError('VERSION_CONFLICT', 409, 'The product changed meanwhile; reload it.', {
            version: current.version,
          });
        }
        const tree = await leaf(tx, input.categoryId);
        if (current.status === 'active') {
          const problems = await problemsOf(toDraft(input, input.variants), input.categoryId, tree);
          if (problems.length > 0) throw invalid(problems);
        }
        const [row] = await tx
          .update(catalogueProducts)
          .set({ ...columns(input), version: current.version + 1, updatedAt: clock.now() })
          .where(eq(catalogueProducts.id, id))
          .returning();
        await writeVariants(tx, id, input.variants);
        return record(tx, 'catalogue.product.updated', row as Product, actor);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'catalogue_products_slug_unique')) {
        throw new AppError('SLUG_TAKEN', 409, 'Another product has this slug.');
      }
      throw error;
    }
  }

  /** The Ops view: what blocks publishing and how good the listing is (I1, I7). */
  async function assess(product: Product, variants: readonly Variant[], tree: Tree) {
    const active = activeOnly(variants);
    const draft = toDraft(product, active);
    const images = await ports.publicImages(product.imageIds);
    const ready = images.filter((image) => image.ready).length;
    return {
      problems: await problemsOf(draft, product.categoryId, tree),
      quality: qualityScore(draft, tree.effective(product.categoryId), ready, thresholds()),
    };
  }

  /**
   * Only the warranty terms (warranties.md §2), as Ops set them on the product's page: no listing
   * check, since nothing else changes; later deliveries copy them, earlier warranties keep theirs.
   */
  async function setWarranty(
    id: string,
    version: number,
    terms: { warrantyMonths: number | null; warrantyTerms: string | null },
    actor: Actor,
  ) {
    assertWarrantyTerms(terms, maxWarrantyMonths());
    return db.transaction(async (tx) => {
      const current = await lock(tx, id);
      if (current.version !== version) {
        throw new AppError('VERSION_CONFLICT', 409, 'The product changed meanwhile; reload it.', {
          version: current.version,
        });
      }
      const [row] = await tx
        .update(catalogueProducts)
        .set({ ...terms, version: current.version + 1, updatedAt: clock.now() })
        .where(eq(catalogueProducts.id, id))
        .returning();
      return record(tx, 'catalogue.product.warranty_set', row as Product, actor);
    });
  }

  return {
    create,
    setWarranty,
    insert,
    update,

    /** What a save would find, without writing: the import's dry run (I1–I6). */
    async preview(input: ProductInput): Promise<Problem[]> {
      await checkImages(input.imageIds);
      const tree = await store.tree();
      if (!tree.byId.has(input.categoryId)) throw notFound('category');
      assertLeaf(tree, input.categoryId);
      return problemsOf(toDraft(input, input.variants), input.categoryId, tree);
    },

    async get(id: string) {
      const [product] = await db
        .select()
        .from(catalogueProducts)
        .where(eq(catalogueProducts.id, id));
      if (!product) throw notFound('product');
      const variants = await variantsOf([id]);
      return { product, variants, ...(await assess(product, variants, await store.tree())) };
    },

    /**
     * Newest change first, 50 a page; `cursor` is the last row's `updatedAt|id`. `q` matches part
     * of the title, brand or slug, or an exact SKU or product id (marketplace-operations.md §4).
     */
    async list(filter: {
      categoryId?: string;
      status?: ProductStatus;
      cursor?: string;
      q?: string | undefined;
      /** These products only (a collection's, for Ops' editor). */
      ids?: readonly string[] | undefined;
    }) {
      const q = filter.q?.trim();
      // Products by id come in one page however many (a collection's 60 at most).
      const size = filter.ids ? Math.max(filter.ids.length, PAGE) : PAGE;
      const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : '';
      const conditions: (SQL | undefined)[] = [
        filter.categoryId ? eq(catalogueProducts.categoryId, filter.categoryId) : undefined,
        filter.status ? eq(catalogueProducts.status, filter.status) : undefined,
        filter.ids ? inArray(catalogueProducts.id, [...filter.ids]) : undefined,
        q
          ? or(
              ilike(catalogueProducts.title, like),
              ilike(catalogueProducts.brand, like),
              ilike(catalogueProducts.slug, like),
              eq(catalogueProducts.id, q),
              inArray(
                catalogueProducts.id,
                db
                  .select({ id: catalogueVariants.productId })
                  .from(catalogueVariants)
                  .where(eq(catalogueVariants.sku, q.toUpperCase())),
              ),
            )
          : undefined,
      ];
      if (filter.cursor) {
        const [at, id] = filter.cursor.split('|');
        const before = new Date(at ?? '');
        if (Number.isNaN(before.getTime()) || !id) {
          throw new AppError('CURSOR_INVALID', 400, 'Use the cursor from the last page.');
        }
        conditions.push(
          sql`(${catalogueProducts.updatedAt}, ${catalogueProducts.id}) < (${before}, ${id})`,
        );
      }
      const products = await db
        .select()
        .from(catalogueProducts)
        .where(and(...conditions))
        .orderBy(desc(catalogueProducts.updatedAt), desc(catalogueProducts.id))
        .limit(size + 1);
      const page = products.slice(0, size);
      const variants = await variantsOf(page.map((p) => p.id));
      const tree = await store.tree();
      const items = await Promise.all(
        page.map(async (product) => {
          const own = variants.filter((v) => v.productId === product.id);
          return { product, variants: own, ...(await assess(product, own, tree)) };
        }),
      );
      const last = page.at(-1);
      const next =
        products.length > size && last ? `${last.updatedAt.toISOString()}|${last.id}` : null;
      return { items, next };
    },

    /**
     * Moves the product through its state machine; publishing re-checks I1–I5. A take-down's
     * reason goes into the audit (marketplace-operations.md §4).
     */
    async transition(
      id: string,
      to: ProductStatus,
      actor: Actor,
      reason?: string | undefined,
    ): Promise<Product> {
      return db.transaction(async (tx) => {
        const current = await lock(tx, id);
        PRODUCT.assert(current.status, to);
        if (to === 'active') {
          const tree = await leaf(tx, current.categoryId);
          const variants = activeOnly(await variantsOf([id], tx));
          const problems = await problemsOf(toDraft(current, variants), current.categoryId, tree);
          if (problems.length > 0) throw invalid(problems);
        }
        const now = clock.now();
        const [row] = await tx
          .update(catalogueProducts)
          .set({
            status: to,
            version: current.version + 1,
            updatedAt: now,
            ...(to === 'active' && !current.publishedAt ? { publishedAt: now } : {}),
          })
          .where(eq(catalogueProducts.id, id))
          .returning();
        return record(tx, 'catalogue.product.status_changed', row as Product, actor, {
          from: current.status,
          ...(reason ? { reason } : {}),
        });
      });
    },

    async bySlug(slug: string): Promise<Product | undefined> {
      const [row] = await db
        .select()
        .from(catalogueProducts)
        .where(eq(catalogueProducts.slug, slug));
      return row;
    },

    variantsOf,
  };
}

type Db = Store['db'];
export type ProductService = ReturnType<typeof createProductService>;
