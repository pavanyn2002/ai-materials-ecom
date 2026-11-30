'use server';
// Dismissing a listing flag (docs/design/listing-extraction.md §3, L3): Ops judge the listing
// fine and say why; it stays dismissed for the same price or photo. core-api checks
// catalogue:manage again and audits it.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { readDismissal } from '../../../../lib/listings';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/catalogue/checks';
const FLAG_ID = /^lfl_[0-9A-HJKMNP-TV-Z]{26}$/;

const go = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

export async function dismissFlag(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return go({ error: 'catalogue_forbidden' });
  const id = String(form.get('flagId') ?? '');
  if (!FLAG_ID.test(id)) return go({ error: 'form' });
  const read = readDismissal(String(form.get('note') ?? ''));
  if (!read.ok) return go({ error: read.error });
  const { error } = await coreApi(staff.token).POST('/admin/listings/flags/{id}/dismiss', {
    params: { path: { id } },
    body: { note: read.note },
  });
  if (error) {
    const code = errorCode(error);
    return go({ error: code === 'INVALID_TRANSITION' ? 'flag_state' : code });
  }
  revalidatePath(PAGE);
  go({ notice: 'listing_flag_dismissed' });
}
