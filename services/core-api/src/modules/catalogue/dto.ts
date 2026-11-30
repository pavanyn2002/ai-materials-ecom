// Request and response shapes for the catalogue routes (docs/design/catalogue.md §4).
import { z } from 'zod';
import {
  ATTRIBUTE_KEY,
  ATTRIBUTE_TYPES,
  COUNTRY,
  HSN,
  MAX_ATTRIBUTES,
  MAX_IMAGES,
  MAX_OPTIONS,
  MAX_VARIANTS,
  NET_QUANTITY_UNITS,
  SKU,
  SLUG,
  WARRANTY_MONTHS_CEILING,
} from './rules';
import type { ProductInput } from './service';

const MIN_WARRANTY_MONTHS = 1;
const MAX_WARRANTY_TERMS = 2000;

export const When = z.iso.datetime();
const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const CategoryId = z.string().regex(new RegExp(`^cat_${ULID}$`), 'a category id');
export const ProductId = z.string().regex(new RegExp(`^prd_${ULID}$`), 'a product id');
const PackageId = z.string().regex(new RegExp(`^pkg_${ULID}$`), 'a package id');
const MediaId = z.string().regex(new RegExp(`^med_${ULID}$`), 'a media id');
export const Slug = z.string().min(2).max(120).regex(SLUG, 'lowercase words joined by hyphens');
const Text = (max: number) => z.string().trim().min(1).max(max).nullable().default(null);

export const AttributeDefSchema = z.object({
  key: z.string().regex(ATTRIBUTE_KEY, 'lowercase snake_case'),
  label: z.string().trim().min(1).max(80),
  type: z.enum(ATTRIBUTE_TYPES),
  unit: z.string().trim().min(1).max(20).optional(),
  options: z.array(z.string().trim().min(1).max(80)).max(MAX_OPTIONS).optional(),
  level: z.enum(['product', 'variant']),
  required: z.boolean(),
  facet: z.boolean(),
});

export const CategoryBody = z.object({
  slug: Slug,
  name: z.string().trim().min(2).max(80),
  position: z.number().int().min(0).max(10_000).default(0),
  attributes: z.array(AttributeDefSchema).max(MAX_ATTRIBUTES).default([]),
  legalMetrology: z.boolean().default(false),
  bisScheme: z.enum(['licence', 'registration']).nullable().default(null),
  bisStandard: z
    .string()
    .regex(/^IS \d{2,6}( \(Part \d+\))?$/, 'an Indian Standard, e.g. IS 303')
    .nullable()
    .default(null),
  /** The attributes that make its products interchangeable (alternatives.md §2); kept if absent. */
  specKeys: z
    .array(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/))
    .max(8)
    .optional(),
  /** The quick-job package installing its products (installation.md §4); kept if absent. */
  installationPackageId: PackageId.nullable().optional(),
});

export const CategoryDto = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  slug: z.string(),
  name: z.string(),
  position: z.number().int(),
  status: z.enum(['active', 'archived']),
  attributes: z.array(AttributeDefSchema),
  legalMetrology: z.boolean(),
  bisScheme: z.enum(['licence', 'registration']).nullable(),
  bisStandard: z.string().nullable(),
  /**
   * FG-04: the BIS rule its products are under: its own or an ancestor's scheme, or a Quality
   * Control Order the settings name it (or an ancestor) under; null when none.
   */
  bis: z
    .object({
      scheme: z.enum(['licence', 'registration']),
      standard: z.string().nullable(),
      /** The Order, when the settings put it under one; null for a scheme set on a category. */
      order: z.string().nullable(),
    })
    .nullable(),
  specKeys: z.array(z.string()),
  installationPackageId: z.string().nullable(),
  updatedAt: When,
});

const AttributeValue = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.array(z.string().max(80)).max(MAX_OPTIONS),
]);
const Attributes = z
  .record(z.string().regex(ATTRIBUTE_KEY), AttributeValue)
  .refine((values) => Object.keys(values).length <= MAX_ATTRIBUTES, 'too many attributes')
  .default({});

/** Attribute values by key, as products and sellers' proposals take them. */
export const AttributeValues = Attributes;

const ShippingMm = z.number().int().min(1).max(20_000).nullable().default(null);

