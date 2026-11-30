// Catalogue rules (docs/design/catalogue.md §1, §2): category schemas along the ancestry, the
// checks behind I1–I4 and I6, and the quality score (I7). Pure, so they are tested without a database.
import { findPersonalData } from '@platform/ai';
import { AppError } from '@platform/kernel';

export const ATTRIBUTE_TYPES = ['text', 'number', 'boolean', 'enum', 'multi_enum'] as const;
export type AttributeType = (typeof ATTRIBUTE_TYPES)[number];
export type AttributeLevel = 'product' | 'variant';
export type BisScheme = 'licence' | 'registration';

export interface AttributeDef {
  key: string;
  label: string;
  type: AttributeType;
  unit?: string | undefined;
  options?: string[] | undefined;
  level: AttributeLevel;
  required: boolean;
  facet: boolean;
}

export type AttributeValue = string | number | boolean | string[];
export type Attributes = Record<string, AttributeValue>;

export const ATTRIBUTE_KEY = /^[a-z][a-z0-9_]{0,39}$/;
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SKU = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
export const HSN = /^(\d{4}|\d{6}|\d{8})$/;
export const COUNTRY = /^[A-Z]{2}$/;
export const NET_QUANTITY_UNITS = ['g', 'kg', 'ml', 'l', 'mm', 'cm', 'm', 'm2', 'pcs'] as const;
export type NetQuantityUnit = (typeof NET_QUANTITY_UNITS)[number];
/** ISI licence (`CM/L-…`) or CRS registration (`R-…`) numbers, by the category's scheme. */
export const BIS_NUMBER: Record<BisScheme, RegExp> = {
  licence: /^CM\/L-\d{6,12}$/,
  registration: /^R-\d{6,10}$/,
};
/** Units work is measured and priced in (quotes, rate cards, packages). */
export const WORK_UNITS = [
  'sqft', 'sqm', 'rft', 'rmt', 'nos', 'point', 'set', 'lot', 'kg', 'litre', 'bag', 'day', 'visit', 'hour',
] as const; // prettier-ignore
export type WorkUnit = (typeof WORK_UNITS)[number];
export const SERVICE_CODE = /^[a-z][a-z0-9_]{1,39}$/;
/** Services Accounting Codes sit in chapter 99. */
export const SAC = /^99\d{4}$/;
export const MAX_COLLECTION_PRODUCTS = 60;
export const MAX_DEPTH = 3;
export const MAX_ATTRIBUTES = 60;
export const MAX_OPTIONS = 100;
export const MAX_IMAGES = 12;
export const MAX_VARIANTS = 100;

export interface Problem {
  field: string;
  code: string;
  message: string;
}

export interface CategoryNode {
  id: string;
  /** Its slug: a Quality Control Order in the settings names a category by it (FG-04). */
  slug?: string | undefined;
  parentId: string | null;
  status: 'active' | 'archived';
  attributes: AttributeDef[];
  legalMetrology: boolean;
  bisScheme: BisScheme | null;
  bisStandard: string | null;
}

/**
 * FG-04 (bis-rera-listings.md): a category under a BIS Quality Control Order, as the setting
 * `catalogue.bis.qco_categories` names it: by slug, with the scheme, the Indian Standard and the
 * Order. CA/lawyer to confirm the list.
 */
export interface QcoCategory {
  slug: string;
  scheme: BisScheme;
  standard: string;
  order: string;
}

/** The BIS rule a category is under: its own (or an ancestor's), or a QCO's from the settings. */
export interface EffectiveBis {
  scheme: BisScheme;
  standard: string | null;
  /** The Quality Control Order, when the settings put the category under one (FG-04). */
  order?: string | undefined;
}

export interface EffectiveCategory {
  attributes: AttributeDef[];
  legalMetrology: boolean;
  bis: EffectiveBis | null;
  /** False when the category or any ancestor is archived. */
  active: boolean;
}

/** Root first. Throws on a cycle or a missing parent, which the tree rules make impossible. */
export function ancestry<T extends Pick<CategoryNode, 'id' | 'parentId'>>(
  byId: ReadonlyMap<string, T>,
  id: string,
): T[] {
  const chain: T[] = [];
  for (let node = byId.get(id); node; node = node.parentId ? byId.get(node.parentId) : undefined) {
    if (chain.length > MAX_DEPTH) throw new Error(`category ${id} is deeper than ${MAX_DEPTH}`);
    chain.unshift(node);
  }
  if (chain.length === 0) throw new Error(`category ${id} not found`);
  return chain;
}

