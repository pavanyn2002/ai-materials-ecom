'use server';
// Ops' steps on shipments (docs/design/logistics.md §3, §4; ops-logistics-finance.md, FS-04):
// create one for a reference, book it, cancel it before pickup, ask the carrier now. Each reads its
// form, checks the permission (`logistics:manage`) before calling core-api as the staff member, and
// goes back with a notice or the refusal as a code. Booking reads the shipment again: its value
// decides whether an e-way bill is needed, not the form.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import {
  readBook,
  readCreate,
  readReason,
  SHIPMENT_ID,
  SHIPMENTS,
  shipmentHref,
} from '../../../../lib/logistics';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const go = (path: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(path, params));

async function manager(back: string) {
  const staff = await requireStaff();
  if (!can(staff, 'logistics:manage')) go(back, { error: 'forbidden' });
  return coreApi(staff.token);
}

function shipmentOf(form: FormData): string {
  const id = String(form.get('shipmentId') ?? '');
  if (!SHIPMENT_ID.test(id)) redirect(SHIPMENTS);
  return id;
}

export async function createShipment(form: FormData) {
  const api = await manager(SHIPMENTS);
  const read = readCreate(form);
  if (!read.ok) return go(SHIPMENTS, { error: read.error });
  const { data, error } = await api.POST('/admin/logistics/shipments', { body: read.body });
  if (!data) return go(SHIPMENTS, { error: errorCode(error) });
  go(shipmentHref(data.id), { notice: 'shipment_quoted' });
}

export async function bookShipment(form: FormData) {
  const id = shipmentOf(form);
  const back = shipmentHref(id);
  const api = await manager(back);
  const path = { params: { path: { id } } };
  const current = await api.GET('/admin/logistics/shipments/{id}', path);
  if (!current.data) return go(back, { error: errorCode(current.error) });
  const read = readBook(form, current.data.declaredValuePaise);
  if (!read.ok) return go(back, { error: read.error });
  const { error } = await api.POST('/admin/logistics/shipments/{id}/book', {
    ...path,
    body: read.body,
  });
  if (error) return go(back, { error: errorCode(error) });
  go(back, { notice: 'shipment_booked' });
}

export async function cancelShipment(form: FormData) {
  const id = shipmentOf(form);
  const back = shipmentHref(id);
  const api = await manager(back);
  const read = readReason(form);
  if (!read.ok) return go(back, { error: read.error });
  const { error } = await api.POST('/admin/logistics/shipments/{id}/cancel', {
    params: { path: { id } },
    body: read.body,
  });
  if (error) return go(back, { error: errorCode(error) });
  go(back, { notice: 'shipment_cancelled' });
}

export async function pollShipment(form: FormData) {
  const id = shipmentOf(form);
  const back = shipmentHref(id);
  const api = await manager(back);
  const { error } = await api.POST('/admin/logistics/shipments/{id}/poll', {
    params: { path: { id } },
  });
  if (error) return go(back, { error: errorCode(error) });
  go(back, { notice: 'shipment_polled' });
}
