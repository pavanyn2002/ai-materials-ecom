'use server';
// The customer's delivery addresses (Identity's `/v1/me/addresses`; storefront slice F): add one
// with who takes the goods and the floor, make one the default, or remove one. Identity keeps an
// address an open order or project uses. Each comes back with a code (W5).
import { redirect } from 'next/navigation';
import { parseShopAddress } from '../../../../lib/account/forms';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import { identity, requireCustomer } from '../../../../lib/account/session';

const PAGE = '/account/addresses';
const ADR = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;
const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${PAGE}?${new URLSearchParams(params).toString()}`);

async function chosen(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const addressId = String(form.get('addressId') ?? '');
  if (!ADR.test(addressId)) back({ error: 'GENERIC' });
  return { api: identity(customer.token), path: { params: { path: { addressId } } } };
}

export async function addAddress(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const address = parseShopAddress(form);
  if (!address.ok) return back({ error: address.error });
  const { data, error } = await identity(customer.token).POST('/v1/me/addresses', {
    body: address.value,
  });
  if (!data) back({ error: errorCode(error) });
  back({ notice: 'address_saved' });
}

export async function makeDefaultAddress(form: FormData) {
  const { api, path } = await chosen(form);
  const { data, error } = await api.PATCH('/v1/me/addresses/{addressId}', {
    ...path,
    body: { isDefault: true },
  });
  if (!data) back({ error: errorCode(error) });
  back({ notice: 'address_default' });
}

export async function removeAddress(form: FormData) {
  const { api, path } = await chosen(form);
  const { response, error } = await api.DELETE('/v1/me/addresses/{addressId}', path);
  if (!response.ok) back({ error: errorCode(error) });
  back({ notice: 'address_removed' });
}
