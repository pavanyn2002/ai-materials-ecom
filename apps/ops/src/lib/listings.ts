// The listing checks and the jargon dictionary as Ops work them (docs/design/listing-extraction.md
// §3, §4): each flag's finding in words with where to act on it, the dictionary's form read into
// core-api's body, and a proposal's details with what the AI drafted marked. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type ListingFlag = Json<'/admin/listings/flags'>['flags'][number];
export type FlagCheck = ListingFlag['check'];
export type FlagStatus = ListingFlag['status'];
export type JargonEntry = Json<'/admin/listings/jargon'>['entries'][number];

/** Each check in words, with its tone in the queue. */
export const FLAG_CHECK: Record<FlagCheck, { label: string; tone: Tone }> = {
  price_far_above: { label: 'Price far above similar offers', tone: 'danger' },
  price_far_below: { label: 'Price far below similar offers', tone: 'warning' },
  photo_low_resolution: { label: 'Photo too small', tone: 'warning' },
  photo_odd_shape: { label: 'Photo very long and thin', tone: 'warning' },
  photo_blurry: { label: 'Photo blurred', tone: 'warning' },
};

export const FLAG_VIEWS: readonly { key: FlagStatus; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'dismissed', label: 'Dismissed' },
  { key: 'cleared', label: 'Cleared' },
];

export const isFlagStatus = (value: string): value is FlagStatus =>
  FLAG_VIEWS.some((v) => v.key === value);
export const isFlagCheck = (value: string): value is FlagCheck => Object.hasOwn(FLAG_CHECK, value);

/** How many times the median a price is, to one decimal ("3.4×"). */
function times(price: bigint, median: bigint): string {
  if (median <= 0n) return '';
  const tenths = Number((price * 10n) / median);
  return `${(tenths / 10).toFixed(1)}×`;
}

/** What the check found, in a sentence. */
export function findingText(flag: Pick<ListingFlag, 'check' | 'detail'>): string {
  const d = flag.detail;
  if (flag.check === 'price_far_above' || flag.check === 'price_far_below') {
    if (!d.pricePaise || !d.medianPaise) return FLAG_CHECK[flag.check].label;
    const price = BigInt(d.pricePaise);
    const median = BigInt(d.medianPaise);
    const per = d.unit ? ` per ${d.unit.toLowerCase()}` : '';
    return `${rupees(price)}${per} is ${times(price, median)} the median ${rupees(median)} of ${d.sellers ?? 0} other sellers’ similar offers.`;
  }
  const size = d.width !== undefined && d.height !== undefined ? `${d.width} × ${d.height} px` : '';
  const sharp = d.sharpness !== undefined ? `sharpness ${Math.round(d.sharpness)}` : '';
  return [FLAG_CHECK[flag.check].label, [size, sharp].filter(Boolean).join(', ')]
    .filter(Boolean)
    .join(': ');
}

/** Where Ops act on a flag: the product's page (its offers and take-down) or the proposal. */
export function flagHref(
  flag: Pick<ListingFlag, 'subjectKind' | 'subjectId' | 'productId'>,
): string {
  if (flag.subjectKind === 'proposal') return `/catalogue/proposals/${flag.subjectId}`;
  return flag.productId ? `/catalogue/products/${flag.productId}` : '/catalogue/products';
}

/** What Ops do about each kind of flag, for the queue's empty state and hints. */
export const FLAG_ACTION: Record<ListingFlag['subjectKind'], string> = {
  offer:
    'Open the product to see every seller’s offer; take this one down if the price is wrong, or dismiss the flag.',
  proposal: 'Open the proposal: ask for better photos in your decision note, or dismiss the flag.',
};

export const MIN_NOTE = 3;
export const MAX_NOTE = 500;

/** A dismissal's note, or the error code. */
export function readDismissal(
  note: string,
): { ok: true; note: string } | { ok: false; error: 'flag_note' } {
  const trimmed = note.replace(/\r\n/g, '\n').trim();
  if (trimmed.length < MIN_NOTE || trimmed.length > MAX_NOTE)
    return { ok: false, error: 'flag_note' };
  return { ok: true, note: trimmed };
}

const ATTRIBUTE_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const CATEGORY_ID = /^cat_[0-9A-HJKMNP-TV-Z]{26}$/;

/** core-api's jargon body (POST and PUT /admin/listings/jargon). */
export interface JargonBody {
  categoryId: string | null;
  attributeKey: string;
  term: string;
  value: string;
}

/** The dictionary's form read into core-api's body, or the field that is wrong. */
export function readJargon(fields: {
  categoryId: string;
  attributeKey: string;
  term: string;
  value: string;
}):
  | { ok: true; body: JargonBody }
  | { ok: false; error: 'jargon_key' | 'jargon_term' | 'jargon_value' | 'form' } {
  const categoryId = fields.categoryId.trim();
  if (categoryId && !CATEGORY_ID.test(categoryId)) return { ok: false, error: 'form' };
  const attributeKey = fields.attributeKey.trim();
  if (!ATTRIBUTE_KEY.test(attributeKey)) return { ok: false, error: 'jargon_key' };
  const term = fields.term.trim();
  if (term.length < 1 || term.length > 60 || !/[\p{L}\p{N}]/u.test(term)) {
    return { ok: false, error: 'jargon_term' };
  }
  const value = fields.value.trim();
  if (value.length < 1 || value.length > 100) return { ok: false, error: 'jargon_value' };
  return { ok: true, body: { categoryId: categoryId || null, attributeKey, term, value } };
}

/** The dictionary by attribute, terms in order, for the page's tables. */
export function jargonByAttribute(entries: readonly JargonEntry[]): [string, JargonEntry[]][] {
  const groups = new Map<string, JargonEntry[]>();
  for (const entry of entries)
    groups.set(entry.attributeKey, [...(groups.get(entry.attributeKey) ?? []), entry]);
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, list]) => [key, [...list].sort((x, y) => x.term.localeCompare(y.term))]);
}

type ProposalDetails = {
  attributes: Record<string, string | number | boolean | string[]>;
  ai: { model: string; promptVersion: string; fields: string[] } | null;
};

/** A proposal's details in words, each marked when the seller kept the AI's value (R2 §5.1). */
export function proposalDetails(
  proposal: ProposalDetails,
  labels: ReadonlyMap<string, string> = new Map(),
): { key: string; label: string; value: string; ai: boolean }[] {
  const kept = new Set(proposal.ai?.fields ?? []);
  return Object.entries(proposal.attributes).map(([key, value]) => ({
    key,
    label: labels.get(key) ?? key.replace(/_/g, ' '),
    value:
      typeof value === 'boolean'
        ? value
          ? 'Yes'
          : 'No'
        : Array.isArray(value)
          ? value.join(', ')
          : String(value),
    ai: kept.has(key),
  }));
}
