'use server';
// The customer moves or cancels their own booking (scheduling.md S4, S5; G1, TP-12): a
// consultation or the inspection Ops booked for their project. core-api checks the booking is
// theirs, the new time is free and the change is before the type's cutoff, and tells them; a move
// lands on the new booking's page, a cancel back on this one, which then reads as cancelled.
import { redirect } from 'next/navigation';
import { bookingIdOf, cancelReasonOf, newStartOf } from '../../../../../lib/account/bookings';
import { errorCode, type NoticeCode } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';

const page = (id: string) => `/account/bookings/${id}`;
const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${page(id)}?${new URLSearchParams(params).toString()}`);

/** The booking the form names, and core-api as the customer (who must be its subject). */
async function context(form: FormData) {
  const id = bookingIdOf(form);
  if (!id) redirect('/account/projects');
  const customer = await requireCustomer(page(id));
  return { id, api: coreApi(customer.token) };
}

export async function moveMyBooking(form: FormData) {
  const { id, api } = await context(form);
  const startsAt = newStartOf(form);
  if (!startsAt) return back(id, { error: 'booking_time' });
  const { data, error } = await api.POST('/v1/scheduling/bookings/{id}/reschedule', {
    params: { path: { id } },
    body: { startsAt },
  });
  if (!data) return back(id, { error: errorCode(error) });
  return back(data.id, { notice: 'booking_moved' });
}

export async function cancelMyBooking(form: FormData) {
  const { id, api } = await context(form);
  const reason = cancelReasonOf(form);
  if (!reason) return back(id, { error: 'booking_reason' });
  const { data, error } = await api.POST('/v1/scheduling/bookings/{id}/cancel', {
    params: { path: { id } },
    body: { reason },
  });
  if (!data) return back(id, { error: errorCode(error) });
  return back(id, { notice: 'booking_cancelled' });
}
