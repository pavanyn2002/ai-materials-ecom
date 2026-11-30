'use server';
// A supplier's credit for a business (docs/design/supplier-credit.md §6, D7, D10, Q7; TD-17):
// accept the terms in force, ask the supplier to approve one order above the limit or withdraw
// the request, say a payment the supplier recorded is not the business's, and place the checkout
// as the business. Each makes the business the session's (core-api acts for the active
// organisation and decides again who may do what), calls core-api as the customer and returns to
// the checkout (its `address` or `site`) or the credit page, with a code (W5).
import { redirect } from 'next/navigation';
import { ORG_ID } from '../../../../../lib/account/boq-owners';
import { checkoutWhere } from '../../../../../lib/account/checkout-site';
import { errorCode } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  ACCOUNT_ID,
  noteOf,
  OVER_LIMIT_ID,
  PAYMENT_ID,
  supplierCreditAccountHref,
  supplierCreditHref,
} from '../../../../../lib/account/supplier-credit';
import { boqOrgsOf } from '../../boqs/org';

const CHECKOUT = '/account/checkout';
const PAISE = /^[1-9]\d{0,15}$/;

const withQuery = (path: string, params: Record<string, string>): string =>
  `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}`;

/** Where the form came from: the checkout (its delivery kept) or the account's page. */
function pageOf(form: FormData, orgId: string, accountId: string | null): string {
  if (form.get('from') === 'checkout') {
    const where = checkoutWhere(form);
    return where ? withQuery(CHECKOUT, where) : CHECKOUT;
  }
  return accountId ? supplierCreditAccountHref(orgId, accountId) : supplierCreditHref(orgId);
}

/** The business and account the form names, the page to return to and core-api as the business. */
async function acting(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  const accountId = String(form.get('accountId') ?? '');
  if (!ORG_ID.test(orgId) || !ACCOUNT_ID.test(accountId)) redirect(CHECKOUT);
  const page = pageOf(form, orgId, accountId);
  const customer = await requireCustomer(page);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  if (!org) redirect(withQuery(page, { error: 'PLACE_NOT_ALLOWED' }));
  const at = { orgId, accountId };
  return { api: coreApi(customer.token), at, page };
}

const done = (page: string, form: FormData, notice: string): never =>
  redirect(withQuery(page, form.get('from') === 'checkout' ? { credit: notice } : { notice }));

/** Q7: the limit and days now in force, accepted with the box ticked. */
export async function acceptCreditTerms(form: FormData) {
  const { api, at, page } = await acting(form);
  if (form.get('accept') !== 'yes') redirect(withQuery(page, { error: 'SUPPLIER_CREDIT_TERMS' }));
  const { error } = await api.POST('/v1/orgs/{orgId}/supplier-credit/{accountId}/accept', {
    params: { path: at },
  });
  if (error) redirect(withQuery(page, { error: errorCode(error) }));
  done(page, form, 'accepted');
}

/** D7: the supplier's approval of this one order's amount, asked with an optional note. */
export async function askCreditOverLimit(form: FormData) {
  const { api, at, page } = await acting(form);
  const amount = String(form.get('amountPaise') ?? '');
  const note = noteOf(form);
  if (!PAISE.test(amount) || !note.ok) redirect(withQuery(page, { error: 'form' }));
  const { error } = await api.POST('/v1/orgs/{orgId}/supplier-credit/{accountId}/over-limit', {
    params: { path: at },
    body: { amountPaise: amount, ...(note.ok && note.value ? { note: note.value } : {}) },
  });
  if (error) redirect(withQuery(page, { error: errorCode(error) }));
  done(page, form, 'asked');
}

/** D7: a request still waiting, or approved and unused, taken back. */
export async function withdrawCreditOverLimit(form: FormData) {
  const id = String(form.get('overLimitId') ?? '');
  const { api, at, page } = await acting(form);
  if (!OVER_LIMIT_ID.test(id)) redirect(withQuery(page, { error: 'form' }));
  const { error } = await api.POST(
    '/v1/orgs/{orgId}/supplier-credit/{accountId}/over-limit/{id}/withdraw',
    { params: { path: { ...at, id } } },
  );
  if (error) redirect(withQuery(page, { error: errorCode(error) }));
  done(page, form, 'withdrawn');
}

/** D10: "this is not ours": a note to the supplier; nothing changes by itself. */
export async function flagCreditPayment(form: FormData) {
  const paymentId = String(form.get('paymentId') ?? '');
  const { api, at, page } = await acting(form);
  const note = noteOf(form);
  if (!PAYMENT_ID.test(paymentId) || !note.ok || !note.value) {
    redirect(withQuery(page, { error: 'form' }));
  }
  const { error } = await api.POST(
    '/v1/orgs/{orgId}/supplier-credit/{accountId}/payments/{paymentId}/flag',
    { params: { path: { ...at, paymentId } }, body: { note: (note as { value: string }).value } },
  );
  if (error) redirect(withQuery(page, { error: errorCode(error) }));
  done(page, form, 'flagged');
}

/**
 * P5: the checkout placed as the business the cart is bought for, so its supplier's credit may be
 * offered: the business is made the session's, then the checkout is shown again.
 */
export async function placeAsBusiness(form: FormData) {
  const orgId = String(form.get('orgId') ?? '');
  const where = checkoutWhere(form);
  const page = where ? withQuery(CHECKOUT, where) : CHECKOUT;
  if (!ORG_ID.test(orgId)) redirect(page);
  const customer = await requireCustomer(page);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  redirect(org ? page : withQuery(page, { error: 'PLACE_NOT_ALLOWED' }));
}
