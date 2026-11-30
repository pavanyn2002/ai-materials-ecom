// Catalogue routes for Ops (docs/design/catalogue.md §4). Staff only: catalogue:read to read,
// catalogue:manage to change; every change is audited and published (I8).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  CategoryBody,
  CategoryDto,
  CategoryId,
  ProblemDto,
  ProductBody,
  WarrantyFields,
  ProductId,
  toProductInput,
  When,
} from './dto';
import { MAX_COLLECTION_PRODUCTS, type EffectiveBis } from './rules';
import {
  IMPORT_LIMIT,
  type CatalogueService,
  type Category,
  type Product,
  type Variant,
} from './service';
import type { Tree } from './store';

const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const PRODUCT_STATUSES = ['draft', 'active', 'archived'] as const;

const VariantDto = z.object({
  id: z.string(),
  sku: z.string(),
  status: z.enum(['active', 'discontinued']),
  attributes: z.record(z.string(), z.unknown()),
  gtin: z.string().nullable(),
  mrpPaise: z.string().nullable(),
  netQuantity: z.string().nullable(),
  netQuantityUnit: z.string().nullable(),
  shippingWeightGrams: z.number().int().nullable(),
  shippingLengthMm: z.number().int().nullable(),
  shippingWidthMm: z.number().int().nullable(),
  shippingHeightMm: z.number().int().nullable(),
});

const ProductDto = ProductBody.omit({ variants: true }).extend({
  warrantyMonths: z.number().int().nullable(),
  warrantyTerms: z.string().nullable(),
  id: z.string(),
  status: z.enum(PRODUCT_STATUSES),
  version: z.number().int(),
  publishedAt: When.nullable(),
  updatedAt: When,
  attributes: z.record(z.string(), z.unknown()),
  variants: z.array(VariantDto),
});

const Quality = z.object({
  score: z.number().int(),
  deductions: z.array(
    z.object({ code: z.string(), points: z.number().int(), message: z.string() }),
  ),
});
const ProductView = z.object({
  product: ProductDto,
  problems: z.array(ProblemDto),
  quality: Quality,
});

const categoryOut = (c: Category, tree: Tree): z.infer<typeof CategoryDto> => ({
  id: c.id,
  parentId: c.parentId,
  slug: c.slug,
  name: c.name,
  position: c.position,
  status: c.status,
  attributes: c.attributes,
  legalMetrology: c.legalMetrology,
  bisScheme: c.bisScheme,
  bisStandard: c.bisStandard,
  bis: bisOut(tree.effective(c.id).bis),
  specKeys: c.specKeys,
  installationPackageId: c.installationPackageId,
  updatedAt: c.updatedAt.toISOString(),
});

/** FG-04: the rule a category's products are under, with the Order when the settings set it. */
const bisOut = (bis: EffectiveBis | null) =>
  bis ? { scheme: bis.scheme, standard: bis.standard, order: bis.order ?? null } : null;

const variantOut = (v: Variant): z.infer<typeof VariantDto> => ({
  id: v.id,
  sku: v.sku,
  status: v.status,
  attributes: v.attributes,
  gtin: v.gtin,
  mrpPaise: v.mrpPaise?.toString() ?? null,
  netQuantity: v.netQuantity,
  netQuantityUnit: v.netQuantityUnit,
  shippingWeightGrams: v.shippingWeightGrams,
  shippingLengthMm: v.shippingLengthMm,
  shippingWidthMm: v.shippingWidthMm,
  shippingHeightMm: v.shippingHeightMm,
});

