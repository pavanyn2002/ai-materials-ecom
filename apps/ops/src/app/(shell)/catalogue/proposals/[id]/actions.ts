'use server';
// Ops' decision on a seller's proposal (seller-hub.md Q6, marketplace-operations.md §3, M4): accept
// it into one draft product (a leaf category, its slug and HSN, and the seller's photos Ops chose
// as its images, operations-gaps.md §3), or reject it with a note the seller reads. Each checks catalogue:manage, calls core-api as the staff member (which accepts a
// proposal once and audits it) and comes back to the proposal with a notice or the refusal.
import { redirect } from 'next/navigation';
import {
  catalogueError,
  leafIds,
  readAcceptance,
  readImageChoice,
  readRejection,
} from '../../../../../lib/catalogue';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const PROPOSAL_ID = /^cpr_[0-9A-HJKMNP-TV-Z]{26}$/;

const back = (id: string, params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(`${withQuery(`/catalogue/proposals/${id}`, params)}${anchor}`);

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

async function context(form: FormData, anchor: string) {
  const id = text(form, 'proposalId');
  if (!PROPOSAL_ID.test(id)) redirect('/catalogue/proposals');
  const staff = await requireStaff();
  if (!can(staff, 'catalogue:manage')) back(id, { error: 'catalogue_forbidden' }, anchor);
  return { id, api: coreApi(staff.token) };
}

export async function acceptProposal(form: FormData) {
  const { id, api } = await context(form, '#accept');
  // Products live in leaf categories (CATEGORY_NOT_LEAF): checked against the tree as it is now.
  const tree = await api.GET('/admin/catalogue/categories');
  if (!tree.data) return back(id, { error: errorCode(tree.error) }, '#accept');
  const accepted = readAcceptance(
    {
      categoryId: text(form, 'categoryId'),
      slug: text(form, 'slug'),
      hsn: text(form, 'hsn'),
      title: text(form, 'title'),
      brand: text(form, 'brand'),
      note: text(form, 'note'),
    },
    leafIds(tree.data.categories),
  );
  if (!accepted.ok) return back(id, { error: accepted.error }, '#accept');
  // The photo choice is on the form only when the seller sent photos; ticking none is a choice.
  const offered = text(form, 'photosOffered') === '1';
  const images = readImageChoice(offered ? form.getAll('imageIds').map(String) : []);
  if (!images.ok) return back(id, { error: images.error }, '#accept');
  const { error } = await api.POST('/admin/catalogue/proposals/{id}/accept', {
    params: { path: { id } },
    body: { ...accepted.body, ...(offered ? { imageIds: images.imageIds } : {}) },
  });
  if (error) back(id, { error: catalogueError(errorCode(error), 'proposal') }, '#accept');
  back(id, { notice: 'proposal_accepted' });
}

export async function rejectProposal(form: FormData) {
  const { id, api } = await context(form, '#reject');
  const note = readRejection(text(form, 'note'));
  if (!note) return back(id, { error: 'proposal_reject_note' }, '#reject');
  const { error } = await api.POST('/admin/catalogue/proposals/{id}/reject', {
    params: { path: { id } },
    body: { note },
  });
  if (error) back(id, { error: catalogueError(errorCode(error), 'proposal') }, '#reject');
  back(id, { notice: 'proposal_rejected' });
}
