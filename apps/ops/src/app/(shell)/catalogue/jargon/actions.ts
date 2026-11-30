'use server';
// Sellers' words (docs/design/listing-extraction.md §2, §4): add an entry, change its word or
// value, or delete it. core-api checks catalogue:manage again, refuses a word already there and a
// category's value that is not an option of its detail, and audits each change.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { readJargon } from '../../../../lib/listings';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/catalogue/jargon';
const JARGON_ID = /^ljg_[0-9A-HJKMNP-TV-Z]{26}$/;
const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const go = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

async function manager() {
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) return go({ error: 'catalogue_forbidden' });
  return coreApi(staff.token);
}

/** Adds an entry, or with `id` changes one. */
export async function saveJargon(form: FormData) {
  const api = await manager();
  const id = text(form, 'id');
  if (id && !JARGON_ID.test(id)) return go({ error: 'form' });
  const read = readJargon({
    categoryId: text(form, 'categoryId'),
    attributeKey: text(form, 'attributeKey'),
    term: text(form, 'term'),
    value: text(form, 'value'),
  });
  if (!read.ok) return go({ error: read.error });
  const { error } = id
    ? await api.PUT('/admin/listings/jargon/{id}', { params: { path: { id } }, body: read.body })
    : await api.POST('/admin/listings/jargon', { body: read.body });
  if (error) return go({ error: errorCode(error) });
  revalidatePath(PAGE);
  go({ notice: id ? 'jargon_saved' : 'jargon_added' });
}

export async function deleteJargon(form: FormData) {
  const api = await manager();
  const id = text(form, 'id');
  if (!JARGON_ID.test(id)) return go({ error: 'form' });
  const { error } = await api.DELETE('/admin/listings/jargon/{id}', { params: { path: { id } } });
  if (error) return go({ error: errorCode(error) });
  revalidatePath(PAGE);
  go({ notice: 'jargon_deleted' });
}
