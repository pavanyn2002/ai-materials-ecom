'use server';
// The customer books a video consultation for themselves (scheduling.md §4, FS-06): at a free
// time of the consultation pool. core-api checks the time is still free and that they have at
// most three upcoming, and tells them; the new booking's page shows its link once made.
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { BOOKINGS_PATH, newStartOf, submitKeyOf } from '../../../../lib/account/bookings';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

const back = (path: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${path}?${new URLSearchParams(params).toString()}`);

export async function bookConsultation(form: FormData) {
  const customer = await requireCustomer(BOOKINGS_PATH);
  const startsAt = newStartOf(form);
  if (!startsAt) return back(BOOKINGS_PATH, { error: 'booking_time' });
  // One key per submit: a double click books once (ADR-0023).
  const key = submitKeyOf(form) ?? randomUUID();
  const { data, error } = await coreApi(customer.token).POST('/v1/scheduling/bookings', {
    params: { header: { 'idempotency-key': key } },
    body: { type: 'consult', startsAt },
  });
  if (!data) return back(BOOKINGS_PATH, { error: errorCode(error) });
  return back(`/account/bookings/${data.id}`, { notice: 'consultation_booked' });
}
