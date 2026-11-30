'use server';
// An owner's machines for hire (equipment-rental.md §3, §4; TX-06 screens): add and edit a machine,
// list, pause or retire it, take units out of hire for a period and put them back; confirm,
// decline or cancel a booking, record the machine going out and coming back with photos, and
// settle a claim the renter did not answer. Owners only; core-api decides again.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { UPLOADING_FIELD } from '../../../lib/photo-upload';
import {
  BLOCK_ID,
  BOOKING_ID,
  blockFrom,
  handoverFrom,
  MACHINE_ID,
  machineFrom,
  photosFrom,
  reasonFrom,
  returnFrom,
} from '../../../lib/rentals';
import { coreApi, requireOwner } from '../../../lib/session';

type Params = { notice?: string; error?: string };
const reader = (form: FormData) => (name: string) => String(form.get(name) ?? '').trim();
const back = (page: string, params: Params): never => redirect(withQuery(page, params));

async function owner(page: string) {
  const seller = await requireOwner(page);
  return { client: coreApi(seller.token), orgId: seller.org.id };
}

/** The machine the form names, and its page. */
function machineOf(form: FormData) {
  const id = reader(form)('machineId');
  if (!MACHINE_ID.test(id)) back('/rentals', { error: 'form' });
  return { id, page: `/rentals/machines/${id}` };
}

/** The booking the form names, and its page. */
function bookingOf(form: FormData) {
  const id = reader(form)('bookingId');
  if (!BOOKING_ID.test(id)) back('/rentals', { error: 'form' });
  return { id, page: `/rentals/bookings/${id}` };
}

export async function addMachine(form: FormData) {
  const body = machineFrom(reader(form));
  if ('problem' in body) return back('/rentals/new', { error: body.problem });
  const { client, orgId } = await owner('/rentals/new');
  const { data, error } = await client.POST('/v1/orgs/{orgId}/rentals/equipment', {
    params: { path: { orgId } },
    body,
  });
  if (!data) return back('/rentals/new', { error: errorCode(error) });
  back(`/rentals/machines/${data.id}`, { notice: 'machine_added' });
}

export async function editMachine(form: FormData) {
  const { id, page } = machineOf(form);
  const read = reader(form);
  const version = Number(read('version'));
  if (!Number.isInteger(version) || version < 1) return back(page, { error: 'form' });
  const body = machineFrom(read);
  if ('problem' in body) return back(page, { error: body.problem });
  const { client, orgId } = await owner(page);
  const { error } = await client.PUT('/v1/orgs/{orgId}/rentals/equipment/{id}', {
    params: { path: { orgId, id } },
    body: { ...body, version },
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'machine_saved' });
}

export async function setMachineStatus(form: FormData) {
  const { id, page } = machineOf(form);
  const status = reader(form)('status');
  if (status !== 'listed' && status !== 'paused' && status !== 'retired') {
    return back(page, { error: 'form' });
  }
  const { client, orgId } = await owner(page);
  const { error } = await client.POST('/v1/orgs/{orgId}/rentals/equipment/{id}/status', {
    params: { path: { orgId, id } },
    body: { status },
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: `machine_${status}` });
}

export async function addBlock(form: FormData) {
  const { id, page } = machineOf(form);
  const body = blockFrom(reader(form));
  if ('problem' in body) return back(page, { error: body.problem });
  const { client, orgId } = await owner(page);
  const { error } = await client.POST('/v1/orgs/{orgId}/rentals/equipment/{id}/blocks', {
    params: { path: { orgId, id } },
    body,
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'block_added' });
}

export async function removeBlock(form: FormData) {
  const { id, page } = machineOf(form);
  const blockId = reader(form)('blockId');
  if (!BLOCK_ID.test(blockId)) return back(page, { error: 'form' });
  const { client, orgId } = await owner(page);
  const { error } = await client.DELETE(
    '/v1/orgs/{orgId}/rentals/equipment/{id}/blocks/{blockId}',
    { params: { path: { orgId, id, blockId } } },
  );
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'block_removed' });
}

export async function confirmBooking(form: FormData) {
  const { id, page } = bookingOf(form);
  const { client, orgId } = await owner(page);
  const { error } = await client.POST('/v1/orgs/{orgId}/rentals/bookings/{id}/confirm', {
    params: { path: { orgId, id } },
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'booking_confirmed' });
}

export async function declineBooking(form: FormData) {
  const { id, page } = bookingOf(form);
  const body = reasonFrom(reader(form));
  if ('problem' in body) return back(page, { error: body.problem });
  const { client, orgId } = await owner(page);
  const { error } = await client.POST('/v1/orgs/{orgId}/rentals/bookings/{id}/decline', {
    params: { path: { orgId, id } },
    body,
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'booking_declined' });
}

export async function cancelBooking(form: FormData) {
  const { id, page } = bookingOf(form);
  const body = reasonFrom(reader(form));
  if ('problem' in body) return back(page, { error: body.problem });
  const { client, orgId } = await owner(page);
  const { error } = await client.POST('/v1/orgs/{orgId}/rentals/bookings/{id}/cancel', {
    params: { path: { orgId, id } },
    body,
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'booking_cancelled' });
}

export async function recordHandover(form: FormData) {
  const { id, page } = bookingOf(form);
  const photos = photosFrom(form.getAll('photoIds'), form.has(UPLOADING_FIELD));
  if ('problem' in photos) return back(page, { error: photos.problem });
  const body = handoverFrom(reader(form), photos);
  if ('problem' in body) return back(page, { error: body.problem });
  const { client, orgId } = await owner(page);
  const { error } = await client.POST('/v1/orgs/{orgId}/rentals/bookings/{id}/handover', {
    params: { path: { orgId, id } },
    body,
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'handed_over' });
}

export async function recordReturn(form: FormData) {
  const { id, page } = bookingOf(form);
  const read = reader(form);
  const photos = photosFrom(form.getAll('photoIds'), form.has(UPLOADING_FIELD));
  if ('problem' in photos) return back(page, { error: photos.problem });
  // The deposit the claim is held to is the booking's own, read again here, never the form's.
  const { client, orgId } = await owner(page);
  const current = await client.GET('/v1/orgs/{orgId}/rentals/bookings/{id}', {
    params: { path: { orgId, id } },
  });
  if (!current.data) return back(page, { error: errorCode(current.error) });
  const body = returnFrom(read, photos, current.data.booking.deposit.amountPaise);
  if ('problem' in body) return back(page, { error: body.problem });
  const { error } = await client.POST('/v1/orgs/{orgId}/rentals/bookings/{id}/return', {
    params: { path: { orgId, id } },
    body,
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'taken_back' });
}

export async function settleBooking(form: FormData) {
  const { id, page } = bookingOf(form);
  const { client, orgId } = await owner(page);
  const { error } = await client.POST('/v1/orgs/{orgId}/rentals/bookings/{id}/settle', {
    params: { path: { orgId, id } },
  });
  if (error) back(page, { error: errorCode(error) });
  back(page, { notice: 'settled' });
}