const productOut = (p: Product, variants: readonly Variant[]): z.infer<typeof ProductDto> => ({
  id: p.id,
  categoryId: p.categoryId,
  slug: p.slug,
  title: p.title,
  brand: p.brand,
  description: p.description,
  hsn: p.hsn,
  attributes: p.attributes,
  imageIds: p.imageIds,
  genericName: p.genericName,
  manufacturerName: p.manufacturerName,
  manufacturerAddress: p.manufacturerAddress,
  countryOfOrigin: p.countryOfOrigin,
  importerName: p.importerName,
  importerAddress: p.importerAddress,
  consumerCare: p.consumerCare,
  bisNumber: p.bisNumber,
  bisValidUntil: p.bisValidUntil,
  warrantyMonths: p.warrantyMonths,
  warrantyTerms: p.warrantyTerms,
  status: p.status,
  version: p.version,
  publishedAt: p.publishedAt?.toISOString() ?? null,
  updatedAt: p.updatedAt.toISOString(),
  variants: variants.map(variantOut),
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerCatalogueAdminRoutes(app: ZodApp, catalogue: CatalogueService): void {
  const { categories, products } = catalogue;
  const view = async (id: string) => {
    const { product, variants, problems, quality } = await products.get(id);
    return { product: productOut(product, variants), problems, quality };
  };

  app.get(
    '/admin/catalogue/categories',
    {
      config: READ,
      schema: {
        operationId: 'listCatalogueCategories',
        tags: ['catalogue'],
        response: { 200: z.object({ categories: z.array(CategoryDto) }) },
      },
    },
    async () => {
      const tree = await categories.list();
      return { categories: [...tree.byId.values()].map((c) => categoryOut(c, tree)) };
    },
  );

  app.post(
    '/admin/catalogue/categories',
    {
      config: MANAGE,
      schema: {
        operationId: 'createCatalogueCategory',
        tags: ['catalogue'],
        body: CategoryBody.extend({ parentId: CategoryId.nullable().default(null) }),
        response: { 201: CategoryDto },
      },
    },
    async (request, reply) => {
      const { parentId, ...input } = request.body;
      const row = await categories.create(parentId, input, actorOf(request));
      return reply.code(201).send(categoryOut(row, await categories.list()));
    },
  );

  app.put(
    '/admin/catalogue/categories/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateCatalogueCategory',
        tags: ['catalogue'],
        params: z.object({ id: CategoryId }),
        body: CategoryBody,
        response: { 200: CategoryDto },
      },
    },
    async (request) => {
      const row = await categories.update(request.params.id, request.body, actorOf(request));
      return categoryOut(row, await categories.list());
    },
  );

  app.post(
    '/admin/catalogue/categories/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'setCatalogueCategoryStatus',
        tags: ['catalogue'],
        params: z.object({ id: CategoryId }),
        body: z.object({ status: z.enum(['active', 'archived']) }),
        response: { 200: CategoryDto },
      },
    },
    async (request) => {
      const row = await categories.setStatus(
        request.params.id,
        request.body.status,
        actorOf(request),
      );
      return categoryOut(row, await categories.list());
    },
  );

  app.get(
    '/admin/catalogue/products',
    {
      config: READ,
      schema: {
        operationId: 'listCatalogueProducts',
        tags: ['catalogue'],
        querystring: z.object({
          categoryId: CategoryId.optional(),
          status: z.enum(PRODUCT_STATUSES).optional(),
          cursor: z.string().max(80).optional(),
          /** Part of the title, brand or slug, or an exact SKU or product id (R1-48). */
          q: z.string().trim().min(2).max(100).optional(),
          /** These products only, as many as a collection holds (R1-48). */
          id: z
            .union([ProductId, z.array(ProductId).max(MAX_COLLECTION_PRODUCTS)])
            .optional()
            .transform((v) => (v === undefined ? undefined : [v].flat())),
        }),
        response: {
          200: z.object({
            products: z.array(
              z.object({
                id: z.string(),
                categoryId: z.string(),
                slug: z.string(),
                title: z.string(),
                brand: z.string(),
                status: z.enum(PRODUCT_STATUSES),
                version: z.number().int(),
                updatedAt: When,
                variantCount: z.number().int(),
                /** The active variants' SKUs, for finding and showing a product. */
                skus: z.array(z.string()),
                problemCount: z.number().int(),
                qualityScore: z.number().int(),
              }),
            ),
            next: z.string().nullable(),
          }),
        },
      },
    },
    async (request) => {
      const { id, ...filter } = request.query;
      const { items, next } = await products.list({ ...filter, ids: id });
      return {
        products: items.map(({ product, variants, problems, quality }) => ({
          id: product.id,
          categoryId: product.categoryId,
          slug: product.slug,
          title: product.title,
          brand: product.brand,
          status: product.status,
          version: product.version,
          updatedAt: product.updatedAt.toISOString(),
          variantCount: variants.filter((v) => v.status === 'active').length,
          skus: variants.filter((v) => v.status === 'active').map((v) => v.sku),
          problemCount: problems.length,
          qualityScore: quality.score,
        })),
        next,
      };
    },
  );

  app.get(
    '/admin/catalogue/products/:id',
    {
      config: READ,
      schema: {
        operationId: 'getCatalogueProduct',
        tags: ['catalogue'],
        params: z.object({ id: ProductId }),
        response: { 200: ProductView },
      },
    },
    async (request) => view(request.params.id),
  );

  app.post(
    '/admin/catalogue/products',
    {
      config: MANAGE,
      schema: {
        operationId: 'createCatalogueProduct',
        tags: ['catalogue'],
        body: ProductBody,
        response: { 201: ProductView },
      },
    },
    async (request, reply) => {
      const row = await products.create(toProductInput(request.body), actorOf(request));
      return reply.code(201).send(await view(row.id));
    },
  );

  app.put(
    '/admin/catalogue/products/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateCatalogueProduct',
        tags: ['catalogue'],
        params: z.object({ id: ProductId }),
        body: ProductBody.extend({ version: z.number().int().positive() }),
        response: { 200: ProductView },
      },
    },
    async (request) => {
      const { version, ...body } = request.body;
      await products.update(request.params.id, version, toProductInput(body), actorOf(request));
      return view(request.params.id);
    },
  );

  app.post(
    '/admin/catalogue/products/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'setCatalogueProductStatus',
        tags: ['catalogue'],
        params: z.object({ id: ProductId }),
        body: z.object({
          status: z.enum(PRODUCT_STATUSES),
          /** Why, kept in the audit; a take-down (archiving an active product) says it. */
          reason: z.string().trim().min(3).max(500).optional(),
        }),
        response: { 200: ProductView },
      },
    },
    async (request) => {
      const { status, reason } = request.body;
      await products.transition(request.params.id, status, actorOf(request), reason);
      return view(request.params.id);
    },
  );

  // Warranty terms only (warranties.md §2), from the product's page in Ops.
  app.put(
    '/admin/catalogue/products/:id/warranty',
    {
      config: MANAGE,
      schema: {
        operationId: 'setCatalogueProductWarranty',
        tags: ['catalogue'],
        params: z.object({ id: ProductId }),
        body: z.object({
          version: z.number().int().positive(),
          warrantyMonths: WarrantyFields.warrantyMonths.unwrap(),
          warrantyTerms: WarrantyFields.warrantyTerms.unwrap(),
        }),
        response: { 200: ProductView },
      },
    },
    async (request) => {
      const { version, ...terms } = request.body;
      await products.setWarranty(request.params.id, version, terms, actorOf(request));
      return view(request.params.id);
    },
  );

  // How Ops loads an anchor seller's range (D16): upsert by slug, one result per row.
  app.post(
    '/admin/catalogue/import',
    {
      config: MANAGE,
      schema: {
        operationId: 'importCatalogueProducts',
        tags: ['catalogue'],
        body: z.object({
          dryRun: z.boolean().default(false),
          products: z.array(ProductBody).min(1).max(IMPORT_LIMIT),
        }),
        response: {
          200: z.object({
            results: z.array(
              z.object({
                slug: z.string(),
                outcome: z.enum(['create', 'update', 'created', 'updated', 'failed']),
                productId: z.string().nullable(),
                problems: z.array(ProblemDto),
                error: z.object({ code: z.string(), message: z.string() }).nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      results: await catalogue.import(
        request.body.products.map(toProductInput),
        request.body.dryRun,
        actorOf(request),
      ),
    }),
  );
}
