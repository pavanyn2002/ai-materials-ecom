// The catalogue as Ops moderate it (marketplace-operations.md §1, §3, §4): product states in words
// with the moves the product state machine allows, a take-down's reason, category paths and the
// leaves products live in, sellers' offers with Ops' take-down, and sellers' proposals with the
// accept form's reading. Pure: unit-tested.
import type { SelectOption, Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';
import { noteOf } from './network';
import { stockText } from './offers';
import { age, moment } from './orders';
import { filePhotos } from './projects';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type ProductSummary = Json<'/admin/catalogue/products'>['products'][number];
export type ProductView = Json<'/admin/catalogue/products/{id}'>;
export type Product = ProductView['product'];
export type Variant = Product['variants'][number];
export type ProductStatus = Product['status'];
export type Category = Json<'/admin/catalogue/categories'>['categories'][number];
export type AdminOffer = Json<'/admin/commerce/offers'>['offers'][number];
export type Proposal = Json<'/admin/catalogue/proposals/{id}'>;
export type ProposalStatus = Proposal['status'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const PRODUCT_ID = new RegExp(`^prd_${ULID}$`);
export const CATEGORY_ID = new RegExp(`^cat_${ULID}$`);
/** A slug as core-api takes it: lowercase words joined by single hyphens, 2 to 120 characters. */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_SLUG = 120;
const HSN = /^(\d{4}|\d{6}|\d{8})$/;
/** core-api's limit on a reason: a status change's, or an offer's take-down. */
export const MAX_REASON = 500;

/**
 * FG-04 (bis-rera-listings.md): the BIS rule a category's products are under, in words: the scheme
 * and standard, with the Quality Control Order when the settings put it under one; none.
 */
export function bisText(bis: Category['bis']): string {
  if (!bis) return 'None: no BIS mark asked for';
  const scheme = bis.scheme === 'licence' ? 'ISI licence (CM/L-…)' : 'CRS registration (R-…)';
  const standard = bis.standard ? `, ${bis.standard}` : '';
  return bis.order
    ? `${scheme}${standard}, under the ${bis.order} (settings)`
    : `${scheme}${standard}, set on the category`;
}

/** FG-04: a proposal's BIS number with its last day, as the seller gave it; null without one. */
export const proposalBisText = (p: Pick<Proposal, 'bisNumber' | 'bisValidUntil'>) =>
  p.bisNumber ? `${p.bisNumber}${p.bisValidUntil ? `, valid until ${p.bisValidUntil}` : ''}` : null;

export const isSlug = (value: string) =>
  value.length >= 2 && value.length <= MAX_SLUG && SLUG.test(value);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Products.

export const PRODUCT_STATUS: Record<ProductStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  active: { label: 'Live', tone: 'success' },
  archived: { label: 'Archived', tone: 'warning' },
};

export const isProductStatus = (value: string): value is ProductStatus =>
  Object.hasOwn(PRODUCT_STATUS, value);

/** The moves the product state machine allows (catalogue.md; core-api's `PRODUCT`). */
const PRODUCT_MOVES: Record<ProductStatus, readonly ProductStatus[]> = {
  draft: ['active', 'archived'],
  active: ['draft', 'archived'],
  archived: ['draft'],
};

export const productMoves = (status: ProductStatus) => PRODUCT_MOVES[status];

export const PRODUCT_MOVE: Record<ProductStatus, { label: string; hint: string }> = {
  active: {
    label: 'Publish',
    hint: 'Live on the storefront; refused while the product has problems.',
  },
  draft: {
    label: 'Back to draft',
    hint: 'Off the storefront until published again; sellers’ offers stay.',
  },
  archived: {
    label: 'Archive',
    hint: 'Off the storefront and out of its collections. Taking a live product down needs a reason.',
  },
};

/** Archiving a live product takes it down, and a take-down says why (§4). */
export const isTakeDown = (from: ProductStatus, to: ProductStatus) =>
  from === 'active' && to === 'archived';

export type StatusChange =
  | { ok: true; body: { status: ProductStatus; reason?: string } }
  | { ok: false; error: 'product_status' | 'takedown_reason' | 'status_reason' };

/** A status change from the form: a move the state allows, and a reason when it is a take-down. */
export function readStatusChange(
  current: ProductStatus,
  input: { status: string; reason: string },
): StatusChange {
  const to = input.status;
  if (!isProductStatus(to) || !productMoves(current).includes(to)) {
    return { ok: false, error: 'product_status' };
  }
  const takeDown = isTakeDown(current, to);
  const raw = input.reason.trim();
  const reason = noteOf(raw, MAX_REASON);
  if (raw && !reason) return { ok: false, error: takeDown ? 'takedown_reason' : 'status_reason' };
  if (takeDown && !reason) return { ok: false, error: 'takedown_reason' };
  return { ok: true, body: { status: to, ...(reason ? { reason } : {}) } };
}

/** The quality score's colour: good from 80, fair from 50. */
export const qualityTone = (score: number): Tone =>
  score >= 80 ? 'success' : score >= 50 ? 'warning' : 'danger';

/** "ABC-1, ABC-2, ABC-3 and 2 more", or why there are none. */
export function skuList(skus: readonly string[], max = 3): string {
  if (skus.length === 0) return 'No active variants';
  const shown = skus.slice(0, max).join(', ');
  return skus.length > max ? `${shown} and ${skus.length - max} more` : shown;
}

export interface ProductRow {
  id: string;
  title: string;
  brand: string;
  category: string;
  skus: string;
  statusLabel: string;
  tone: Tone;
  problems: string;
  hasProblems: boolean;
  quality: number;
  qualityTone: Tone;
  updated: string;
}

export function productRow(p: ProductSummary, paths: ReadonlyMap<string, string>): ProductRow {
  const status = PRODUCT_STATUS[p.status];
  return {
    id: p.id,
    title: p.title,
    brand: p.brand || 'No brand',
    category: paths.get(p.categoryId) ?? p.categoryId,
    skus: skuList(p.skus),
    statusLabel: status.label,
    tone: status.tone,
    problems: p.problemCount === 0 ? 'None' : plural(p.problemCount, 'problem'),
    hasProblems: p.problemCount > 0,
    quality: p.qualityScore,
    qualityTone: qualityTone(p.qualityScore),
    updated: moment(p.updatedAt),
  };
}

/** A variant's attributes as "colour: white · size: 600 mm", or a dash. */
export function attributeText(attributes: Readonly<Record<string, unknown>>): string {
  const parts = Object.entries(attributes)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => `${key.replaceAll('_', ' ')}: ${[value].flat().join(', ')}`);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

// Categories.

const MAX_DEPTH = 6;

/** Each category's path from the top, "Bathroom › Taps › Basin taps", by id. */
export function categoryPaths(categories: readonly Category[]): Map<string, string> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const paths = new Map<string, string>();
  for (const category of categories) {
    const names = [category.name];
    let parent = category.parentId ? byId.get(category.parentId) : undefined;
    // The tree is at most three levels (catalogue.md I6); the bound guards a broken one.
    for (let depth = 0; parent && depth < MAX_DEPTH; depth += 1) {
      names.unshift(parent.name);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    paths.set(category.id, names.join(' › '));
  }
  return paths;
}

/** Categories with none below them: where products live (catalogue.md I6, `CATEGORY_NOT_LEAF`). */
export function leafIds(categories: readonly Category[]): Set<string> {
  const parents = new Set(categories.map((c) => c.parentId).filter((id) => id !== null));
  return new Set(categories.filter((c) => !parents.has(c.id)).map((c) => c.id));
}

/** Active categories as choices labelled by their path, optionally only the leaves. */
export function categoryOptions(
  categories: readonly Category[],
  { leavesOnly }: { leavesOnly: boolean },
): SelectOption[] {
  const paths = categoryPaths(categories);
  const leaves = leafIds(categories);
  return categories
    .filter((c) => c.status === 'active' && (!leavesOnly || leaves.has(c.id)))
    .map((c) => ({ value: c.id, label: paths.get(c.id) ?? c.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

// Sellers' offers of a product, and Ops' take-down (M2).

export interface OfferRow {
  id: string;
  seller: string;
  sku: string;
  place: string;
  price: string;
  stock: string;
  /** The seller's own state, independent of a take-down (§3). */
  sellerState: string;
  blocked: { at: string; reason: string } | null;
}

export function offerRow(o: AdminOffer, sellers: ReadonlyMap<string, string> | null): OfferRow {
  return {
    id: o.id,
    seller: sellers?.get(o.sellerOrgId) ?? o.sellerOrgId,
    sku: o.sku,
    place: `${o.locationCode ?? 'City-wide'}, ${o.city}`,
    price: `${rupees(o.pricePaise)} per ${o.unit}`,
    stock: stockText(o.stock),
    sellerState: o.status === 'active' ? 'Active' : 'Withdrawn by the seller',
    blocked: o.blocked ? { at: moment(o.blocked.at), reason: o.blocked.reason } : null,
  };
}

// Sellers' proposals for products the catalogue lacks (seller-hub.md Q6, M4).

export const PROPOSAL_STATUS: Record<ProposalStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'warning' },
  accepted: { label: 'Accepted', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

/** The queue's tabs, in order; open (oldest first) is the default. */
export const PROPOSAL_VIEWS: readonly { key: ProposalStatus; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'withdrawn', label: 'Withdrawn by the seller' },
];

export const isProposalStatus = (value: string): value is ProposalStatus =>
  Object.hasOwn(PROPOSAL_STATUS, value);

export interface ProposalRow {
  id: string;
  title: string;
  brandModel: string;
  seller: string;
  category: string;
  hsn: string;
  statusLabel: string;
  tone: Tone;
  waiting: string;
}

export function proposalRow(
  p: Proposal,
  names: { sellers: ReadonlyMap<string, string> | null; paths: ReadonlyMap<string, string> },
  now: Date,
): ProposalRow {
  const status = PROPOSAL_STATUS[p.status];
  return {
    id: p.id,
    title: p.title,
    brandModel: `${p.brand} · ${p.model}`,
    seller: names.sellers?.get(p.sellerOrgId) ?? p.sellerOrgId,
    category: p.categoryId ? (names.paths.get(p.categoryId) ?? p.categoryId) : 'No guess',
    hsn: p.hsn ?? '—',
    statusLabel: status.label,
    tone: status.tone,
    // Since the seller proposed it.
    waiting: age(p.createdAt, now),
  };
}

/** Lowercase words joined by hyphens, cut at a hyphen to fit core-api's 120 characters. */
function slugify(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length <= MAX_SLUG ? slug : slug.slice(0, MAX_SLUG).replace(/-[^-]*$/, '');
}

/** A slug for the draft product from the seller's brand and model, else the title. */
export function suggestSlug(p: Pick<Proposal, 'brand' | 'model' | 'title'>): string {
  const slug = slugify(`${p.brand} ${p.model}`);
  return isSlug(slug) ? slug : slugify(p.title);
}

export type Acceptance =
  | {
      ok: true;
      body: { categoryId: string; slug: string; hsn: string; title?: string; note?: string };
    }
  | {
      ok: false;
      error:
        | 'proposal_category'
        | 'slug'
        | 'proposal_hsn'
        | 'proposal_title'
        | 'proposal_brand'
        | 'proposal_note';
    };

const MAX_TITLE = 200;
const MAX_PROPOSAL_NOTE = 500;

/** The accept form: a leaf category, the draft's slug and HSN, an optional title and note. */
/** The longest brand a product takes (catalogue dto.ts `ProductBody`). */
export const MAX_BRAND = 100;

export function readAcceptance(
  input: {
    categoryId: string;
    slug: string;
    hsn: string;
    title: string;
    note: string;
    /** Ops' spelling of the brand; empty keeps the seller's. */
    brand?: string;
  },
  leaves: ReadonlySet<string>,
): Acceptance {
  const categoryId = input.categoryId.trim();
  if (!CATEGORY_ID.test(categoryId) || !leaves.has(categoryId)) {
    return { ok: false, error: 'proposal_category' };
  }
  const slug = input.slug.trim().toLowerCase();
  if (!isSlug(slug)) return { ok: false, error: 'slug' };
  const hsn = input.hsn.replace(/\s+/g, '');
  if (!HSN.test(hsn)) return { ok: false, error: 'proposal_hsn' };
  const title = input.title.trim();
  // A product's own limits: a title of 3 or more, a brand of at most 100 (catalogue dto.ts).
  if (title && (title.length < 3 || title.length > MAX_TITLE)) {
    return { ok: false, error: 'proposal_title' };
  }
  const brand = (input.brand ?? '').trim();
  if (brand.length > MAX_BRAND) return { ok: false, error: 'proposal_brand' };
  const note = input.note.trim();
  if (note.length > MAX_PROPOSAL_NOTE) return { ok: false, error: 'proposal_note' };
  return {
    ok: true,
    body: {
      categoryId,
      slug,
      hsn,
      ...(title ? { title } : {}),
      ...(brand ? { brand } : {}),
      ...(note ? { note } : {}),
    },
  };
}

// The seller's photos on a proposal and the ones Ops make the draft's images (operations-gaps.md
// §3, O5): Ops read the private originals through the file route; accepting copies the chosen
// ones into new public catalogue images.

/**
 * The most photos a proposal carries, and so the most a draft starts with: the route's bound,
 * under which `catalogue.proposals.max_photos` (public) sets the limit in force (R2-74).
 */
export const MAX_PROPOSAL_PHOTOS = 8;

/** `catalogue.proposals.max_photos` from the public settings; the route's bound when unreadable. */
export function proposalPhotoLimit(values: Readonly<Record<string, unknown>>): number {
  const value = values['catalogue.proposals.max_photos'];
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
    ? Math.min(value, MAX_PROPOSAL_PHOTOS)
    : MAX_PROPOSAL_PHOTOS;
}

const MEDIA_ID = new RegExp(`^med_${ULID}$`);

/** The seller's photos, in the seller's order, as Ops' file route serves them. */
export const sellerPhotos = (photoIds: readonly string[]) =>
  filePhotos(photoIds, 'The seller’s photo');

export type ImageChoice =
  { ok: true; imageIds: string[] } | { ok: false; error: 'proposal_images' };

/**
 * The photos ticked on the accept form, in the order shown: media ids, each once, at most 8.
 * Whether each is one of the proposal's own is core-api's to say (`PROPOSAL_PHOTOS`).
 */
export function readImageChoice(values: readonly string[]): ImageChoice {
  const ids = values.map((v) => v.trim());
  if (
    ids.length > MAX_PROPOSAL_PHOTOS ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => MEDIA_ID.test(id))
  ) {
    return { ok: false, error: 'proposal_images' };
  }
  return { ok: true, imageIds: ids };
}

/** A rejection's note, which the seller reads: 3 to 500 characters once trimmed, else null. */
export const readRejection = (raw: string) => noteOf(raw, MAX_PROPOSAL_NOTE);

export type CatalogueSubject = 'product' | 'collection' | 'proposal' | 'offer';

/** The API's refusal in the catalogue's words: the generic codes talk about orders. */
export function catalogueError(code: string, subject: CatalogueSubject): string {
  if (code === 'INVALID_TRANSITION' || code === 'CONFLICT') return `${subject}_state`;
  if (code === 'FORBIDDEN') return subject === 'offer' ? 'forbidden' : 'catalogue_forbidden';
  return code;
}
