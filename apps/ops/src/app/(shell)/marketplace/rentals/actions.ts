'use server';
// Ops decide a renter's dispute of an owner's damage claim (docs/design/equipment-rental.md §3,
// I9; TX-06 screens): the deposit back to the renter, the claim kept for the owner, or a split.
// Checks the staff member's permission, reads the booking again for the deposit the split is held
// to, calls core-api as them (which decides once, refunds the rest and audits it) and comes back
// to the booking with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import { BOOKING_ID, readDecision } from '../../../../lib/rentals';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const back = (page: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(page, params));

export async function decideRentalDispute(form: FormData) {
  const bookingId = String(form.get('bookingId') ?? '');
  if (!BOOKING_ID.test(bookingId)) return back('/marketplace/rentals', { error: 'form' });
  const page = `/marketplace/rentals/${bookingId}`;
  const staff = await requireStaff();
  if (!can(staff, 'commerce:claims:resolve')) return back(page, { error: 'forbidden' });
  const api = coreApi(staff.token);
  const read = await api.GET('/admin/rentals/bookings/{id}', {
    params: { path: { id: bookingId } },
  });
  if (!read.data) return back(page, { error: errorCode(read.error) });
  const input = readDecision(form, read.data.booking.deposit.amountPaise);
  if (typeof input === 'string') return back(page, { error: input });
  if (input.bookingId !== bookingId || read.data.dispute?.id !== input.id) {
    return back(page, { error: 'form' });
  }
  const { error } = await api.POST('/admin/rentals/disputes/{id}/decide', {
    params: { path: { id: input.id } },
    body: input.body,
  });
  if (error) return back(page, { error: errorCode(error) });
  return back(page, { notice: 'rental_dispute_decided' });
}
