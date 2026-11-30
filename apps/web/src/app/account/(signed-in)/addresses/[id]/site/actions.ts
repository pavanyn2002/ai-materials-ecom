'use server';
// Saving a delivery address's site details (docs/design/supplier-fulfilment.md F1): the form is
// read here, core-api checks the address is the customer's own and the version is the one read,
// and the page comes back with a code (W5).
import { redirect } from 'next/navigation';
import { ADDRESS_ID, siteFactsFrom } from '../../../../../../lib/account/fulfilment';
import { errorCode } from '../../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';

export async function saveSiteFacts(form: FormData) {
  const addressId = String(form.get('addressId') ?? '');
  if (!ADDRESS_ID.test(addressId)) redirect('/account/addresses');
  const page = `/account/addresses/${addressId}/site`;
  const back = (params: Record<string, string>): never =>
    redirect(`${page}?${new URLSearchParams(params).toString()}`);
  const customer = await requireCustomer(page);
  const body = siteFactsFrom(form);
  if (!body) return back({ error: 'invalid' });
  const { data, error } = await coreApi(customer.token).PUT(
    '/v1/addresses/{addressId}/site-facts',
    { params: { path: { addressId } }, body },
  );
  if (data) return back({ notice: 'saved' });
  const code = errorCode(error);
  return back({
    error:
      code === 'SITE_FACTS_CHANGED'
        ? 'changed'
        : code === 'SITE_FACTS_INVALID'
          ? 'invalid'
          : 'failed',
  });
}
