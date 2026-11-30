// Catalogue (docs/design/catalogue.md): the category tree (categories.ts), products and variants
// (products.ts), the Ops import, and what the public storefront may read.
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, gt, inArray, ne } from 'drizzle-orm';
import { createBoqCandidates } from './boq-candidates';
import { createCategoryService } from './categories';
import { createCollectionService } from './collections';
import { createProposalService } from './proposals';
import { createProductMerge } from './product-merge';
import { createProductRequests } from './product-requests';
import { createProductService, type CataloguePorts, type ProductInput } from './products';
import { ancestry, assertWarrantyTerms, type Problem } from './rules';
import { catalogueProducts, catalogueVariants } from './schema';
import { createSearchExport } from './search-export';
import { createServicePages } from './service-pages';
import { WARRANTY_MAX_MONTHS } from './settings';
import { createServiceCatalogue } from './services';
import { createStore, notFound, type Actor, type Product, type Tree } from './store';
import { createVisualiser } from './visualiser';
import type { ApprovalGate } from '../customise';
import type { SettingsReader } from '../settings';

export type { CategoryInput } from './categories';
export type { Collection, CollectionInput } from './collections';
export type { Service, ServiceInput, WorkItem, WorkItemInput } from './services';
export type { CataloguePorts, ProductInput, VariantInput } from './products';
export type { Actor, Category, Product, Variant } from './store';
export type { ProductTexture, PublicFile, RoomScene, SceneInput, TextureInput } from './visualiser';

export const IMPORT_LIMIT = 200;
const PUBLIC_PAGE = 24;

export interface ImportResult {
  slug: string;
  outcome: 'create' | 'update' | 'created' | 'updated' | 'failed';
  productId: string | null;
  problems: Problem[];
  error: { code: string; message: string } | null;
}

/** Active, under active ancestors: what shoppers may see. */
const isLive = (tree: Tree, id: string) =>
  ancestry(tree.byId, id).every((node) => node.status === 'active');

/** The category and every category below it. */
function subtree(tree: Tree, id: string): string[] {
  return [id, ...tree.childrenOf(id).flatMap((child) => subtree(tree, child.id))];
}

