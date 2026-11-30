'use server';
// Categories to sell in (seller-hub.md §3, Q2): the owner asks, Ops decide, the owner may withdraw.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode, type NoticeCode } from '../../../lib/messages';
import { CATEGORY_ID, withQuery } from '../../../lib/paths';
import { coreApi, requireOwner } from '../../../lib/session';

const PAGE = '/categories';

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

const Ask = z.object({
  categoryId: z.string().regex(CATEGORY_ID),
  note: z.string().trim().max(500).optional(),
});

export async function askForCategory(form: FormData) {
  const seller = await requireOwner(PAGE);
  const parsed = Ask.safeParse(Object.fromEntries(form));
  if (!parsed.success) back({ error: 'form' });
  const { categoryId, note } = parsed.data!;
  const { error } = await coreApi(seller.token).POST('/v1/orgs/{orgId}/network/categories', {
    params: { path: { orgId: seller.org.id } },
    body: { categoryId, ...(note ? { note } : {}) },
  });
  if (error) back({ error: errorCode(error) });
  back({ notice: 'category_requested' });
}

export async function withdrawCategory(form: FormData) {
  const seller = await requireOwner(PAGE);
  const categoryId = String(form.get('categoryId') ?? '');
  if (!CATEGORY_ID.test(categoryId)) back({ error: 'form' });
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/network/categories/{categoryId}/withdraw',
    { params: { path: { orgId: seller.org.id, categoryId } } },
  );
  if (error) back({ error: errorCode(error) });
  back({ notice: 'category_withdrawn' });
}
