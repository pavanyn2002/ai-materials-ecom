'use server';
// A business's own addresses (Identity's `/v1/orgs/{orgId}/addresses`; docs/design/purchasing.md
// P6, TD-01/TD-04; procurement-screens.md, FS-02): the owner adds one, changes one, or archives
// one. The business is made the session's (Identity's permissions are the active organisation's
// and it checks `org:addresses:manage` again; it keeps an address an open order or project uses),
// each calls Identity as the customer and the page comes back with a code (W5).
import { redirect } from 'next/navigation';
import { ORG_ID } from '../../../../../lib/account/boq-owners';
import { businessAddressesHref } from '../../../../../lib/account/business-addresses';
import { parseShopAddress } from '../../../../../lib/account/forms';
import { errorCode } from '../../../../../lib/account/messages';
import { identity, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const ADDRESS_ID = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;

async function context(form: FormData, needsAddress: boolean) {
  const orgId = String(form.get('orgId') ?? '');
  const addressId = String(form.get('addressId') ?? '');
  if (!ORG_ID.test(orgId) || (needsAddress && !ADDRESS_ID.test(addressId))) redirect(BOQS);
  const page = businessAddressesHref(orgId);
  const customer = await requireCustomer(page);
  const { acting } = await boqOrgsOf(customer.token, orgId);
  if (!acting) redirect(BOQS);
  const back = (params: Record<string, string>): never =>
    redirect(`${page}&${new URLSearchParams(params).toString()}`);
  return { api: identity(customer.token), orgId, addressId, back };
}

export async function addBusinessAddress(form: FormData) {
  const { api, orgId, back } = await context(form, false);
  const address = parseShopAddress(form);
  if (!address.ok) return back({ error: address.error });
  const { data, error } = await api.POST('/v1/orgs/{orgId}/addresses', {
    params: { path: { orgId } },
    body: address.value,
  });
  if (!data) return back({ error: errorCode(error) });
  back({ notice: 'added' });
}

export async function saveBusinessAddress(form: FormData) {
  const { api, orgId, addressId, back } = await context(form, true);
  const address = parseShopAddress(form);
  if (!address.ok) return back({ error: address.error });
  const { data, error } = await api.PATCH('/v1/orgs/{orgId}/addresses/{addressId}', {
    params: { path: { orgId, addressId } },
    body: address.value,
  });
  if (!data) return back({ error: errorCode(error) });
  back({ notice: 'saved' });
}

export async function archiveBusinessAddress(form: FormData) {
  const { api, orgId, addressId, back } = await context(form, true);
  const { response, error } = await api.DELETE('/v1/orgs/{orgId}/addresses/{addressId}', {
    params: { path: { orgId, addressId } },
  });
  if (!response.ok) return back({ error: errorCode(error) });
  back({ notice: 'archived' });
}
