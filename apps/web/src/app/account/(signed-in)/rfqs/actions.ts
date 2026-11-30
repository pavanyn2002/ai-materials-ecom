'use server';
// A buyer's RFQs (docs/design/rfqs.md §4): post a request, cancel it while it takes bids, and
// order the chosen bids, which opens one checkout paid on the aggregator's page as the cart's is
// (W3: one attempt, one request or order, however often the button is pressed). Each checks the
// session, calls core-api as the customer and comes back with a code (W5). TD-03 (§10.3): the
// chosen bids' landed cost is a page of its own (`?pick=`); ordering from it sends back the bids'
// versions and the amount shown, so a change since is looked at again before anything is taken.
// FS-02 (purchasing.md P11, TD-05): a business's chosen bids sent for approval instead.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { checkoutPath } from '../../../../lib/account/checkout';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import { checkoutContact } from '../../../../lib/account/orders';
import { chosenBids, parseRfqRequest, RFQ_ID } from '../../../../lib/account/rfqs';
import { pickParam, readQuoted } from '../../../../lib/account/rfq-compare';
import { approvalHref, MAX_APPROVAL_NOTE } from '../../../../lib/account/purchase-approvals';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { boqOrgsOf } from '../boqs/org';

const NEW = '/account/rfqs/new';
const rfqPath = (id: string) => `/account/rfqs/${id}`;
const back = (path: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${path}?${new URLSearchParams(params).toString()}`);

export async function postRfq(form: FormData) {
  const customer = await requireCustomer(NEW);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) back(NEW, { error: 'form' });
  const request = parseRfqRequest(form);
  if (!request.ok) return back(NEW, { error: request.error });
  const { data, error } = await coreApi(customer.token).POST('/v1/rfqs', {
    headers: { 'idempotency-key': attempt.data! },
    body: request.value,
  });
  if (!data) back(NEW, { error: errorCode(error) });
  back(rfqPath(data!.id), { notice: 'rfq_posted' });
}

async function context(form: FormData) {
  const id = String(form.get('rfqId') ?? '');
  if (!RFQ_ID.test(id)) redirect('/account/rfqs');
  const customer = await requireCustomer(rfqPath(id));
  return { id, api: coreApi(customer.token) };
}

export async function cancelRfq(form: FormData) {
  const { id, api } = await context(form);
  const { data, error } = await api.POST('/v1/rfqs/{id}/cancel', { params: { path: { id } } });
  if (!data) back(rfqPath(id), { error: errorCode(error) });
  back(rfqPath(id), { notice: 'rfq_cancelled' });
}

const lineNosOf = (form: FormData) =>
  form
    .getAll('lineNo')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);

/** TD-03: the chosen bids' landed cost, shown on the RFQ's page (nothing is taken). */
export async function quoteRfq(form: FormData) {
  const { id } = await context(form);
  const choices = chosenBids(form, lineNosOf(form));
  if (choices.length === 0) back(rfqPath(id), { error: 'rfq_choice' });
  redirect(
    `${rfqPath(id)}?${new URLSearchParams({ pick: pickParam(choices) }).toString()}#rfq-landed`,
  );
}

/**
 * P11 (FS-02): a business's RFQ's chosen bids sent for approval by a member who prepares its
 * purchases; the business is made the session's first. core-api checks the RFQ, the bids and the
 * member again, and says when the business needs no approval for it. Nothing is ordered or paid.
 */
export async function askRfqApproval(form: FormData) {
  const id = String(form.get('rfqId') ?? '');
  if (!RFQ_ID.test(id)) redirect('/account/rfqs');
  const customer = await requireCustomer(rfqPath(id));
  const orgId = String(form.get('orgId') ?? '');
  const { acting } = await boqOrgsOf(customer.token, orgId);
  if (!acting) back(rfqPath(id), { error: 'FORBIDDEN' });
  const choices = chosenBids(form, lineNosOf(form));
  if (choices.length === 0) back(rfqPath(id), { error: 'rfq_choice' });
  const note = String(form.get('approvalNote') ?? '').trim();
  if (note.length > MAX_APPROVAL_NOTE) back(rfqPath(id), { error: 'GENERIC' });
  const { data, error } = await coreApi(customer.token).POST('/v1/rfqs/{id}/approval', {
    params: { path: { id } },
    body: { choices, ...(note ? { note } : {}) },
  });
  if (!data) back(rfqPath(id), { error: errorCode(error) });
  redirect(`${approvalHref(acting!.id, data!.id)}&notice=approval_asked`);
}

/** One bid per line at most, at the bids' prices, paid once into a hold for every seller (R5). */
export async function orderRfq(form: FormData) {
  const { id, api } = await context(form);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) back(rfqPath(id), { error: 'form' });
  const lineNos = lineNosOf(form);
  const { versions, expectedPayPaise } = readQuoted(form, lineNos);
  const choices = chosenBids(form, lineNos).map((c) =>
    versions.has(c.lineNo) ? { ...c, bidVersion: versions.get(c.lineNo)! } : c,
  );
  if (choices.length === 0) back(rfqPath(id), { error: 'rfq_choice' });
  const contact = checkoutContact(form);
  if (!contact.ok) return back(rfqPath(id), { error: contact.error });
  const { name, phone, floor, note } = contact.value;
  const { data, error } = await api.POST('/v1/rfqs/{id}/checkout', {
    params: { path: { id } },
    headers: { 'idempotency-key': attempt.data! },
    body: {
      choices,
      contact: { name, phone },
      ...(floor ? { floor } : {}),
      ...(note ? { note } : {}),
      ...(expectedPayPaise ? { expectedPayPaise } : {}),
    },
  });
  if (!data) back(rfqPath(id), { error: errorCode(error) });
  const orderPath = `/account/orders/${data!.checkout.id}`;
  const target = checkoutPath(data!.payment, orderPath);
  redirect(target ?? `${orderPath}?error=payment_unavailable`);
}
