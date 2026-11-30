'use server';
// Approvals' steps in Ops (adaptability.md §6.2, R3-27): deciding an open step, withdrawing one's
// own request, and making or ending a delegation. Each form is read and checked first
// (lib/approvals.ts); core-api checks who may decide, the floors, the constraints and the bounds
// again, and its refusals come back as codes the page puts in words.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  APPROVAL_ID,
  approvalsPath,
  decisionFrom,
  DELEGATION_ID,
  delegationFrom,
} from '../../../../lib/approvals';
import { errorCode, withQuery } from '../../../../lib/messages';
import { coreApi, requireStaff } from '../../../../lib/server';

const PAGE = '/settings/approvals';
const DELEGATIONS = '/settings/approvals/delegations';

/** A core-api call's refusal as a code; null when it went through. */
async function refusalOf(call: () => Promise<{ error?: unknown }>): Promise<string | null> {
  try {
    const { error } = await call();
    return error ? errorCode(error) : null;
  } catch {
    return 'approvals_unavailable';
  }
}

/** Approve or reject the open step, with a note (needed to reject). */
export async function decideStep(form: FormData) {
  const staff = await requireStaff();
  const back = approvalsPath(form.get('returnTo'));
  const read = decisionFrom(form);
  if (!read.ok) redirect(withQuery(back, { error: read.error }));
  const refused = await refusalOf(() =>
    coreApi(staff.token).POST('/admin/approvals/steps/{stepId}/decide', {
      params: { path: { stepId: read.stepId } },
      body: read.body,
    }),
  );
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath(PAGE, 'layout');
  const notice = read.body.decision === 'approve' ? 'approval_approved' : 'approval_rejected';
  redirect(withQuery(back, { notice }));
}

/** The one who asked takes their request back while it is open. */
export async function withdrawApproval(form: FormData) {
  const staff = await requireStaff();
  const id = form.get('id');
  if (typeof id !== 'string' || !APPROVAL_ID.test(id)) {
    redirect(withQuery(PAGE, { error: 'form' }));
  }
  const back = `${PAGE}/${id}`;
  const refused = await refusalOf(() =>
    coreApi(staff.token).POST('/admin/approvals/{id}/withdraw', { params: { path: { id } } }),
  );
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath(PAGE, 'layout');
  redirect(withQuery(back, { notice: 'approval_withdrawn' }));
}

/** A delegation of one's own approval steps, to another staff member, for at most 7 days. */
export async function createDelegation(form: FormData) {
  const staff = await requireStaff();
  const read = delegationFrom(form, staff.userId, new Date());
  if (!read.ok) redirect(withQuery(DELEGATIONS, { error: read.error }));
  const refused = await refusalOf(() =>
    coreApi(staff.token).POST('/admin/approvals/delegations', { body: read.body }),
  );
  if (refused) redirect(withQuery(DELEGATIONS, { error: refused }));
  revalidatePath(PAGE, 'layout');
  redirect(withQuery(DELEGATIONS, { notice: 'delegation_created' }));
}

/** Ends a delegation now: its delegator's, or any for an admin (core-api checks). */
export async function revokeDelegation(form: FormData) {
  const staff = await requireStaff();
  const id = form.get('id');
  if (typeof id !== 'string' || !DELEGATION_ID.test(id)) {
    redirect(withQuery(DELEGATIONS, { error: 'form' }));
  }
  const refused = await refusalOf(() =>
    coreApi(staff.token).POST('/admin/approvals/delegations/{id}/revoke', {
      params: { path: { id } },
    }),
  );
  if (refused) redirect(withQuery(DELEGATIONS, { error: refused }));
  revalidatePath(PAGE, 'layout');
  redirect(withQuery(DELEGATIONS, { notice: 'delegation_ended' }));
}
