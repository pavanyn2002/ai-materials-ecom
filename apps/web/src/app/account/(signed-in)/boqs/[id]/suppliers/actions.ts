'use server';
// The choice from a BOQ's supplier comparison into the cart (docs/design/boq-ranking.md R8;
// TD-29): one offer per line, or one seller for every line it can supply. Checks the
// session, calls core-api as the buyer (core-api checks the BOQ's rule again) and goes to the
// cart, or back to the page with a code.
import { redirect } from 'next/navigation';
import { BOQ_ID } from '../../../../../../lib/account/boqs';
import { errorCode } from '../../../../../../lib/account/messages';
import {
  addressFrom,
  choicesFrom,
  orgFrom,
  rankingHref,
} from '../../../../../../lib/account/boq-ranking';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';

export async function sendRankingChoice(form: FormData) {
  const id = String(form.get('boqId') ?? '');
  if (!BOQ_ID.test(id)) redirect('/account/boqs');
  const addressId = addressFrom(form.get('addressId'));
  const orgId = orgFrom(form.get('orgId'));
  const page = rankingHref(id, { addressId, orgId });
  const customer = await requireCustomer(page);
  const back = (code: string): never =>
    redirect(`${page}${page.includes('?') ? '&' : '?'}error=${encodeURIComponent(code)}`);
  if (!addressId) return back('SITE_REQUIRED');
  const seller = orgFrom(form.get('sellerOrgId'));
  const lines = seller ? null : choicesFrom(form);
  if (!seller && (!lines || lines.length === 0)) return back('CHOICE_INVALID');
  const { data, error } = await coreApi(customer.token).POST('/v1/boqs/{id}/ranking/cart', {
    params: { path: { id } },
    body: seller ? { addressId, sellerOrgId: seller } : { addressId, lines: lines! },
  });
  if (!data) return back(errorCode(error));
  redirect('/cart?notice=boq_carted');
}
