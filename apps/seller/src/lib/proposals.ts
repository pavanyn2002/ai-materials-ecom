// Product proposals as the seller makes them (marketplace-operations.md §2, §3, M4; seller-hub.md
// Q6): an upload row that matched no product, proposed for the catalogue; the form read into
// core-api's body; and each proposal's state in words. Pure: unit-tested.
import type { ReportRow } from './bulk-upload';
import { HUB_SETTING_DEFAULTS } from './public-settings';
import { plural } from './format';
import { CATEGORY_ID, MEDIA_ID } from './paths';
import type { ProposalStatus, ProposalView } from './types';

/** core-api's limits on a proposal (catalogue routes-proposals.ts). */
export const PROPOSAL_LIMITS = { title: 200, brand: 120, model: 200, note: 500 } as const;
/** At most this many of the seller's own product photos go with a proposal (operations-gaps.md). */
/** The shipped `catalogue.proposals.max_photos`; the pages pass the value in force. */
export const MAX_PROPOSAL_PHOTOS = HUB_SETTING_DEFAULTS.proposalPhotos;
const HSN = /^(\d{4}|\d{6}|\d{8})$/;
const GTIN = /^\d{8,14}$/;
/** FG-04: an ISI licence (`CM/L-…`) or a CRS registration (`R-…`), as catalogue rules.ts has them. */
const BIS_NUMBER = /^(CM\/L-\d{6,12}|R-\d{6,10})$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The form's fields, as the proposals page and the upload report's rows name them. */
export const PROPOSAL_FIELDS = [
  'title',
  'brand',
  'model',
  'categoryId',
  'hsn',
  'gtin',
  'note',
  'bisNumber',
  'bisValidUntil',
] as const;

/** core-api's proposal body (POST …/proposals). */
export interface ProposalBody {
  title: string;
  brand: string;
  model: string;
  categoryId?: string;
  hsn?: string;
  gtin?: string;
  note?: string;
  /** The seller's own `product_photo` uploads (operations-gaps.md §3). */
  photoIds?: string[];
  /** FG-04: the BIS licence or registration and its last day, under a Quality Control Order. */
  bisNumber?: string;
  bisValidUntil?: string;
}

/**
 * FG-04: the BIS number and its last day, both or neither; core-api asks for them when the
 * category is under a BIS Quality Control Order (PROPOSAL_BIS) and checks the scheme and the day.
 */
function bisFrom(
  fields: Record<string, string>,
): { value: Pick<ProposalBody, 'bisNumber' | 'bisValidUntil'> } | { error: string } {
  const bisNumber = (fields['bisNumber'] ?? '').replace(/\s+/g, '').toUpperCase();
  const bisValidUntil = (fields['bisValidUntil'] ?? '').trim();
  if (!bisNumber && !bisValidUntil) return { value: {} };
  if (!BIS_NUMBER.test(bisNumber)) return { error: 'bis' };
  if (!ISO_DATE.test(bisValidUntil)) return { error: 'bis_date' };
  return { value: { bisNumber, bisValidUntil } };
}

/** Digits as people type them: "8901 2345 67890" is a barcode. */
const digits = (raw: string) => raw.replace(/[\s-]/g, '');

/**
 * The photos the picker uploaded, as media ids once each (anything else is left out), or why they
 * cannot go: one still uploading, or more than the proposal takes.
 */
export function proposalPhotos(
  values: readonly unknown[],
  uploading = false,
  maxPhotos = MAX_PROPOSAL_PHOTOS,
): { photoIds: string[] } | { error: string } {
  if (uploading) return { error: 'photos_uploading' };
  const photoIds = [
    ...new Set(values.filter((v): v is string => typeof v === 'string' && MEDIA_ID.test(v))),
  ];
  if (photoIds.length > maxPhotos) return { error: 'proposal_photos' };
  return { photoIds };
}

/**
 * The form read into core-api's body, or the field that is wrong. Only the brand and model are
 * needed: a blank name for the catalogue is the brand and model, as the upload row gave them. The
 * photos are read by `proposalPhotos`, and go when there are any.
 */
