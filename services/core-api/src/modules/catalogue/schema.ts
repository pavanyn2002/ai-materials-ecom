// Catalogue tables (docs/design/catalogue.md §2). No personal data: a manufacturer's address is a
// business address.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { CollectionRule } from '../growth';
import type { AttributeDef, Attributes, BisScheme, NetQuantityUnit, WorkUnit } from './rules';
import type { Material, SceneStatus, SceneSurface } from './visualiser-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Warranty terms (warranties.md §2): months 1–120 and the terms in words, both or neither; copied
 * into a customer's warranty when the goods are delivered or the work handed over.
 */
const warrantyColumns = () => ({
  warrantyMonths: integer('warranty_months'),
  warrantyTerms: text('warranty_terms'),
});
const warrantyCheck = (
  name: string,
  t: { warrantyMonths: AnyPgColumn; warrantyTerms: AnyPgColumn },
) =>
  check(
    name,
    sql`(${t.warrantyMonths} is null) = (${t.warrantyTerms} is null) and (${t.warrantyMonths} is null or ${t.warrantyMonths} between 1 and 600) and (${t.warrantyTerms} is null or char_length(${t.warrantyTerms}) between 1 and 2000)`,
  );

export type CategoryStatus = 'active' | 'archived';
export type ProductStatus = 'draft' | 'active' | 'archived';
export type VariantStatus = 'active' | 'discontinued';
export type ServiceStatus = 'active' | 'archived';
export type CollectionStatus = 'draft' | 'published' | 'archived';

