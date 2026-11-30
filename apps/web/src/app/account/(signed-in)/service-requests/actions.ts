'use server';
// Service requests and warranty claims (docs/design/warranties.md §3, §4): the customer asks for
// service from a warranty, books a claim's revisit, confirms a fix or says it is not fixed,
// withdraws, and books paid work as a quick job. Each checks the session, calls core-api as the
// customer with media ids only (photos went through /api/uploads), and comes back with a code the
// page turns into words. Holding a price and booking carry an Idempotency-Key minted with the form.
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { checkoutPath } from '../../../../lib/account/checkout';
import { CITY_NAME, NOTES, PACKAGE_SLUG, QUANTITY } from '../../../../lib/account/jobs';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import {
  fileErrorCode,
  NotFixedNote,
  parseRequestForm,
  REQUEST_ID,
  requestPath,
  type RequestRoute,
} from '../../../../lib/account/service-requests';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { WARRANTY_ID } from '../../../../lib/account/warranties';

const PKQ = z.string().regex(/^pkq_[0-9A-HJKMNP-TV-Z]{26}$/);
const Attempt = z.uuid();
const When = z.iso.datetime({ offset: true });
const ROUTES: readonly RequestRoute[] = ['vendor', 'seller', 'paid'];
/** Refusals of the time alone: the held price stays, so the customer picks another time. */
const TIME_CODES = ['slot', 'SLOT_TAKEN', 'SLOT_UNAVAILABLE', 'START_IN_PAST'];

type Back = { notice?: NoticeCode; error?: string; quote?: string };
const go = (path: string, params: Back, part?: string): never =>
  redirect(`${path}?${new URLSearchParams(params).toString()}${part ? `#${part}` : ''}`);

/** Ask for service from a warranty: a claim or paid work, as core-api decides (W3). */
export async function askForService(form: FormData) {
  const warrantyId = String(form.get('warrantyId') ?? '');
  if (!WARRANTY_ID.test(warrantyId)) redirect('/account/warranties');
  const warrantyPath = `/account/warranties/${warrantyId}`;
  const customer = await requireCustomer(warrantyPath);
  const shown = String(form.get('route') ?? '');
  const route = ROUTES.find((r) => r === shown) ?? 'paid';
  const parsed = parseRequestForm(form, route);
  if (!parsed.ok) return go(warrantyPath, { error: parsed.error }, 'ask');
  const { data, error } = await coreApi(customer.token).POST('/v1/warranties/{id}/requests', {
    params: { path: { id: warrantyId } },
    body: parsed.value,
  });
  if (!data) return go(warrantyPath, { error: fileErrorCode(errorCode(error)) }, 'ask');
  go(requestPath(data.id), { notice: 'request_filed' });
}

/** The request from the form, and the signed-in customer acting on it. */
async function request(form: FormData) {
  const id = String(form.get('requestId') ?? '');
  if (!REQUEST_ID.test(id)) redirect('/account/service-requests');
  const customer = await requireCustomer(requestPath(id));
  return { id, path: { params: { path: { id } } }, api: coreApi(customer.token) };
}

export async function bookRevisit(form: FormData) {
  const { id, path, api } = await request(form);
  const startsAt = When.safeParse(form.get('startsAt'));
  if (!startsAt.success) return go(requestPath(id), { error: 'slot' });
  const { data, error } = await api.POST('/v1/service-requests/{id}/visit', {
    ...path,
    body: { startsAt: new Date(startsAt.data).toISOString() },
  });
  if (!data) return go(requestPath(id), { error: errorCode(error) });
  go(requestPath(id), { notice: 'visit_booked' });
}

export async function confirmFix(form: FormData) {
  const { id, path, api } = await request(form);
  const { data, error } = await api.POST('/v1/service-requests/{id}/confirm', path);
  if (!data) return go(requestPath(id), { error: errorCode(error) });
  go(requestPath(id), { notice: 'request_confirmed' });
}

export async function reportNotFixed(form: FormData) {
  const { id, path, api } = await request(form);
  const note = NotFixedNote.safeParse(form.get('note') ?? '');
  if (!note.success) return go(requestPath(id), { error: 'request_note' });
  const { data, error } = await api.POST('/v1/service-requests/{id}/not-fixed', {
    ...path,
    body: { note: note.data },
  });
  if (!data) return go(requestPath(id), { error: errorCode(error) });
  go(requestPath(id), { notice: 'request_reopened' });
}

export async function withdrawRequest(form: FormData) {
  const { id, path, api } = await request(form);
  const { data, error } = await api.POST('/v1/service-requests/{id}/withdraw', path);
  if (!data) return go(requestPath(id), { error: errorCode(error) });
  go(requestPath(id), { notice: 'request_withdrawn' });
}

/** Paid work, step 1: hold the price of the chosen job in the site's city (packages.md §5). */
export async function holdRepairPrice(form: FormData) {
  const { id, api } = await request(form);
  const slug = String(form.get('slug') ?? '');
  const city = String(form.get('city') ?? '');
  const quantity = String(form.get('quantity') ?? '');
  const attempt = Attempt.safeParse(form.get('attempt'));
  if (!PACKAGE_SLUG.test(slug) || !CITY_NAME.test(city) || !attempt.success) {
    return go(requestPath(id), { error: 'form' }, 'repair');
  }
  if (!QUANTITY.test(quantity)) {
    return go(requestPath(id), { error: 'QUANTITY_INVALID' }, 'repair');
  }
  const { data, error } = await api.POST('/v1/packages/{slug}/quotes', {
    params: { path: { slug } },
    headers: { 'idempotency-key': attempt.data },
    body: { city, quantity },
  });
  if (!data) return go(requestPath(id), { error: errorCode(error) }, 'repair');
  go(requestPath(id), { quote: data.id }, 'repair');
}

/**
 * Paid work, step 2: book the time at the warranty's site through the request, then pay on the
 * aggregator's page as any quick job is (D19: paid in full at booking).
 */
export async function bookRepair(form: FormData) {
  const { id, path, api } = await request(form);
  const quote = PKQ.safeParse(form.get('quote'));
  if (!quote.success) return go(requestPath(id), { error: 'PACKAGE_QUOTE_NOT_FOUND' }, 'repair');
  const here = (error: string) =>
    go(
      requestPath(id),
      TIME_CODES.includes(error) ? { error, quote: quote.data } : { error },
      'repair',
    );
  const startsAt = When.safeParse(form.get('startsAt'));
  if (!startsAt.success) return here('slot');
  const attempt = Attempt.safeParse(form.get('attempt'));
  const notes = NOTES.safeParse(String(form.get('notes') ?? ''));
  if (!attempt.success || !notes.success) return here('form');
  const { data, error } = await api.POST('/v1/service-requests/{id}/book', {
    ...path,
    headers: { 'idempotency-key': attempt.data },
    body: {
      packageQuoteId: quote.data,
      startsAt: new Date(startsAt.data).toISOString(),
      ...(notes.data ? { notes: notes.data } : {}),
    },
  });
  if (!data) return here(errorCode(error));
  const target = checkoutPath(data.checkout, `/account/jobs/${data.jobId}`);
  if (target) redirect(target);
  // shortcut: the aggregator's own checkout opens after procurement (public-site.md Q7).
  go(`/account/jobs/${data.jobId}`, { error: 'payment_unavailable' });
}
