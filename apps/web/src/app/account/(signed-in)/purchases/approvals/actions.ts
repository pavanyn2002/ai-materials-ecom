'use server';
// A business's purchase approvals (docs/design/purchasing.md §8; TD-05): ask for approval of a
// saved purchase's revision, approve or reject a request, withdraw one, and save the business's
// approval policy. Each makes the business the session's (core-api acts for the active
// organisation and decides again who may do what), calls core-api as the customer and comes back
// with a code (W5).
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../../../lib/account/messages';
import {
  approvalHref,
  parseApprovalStep,
  parseDecision,
  parsePayWith,
  parsePolicy,
  policyHref,
} from '../../../../../lib/account/purchase-approvals';
import { ORG_ID } from '../../../../../lib/account/boq-owners';
import { parseNote, parseStep, purchaseHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`);
const notice = (path: string, code: NoticeCode) => back(path, { notice: code });

/** The customer acting for the business: it is made the session's, or the page is left. */
async function acting(orgId: string, from: string) {
  const customer = await requireCustomer(from);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  if (!org) redirect(BOQS);
  return coreApi(customer.token);
}

/** P11: approval asked for the revision the purchase's page showed, paid as its form says. */
export async function askApproval(form: FormData) {
  const parsed = parseStep(form);
  if (!parsed.ok) redirect(BOQS);
  const { orgId, purchaseId, revision } = parsed.value;
  const page = purchaseHref(orgId, purchaseId);
  const note = parseNote(form, false);
  if (!note.ok) return back(page, { error: 'purchase_note' });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/saved-purchases/{purchaseId}/approval', {
    params: { path: { orgId, purchaseId } },
    body: { revision, payWith: parsePayWith(form), ...(note.value ? { note: note.value } : {}) },
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'approval_asked');
}

/** P10, P12: a request approved or rejected; core-api says whether this member may. */
export async function decideApproval(form: FormData) {
  const parsed = parseApprovalStep(form);
  if (!parsed.ok) redirect(BOQS);
  const { orgId, approvalId } = parsed.value;
  const page = approvalHref(orgId, approvalId);
  const decision = parseDecision(form);
  const note = parseNote(form, false);
  if (!decision) return back(page, { error: 'form' });
  if (!note.ok) return back(page, { error: 'purchase_note' });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/purchase-approvals/{approvalId}/decision',
    {
      params: { path: { orgId, approvalId } },
      body: { decision, ...(note.value ? { note: note.value } : {}) },
    },
  );
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, decision === 'approve' ? 'approval_approved' : 'approval_rejected');
}

/** P11: a request ended by the member who asked, or by an owner. */
export async function withdrawApproval(form: FormData) {
  const parsed = parseApprovalStep(form);
  if (!parsed.ok) redirect(BOQS);
  const { orgId, approvalId } = parsed.value;
  const page = approvalHref(orgId, approvalId);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/purchase-approvals/{approvalId}/withdraw',
    { params: { path: { orgId, approvalId } } },
  );
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'approval_withdrawn');
}

/** P10: the policy's next version, on the version its page showed. */
export async function savePolicy(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  const parsed = parsePolicy(form);
  if (!parsed.ok) {
    if (parsed.error === 'form' || !ORG_ID.test(orgId)) redirect(BOQS);
    return back(policyHref(orgId), { error: parsed.error });
  }
  const page = policyHref(parsed.value.orgId);
  const api = await acting(parsed.value.orgId, page);
  const { data, error } = await api.PUT('/v1/orgs/{orgId}/purchase-policy', {
    params: { path: { orgId: parsed.value.orgId } },
    body: parsed.value.body,
  });
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'policy_saved');
}
