'use server';
// A business's approver accepts a finding of its order's invoice match as it stands
// (docs/design/invoice-matching.md M11; plan TD-15), where its business allows it. The business
// is made the session's (core-api acts for the active organisation and decides again who may do
// what), core-api is called as the customer and the page comes back with a code.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../../lib/account/messages';
import { matchingHref, readOverride } from '../../../../../lib/account/matching';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}&${new URLSearchParams(params).toString()}#match-findings`);

export async function overrideMatchFinding(form: FormData) {
  const read = readOverride(form);
  const orgId = String(form.get('orgId') ?? '');
  const orderId = String(form.get('orderId') ?? '');
  if (!read) {
    if (/^org_/.test(orgId) && /^mto_/.test(orderId)) {
      return back(matchingHref(orgId, orderId), { error: 'override_form' });
    }
    redirect(BOQS);
  }
  const page = matchingHref(read.orgId, read.orderId);
  const customer = await requireCustomer(page);
  const { acting } = await boqOrgsOf(customer.token, read.orgId);
  if (!acting) redirect(BOQS);
  const { data, error } = await coreApi(customer.token).POST(
    '/v1/orgs/{orgId}/matching/{orderId}/overrides',
    {
      params: { path: { orgId: read.orgId, orderId: read.orderId } },
      body: { findingKey: read.findingKey, fingerprint: read.fingerprint, reason: read.reason },
    },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(page, { matching: 'overridden' });
}
