'use server';
// A product's details from its brochure or photos (docs/design/listing-extraction.md §4): ask
// core-api for a suggestion, which saves nothing (E1); then the owner's reviewed form becomes a
// proposal through the usual route, marked as begun from the suggestion (E4).
import { redirect } from 'next/navigation';
import {
  ASKING,
  attributeField,
  draftedField,
  MAX_EXTRACTION_PHOTOS,
  reviewBody,
  type AttributeSchema,
  type ExtractState,
} from '../../../../lib/extraction';
import { errorCode } from '../../../../lib/messages';
import { CATEGORY_ID, MEDIA_ID, withQuery } from '../../../../lib/paths';
import { UPLOADING_FIELD } from '../../../../lib/photo-upload';
import { PROPOSAL_FIELDS, proposalError, proposalPhotos } from '../../../../lib/proposals';
import { coreApi, requireSeller, type Seller } from '../../../../lib/session';

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The owner of the business the page was loaded for, or why not. */
async function owner(form: FormData): Promise<{ seller: Seller } | { error: string }> {
  const seller = await requireSeller('/listings/extract');
  if (text(form, 'orgId') !== seller.org.id) return { error: 'ORG_CHANGED' };
  if (!seller.isOwner) return { error: 'owners_only' };
  return { seller };
}

/** Why the gateway gave no draft, as the extraction route answers it. */
const NO_DRAFT = ['failed', 'disabled', 'quota', 'refused', 'invalid_output'] as const;

/** Asks for a suggestion from the uploaded brochure or photos; nothing is saved (E1). */
export async function readListing(_previous: ExtractState, form: FormData): Promise<ExtractState> {
  const who = await owner(form);
  if ('error' in who) return { ...ASKING, error: who.error };
  const categoryId = text(form, 'categoryId');
  if (!CATEGORY_ID.test(categoryId)) return { ...ASKING, error: 'CATEGORY_NOT_LEAF' };
  if (form.has(UPLOADING_FIELD)) return { ...ASKING, error: 'photos_uploading' };
  const photos = proposalPhotos(form.getAll('photoIds'), false, MAX_EXTRACTION_PHOTOS);
  if ('error' in photos) return { ...ASKING, error: 'NO_SOURCE' };
  const brochureId = text(form, 'brochureId');
  if (brochureId && !MEDIA_ID.test(brochureId)) return { ...ASKING, error: 'form' };
  if (!brochureId && photos.photoIds.length === 0) return { ...ASKING, error: 'NO_SOURCE' };
  const note = text(form, 'note').slice(0, 500);
  const { data, error } = await coreApi(who.seller.token).POST(
    '/v1/orgs/{orgId}/listings/extract',
    {
      params: { path: { orgId: who.seller.org.id } },
      body: {
        categoryId,
        ...(brochureId ? { brochureId } : {}),
        ...(photos.photoIds.length > 0 ? { photoIds: photos.photoIds } : {}),
        ...(note ? { note } : {}),
      },
    },
  );
  // The answer is a draft with its label, or the reason there is none (G6).
  if (!data || !('draft' in data)) return { ...ASKING, error: errorCode(error) };
  if (data.draft === null || !('meta' in data)) {
    const said = 'reason' in data ? data.reason : undefined;
    return { ...ASKING, reason: NO_DRAFT.find((r) => r === said) ?? 'failed' };
  }
  return {
    step: 'review',
    categoryId,
    photoIds: photos.photoIds,
    suggestion: data.draft,
    meta: data.meta,
  };
}

/** The reviewed details proposed for the catalogue (E3, E4); the proposals page on success. */
export async function proposeReviewed(
  _previous: { error: string | null },
  form: FormData,
): Promise<{ error: string | null }> {
  const who = await owner(form);
  if ('error' in who) return { error: who.error };
  let schema: Pick<AttributeSchema, 'key' | 'type'>[];
  try {
    schema = (JSON.parse(text(form, 'schema')) as AttributeSchema[]).map(({ key, type }) => ({
      key,
      type,
    }));
  } catch {
    return { error: 'form' };
  }
  const read = reviewBody({
    fields: Object.fromEntries(PROPOSAL_FIELDS.map((name) => [name, text(form, name)])),
    attributes: Object.fromEntries(
      schema.map(({ key }) => [key, form.getAll(attributeField(key)).map(String)]),
    ),
    drafted: Object.fromEntries(
      [...schema.map(({ key }) => key), 'title', 'brand', 'model'].flatMap((key) =>
        form.has(draftedField(key)) ? [[key, String(form.get(draftedField(key)))]] : [],
      ),
    ),
    schema,
    photoIds: form.getAll('photoIds').filter((v): v is string => typeof v === 'string'),
    callId: text(form, 'aiCallId'),
  });
  if ('error' in read) return { error: read.error };
  const { error } = await coreApi(who.seller.token).POST('/v1/orgs/{orgId}/proposals', {
    params: { path: { orgId: who.seller.org.id } },
    body: read.body,
  });
  if (error) return { error: proposalError(errorCode(error), 'propose') };
  redirect(withQuery('/listings/proposals', { notice: 'proposal_sent' }));
}