export const catalogueCategories = pgTable(
  'catalogue_categories',
  {
    id: text('id').primaryKey(),
    /** Fixed at creation (I6). */
    parentId: text('parent_id').references((): AnyPgColumn => catalogueCategories.id),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    status: text('status').$type<CategoryStatus>().notNull(),
    /** This level's definitions; ancestors' are added on read (§2.1). */
    attributes: jsonb('attributes').$type<AttributeDef[]>().notNull(),
    /**
     * The attributes that make two of its products interchangeable (alternatives.md §2); the
     * nearest category naming any decides for those below it.
     */
    specKeys: text('spec_keys')
      .array()
      .notNull()
      .default(sql`'{}'`),
    legalMetrology: boolean('legal_metrology').notNull(),
    bisScheme: text('bis_scheme').$type<BisScheme>(),
    bisStandard: text('bis_standard'),
    /**
     * The quick-job package that installs its products (installation.md §2); the nearest
     * category naming one decides for those below it.
     */
    installationPackageId: text('installation_package_id').references(
      (): AnyPgColumn => cataloguePackages.id,
    ),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [index('catalogue_categories_parent_idx').on(t.parentId, t.position)],
);

export const catalogueProducts = pgTable(
  'catalogue_products',
  {
    id: text('id').primaryKey(),
    categoryId: text('category_id')
      .notNull()
      .references(() => catalogueCategories.id),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    brand: text('brand').notNull(),
    description: text('description').notNull(),
    hsn: text('hsn').notNull(),
    attributes: jsonb('attributes').$type<Attributes>().notNull(),
    imageIds: text('image_ids').array().notNull(),
    genericName: text('generic_name'),
    manufacturerName: text('manufacturer_name'),
    manufacturerAddress: text('manufacturer_address'),
    countryOfOrigin: text('country_of_origin'),
    importerName: text('importer_name'),
    importerAddress: text('importer_address'),
    consumerCare: text('consumer_care'),
    bisNumber: text('bis_number'),
    bisValidUntil: date('bis_valid_until', { mode: 'string' }),
    ...warrantyColumns(),
    status: text('status').$type<ProductStatus>().notNull(),
    version: integer('version').notNull(),
    publishedAt: ts('published_at'),
    /**
     * FG-13 (buyer-extras.md DL12, DL14): the product this duplicate was merged into, when and
     * by whom; set together, only on an archived product, never cleared.
     */
    mergedIntoId: text('merged_into_id'),
    mergedAt: ts('merged_at'),
    mergedBy: text('merged_by'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('catalogue_products_category_idx').on(t.categoryId, t.status),
    index('catalogue_products_status_idx').on(t.status, t.updatedAt),
    warrantyCheck('catalogue_products_warranty_ck', t),
    check(
      'catalogue_products_merged_ck',
      sql`(${t.mergedIntoId} is null) = (${t.mergedAt} is null) and (${t.mergedIntoId} is null) = (${t.mergedBy} is null) and (${t.mergedIntoId} is null or (${t.status} = 'archived' and ${t.mergedIntoId} <> ${t.id}))`,
    ),
  ],
);

export const catalogueVariants = pgTable(
  'catalogue_variants',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => catalogueProducts.id),
    /** Unique for ever (I2): a SKU is never moved or reused. */
    sku: text('sku').notNull().unique(),
    attributes: jsonb('attributes').$type<Attributes>().notNull(),
    gtin: text('gtin'),
    mrpPaise: bigint('mrp_paise', { mode: 'bigint' }),
    netQuantity: numeric('net_quantity', { precision: 12, scale: 3 }),
    netQuantityUnit: text('net_quantity_unit').$type<NetQuantityUnit>(),
    /**
     * One unit as packed for transport (logistics.md §2, R1-09): optional; without them Logistics
     * uses the category's default. The size is all three or none.
     */
    shippingWeightGrams: integer('shipping_weight_grams'),
    shippingLengthMm: integer('shipping_length_mm'),
    shippingWidthMm: integer('shipping_width_mm'),
    shippingHeightMm: integer('shipping_height_mm'),
    status: text('status').$type<VariantStatus>().notNull(),
    position: integer('position').notNull(),
    /** Its spec group (alternatives.md §2): interchangeable variants share it; null for none. */
    specGroup: text('spec_group'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('catalogue_variants_product_idx').on(t.productId, t.position),
    index('catalogue_variants_spec_group_idx').on(t.specGroup),
    check(
      'catalogue_variants_shipping_ck',
      sql`(${t.shippingWeightGrams} is null or ${t.shippingWeightGrams} > 0) and ((${t.shippingLengthMm} is null and ${t.shippingWidthMm} is null and ${t.shippingHeightMm} is null) or (${t.shippingLengthMm} > 0 and ${t.shippingWidthMm} > 0 and ${t.shippingHeightMm} > 0))`,
    ),
  ],
);

/** What vendors are hired for (slice B): a trade from Network, taxed by its SAC code. */
export const catalogueServices = pgTable(
  'catalogue_services',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    /** A Network trade code (`network_trades`): who may do this work. */
    trade: text('trade').notNull(),
    sacCode: text('sac_code').notNull(),
    description: text('description').notNull(),
    /** The workmanship warranty on the vendor's work (warranties.md §2). */
    ...warrantyColumns(),
    status: text('status').$type<ServiceStatus>().notNull(),
    position: integer('position').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [warrantyCheck('catalogue_services_warranty_ck', t)],
);

/** The billable lines quotes and rate cards are built from (R1-20, R1-26). */
export const catalogueWorkItems = pgTable(
  'catalogue_work_items',
  {
    id: text('id').primaryKey(),
    serviceCode: text('service_code')
      .notNull()
      .references(() => catalogueServices.code),
    name: text('name').notNull(),
    unit: text('unit').$type<WorkUnit>().notNull(),
    description: text('description').notNull(),
    /** Supply and install, not labour only: never for unregistered vendors (compliance §5.3). */
    includesMaterials: boolean('includes_materials').notNull(),
    status: text('status').$type<ServiceStatus>().notNull(),
    position: integer('position').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [uniqueIndex('catalogue_work_items_name_uq').on(t.serviceCode, t.name)],
);

export type PageStatus = 'draft' | 'published';
export interface PageStep {
  title: string;
  text: string;
}
export interface PageFaq {
  question: string;
  answer: string;
}

/**
 * Headings the site groups services under, each with its own page (services-and-pages.md §2).
 * Its slug shares `/services/<slug>` with service pages (S4).
 */
export const catalogueServiceGroups = pgTable(
  'catalogue_service_groups',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    summary: text('summary'),
    imageId: text('image_id'),
    position: integer('position').notNull(),
    status: text('status').$type<ServiceStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('catalogue_service_groups_slug_uq').on(t.slug),
    check(
      'catalogue_service_groups_ck',
      sql`${t.code} ~ '^[a-z][a-z0-9_]{1,39}$' and ${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${t.slug}) <= 120 and char_length(${t.name}) between 2 and 60 and (${t.summary} is null or char_length(${t.summary}) <= 300) and ${t.status} in ('active', 'archived')`,
    ),
  ],
);

/** A service's public page, written in Ops from typed sections (services-and-pages.md §2, S5). */
export const catalogueServicePages = pgTable(
  'catalogue_service_pages',
  {
    serviceCode: text('service_code')
      .primaryKey()
      .references(() => catalogueServices.code),
    slug: text('slug').notNull(),
    groupCode: text('group_code').references(() => catalogueServiceGroups.code),
    headline: text('headline').notNull(),
    summary: text('summary').notNull(),
    body: text('body').notNull().default(''),
    imageIds: text('image_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    highlights: jsonb('highlights').$type<string[]>().notNull().default([]),
    steps: jsonb('steps').$type<PageStep[]>().notNull().default([]),
    faqs: jsonb('faqs').$type<PageFaq[]>().notNull().default([]),
    seoTitle: text('seo_title'),
    seoDescription: text('seo_description'),
    status: text('status').$type<PageStatus>().notNull(),
    publishedAt: ts('published_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('catalogue_service_pages_slug_uq').on(t.slug),
    index('catalogue_service_pages_group_idx').on(t.groupCode),
    check(
      'catalogue_service_pages_ck',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${t.slug}) <= 120 and char_length(${t.headline}) between 2 and 120 and char_length(${t.summary}) between 2 and 300 and char_length(${t.body}) <= 5000 and cardinality(${t.imageIds}) <= 20 and jsonb_array_length(${t.highlights}) <= 20 and jsonb_array_length(${t.steps}) <= 20 and jsonb_array_length(${t.faqs}) <= 50 and (${t.seoTitle} is null or char_length(${t.seoTitle}) <= 70) and (${t.seoDescription} is null or char_length(${t.seoDescription}) <= 160) and ${t.status} in ('draft', 'published') and (${t.status} = 'draft' or ${t.publishedAt} is not null)`,
    ),
  ],
);

/** Curated sets of products by style or room (PRD §5.1). */
export const catalogueCollections = pgTable(
  'catalogue_collections',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    status: text('status').$type<CollectionStatus>().notNull(),
    /** In display order. */
    productIds: text('product_ids').array().notNull(),
    /** The category pages it shows on, above the results (marketplace-operations.md M3). */
    categoryIds: text('category_ids')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Growth's style and room codes it suits (style-quiz.md ST1); personalisation orders by them. */
    styles: text('styles')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    rooms: text('rooms')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** A smart collection's search rule (recommendations.md RC5); null for a curated one. */
    rule: jsonb('rule').$type<CollectionRule>(),
    publishedAt: ts('published_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  // style-quiz.md §2: each at most COLLECTION_MAX_TAGS (growth/style-rules.ts).
  (t) => [
    check(
      'catalogue_collections_tags_ck',
      sql`cardinality(${t.styles}) <= 3 and cardinality(${t.rooms}) <= 3`,
    ),
    // RC5: smart has a rule and no products; curated has products and no rule.
    check(
      'catalogue_collections_rule_ck',
      sql`${t.rule} is null or cardinality(${t.productIds}) = 0`,
    ),
  ],
);

export type PackageStatus = 'draft' | 'active' | 'archived';

/** A package line: a work item and how much of it one measured unit takes (packages.md §2). */
export interface PackageLine {
  workItemId: string;
  /** Decimal string, up to three places. */
  perUnit: string;
}

/** Fixed-price standard work, priced from a city's platform rates (packages.md). */
export const cataloguePackages = pgTable('catalogue_packages', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  serviceCode: text('service_code')
    .notNull()
    .references(() => catalogueServices.code),
  name: text('name').notNull(),
  summary: text('summary').notNull(),
  /** A label for grouping tiers, e.g. "Mid". */
  tier: text('tier'),
  kind: text('kind').$type<'measured' | 'fixed'>().notNull(),
  unit: text('unit').$type<WorkUnit>().notNull(),
  minQuantity: text('min_quantity').notNull(),
  maxQuantity: text('max_quantity').notNull(),
  lines: jsonb('lines').$type<PackageLine[]>().notNull(),
  /** Set when the package is booked as a quick job: how long it takes (quick-jobs.md Q1). */
  jobMinutes: integer('job_minutes'),
  status: text('status').$type<PackageStatus>().notNull(),
  /** Raised on each publish; quotes name the version they priced (K5). */
  version: integer('version').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/** A package's price frozen for a quantity and city (K1, K2); insert-only. */
export const cataloguePackageQuotes = pgTable(
  'catalogue_package_quotes',
  {
    id: text('id').primaryKey(),
    packageId: text('package_id')
      .notNull()
      .references(() => cataloguePackages.id),
    packageVersion: integer('package_version').notNull(),
    city: text('city').notNull(),
    quantity: text('quantity').notNull(),
    /** `user` (a customer quoting for themselves) or `ops` (a quote for a lead). */
    subjectKind: text('subject_kind').$type<'user' | 'ops'>().notNull(),
    subjectRef: text('subject_ref').notNull(),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    totalPaise: bigint('total_paise', { mode: 'bigint' }).notNull(),
    validUntil: ts('valid_until').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [index('catalogue_package_quotes_subject_idx').on(t.subjectKind, t.subjectRef)],
);

export type ProposalStatus = 'open' | 'accepted' | 'rejected' | 'withdrawn';

/**
 * A seller's proposal of a product the catalogue lacks (marketplace-operations.md §2, seller-hub.md
 * Q6): from an upload row that matched nothing; Ops accept it into a draft product, or reject it.
 */
export const catalogueProposals = pgTable(
  'catalogue_proposals',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    submittedBy: text('submitted_by').notNull(),
    title: text('title').notNull(),
    brand: text('brand').notNull(),
    model: text('model').notNull(),
    /** The seller's guess, or null. */
    categoryId: text('category_id').references(() => catalogueCategories.id),
    hsn: text('hsn'),
    gtin: text('gtin'),
    note: text('note'),
    /** The seller's own product photos (operations-gaps.md §3); Ops choose the product's images. */
    photoIds: text('photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** The product's details as the seller sent them, held to the category (listing-extraction.md E3). */
    attributes: jsonb('attributes').$type<Attributes>().notNull().default({}),
    /**
     * FG-04: the BIS licence or registration and its last day, as the seller gives them; needed
     * when the category is under a Quality Control Order (I4), carried to the draft product.
     */
    bisNumber: text('bis_number'),
    bisValidUntil: date('bis_valid_until', { mode: 'string' }),
    /** The AI suggestion it began as (E4): the call, its model and prompt version, used once. */
    aiCallId: text('ai_call_id'),
    aiModel: text('ai_model'),
    aiPromptVersion: text('ai_prompt_version'),
    /** The fields the seller kept as the AI drafted them (R2 plan §5.1). */
    aiFields: text('ai_fields')
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: text('status').$type<ProposalStatus>().notNull(),
    /** The draft product made on acceptance (M4). */
    productId: text('product_id').references(() => catalogueProducts.id),
    decisionNote: text('decision_note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('catalogue_proposals_queue_idx').on(t.status, t.createdAt),
    index('catalogue_proposals_seller_idx').on(t.sellerOrgId, t.createdAt),
    // listing-extraction.md E4: one AI suggestion makes at most one proposal.
    uniqueIndex('catalogue_proposals_ai_call_uq')
      .on(t.aiCallId)
      .where(sql`${t.aiCallId} is not null`),
    // M4: one open proposal per seller, brand and model.
    uniqueIndex('catalogue_proposals_open_uq')
      .on(t.sellerOrgId, sql`lower(${t.brand})`, sql`lower(${t.model})`)
      .where(sql`${t.status} = 'open'`),
    check(
      'catalogue_proposals_ck',
      sql`${t.status} in ('open', 'accepted', 'rejected', 'withdrawn') and (${t.status} = 'accepted') = (${t.productId} is not null) and (${t.status} in ('open', 'withdrawn') or ${t.decidedAt} is not null) and (${t.status} <> 'rejected' or ${t.decisionNote} is not null)`,
    ),
    // The safety ceiling (R3-31); `catalogue.proposals.max_photos` (8 shipped) is the company's limit.
    check('catalogue_proposals_photos_ck', sql`cardinality(${t.photoIds}) <= 20`),
  ],
);

export type ProductRequestStatus = 'open' | 'added' | 'declined';

/**
 * A buyer's request that Ops add a product the catalogue lacks (buyer-extras.md DL11, FG-13).
 * The description and link are the person's own words: never logged, never in an audit row.
 */
export const catalogueProductRequests = pgTable(
  'catalogue_product_requests',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    name: text('name').notNull(),
    brand: text('brand'),
    categoryId: text('category_id').references(() => catalogueCategories.id),
    description: text('description'),
    link: text('link'),
    status: text('status').$type<ProductRequestStatus>().notNull(),
    /** The product Ops added for it (`added`). */
    productId: text('product_id').references(() => catalogueProducts.id),
    decisionNote: text('decision_note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('catalogue_product_requests_queue_idx').on(t.status, t.createdAt),
    index('catalogue_product_requests_customer_idx').on(t.customerId, t.status),
    check(
      'catalogue_product_requests_ck',
      sql`${t.status} in ('open', 'added', 'declined') and char_length(${t.name}) between 3 and 120 and (${t.brand} is null or char_length(${t.brand}) between 1 and 80) and (${t.description} is null or char_length(${t.description}) <= 1000) and (${t.link} is null or char_length(${t.link}) <= 500) and (${t.status} = 'added') = (${t.productId} is not null) and (${t.status} = 'open') = (${t.decidedAt} is null) and (${t.status} <> 'declined' or char_length(${t.decisionNote}) between 3 and 500)`,
    ),
  ],
);

/**
 * A preset room for the visualiser (room-visualiser.md §2, V1, V2): a public catalogue photo with
 * its marked floor and walls, drawn in their order. Active only with a ready photo and a surface.
 */
export const catalogueRoomScenes = pgTable(
  'catalogue_room_scenes',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** One of `ROOM_TAGS` (@platform/contracts/rooms). */
    room: text('room').notNull(),
    /** The photo: a platform `catalogue_image`. */
    imageId: text('image_id').notNull(),
    surfaces: jsonb('surfaces').$type<SceneSurface[]>().notNull().default([]),
    status: text('status').$type<SceneStatus>().notNull(),
    position: integer('position').notNull().default(0),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('catalogue_room_scenes_status_idx').on(t.status, t.position),
    check(
      'catalogue_room_scenes_ck',
      sql`char_length(${t.name}) between 2 and 80 and ${t.status} in ('draft', 'active', 'retired') and ${t.position} between 0 and 10000 and jsonb_array_length(${t.surfaces}) <= 6 and (${t.status} <> 'active' or jsonb_array_length(${t.surfaces}) >= 1)`,
    ),
  ],
);

/**
 * A product's look in the visualiser (room-visualiser.md V3): for the whole product or one variant,
 * a paint colour, or a tileable `product_texture` image with the real size of one repeat.
 */
export const catalogueProductTextures = pgTable(
  'catalogue_product_textures',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => catalogueProducts.id),
    /** Null: the product's own, shown for any variant without one. */
    variantId: text('variant_id').references(() => catalogueVariants.id),
    material: text('material').$type<Material>().notNull(),
    mediaId: text('media_id'),
    colour: text('colour'),
    widthMm: integer('width_mm'),
    heightMm: integer('height_mm'),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('catalogue_product_textures_product_uq')
      .on(t.productId)
      .where(sql`${t.variantId} is null`),
    uniqueIndex('catalogue_product_textures_variant_uq')
      .on(t.variantId)
      .where(sql`${t.variantId} is not null`),
    check(
      'catalogue_product_textures_ck',
      sql`${t.material} in ('tile', 'laminate', 'wallpaper', 'paint') and (${t.material} = 'paint') = (${t.colour} is not null) and (${t.material} = 'paint') = (${t.mediaId} is null) and (${t.mediaId} is null) = (${t.widthMm} is null) and (${t.widthMm} is null) = (${t.heightMm} is null) and (${t.widthMm} is null or (${t.widthMm} between 20 and 5000 and ${t.heightMm} between 20 and 5000)) and (${t.colour} is null or ${t.colour} ~ '^#[0-9a-f]{6}$')`,
    ),
  ],
);
