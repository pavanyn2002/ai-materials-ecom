'use server';
// Ops' decisions on a seller's category request (seller-hub.md §3, S3): approve or reject what the
// seller asked for, or revoke an approval. Checks the staff member may manage the network, calls
// core-api as them (which checks the state, records who acted and audits it) and comes back to the
// queue with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery } from '../../../../../lib/messages';
import { noteOf } from '../../../../../lib/network';
import { categoryError, isCategoryDecision } from '../../../../../lib/seller-categories';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;
const CATEGORY_ID = /^cat_[0-9A-HJKMNP-TV-Z]{26}$/;
const MAX_NOTE = 1000;
const QUEUE = '/queues/network/categories';

const back = (params: { notice?: string; error?: string }): never =>
  redirect(withQuery(QUEUE, params));

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

export async function decideCategory(form: FormData) {
  const orgId = text(form, 'orgId');
  const categoryId = text(form, 'categoryId');
  const decision = text(form, 'decision');
  if (!ORG_ID.test(orgId) || !CATEGORY_ID.test(categoryId) || !isCategoryDecision(decision)) {
    return back({ error: 'form' });
  }
  const staff = await requireStaff();
  if (!can(staff, 'network:manage')) return back({ error: 'network_forbidden' });
  const note = noteOf(text(form, 'note'), MAX_NOTE);
  if (!note) return back({ error: 'decision_note' });
  const { error } = await coreApi(staff.token).POST(
    '/admin/network/parties/{orgId}/categories/{categoryId}/decision',
    { params: { path: { orgId, categoryId } }, body: { decision, note } },
  );
  if (error) back({ error: categoryError(errorCode(error)) });
  back({ notice: `category_${decision}` });
}
