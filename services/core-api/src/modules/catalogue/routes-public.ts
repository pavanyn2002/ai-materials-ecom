// What the storefront reads without signing in (docs/design/catalogue.md §4): the live tree,
// active products and their declarations. Drafts and archived products are 404.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  AttributeDefSchema,
  cardOut,
  Image,
  imageOut,
  ProductCard,
  ProductId,
  PUBLIC,
  Slug,
} from './dto';
import type { AttributeDef } from './rules';
import type { CatalogueService } from './service';

const Facet = AttributeDefSchema.pick({
  key: true,
  label: true,
  type: true,
  unit: true,
  options: true,
});

const facetOut = (def: AttributeDef) => ({
  key: def.key,
  label: def.label,
  type: def.type,
  ...(def.unit ? { unit: def.unit } : {}),
  ...(def.options ? { options: def.options } : {}),
});

export function registerCataloguePublicRoutes(app: ZodApp, catalogue: CatalogueService): void {
  app.get(
    '/v1/catalogue/categories',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getCatalogueTree',
        tags: ['catalogue'],
        response: {
          200: z.object({
            categories: z.array(
              z.object({
                id: z.string(),
                parentId: z.string().nullable(),
                slug: z.string(),
                name: z.string(),
                position: z.number().int(),
                facets: z.array(Facet),
              }),
            ),
          }),
        },
      },
    },
    async () => ({
      categories: (await catalogue.publicTree()).map(({ category, effective }) => ({
        id: category.id,
        parentId: category.parentId,
        slug: category.slug,
        name: category.name,
        position: category.position,
        facets: effective.attributes.filter((def) => def.facet).map(facetOut),
      })),
    }),
  );

  app.get(
    '/v1/catalogue/categories/:slug/products',
    {
      config: PUBLIC,
      schema: {
        operationId: 'listCategoryProducts',
        tags: ['catalogue'],
        params: z.object({ slug: Slug }),
        querystring: z.object({ cursor: ProductId.optional() }),
        response: {
          200: z.object({
            products: z.array(ProductCard),
            next: z.string().nullable(),
          }),
        },
      },
    },
    async (request) => {
      const page = await catalogue.publicProducts(request.params.slug, request.query.cursor);
      return {
        products: page.items.map(cardOut),
        next: page.next,
      };
    },
  );

  app.get(
    '/v1/catalogue/products/:slug',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getCatalogueProductPage',
        tags: ['catalogue'],
        params: z.object({ slug: Slug }),
        response: {
          200: z.object({
            id: z.string(),
            slug: z.string(),
            title: z.string(),
            brand: z.string(),
            description: z.string(),
            path: z.array(z.object({ slug: z.string(), name: z.string() })),
            attributes: z.record(z.string(), z.unknown()),
            attributeDefs: z.array(Facet.extend({ level: z.enum(['product', 'variant']) })),
            images: z.array(Image),
            variants: z.array(
              z.object({
                /** The buy box and the cart are keyed by it (storefront.md §4). */
                id: z.string(),
                sku: z.string(),
                attributes: z.record(z.string(), z.unknown()),
                gtin: z.string().nullable(),
                mrpPaise: z.string().nullable(),
                netQuantity: z.string().nullable(),
                netQuantityUnit: z.string().nullable(),
              }),
            ),
            /** Legal Metrology declarations, where the category needs them (I3). */
            declarations: z
              .object({
                genericName: z.string().nullable(),
                manufacturerName: z.string().nullable(),
                manufacturerAddress: z.string().nullable(),
                countryOfOrigin: z.string().nullable(),
                importerName: z.string().nullable(),
                importerAddress: z.string().nullable(),
                consumerCare: z.string().nullable(),
              })
              .nullable(),
            bis: z
              .object({
                scheme: z.enum(['licence', 'registration']),
                standard: z.string().nullable(),
                number: z.string().nullable(),
                validUntil: z.string().nullable(),
              })
              .nullable(),
          }),
        },
      },
    },
    async (request) => {
      const {
        product: p,
        variants,
        images,
        path,
        effective,
      } = await catalogue.publicProduct(request.params.slug);
      return {
        id: p.id,
        slug: p.slug,
        title: p.title,
        brand: p.brand,
        description: p.description,
        path: path.map((c) => ({ slug: c.slug, name: c.name })),
        attributes: p.attributes,
        attributeDefs: effective.attributes.map((def) => ({ ...facetOut(def), level: def.level })),
        images: images.map(imageOut),
        variants: variants.map((v) => ({
          id: v.id,
          sku: v.sku,
          attributes: v.attributes,
          gtin: v.gtin,
          mrpPaise: v.mrpPaise?.toString() ?? null,
          netQuantity: v.netQuantity,
          netQuantityUnit: v.netQuantityUnit,
        })),
        declarations: effective.legalMetrology
          ? {
              genericName: p.genericName,
              manufacturerName: p.manufacturerName,
              manufacturerAddress: p.manufacturerAddress,
              countryOfOrigin: p.countryOfOrigin,
              importerName: p.importerName,
              importerAddress: p.importerAddress,
              consumerCare: p.consumerCare,
            }
          : null,
        bis: effective.bis
          ? {
              scheme: effective.bis.scheme,
              standard: effective.bis.standard,
              number: p.bisNumber,
              validUntil: p.bisValidUntil,
            }
          : null,
      };
    },
  );
}