export function proposalBody(
  fields: Record<string, string>,
  photoIds: readonly string[] = [],
): { body: ProposalBody } | { error: string } {
  const brand = (fields['brand'] ?? '').trim();
  const model = (fields['model'] ?? '').trim();
  if (!brand || brand.length > PROPOSAL_LIMITS.brand) return { error: 'brand' };
  if (!model || model.length > PROPOSAL_LIMITS.model) return { error: 'model' };
  const title = (fields['title'] ?? '').trim() || `${brand} ${model}`;
  if (title.length < 2 || title.length > PROPOSAL_LIMITS.title) return { error: 'title' };
  const categoryId = (fields['categoryId'] ?? '').trim();
  if (categoryId && !CATEGORY_ID.test(categoryId)) return { error: 'form' };
  const hsn = digits(fields['hsn'] ?? '');
  if (hsn && !HSN.test(hsn)) return { error: 'hsn' };
  const gtin = digits(fields['gtin'] ?? '');
  if (gtin && !GTIN.test(gtin)) return { error: 'gtin' };
  // A textarea sends its line breaks as two characters; core-api counts one.
  const note = (fields['note'] ?? '').replace(/\r\n/g, '\n').trim();
  if (note.length > PROPOSAL_LIMITS.note) return { error: 'note' };
  const bis = bisFrom(fields);
  if ('error' in bis) return bis;
  return {
    body: {
      title,
      brand,
      model,
      ...(categoryId ? { categoryId } : {}),
      ...(hsn ? { hsn } : {}),
      ...(gtin ? { gtin } : {}),
      ...(note ? { note } : {}),
      ...bis.value,
      ...(photoIds.length > 0 ? { photoIds: [...photoIds] } : {}),
    },
  };
}

/** How many photos went with a proposal, in words; null when none did. */
export const photosText = (proposal: Pick<ProposalView, 'photoIds'>): string | null =>
  proposal.photoIds.length > 0 ? plural(proposal.photoIds.length, 'photo') : null;

/** What the upload row gave, to start the proposal with. */
export interface ProposalDraft {
  title: string;
  brand: string;
  model: string;
  gtin: string;
}

/**
 * Problems that say the catalogue has the product, or the row named none: several variants
 * matched (the row's attribute cells choose one), or no SKU, barcode, brand or model was given.
 * Those rows are the seller's to fix, not a product to propose.
 */
const NOT_MISSING = new Set(['ambiguous', 'no_keys']);

/** Q6: an unmatched upload row as a proposal to start from; null when there is none to make. */
export function proposalDraft(
  row: Pick<ReportRow, 'outcome' | 'brand' | 'model' | 'gtin' | 'problems'>,
): ProposalDraft | null {
  if (row.outcome !== 'unmatched') return null;
  if (row.problems.some((p) => NOT_MISSING.has(p.code))) return null;
  const brand = row.brand?.trim() ?? '';
  const model = row.model?.trim() ?? '';
  const gtin = digits(row.gtin ?? '');
  return {
    title: [brand, model].filter(Boolean).join(' '),
    brand,
    model,
    // An unreadable barcode is not carried over; the row's report already says why.
    gtin: GTIN.test(gtin) ? gtin : '',
  };
}

/** Each state in words, with its tone and what it means for the seller (M4). */
export const PROPOSAL_STATUS: Record<
  ProposalStatus,
  { label: string; tone: 'waiting' | 'safe' | 'problem' | 'done'; detail: string }
> = {
  open: { label: 'With us', tone: 'waiting', detail: 'We are looking at it.' },
  accepted: {
    label: 'Added',
    tone: 'safe',
    detail: 'Added to the catalogue as a draft: list it once it is published.',
  },
  rejected: { label: 'Not added', tone: 'problem', detail: 'We are not adding it.' },
  withdrawn: { label: 'Withdrawn', tone: 'done', detail: 'You withdrew it.' },
};

/** Only an open proposal may be withdrawn (§3). */
export const canWithdraw = (proposal: Pick<ProposalView, 'status'>) => proposal.status === 'open';

/**
 * core-api's codes where Seller Hub's shared words would mislead: a seller business is always the
 * one proposing here, a proposal is decided only by our team, and the one thing a proposal names
 * that can be missing is its category.
 */
export function proposalError(code: string, action: 'propose' | 'withdraw'): string {
  if (code === 'NOT_A_SELLER') return 'proposal_not_seller';
  if (code === 'INVALID_TRANSITION') return 'proposal_decided';
  if (code === 'CATEGORY_UNKNOWN') return 'CATEGORY_NOT_FOUND';
  if (code === 'NOT_FOUND') return action === 'propose' ? 'CATEGORY_NOT_FOUND' : 'proposal_gone';
  // The photos (operations-gaps.md §6): not the seller's own product photos, or too many.
  if (code === 'PHOTO_NOT_YOURS') return 'proposal_photo_not_yours';
  if (code === 'PROPOSAL_PHOTOS') return 'proposal_photos';
  return code;
}

/** How a proposal from the upload report stands: nothing sent yet, sent, or why not. */
export interface ProposeState {
  sent: boolean;
  error: string | null;
}

export const NOT_PROPOSED: ProposeState = { sent: false, error: null };
