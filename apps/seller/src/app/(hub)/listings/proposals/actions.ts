'use server';
// Product proposals (marketplace-operations.md §3, M4; seller-hub.md Q6): the owner proposes a
// product the catalogue lacks, here or from an upload row that matched none, and may withdraw an
// open one. Our team accepts or rejects it in Ops.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../../lib/messages';
import { PROPOSAL_ID, withQuery } from '../../../../lib/paths';
import { UPLOADING_FIELD } from '../../../../lib/photo-upload';
import {
  PROPOSAL_FIELDS,
  proposalBody,
  proposalError,
  proposalPhotos,
  type ProposeState,
} from '../../../../lib/proposals';
import { coreApi, requireOwner, requireSeller, type Seller } from '../../../../lib/session';

const PAGE = '/listings/proposals';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

/** Sends the proposal; the error code to show, or null once it is with us. */
async function propose(seller: Seller, form: FormData): Promise<string | null> {
  const fields = Object.fromEntries(
    PROPOSAL_FIELDS.map((name) => [name, String(form.get(name) ?? '')]),
  );
  // The registry's hard bound (8): core-api refuses past the value in force (PROPOSAL_PHOTOS).
  const photos = proposalPhotos(form.getAll('photoIds'), form.has(UPLOADING_FIELD));
  if ('error' in photos) return photos.error;
  const read = proposalBody(fields, photos.photoIds);
  if ('error' in read) return read.error;
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/proposals', {
    params: { path: { orgId: seller.org.id } },
    body: read.body,
  });
  return error ? proposalError(errorCode(error), 'propose') : null;
}

export async function proposeProduct(form: FormData) {
  const seller = await requireOwner(PAGE);
  const error = await propose(seller, form);
  if (error) back({ error });
  back({ notice: 'proposal_sent' });
}

/**
 * From the upload report: the answer comes back in place, so the report stays on screen. The
 * business the page was loaded for must still be the active one (as the upload route's).
 */
export async function proposeFromUpload(
  _previous: ProposeState,
  form: FormData,
): Promise<ProposeState> {
  const seller = await requireSeller('/listings/upload');
  if (String(form.get('orgId') ?? '') !== seller.org.id) {
    return { sent: false, error: 'ORG_CHANGED' };
  }
  if (!seller.isOwner) return { sent: false, error: 'owners_only' };
  const error = await propose(seller, form);
  return error ? { sent: false, error } : { sent: true, error: null };
}

export async function withdrawProposal(form: FormData) {
  const seller = await requireOwner(PAGE);
  const id = String(form.get('proposalId') ?? '');
  if (!PROPOSAL_ID.test(id)) back({ error: 'form' });
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/proposals/{id}/withdraw', {
    params: { path: { orgId: seller.org.id, id } },
  });
  if (error) back({ error: proposalError(errorCode(error), 'withdraw') });
  back({ notice: 'proposal_withdrawn' });
}
