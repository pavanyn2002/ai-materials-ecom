'use server';
// One who approves a business's purchases decides a sample or specification request
// (docs/design/goods-receiving.md R9; plan TD-10): approved, rejected or revision required,
// with a reason for the last two. core-api checks the business, the permission and that nobody
// decides their own request unless the business allows it. FS-02: one who prepares the business's
// purchases withdraws a request still waiting (`org:purchases:prepare`; core-api refuses one
// decided already).
import { redirect } from 'next/navigation';
import { ORG_ID, SPEC_ID, specApprovalsHref } from '../../../../../lib/account/receiving';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const DECISIONS = ['approved', 'rejected', 'revision_required'] as const;

export async function decideSpec(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  const approvalId = String(form.get('approvalId') ?? '');
  const decision = String(form.get('decision') ?? '');
  if (!ORG_ID.test(orgId)) redirect('/account/purchases');
  const page = specApprovalsHref(orgId);
  const customer = await requireCustomer(page);
  const note = String(form.get('note') ?? '').trim();
  const chosen = DECISIONS.find((d) => d === decision);
  if (!SPEC_ID.test(approvalId) || !chosen) redirect(`${page}&spec=failed`);
  const { data } = await coreApi(customer.token).POST(
    '/v1/orgs/{orgId}/spec-approvals/{approvalId}/decision',
    {
      params: { path: { orgId, approvalId } },
      body: { decision: chosen, ...(note ? { note } : {}) },
    },
  );
  redirect(`${page}&spec=${data ? 'decided' : 'failed'}`);
}

export async function withdrawSpec(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  const approvalId = String(form.get('approvalId') ?? '');
  if (!ORG_ID.test(orgId)) redirect('/account/purchases');
  const page = specApprovalsHref(orgId);
  if (!SPEC_ID.test(approvalId)) redirect(`${page}&spec=withdrawFailed`);
  const customer = await requireCustomer(page);
  const { acting } = await boqOrgsOf(customer.token, orgId);
  if (!acting) redirect('/account/purchases');
  const { data } = await coreApi(customer.token).POST(
    '/v1/orgs/{orgId}/spec-approvals/{approvalId}/withdraw',
    { params: { path: { orgId, approvalId } } },
  );
  redirect(`${page}&spec=${data ? 'withdrawn' : 'withdrawFailed'}#${approvalId}`);
}