/**
 * The BIS rule nearest the category (I4): from the category up, the first that has a scheme of its
 * own, or whose slug a Quality Control Order in the settings names (FG-04); none: null. A
 * category's own scheme wins over the settings' at the same level.
 */
export function effectiveBis(
  chain: readonly CategoryNode[],
  qcos: readonly QcoCategory[] = [],
): EffectiveBis | null {
  const bySlug = new Map(qcos.map((q) => [q.slug, q]));
  for (const node of [...chain].reverse()) {
    if (node.bisScheme) return { scheme: node.bisScheme, standard: node.bisStandard };
    const qco = node.slug === undefined ? undefined : bySlug.get(node.slug);
    if (qco) return { scheme: qco.scheme, standard: qco.standard, order: qco.order };
  }
  return null;
}

/** A category's schema and rules with everything its ancestors add (§2, §2.1). */
export function effectiveCategory(
  chain: readonly CategoryNode[],
  qcos: readonly QcoCategory[] = [],
): EffectiveCategory {
  return {
    attributes: chain.flatMap((node) => node.attributes),
    legalMetrology: chain.some((node) => node.legalMetrology),
    bis: effectiveBis(chain, qcos),
    active: chain.every((node) => node.status === 'active'),
  };
}

/**
 * Why a BIS number does not fit the scheme or has run out (I4), or none. Shared by a product and a
 * seller's proposal (FG-04): the number as the certificate prints it, in force on `today`.
 */
export function bisProblems(
  p: { bisNumber: string | null; bisValidUntil: string | null },
  scheme: BisScheme,
  today: string,
): Problem[] {
  const kind = scheme === 'licence' ? 'BIS licence' : 'BIS registration';
  if (!p.bisNumber || !BIS_NUMBER[scheme].test(p.bisNumber)) {
    return [{ field: 'bisNumber', code: 'bis_missing', message: `A valid ${kind} is required.` }];
  }
  if (!p.bisValidUntil || p.bisValidUntil < today) {
    return [{ field: 'bisValidUntil', code: 'bis_expired', message: `The ${kind} has expired.` }];
  }
  return [];
}

/** What is wrong with a category's own definitions, given the keys used above and below it (I6). */
export function definitionProblems(
  defs: readonly AttributeDef[],
  reservedKeys: ReadonlySet<string>,
): Problem[] {
  const problems: Problem[] = [];
  const add = (field: string, code: string, message: string) =>
    problems.push({ field, code, message });
  if (defs.length > MAX_ATTRIBUTES) {
    add('attributes', 'too_many', `At most ${MAX_ATTRIBUTES} attributes.`);
  }
  const seen = new Set<string>();
  for (const def of defs) {
    const field = `attributes.${def.key}`;
    if (!ATTRIBUTE_KEY.test(def.key)) add(field, 'key_invalid', 'Keys are lowercase snake_case.');
    if (seen.has(def.key)) add(field, 'key_duplicate', `"${def.key}" is defined twice.`);
    if (reservedKeys.has(def.key)) {
      add(field, 'key_inherited', `"${def.key}" is defined by a parent or child category.`);
    }
    seen.add(def.key);
    const isEnum = def.type === 'enum' || def.type === 'multi_enum';
    const options = def.options ?? [];
    if (isEnum && (options.length === 0 || options.length > MAX_OPTIONS)) {
      add(field, 'options_invalid', `Enums have 1 to ${MAX_OPTIONS} options.`);
    }
    if (isEnum && new Set(options).size !== options.length) {
      add(field, 'options_invalid', 'Options are unique.');
    }
    if (!isEnum && options.length > 0) add(field, 'options_invalid', 'Only enums have options.');
    if (def.unit && def.type !== 'number') add(field, 'unit_invalid', 'Only numbers have units.');
  }
  return problems;
}

/** Why `value` does not fit `def`, or null when it does. */
export function valueProblem(def: AttributeDef, value: AttributeValue): string | null {
  const options = def.options ?? [];
  switch (def.type) {
    case 'text':
      return typeof value === 'string' && value.trim().length > 0 ? null : 'Enter text.';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'Enter a number.';
    case 'boolean':
      return typeof value === 'boolean' ? null : 'Enter yes or no.';
    case 'enum':
      return typeof value === 'string' && options.includes(value)
        ? null
        : `Choose one of: ${options.join(', ')}.`;
    case 'multi_enum':
      return Array.isArray(value) &&
        value.length > 0 &&
        new Set(value).size === value.length &&
        value.every((v) => options.includes(v))
        ? null
        : `Choose one or more of: ${options.join(', ')}.`;
  }
}

