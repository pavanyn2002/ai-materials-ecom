'use server';
// Ops' review of referrals (growth.md §3, §4): void one not yet rewarded, with a reason, or let a
// qualified one core-api flagged through, which issues its rewards. Each checks growth:manage,
// calls core-api as the staff member (which checks the referral's state and audits the decision)
// and comes back to the view it was made from, with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import {
  DECISION_NOTICE,
  isView,
  reasonOf,
  REFERRAL_ID,
  referralError,
  type View,
} from '../../../../lib/growth';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const back = (
  view: View,
  id: string | null,
  params: { notice?: NoticeCode; error?: string },
): never =>
  redirect(
    `${withQuery('/admin/referrals', { status: view === 'all' ? undefined : view, ...params })}${id ? `#${id}` : ''}`,
  );

/** The referral and view from the form, and a client for a staff member who may decide. */
async function context(form: FormData) {
  const rawView = String(form.get('view') ?? '');
  const view: View = isView(rawView) ? rawView : 'all';
  const id = String(form.get('referralId') ?? '');
  if (!REFERRAL_ID.test(id)) back(view, null, { error: 'form' });
  const staff = await requireStaff();
  if (!can(staff, 'growth:manage')) back(view, id, { error: 'growth_forbidden' });
  return { view, id, api: coreApi(staff.token) };
}

export async function voidReferral(form: FormData) {
  const { view, id, api } = await context(form);
  const reason = reasonOf(form);
  if (!reason) return back(view, id, { error: 'referral_reason' });
  const { error } = await api.POST('/admin/growth/referrals/{id}/void', {
    params: { path: { id } },
    body: { reason },
  });
  if (error) return back(view, id, { error: referralError(errorCode(error)) });
  back(view, id, { notice: DECISION_NOTICE.void });
}

export async function approveReferral(form: FormData) {
  const { view, id, api } = await context(form);
  const { error } = await api.POST('/admin/growth/referrals/{id}/approve', {
    params: { path: { id } },
  });
  if (error) return back(view, id, { error: referralError(errorCode(error)) });
  back(view, id, { notice: DECISION_NOTICE.approve });
}
