'use server';
// Ops' steps on a service request (warranties.md §3, §4, §7): take it, book the vendor's revisit
// (notice waived), override a seller's decline, or close it with a resolution. Each checks the
// staff member may manage aftersales, calls core-api as them (which checks the state and audits
// who acted), and comes back to the request with a notice or the API's refusal as a code.
import { redirect } from 'next/navigation';
import { quantityOf, REQUEST_ID, resolutionOf, startOf } from '../../../../lib/aftersales';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(`/aftersales/${id}`, params));

/** The request from the form, and an API client for a staff member who may act on it. */
async function context(form: FormData) {
  const id = String(form.get('requestId') ?? '');
  if (!REQUEST_ID.test(id)) redirect('/aftersales');
  const staff = await requireStaff();
  if (!can(staff, 'aftersales:manage')) back(id, { error: 'aftersales_forbidden' });
  return { id, api: coreApi(staff.token), params: { path: { id } } };
}

export async function assignRequest(form: FormData) {
  const { id, api, params } = await context(form);
  const { error } = await api.POST('/admin/aftersales/requests/{id}/assign', { params });
  if (error) return back(id, { error: errorCode(error) });
  back(id, { notice: 'request_assigned' });
}

export async function bookRevisit(form: FormData) {
  const { id, api, params } = await context(form);
  const startsAt = startOf(form.get('startsAt'));
  if (!startsAt) return back(id, { error: 'aftersales_start' });
  const { error } = await api.POST('/admin/aftersales/requests/{id}/visit', {
    params,
    body: { startsAt },
  });
  if (error) return back(id, { error: errorCode(error) });
  back(id, { notice: 'request_visit_booked' });
}

export async function overrideDecline(form: FormData) {
  const { id, api, params } = await context(form);
  const read = quantityOf(form.get('quantity'));
  if (!read.ok) return back(id, { error: 'aftersales_quantity' });
  const { error } = await api.POST('/admin/aftersales/requests/{id}/override', {
    params,
    body: read.quantity === undefined ? {} : { quantity: read.quantity },
  });
  if (error) return back(id, { error: errorCode(error) });
  back(id, { notice: 'request_overridden' });
}

export async function closeRequest(form: FormData) {
  const { id, api, params } = await context(form);
  const resolution = resolutionOf(form.get('resolution'));
  if (!resolution) return back(id, { error: 'aftersales_resolution' });
  const { error } = await api.POST('/admin/aftersales/requests/{id}/close', {
    params,
    body: { resolution },
  });
  if (error) return back(id, { error: errorCode(error) });
  back(id, { notice: 'request_closed' });
}