/** Checks one level's values against its definitions: missing, unknown and mistyped (I1). */
export function attributeProblems(
  defs: readonly AttributeDef[],
  level: AttributeLevel,
  values: Attributes,
  prefix: string,
): Problem[] {
  const problems: Problem[] = [];
  const own = defs.filter((def) => def.level === level);
  for (const def of own) {
    const value = values[def.key];
    const field = `${prefix}${def.key}`;
    if (value === undefined) {
      if (def.required) {
        problems.push({ field, code: 'attribute_missing', message: `${def.label} is required.` });
      }
      continue;
    }
    const message = valueProblem(def, value);
    if (message) problems.push({ field, code: 'attribute_invalid', message });
  }
  for (const key of Object.keys(values)) {
    if (own.some((def) => def.key === key)) continue;
    const other = defs.find((def) => def.key === key);
    const message = other ? `${other.label} is set per ${other.level}.` : `No attribute "${key}".`;
    problems.push({ field: `${prefix}${key}`, code: 'attribute_unknown', message });
  }
  return problems;
}

/** The longest text value a seller's proposal or an AI suggestion carries (listing-extraction.md E2). */
export const MAX_TEXT_VALUE = 200;

/**
 * listing-extraction.md E3: a proposal's attributes against its category's schema, at either
 * level: every key an attribute of the category, every value of its type and options, numbers
 * not below zero, texts at most MAX_TEXT_VALUE and free of contact details or identity numbers
 * (E2's rule, held on the save whatever the browser sent). Missing ones are not problems: a
 * seller may not know them all.
 */
export function proposalAttributeProblems(
  defs: readonly AttributeDef[],
  values: Attributes,
): Problem[] {
  const problems: Problem[] = [];
  for (const [key, value] of Object.entries(values)) {
    const field = `attributes.${key}`;
    const def = defs.find((d) => d.key === key);
    if (!def) {
      problems.push({ field, code: 'attribute_unknown', message: `No attribute "${key}".` });
      continue;
    }
    const message =
      valueProblem(def, value) ??
      (typeof value === 'number' && value < 0 ? 'Enter a number of 0 or more.' : null) ??
      (typeof value === 'string' && value.trim().length > MAX_TEXT_VALUE
        ? `At most ${MAX_TEXT_VALUE} characters.`
        : null) ??
      ((Array.isArray(value) ? value : [value]).some(
        (v) => typeof v === 'string' && findPersonalData(v).length > 0,
      )
        ? 'Leave out phone numbers, email addresses and identity numbers.'
        : null);
    if (message) problems.push({ field, code: 'attribute_invalid', message });
  }
  return problems;
}

/**
 * Marketplace-operations M4 with listing-extraction.md Q9: the proposal's product-level values
 * that fit the accepted category start the draft product; the rest stay on the proposal.
 */
export function productAttributesFrom(
  defs: readonly AttributeDef[],
  values: Attributes,
): Attributes {
  const kept: Attributes = {};
  for (const def of defs.filter((d) => d.level === 'product')) {
    const value = values[def.key];
    if (value !== undefined && valueProblem(def, value) === null) kept[def.key] = value;
  }
  return kept;
}

/** EAN-8, UPC-A (12), EAN-13 or GTIN-14 with a valid check digit. */
export function isGtin(value: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)) return false;
  const digits = [...value].map(Number);
  const check = digits.pop();
  const sum = digits
    .reverse()
    .reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export interface VariantDraft {
  sku: string;
  attributes: Attributes;
  gtin: string | null;
  mrpPaise: bigint | null;
  /** Decimal string, up to three places. */
  netQuantity: string | null;
  netQuantityUnit: NetQuantityUnit | null;
}

export interface ProductDraft {
  title: string;
  brand: string;
  description: string;
  hsn: string;
  attributes: Attributes;
  imageIds: string[];
  genericName: string | null;
  manufacturerName: string | null;
  manufacturerAddress: string | null;
  countryOfOrigin: string | null;
  importerName: string | null;
  importerAddress: string | null;
  consumerCare: string | null;
  bisNumber: string | null;
  /** `YYYY-MM-DD`. */
  bisValidUntil: string | null;
  /** The active variants only: discontinued ones are not checked. */
  variants: VariantDraft[];
}

