'use server';
// Ops change a shared trip's pickup order and windows (docs/design/shared-transport.md S12,
// TD-24; ops-order-operations.md, FS-01). Reads the stops from core-api (the form's own list is
// not trusted), reads the form into every stop's place and window with the version read, and
// calls core-api as the staff member, which refuses a changed trip, one under way and a bad
// order, and audits the change. Back to the trip with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { readSequence, TRIP_ID, TRIPS, tripHref } from '../../../../../lib/shared-trips';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(tripHref(id), params));

export async function sequenceTrip(form: FormData) {
  const id = String(form.get('tripId') ?? '');
  if (!TRIP_ID.test(id)) redirect(TRIPS);
  const staff = await requireStaff();
  if (!can(staff, 'commerce:manage')) return back(id, { error: 'forbidden' });
  const api = coreApi(staff.token);
  const path = { params: { path: { id } } };
  const current = await api.GET('/admin/shared-trips/{id}', path);
  if (!current.data) return back(id, { error: errorCode(current.error) });
  const read = readSequence(form, current.data.stops);
  if (!read.ok) return back(id, { error: read.error });
  const { error } = await api.POST('/admin/shared-trips/{id}/sequence', {
    ...path,
    body: read.body,
  });
  if (error) back(id, { error: errorCode(error) });
  back(id, { notice: 'trip_sequenced' });
}
