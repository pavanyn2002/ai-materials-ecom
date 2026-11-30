'use server';
// A brand's letters (docs/design/buyer-extras.md DL8, DL9; FG-13): upload one, withdraw one.
// Owners only; core-api acts only on the session's own organisation and checks everything again.
import { redirect } from 'next/navigation';
import { letterErrorCode, letterFrom } from '../../../../lib/brand-letters';
import { errorCode, type NoticeCode } from '../../../../lib/messages';
import { withQuery } from '../../../../lib/paths';
import { coreApi, requireOwner } from '../../../../lib/session';

const PAGE = '/brands/letters';
const LETTER_ID = /^blt_[0-9A-HJKMNP-TV-Z]{26}$/;

const back = (params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(withQuery(PAGE, params) + anchor);

export async function uploadLetter(form: FormData) {
  const seller = await requireOwner(PAGE);
  const read = letterFrom(form);
  if (!read.ok) return back({ error: read.error }, '#upload');
  const res = await coreApi(seller.token).POST('/v1/orgs/{orgId}/brand-letters', {
    params: { path: { orgId: seller.org.id } },
    body: read.body,
  });
  if (res.error) back({ error: letterErrorCode(res.error) }, '#upload');
  back({ notice: 'letter_uploaded' });
}

export async function withdrawLetter(form: FormData) {
  const seller = await requireOwner(PAGE);
  const letterId = String(form.get('letterId') ?? '');
  if (!LETTER_ID.test(letterId)) return back({ error: 'form' });
  const res = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/brand-letters/{letterId}/withdraw',
    { params: { path: { orgId: seller.org.id, letterId } } },
  );
  if (res.error) back({ error: errorCode(res.error) });
  back({ notice: 'letter_withdrawn' });
}
