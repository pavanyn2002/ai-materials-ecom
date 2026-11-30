'use server';
// A person's steps on a machine hire (docs/design/equipment-rental.md §3, §4; TX-06 screens): ask
// the owner for a machine (with the Idempotency-Key the page put in the form, so a second press
// books once), cancel before it goes out, and accept or dispute the owner's claim after the
// return. Each action reads its form as core-api checks it, calls core-api as the signed-in person
// and comes back with a notice or the refusal as a code the page puts in words.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../../lib/account/messages';
import {
  askFrom,
  BOOKING_ID,
  bookingPath,
  formKey,
  MACHINE_ID,
  machinePath,
  RENTALS_PATH,
  reasonFrom,
} from '../../../../lib/account/rentals';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

const back = (path: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${path}?${new URLSearchParams(params).toString()}`);
const reader = (form: FormData) => (name: string) => String(form.get(name) ?? '').trim();

/** The hire the form names and the signed-in person acting on it. */
async function hire(form: FormData) {
  const id = String(form.get('bookingId') ?? '');
  if (!BOOKING_ID.test(id)) redirect(RENTALS_PATH);
  const customer = await requireCustomer(bookingPath(id));
  return { id, path: bookingPath(id), api: coreApi(customer.token) };
}

export async function askForRental(form: FormData) {
  const machineId = String(form.get('machineId') ?? '');
  if (!MACHINE_ID.test(machineId)) redirect(RENTALS_PATH);
  const page = machinePath(machineId);
  const body = askFrom(reader(form));
  const key = formKey(form.get('idempotencyKey'));
  if (body === null || typeof body === 'string' || !key) {
    return back(page, { error: typeof body === 'string' ? body : 'rental_form' });
  }
  const customer = await requireCustomer(page);
  const { data, error } = await coreApi(customer.token).POST(
    '/v1/rentals/equipment/{id}/bookings',
    { params: { path: { id: machineId } }, headers: { 'idempotency-key': key }, body },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(bookingPath(data.id), { notice: 'rental_asked' });
}

export async function cancelRental(form: FormData) {
  const { id, path, api } = await hire(form);
  const reason = reasonFrom(form.get('reason'));
  if (!reason) return back(path, { error: 'rental_reason' });
  const { error } = await api.POST('/v1/rentals/bookings/{id}/cancel', {
    params: { path: { id } },
    body: { reason },
  });
  if (error) back(path, { error: errorCode(error) });
  back(path, { notice: 'rental_cancelled' });
}

export async function acceptRentalClaim(form: FormData) {
  const { id, path, api } = await hire(form);
  const { error } = await api.POST('/v1/rentals/bookings/{id}/accept-claim', {
    params: { path: { id } },
  });
  if (error) back(path, { error: errorCode(error) });
  back(path, { notice: 'rental_claim_accepted' });
}

export async function disputeRentalClaim(form: FormData) {
  const { id, path, api } = await hire(form);
  const reason = reasonFrom(form.get('reason'));
  if (!reason) return back(path, { error: 'rental_reason' });
  const { error } = await api.POST('/v1/rentals/bookings/{id}/dispute', {
    params: { path: { id } },
    body: { reason },
  });
  if (error) back(path, { error: errorCode(error) });
  back(path, { notice: 'rental_disputed' });
}