const VariantBody = z
  .object({
    sku: z.string().regex(SKU, 'uppercase letters, digits and hyphens'),
    attributes: Attributes,
    gtin: z
      .string()
      .regex(/^\d{8,14}$/, 'a barcode')
      .nullable()
      .default(null),
    mrpPaise: z
      .string()
      .regex(/^\d{1,12}$/)
      .nullable()
      .default(null),
    netQuantity: z
      .string()
      .regex(/^\d{1,9}(\.\d{1,3})?$/, 'a quantity with up to three decimals')
      .nullable()
      .default(null),
    netQuantityUnit: z.enum(NET_QUANTITY_UNITS).nullable().default(null),
    /** One unit as packed for transport (logistics.md §2): optional; the size all three or none. */
    shippingWeightGrams: z.number().int().min(1).max(5_000_000).nullable().default(null),
    shippingLengthMm: ShippingMm,
    shippingWidthMm: ShippingMm,
    shippingHeightMm: ShippingMm,
  })
  .refine(
    (v) =>
      [v.shippingLengthMm, v.shippingWidthMm, v.shippingHeightMm].every((d) => d === null) ||
      [v.shippingLengthMm, v.shippingWidthMm, v.shippingHeightMm].every((d) => d !== null),
    { message: 'give the shipping length, width and height together', path: ['shippingLengthMm'] },
  );

/**
 * Warranty terms (warranties.md §2): both or neither, checked on write; absent keeps the current
 * terms, null clears them.
 */
export const WarrantyFields = {
  warrantyMonths: z.number().int().min(MIN_WARRANTY_MONTHS).max(WARRANTY_MONTHS_CEILING).nullish(),
  warrantyTerms: z.string().trim().min(1).max(MAX_WARRANTY_TERMS).nullish(),
};

export const ProductBody = z.object({
  categoryId: CategoryId,
  slug: Slug,
  title: z.string().trim().min(3).max(200),
  brand: z.string().trim().max(100).default(''),
  description: z.string().trim().max(5000).default(''),
  hsn: z.string().regex(HSN, 'an HSN of 4, 6 or 8 digits'),
  attributes: Attributes,
  imageIds: z
    .array(MediaId)
    .max(MAX_IMAGES)
    .refine((ids) => new Set(ids).size === ids.length, 'each image once')
    .default([]),
  genericName: Text(120),
  manufacturerName: Text(200),
  manufacturerAddress: Text(500),
  countryOfOrigin: z
    .string()
    .regex(COUNTRY, 'an ISO country code, e.g. IN')
    .nullable()
    .default(null),
  importerName: Text(200),
  importerAddress: Text(500),
  consumerCare: Text(300),
  bisNumber: z.string().trim().max(40).nullable().default(null),
  bisValidUntil: z.iso.date().nullable().default(null),
  ...WarrantyFields,
  variants: z
    .array(VariantBody)
    .max(MAX_VARIANTS)
    .refine((vs) => new Set(vs.map((v) => v.sku)).size === vs.length, 'each SKU once'),
});

/** The body as the service takes it; the service checks the warranty terms (per row on import). */
export const toProductInput = (body: z.infer<typeof ProductBody>): ProductInput => ({
  ...body,
  variants: body.variants.map((v) => ({
    ...v,
    mrpPaise: v.mrpPaise === null ? null : BigInt(v.mrpPaise),
  })),
});

export const ProblemDto = z.object({ field: z.string(), code: z.string(), message: z.string() });

/** Storefront routes: no sign-in, rate-limited per client. */
export const PUBLIC = {
  auth: { public: true },
  rateLimit: { max: 240, timeWindow: '1 minute' },
} as const;

export const Image = z.object({
  id: z.string(),
  url: z.string(),
  thumb: z.string().nullable(),
  medium: z.string().nullable(),
});

type ReadyImage = { id: string; url: string | null; variants: Record<string, string> };
export const imageOut = (image: ReadyImage): z.infer<typeof Image> => ({
  id: image.id,
  url: image.url ?? '',
  thumb: image.variants['thumb'] ?? null,
  medium: image.variants['medium'] ?? null,
});

/** A product as a card on a category or collection page. */
export const ProductCard = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  brand: z.string(),
  image: Image.nullable(),
  variantCount: z.number().int(),
});

export const cardOut = (item: {
  product: { id: string; slug: string; title: string; brand: string };
  image: ReadyImage | undefined;
  variantCount: number;
}): z.infer<typeof ProductCard> => ({
  id: item.product.id,
  slug: item.product.slug,
  title: item.product.title,
  brand: item.product.brand,
  image: item.image ? imageOut(item.image) : null,
  variantCount: item.variantCount,
});