const blank = (value: string | null) => value === null || value.trim().length === 0;

/** I3: the Legal Metrology declarations of a packaged product. */
function legalMetrologyProblems(p: ProductDraft): Problem[] {
  const problems: Problem[] = [];
  const need = (field: keyof ProductDraft & string, label: string) => {
    if (blank(p[field] as string | null)) {
      problems.push({ field, code: 'declaration_missing', message: `${label} is required.` });
    }
  };
  need('genericName', 'The generic name');
  need('manufacturerName', "The manufacturer's or packer's name");
  need('manufacturerAddress', "The manufacturer's or packer's address");
  need('countryOfOrigin', 'The country of origin');
  need('consumerCare', 'A consumer-care contact');
  if (p.countryOfOrigin && p.countryOfOrigin !== 'IN') {
    need('importerName', "The importer's name");
    need('importerAddress', "The importer's address");
  }
  for (const v of p.variants) {
    if (v.mrpPaise === null || v.mrpPaise <= 0n) {
      problems.push({
        field: `variants.${v.sku}.mrpPaise`,
        code: 'declaration_missing',
        message: 'The MRP is required.',
      });
    }
    if (!v.netQuantity || Number(v.netQuantity) <= 0 || !v.netQuantityUnit) {
      problems.push({
        field: `variants.${v.sku}.netQuantity`,
        code: 'declaration_missing',
        message: 'The net quantity and its unit are required.',
      });
    }
  }
  return problems;
}

/** I4: a valid number of the category's scheme, in date today (`YYYY-MM-DD`, IST). */
/** I2: active variants differ in their variant attributes. */
function duplicateAxes(variants: readonly VariantDraft[], defs: readonly AttributeDef[]) {
  const axes = defs.filter((def) => def.level === 'variant').map((def) => def.key);
  const seen = new Map<string, string>();
  const problems: Problem[] = [];
  for (const v of variants) {
    const signature = JSON.stringify(axes.map((key) => v.attributes[key] ?? null));
    const twin = seen.get(signature);
    if (twin) {
      problems.push({
        field: `variants.${v.sku}`,
        code: 'variant_duplicate',
        message: `Same options as ${twin}.`,
      });
    }
    seen.set(signature, v.sku);
  }
  return problems;
}

/**
 * Everything that stops the product being active (I1–I4); empty means publishable. The HSN's
 * GST rate (I5) needs Pricing, so the service adds that problem.
 */
export function productProblems(
  p: ProductDraft,
  category: EffectiveCategory,
  today: string,
): Problem[] {
  const problems: Problem[] = [];
  if (!category.active) {
    problems.push({
      field: 'categoryId',
      code: 'category_archived',
      message: 'The category is archived.',
    });
  }
  if (p.variants.length === 0) {
    problems.push({
      field: 'variants',
      code: 'variants_missing',
      message: 'Add at least one variant.',
    });
  }
  problems.push(...attributeProblems(category.attributes, 'product', p.attributes, 'attributes.'));
  for (const v of p.variants) {
    const prefix = `variants.${v.sku}.attributes.`;
    problems.push(...attributeProblems(category.attributes, 'variant', v.attributes, prefix));
    if (v.gtin && !isGtin(v.gtin)) {
      problems.push({
        field: `variants.${v.sku}.gtin`,
        code: 'gtin_invalid',
        message: 'The barcode check digit is wrong.',
      });
    }
  }
  problems.push(...duplicateAxes(p.variants, category.attributes));
  if (category.legalMetrology) problems.push(...legalMetrologyProblems(p));
  if (category.bis) problems.push(...bisProblems(p, category.bis.scheme, today));
  return problems;
}

export interface Deduction {
  code: string;
  points: number;
  message: string;
}

/** I7's thresholds: `catalogue.quality.min_description_chars` and `…good_image_count` (S3). */
export interface QualityThresholds {
  minDescription: number;
  goodImages: number;
}
export const QUALITY_THRESHOLDS: QualityThresholds = { minDescription: 120, goodImages: 3 };

/**
 * I7: 100 minus every deduction, never below 0. Advice for Ops, not a rule: problems block
 * publishing, deductions do not. `readyImages` counts the images a shopper would see.
 */
