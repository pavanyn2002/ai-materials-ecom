'use server';
// Ops' calendars (docs/design/scheduling.md §4, FS-06): create one, edit its name, types and
// status, set its working week, add or remove its time off, and book someone on it, with
// `scheduling:manage`. Each checks the permission and the form, calls core-api as the staff
// member (which checks everything again) and comes back with a notice or the refusal as a code.
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import {
  CALENDAR_ID,
  parseBookFor,
  parseCalendar,
  parseNewCalendar,
  parseTimeOff,
  parseWeek,
  TIME_OFF_ID,
} from '../../../lib/calendars';
import { errorCode, withQuery, type NoticeCode } from '../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../lib/server';

const back = (page: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(page, params));

async function managing(form: FormData) {
  const id = String(form.get('calendarId') ?? '');
  if (!CALENDAR_ID.test(id)) return redirect('/scheduling');
  const page = `/scheduling/${id}`;
  const staff = await requireStaff();
  if (!can(staff, 'scheduling:manage')) return back(page, { error: 'scheduling_forbidden' });
  return { id, page, api: coreApi(staff.token) };
}

export async function createCalendar(form: FormData) {
  const staff = await requireStaff();
  if (!can(staff, 'scheduling:manage'))
    return back('/scheduling', { error: 'scheduling_forbidden' });
  const parsed = parseNewCalendar(form);
  if (!parsed.ok) return back('/scheduling', { error: parsed.error });
  const { data, error } = await coreApi(staff.token).POST('/admin/scheduling/resources', {
    body: parsed.value,
  });
  if (!data) return back('/scheduling', { error: errorCode(error) });
  return back(`/scheduling/${data.id}`, { notice: 'calendar_created' });
}

export async function updateCalendar(form: FormData) {
  const { id, page, api } = await managing(form);
  const parsed = parseCalendar(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const { error } = await api.PUT('/admin/scheduling/resources/{id}', {
    params: { path: { id } },
    body: parsed.value,
  });
  if (error) return back(page, { error: errorCode(error) });
  return back(page, { notice: 'calendar_saved' });
}

export async function saveCalendarHours(form: FormData) {
  const { id, page, api } = await managing(form);
  const parsed = parseWeek(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const { error } = await api.PUT('/admin/scheduling/resources/{id}/hours', {
    params: { path: { id } },
    body: { hours: parsed.value },
  });
  if (error) return back(page, { error: errorCode(error) });
  return back(page, { notice: 'hours_saved' });
}

export async function addCalendarTimeOff(form: FormData) {
  const { id, page, api } = await managing(form);
  const parsed = parseTimeOff(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const { error } = await api.POST('/admin/scheduling/resources/{id}/time-off', {
    params: { path: { id } },
    body: parsed.value,
  });
  if (error) return back(page, { error: errorCode(error) });
  return back(page, { notice: 'time_off_added' });
}

export async function removeCalendarTimeOff(form: FormData) {
  const { id, page, api } = await managing(form);
  const timeOffId = String(form.get('timeOffId') ?? '');
  if (!TIME_OFF_ID.test(timeOffId)) return back(page, { error: 'form' });
  const { error } = await api.DELETE('/admin/scheduling/resources/{id}/time-off/{timeOffId}', {
    params: { path: { id, timeOffId } },
  });
  if (error) return back(page, { error: errorCode(error) });
  return back(page, { notice: 'time_off_removed' });
}

export async function bookOnCalendar(form: FormData) {
  const { id, page, api } = await managing(form);
  const read = await api.GET('/admin/scheduling/resources', { params: { query: {} } });
  const calendar = read.data?.resources.find((c) => c.id === id);
  if (!calendar) return back(page, { error: errorCode(read.error) });
  const parsed = parseBookFor(form, calendar, new Date());
  if (!parsed.ok) return back(page, { error: parsed.error });
  // One key per submit: a double click books once (scheduling.md §4, ADR-0023).
  const key = String(form.get('submitKey') ?? '') || randomUUID();
  const { error } = await api.POST('/admin/scheduling/bookings', {
    params: { header: { 'idempotency-key': key } },
    body: parsed.value,
  });
  if (error) return back(page, { error: errorCode(error) });
  return back(page, { notice: 'booked_for_someone' });
}
