'use server';
// Scheduled reorders (docs/design/trade-extras.md E3, §4): make one from the cart or from an
// order's items, change its name and schedule, pause and resume it, end it, and put it in the cart
// priced now, naming what the cart skipped. Nothing here pays: the buyer checks out as for any
// cart. Each checks the session, calls core-api as the customer and comes back with a code (W5).
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import { CHECKOUT_ID, reorderLines } from '../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import {
  MAX_REORDER_LINES,
  REORDER_ID,
  reorderForm,
  skippedVariantsParam,
} from '../../../../lib/account/trade-extras';
import { visitorPlace } from '../../../../lib/site-data';

const LIST = '/account/reorders';
const NEW = `${LIST}/new`;
const reorderPath = (id: string) => `${LIST}/${id}`;
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}?${new URLSearchParams(params).toString()}`);
const notice = (path: string, code: NoticeCode, more: Record<string, string> = {}) =>
  back(path, { notice: code, ...more });

/** From the cart, or from a paid order's items at its place (`from`); errors go back to the form. */
export async function createReorder(form: FormData) {
  const from = String(form.get('from') ?? '');
  const fromOrder = CHECKOUT_ID.test(from);
  const formPath = fromOrder ? `${NEW}?from=${from}` : NEW;
  const fail = (error: string): never => back(NEW, { error, ...(fromOrder ? { from } : {}) });
  const customer = await requireCustomer(formPath);
  const parsed = reorderForm(form);
  if (!parsed.ok) return fail(parsed.error);
  const api = coreApi(customer.token);
  let source:
    | { lines: { variantId: string; quantity: number }[]; buyerOrgId: string | null }
    | { fromCart: true };
  let place: { city: string; pincode: string | null };
  if (fromOrder) {
    const checkout = await api.GET('/v1/checkouts/{id}', { params: { path: { id: from } } });
    if (!checkout.data) return fail(errorCode(checkout.error));
    const lines = reorderLines(checkout.data);
    if (lines.length === 0) return fail('reorder_lines');
    // E3: a reorder holds at most 50 items; never some of the order's in silence.
    if (lines.length > MAX_REORDER_LINES) return fail('reorder_too_many');
    // Bought for the business the order was (trade-accounts.md T1), priced at its tier.
    source = { lines, buyerOrgId: checkout.data.buyer?.orgId ?? null };
    place = { city: checkout.data.city, pincode: checkout.data.pincode };
  } else {
    source = { fromCart: true };
    place = (await visitorPlace()).place;
  }
  const { data, error } = await api.POST('/v1/reorders', {
    body: { ...parsed.value, ...source, city: place.city, pincode: place.pincode ?? null },
  });
  if (!data) return fail(errorCode(error));
  notice(reorderPath(data.id), 'reorder_made');
}

async function context(form: FormData) {
  const id = String(form.get('reorderId') ?? '');
  if (!REORDER_ID.test(id)) redirect(LIST);
  const customer = await requireCustomer(reorderPath(id));
  return { id, api: coreApi(customer.token), path: { params: { path: { id } } } };
}

/** Its name and schedule; the next day is worked out again from the new schedule. */
export async function changeReorder(form: FormData) {
  const { id, api, path } = await context(form);
  const parsed = reorderForm(form);
  if (!parsed.ok) return back(reorderPath(id), { error: parsed.error });
  const { data, error } = await api.PUT('/v1/reorders/{id}', { ...path, body: parsed.value });
  if (!data) return back(reorderPath(id), { error: errorCode(error) });
  notice(reorderPath(id), 'reorder_saved');
}

/** Paused reorders are not offered until resumed (§3). */
export async function setReorderStatus(form: FormData) {
  const { id, api, path } = await context(form);
  const status = form.get('status') === 'paused' ? 'paused' : 'active';
  const { data, error } = await api.PUT('/v1/reorders/{id}', { ...path, body: { status } });
  if (!data) return back(reorderPath(id), { error: errorCode(error) });
  notice(reorderPath(id), status === 'paused' ? 'reorder_paused' : 'reorder_resumed');
}

export async function endReorder(form: FormData) {
  const { id, api, path } = await context(form);
  const { data, error } = await api.DELETE('/v1/reorders/{id}', path);
  if (!data) return back(reorderPath(id), { error: errorCode(error) });
  notice(reorderPath(id), 'reorder_ended');
}

/** E3: its lines set in the cart at today's prices; to the cart when all went in, else back here. */
export async function cartReorder(form: FormData) {
  const { id, api, path } = await context(form);
  const { data, error } = await api.POST('/v1/reorders/{id}/cart', path);
  if (!data) return back(reorderPath(id), { error: errorCode(error) });
  if (data.skipped.length === 0) redirect('/cart?cart=reorder_carted');
  notice(reorderPath(id), 'reorder_carted_some', { skipped: skippedVariantsParam(data.skipped) });
}