export function qualityScore(
  p: ProductDraft,
  category: EffectiveCategory,
  readyImages: number,
  thresholds: QualityThresholds = QUALITY_THRESHOLDS,
): { score: number; deductions: Deduction[] } {
  const { minDescription: MIN_DESCRIPTION, goodImages: GOOD_IMAGE_COUNT } = thresholds;
  const deductions: Deduction[] = [];
  const deduct = (code: string, points: number, message: string) =>
    deductions.push({ code, points, message });

  if (readyImages === 0) deduct('no_images', 30, 'Add photos: there are none.');
  else if (readyImages < GOOD_IMAGE_COUNT) {
    deduct('few_images', 10, `Add ${GOOD_IMAGE_COUNT - readyImages} more photos.`);
  }
  if (p.description.trim().length < MIN_DESCRIPTION) {
    deduct(
      'short_description',
      10,
      `Describe the product in at least ${MIN_DESCRIPTION} characters.`,
    );
  }
  if (p.brand.trim().length === 0) deduct('no_brand', 5, 'Name the brand.');
  const titleLength = p.title.trim().length;
  if (titleLength < 15 || titleLength > 120) {
    deduct('title_length', 5, 'Titles read best at 15 to 120 characters.');
  }
  const optional = category.attributes.filter((def) => !def.required);
  const missing = optional.filter((def) =>
    def.level === 'product'
      ? p.attributes[def.key] === undefined
      : p.variants.some((v) => v.attributes[def.key] === undefined),
  );
  if (missing.length > 0) {
    const labels = missing.map((def) => def.label).join(', ');
    deduct('optional_attributes', Math.min(15, 3 * missing.length), `Fill in: ${labels}.`);
  }
  if (p.variants.some((v) => !v.gtin)) {
    deduct('no_barcode', 5, 'Add barcodes (GTIN) so sellers match the right variant.');
  }
  const total = deductions.reduce((sum, d) => sum + d.points, 0);
  return { score: Math.max(0, 100 - total), deductions };
}

const IST_OFFSET_MS = 330 * 60_000;

/** The shipped longest warranty, in months: `catalogue.warranty.max_months`' default. */
export const MAX_WARRANTY_MONTHS = 120;
/**
 * The longest warranty the database holds on a product, a service and a customer's warranty
 * (adaptability.md §7, D-ADAPT-13; solar panels carry 25 years): the API's bound, within which
 * `catalogue.warranty.max_months` is the limit in force.
 */
export const WARRANTY_MONTHS_CEILING = 600;

/**
 * What the database holds at most (adaptability.md §7, D-ADAPT-13), and so the API's bounds: a
 * proposal's photos, and a service page's images, highlights, steps and FAQs. The limits in force
 * are `catalogue.proposals.max_photos` and `catalogue.pages.*`, shipped at the old bounds.
 */
export const PROPOSAL_PHOTOS_CEILING = 20;
export const PAGE_IMAGES_CEILING = 20;
export const PAGE_HIGHLIGHTS_CEILING = 20;
export const PAGE_STEPS_CEILING = 20;
export const PAGE_FAQS_CEILING = 50;

/**
 * Warranty terms on a product or service (warranties.md §2): both or neither. Absent from a write
 * (both undefined) keeps what is there; null clears them.
 */
export interface WarrantyTermsInput {
  warrantyMonths?: number | null | undefined;
  warrantyTerms?: string | null | undefined;
}

export function assertWarrantyTerms(
  input: WarrantyTermsInput,
  maxMonths: number = MAX_WARRANTY_MONTHS,
): void {
  const { warrantyMonths: months, warrantyTerms: terms } = input;
  if (months === undefined && terms === undefined) return;
  // Once either is sent, both are, set together or cleared together.
  if (months === undefined || terms === undefined || (months === null) !== (terms === null)) {
    throw new AppError(
      'WARRANTY_TERMS_INVALID',
      422,
      'Give the warranty months and terms together, or clear both.',
    );
  }
  if (typeof months === 'number' && (months < 1 || months > maxMonths)) {
    throw new AppError('WARRANTY_TERMS_INVALID', 422, `A warranty runs 1 to ${maxMonths} months.`);
  }
}

/** The date in India at `at`, as `YYYY-MM-DD`. */
export const istDate = (at: Date): string =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
