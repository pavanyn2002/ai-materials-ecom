'use server';
// Ops keep the delivery promise's calendar and parcel sizes (docs/design/logistics.md §2, §4 L2,
// Q3, Q8; ops-logistics-finance.md, FS-04): add or rename a holiday, remove one, set a category's
// default parcel. `logistics:manage` is checked before core-api is called as the staff member,
// which audits each change. Back to the page with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { errorCode, withQuery, type NoticeCode } from '../../../../lib/messages';
import {
  isHolidayDate,
  LOGISTICS_SETTINGS,
  readHoliday,
  readParcel,
} from '../../../../lib/logistics';
import { can, coreApi, requireStaff } from '../../../../lib/server';

const back = (
  anchor: string,
  params: { notice?: NoticeCode; error?: string; year?: string },
): never => redirect(`${withQuery(LOGISTICS_SETTINGS, params)}${anchor}`);

async function manager(anchor: string) {
  const staff = await requireStaff();
  if (!can(staff, 'logistics:manage')) back(anchor, { error: 'forbidden' });
  return coreApi(staff.token);
}

export async function setHoliday(form: FormData) {
  const anchor = '#holidays';
  const api = await manager(anchor);
  const read = readHoliday(form);
  if (!read.ok) return back(anchor, { error: read.error });
  const { date, name } = read.body;
  const { error } = await api.PUT('/admin/logistics/holidays/{date}', {
    params: { path: { date } },
    body: { name },
  });
  if (error) return back(anchor, { error: errorCode(error) });
  back(anchor, { notice: 'holiday_saved', year: date.slice(0, 4) });
}

export async function removeHoliday(form: FormData) {
  const anchor = '#holidays';
  const api = await manager(anchor);
  const date = String(form.get('date') ?? '');
  if (!isHolidayDate(date)) return back(anchor, { error: 'holiday_date' });
  const { error } = await api.DELETE('/admin/logistics/holidays/{date}', {
    params: { path: { date } },
  });
  if (error) return back(anchor, { error: errorCode(error) });
  back(anchor, { notice: 'holiday_removed', year: date.slice(0, 4) });
}

export async function setParcelDefault(form: FormData) {
  const anchor = '#parcels';
  const api = await manager(anchor);
  const read = readParcel(form);
  if (!read.ok) return back(anchor, { error: read.error });
  const { error } = await api.PUT('/admin/logistics/parcel-defaults/{categoryId}', {
    params: { path: { categoryId: read.body.categoryId } },
    body: read.body.size,
  });
  if (error) return back(anchor, { error: errorCode(error) });
  back(anchor, { notice: 'parcel_default_saved' });
}