export function createCatalogueService(deps: {
  db: Db;
  clock: Clock;
  ports: CataloguePorts;
  /** The settings smart collections' limits come from; without it, their defaults. */
  settings?: SettingsReader | undefined;
  /** Approval policies (adaptability.md §6.2): more approvers before a proposal is accepted. */
  approvals?: ApprovalGate | undefined;
}) {
  const store = createStore(deps);
  const categories = createCategoryService(store);
  const products = createProductService(store, deps.ports, deps.settings);
  const collections = createCollectionService(store, deps.ports.checkStyleTags, deps.settings);
  // Sellers' proposals for products the catalogue lacks (marketplace-operations.md M4).
  const proposals = createProposalService(
    store,
    products,
    deps.ports,
    deps.settings,
    deps.approvals,
  );

  /** What a product card shows: the first ready image and how many variants are on sale. */
  async function summaries(page: readonly Product[]) {
    const images = await deps.ports.publicImages(page.flatMap((p) => p.imageIds));
    const variants = await products.variantsOf(page.map((p) => p.id));
    return page.map((product) => ({
      product,
      image: product.imageIds
        .map((id) => images.find((image) => image.id === id && image.ready))
        .find((image) => image !== undefined),
      variantCount: variants.filter((v) => v.productId === product.id && v.status === 'active')
        .length,
    }));
  }

  async function importRow(
    row: ProductInput,
    dryRun: boolean,
    actor: Actor,
  ): Promise<ImportResult> {
    const existing = await products.bySlug(row.slug);
    const base = { slug: row.slug, productId: existing?.id ?? null, error: null };
    try {
      // A row's warranty terms both or neither (warranties.md §2): refused for this row only.
      assertWarrantyTerms(
        row,
        deps.settings?.at(WARRANTY_MAX_MONTHS) ?? WARRANTY_MAX_MONTHS.default,
      );
      const problems = await products.preview(row);
      if (dryRun) return { ...base, outcome: existing ? 'update' : 'create', problems };
      const product = existing
        ? await products.update(existing.id, existing.version, row, actor)
        : await products.create(row, actor);
      return {
        ...base,
        outcome: existing ? 'updated' : 'created',
        productId: product.id,
        problems,
      };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const details = error.details as { problems?: Problem[] } | undefined;
      return {
        ...base,
        outcome: 'failed',
        problems: details?.problems ?? [],
        error: { code: error.code, message: error.message },
      };
    }
  }

  return {
    /**
     * What a spreadsheet for a category's products needs (templates.md §3, catalogue_upload): its
     * full attribute list and rules. Products live in leaf categories only.
     */
    async uploadSchema(categoryId: string) {
      const tree = await store.tree();
      const category = tree.byId.get(categoryId);
      if (!category) throw notFound('category');
      return {
        category,
        leaf: tree.childrenOf(categoryId).length === 0,
        effective: tree.effective(categoryId),
      };
    },
    /**
     * Commerce's view of variants (materials-orders.md §7): the SKU, the product's title, HSN and
     * category with its ancestors (nearest first), and whether it is on sale. Unknown ids are
     * left out.
     */
    async variantFacts(ids: readonly string[]) {
      if (ids.length === 0) return [];
      const rows = await deps.db
        .select({ variant: catalogueVariants, product: catalogueProducts })
        .from(catalogueVariants)
        .innerJoin(catalogueProducts, eq(catalogueProducts.id, catalogueVariants.productId))
        .where(inArray(catalogueVariants.id, [...ids]));
      const tree = await store.tree();
      return rows.map(({ variant, product }) => ({
        id: variant.id,
        sku: variant.sku,
        /** The barcode a scanner reads at the seller's counter (seller-pos.md §4.1). */
        gtin: variant.gtin,
        sellable:
          variant.status === 'active' &&
          product.status === 'active' &&
          isLive(tree, product.categoryId),
        productId: product.id,
        productSlug: product.slug,
        title: product.title,
        brand: product.brand,
        attributes: variant.attributes as Record<string, unknown>,
        hsn: product.hsn,
        /** The MRP the catalogue holds for it, an offer's when it declares none (O10). */
        mrpPaise: variant.mrpPaise,
        categoryId: product.categoryId,
        categoryPath: ancestry(tree.byId, product.categoryId)
          .map((node) => node.id)
          .reverse(),
        /** What one unit holds (I3), e.g. a box's 1.44 m², for an installation's quantity. */
        netQuantity: variant.netQuantity,
        netQuantityUnit: variant.netQuantityUnit,
        /** The nearest category's installation package (installation.md Q1); null when none. */
        installationPackageId:
          ancestry(tree.byId, product.categoryId)
            .reverse()
            .find((node) => node.installationPackageId)?.installationPackageId ?? null,
        /** One unit as packed for transport, for Logistics (logistics.md §2); null when unset. */
        shipping: {
          weightGrams: variant.shippingWeightGrams,
          lengthMm: variant.shippingLengthMm,
          widthMm: variant.shippingWidthMm,
          heightMm: variant.shippingHeightMm,
        },
      }));
    },

    /** The products of these variants, on the caller's connection (storefront-gaps.md §5). */
    async productIdsOf(variantIds: readonly string[], exec: Db | Tx = deps.db): Promise<string[]> {
      if (variantIds.length === 0) return [];
      const rows = await exec
        .selectDistinct({ productId: catalogueVariants.productId })
        .from(catalogueVariants)
        .where(inArray(catalogueVariants.id, [...variantIds]));
      return rows.map((r) => r.productId);
    },

    /**
     * Each product's brand, page and title, for a brand's restricted lines (supply-chain.md S5);
     * unknown ones left out.
     */
    async productFacts(
      productIds: readonly string[],
    ): Promise<Map<string, { brand: string; slug: string; title: string }>> {
      if (productIds.length === 0) return new Map();
      const rows = await deps.db
        .select({
          id: catalogueProducts.id,
          brand: catalogueProducts.brand,
          slug: catalogueProducts.slug,
          title: catalogueProducts.title,
        })
        .from(catalogueProducts)
        .where(inArray(catalogueProducts.id, [...productIds]));
      return new Map(rows.map(({ id, ...facts }) => [id, facts]));
    },

    /** The variants of these products, by product (storefront-gaps.md §3); unknown ones empty. */
    async variantIdsOf(productIds: readonly string[]): Promise<Map<string, string[]>> {
      const out = new Map(productIds.map((id) => [id, [] as string[]]));
      if (productIds.length === 0) return out;
      const rows = await deps.db
        .select({ id: catalogueVariants.id, productId: catalogueVariants.productId })
        .from(catalogueVariants)
        .where(inArray(catalogueVariants.productId, [...productIds]))
        .orderBy(asc(catalogueVariants.id));
      for (const r of rows) out.get(r.productId)?.push(r.id);
      return out;
    },

    /** A category and its ancestors, nearest first (commission scopes, pricing.md §6). */
    async categoryPath(categoryId: string): Promise<string[]> {
      const tree = await store.tree();
      if (!tree.byId.has(categoryId)) return [];
      return ancestry(tree.byId, categoryId)
        .map((node) => node.id)
        .reverse();
    },
    // BOQ rows' candidates and their conversion facts (boq.md §5.2).
    ...createBoqCandidates(store),
    categories,
    products,
    services: createServiceCatalogue(store, deps.ports, deps.settings),
    // Service groups and pages Ops write (services-and-pages.md).
    servicePages: createServicePages(store, deps.ports, deps.settings),
    collections,
    proposals,
    /** Preset room scenes and products' textures (room-visualiser.md). */
    visualiser: createVisualiser(store, deps.ports),
    /** What the search indexer reads (search.md §4). */
    searchExport: createSearchExport({ store, products, ports: deps.ports }),

    /**
     * Upserts by slug, one transaction per row, so a bad row never blocks the rest and a re-run
     * converges (design §7). New products start as drafts.
     */
    async import(rows: readonly ProductInput[], dryRun: boolean, actor: Actor) {
      const slugs = rows.map((row) => row.slug);
      if (new Set(slugs).size !== slugs.length) {
        throw new AppError('IMPORT_INVALID', 422, 'Each slug appears once per import.');
      }
      const results: ImportResult[] = [];
      for (const row of rows) results.push(await importRow(row, dryRun, actor));
      return results;
    },

    /**
     * A1: the variants interchangeable with this one: its spec group, other active products in
     * live categories, at most `limit`, each with its product's card facts.
     */
    async alternativeVariants(variantId: string, limit = 12) {
      const [own] = await deps.db
        .select({ group: catalogueVariants.specGroup, productId: catalogueVariants.productId })
        .from(catalogueVariants)
        .where(eq(catalogueVariants.id, variantId));
      if (!own?.group) return [];
      const rows = await deps.db
        .select({ variantId: catalogueVariants.id, product: catalogueProducts })
        .from(catalogueVariants)
        .innerJoin(catalogueProducts, eq(catalogueProducts.id, catalogueVariants.productId))
        .where(
          and(
            eq(catalogueVariants.specGroup, own.group),
            ne(catalogueVariants.productId, own.productId),
            eq(catalogueVariants.status, 'active'),
            eq(catalogueProducts.status, 'active'),
          ),
        )
        .orderBy(asc(catalogueVariants.id))
        .limit(50);
      const tree = await store.tree();
      const live = rows.filter((r) => isLive(tree, r.product.categoryId)).slice(0, limit);
      const cards = await summaries(live.map((r) => r.product));
      return live.map((r, i) => ({
        variantId: r.variantId,
        productId: r.product.id,
        slug: r.product.slug,
        title: r.product.title,
        brand: r.product.brand,
        image: cards[i]?.image ?? null,
      }));
    },

    /** A published collection's products that are still active, as product cards. */
    async publicCollection(slug: string) {
      const { collection, products: active } = await collections.published(slug);
      return { collection, items: await summaries(active) };
    },

    /** These products' cards, in order, for those active in a live category (recommendations RC1). */
    async publicCards(ids: readonly string[]) {
      if (ids.length === 0) return [];
      const tree = await store.tree();
      const rows = await deps.db
        .select()
        .from(catalogueProducts)
        .where(
          and(inArray(catalogueProducts.id, [...ids]), eq(catalogueProducts.status, 'active')),
        );
      const live = ids
        .map((id) => rows.find((row) => row.id === id))
        .filter((p) => p !== undefined && isLive(tree, p.categoryId)) as Product[];
      return summaries(live);
    },

    /** The collections Ops placed on a live category's page, as product cards (M3). */
    async publicPlacements(categorySlug: string) {
      const tree = await store.tree();
      const category = [...tree.byId.values()].find((c) => c.slug === categorySlug);
      if (!category || !isLive(tree, category.id)) throw notFound('category');
      const placed = await collections.placedOn(category.id);
      return Promise.all(
        placed.map(async ({ collection, products }) => ({
          collection,
          items: await summaries(products),
        })),
      );
    },

    /** The live tree for the storefront. */
    async publicTree() {
      const tree = await store.tree();
      return [...tree.byId.values()]
        .filter((category) => isLive(tree, category.id))
        .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
        .map((category) => ({ category, effective: tree.effective(category.id) }));
    },

    /** Active products in a live category and below it, oldest first; `cursor` is the last id. */
    async publicProducts(slug: string, cursor: string | undefined) {
      const tree = await store.tree();
      const category = [...tree.byId.values()].find((c) => c.slug === slug);
      if (!category || !isLive(tree, category.id)) throw notFound('category');
      const rows = await deps.db
        .select()
        .from(catalogueProducts)
        .where(
          and(
            inArray(catalogueProducts.categoryId, subtree(tree, category.id)),
            eq(catalogueProducts.status, 'active'),
            cursor ? gt(catalogueProducts.id, cursor) : undefined,
          ),
        )
        .orderBy(asc(catalogueProducts.id))
        .limit(PUBLIC_PAGE + 1);
      const page = rows.slice(0, PUBLIC_PAGE);
      return {
        category,
        items: await summaries(page),
        next: rows.length > PUBLIC_PAGE ? (page.at(-1)?.id ?? null) : null,
      };
    },

    /** An active product with its active variants and ready images; anything else is 404. */
    async publicProduct(slug: string) {
      const product = await products.bySlug(slug);
      if (!product || product.status !== 'active') throw notFound('product');
      const tree = await store.tree();
      const [variants, images] = await Promise.all([
        products.variantsOf([product.id]),
        deps.ports.publicImages(product.imageIds),
      ]);
      return {
        product,
        variants: variants.filter((v) => v.status === 'active'),
        images: product.imageIds
          .map((id) => images.find((image) => image.id === id && image.ready))
          .filter((image) => image !== undefined),
        path: ancestry(tree.byId, product.categoryId),
        effective: tree.effective(product.categoryId),
      };
    },

    /** Likely duplicates and their merge (docs/design/buyer-extras.md DL12–DL14, FG-13). */
    merge: createProductMerge(store, deps.ports.merge ?? {}, deps.clock),
    /** Buyers' requests for missing products (buyer-extras.md DL11, FG-13). */
    productRequests: createProductRequests(store, deps.settings),
  };
}

export type CatalogueService = ReturnType<typeof createCatalogueService>;
