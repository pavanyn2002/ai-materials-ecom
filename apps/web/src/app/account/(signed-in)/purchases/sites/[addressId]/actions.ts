'use server';
// Saving a business's site details (docs/design/supplier-fulfilment.md F1, a business's site;
// ops-order-operations.md, FS-01): the business is made the session's (core-api acts for the
// active organisation and checks that the member prepares its purchases and the address is the
// business's own), the form is read as a person's own site form is, and the page comes back with
// a code (W5).
import { redirect } from 'next/navigation';
import { ORG_ID } from '../../../../../../lib/account/boq-owners';
import {
  ADDRESS_ID,
  orgSiteFactsHref,
  siteFactsError,
  siteFactsFrom,
} from '../../../../../../lib/account/fulfilment';
import { errorCode } from '../../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';

export async function saveOrgSiteFacts(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  const addressId = String(form.get('addressId') ?? '');
  if (!ORG_ID.test(orgId) || !ADDRESS_ID.test(addressId)) redirect('/account/boqs');
  const page = orgSiteFactsHref(orgId, addressId);
  const back = (params: Record<string, string>): never =>
    redirect(`${page}&${new URLSearchParams(params).toString()}`);
  const customer = await requireCustomer(page);
  const { acting } = await boqOrgsOf(customer.token, orgId);
  if (!acting) redirect('/account/boqs');
  const body = siteFactsFrom(form);
  if (!body) return back({ error: 'invalid' });
  const { data, error } = await coreApi(customer.token).PUT(
    '/v1/orgs/{orgId}/addresses/{addressId}/site-facts',
    { params: { path: { orgId, addressId } }, body },
  );
  if (data) return back({ notice: 'saved' });
  return back({ error: siteFactsError(errorCode(error)) });
}
