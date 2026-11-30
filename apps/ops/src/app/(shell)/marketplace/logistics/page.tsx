// Holidays and parcel sizes (docs/design/logistics.md §2, §4, L2, Q3, Q8; ops-logistics-finance.md,
// FS-04): the days no pickup or delivery is promised on (with Sundays), by year, and each
// category's default parcel for variants without their own weight and size (a root category's
// covers every one beneath it). Staff who manage logistics add, rename and remove holidays (a
// removal confirms in a dialog) and set a category's parcel.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, EmptyState, Input, Select, TableScroll } from '../../../../components/kit';
import {
  DIALOG_FORM,
  DialogActions,
  DialogLink,
  RouteDialog,
} from '../../../../components/route-dialog';
import { categoryOptions, categoryPaths, type Category } from '../../../../lib/catalogue';
import { dialogHref, dialogKey, openDialog } from '../../../../lib/dialog';
import {
  holidayYear,
  kilograms,
  LOGISTICS_SETTINGS,
  SHIPMENTS,
  sizeMm,
  type Holiday,
  type ParcelDefault,
} from '../../../../lib/logistics';
import { calendarDay, moment } from '../../../../lib/orders';
import { can, coreApi, requireStaff, type Staff } from '../../../../lib/server';
import { removeHoliday, setHoliday, setParcelDefault } from './actions';

export const metadata: Metadata = { title: 'Holidays and parcel sizes' };

const ADD_HOLIDAY = 'add-holiday';
const REMOVE_HOLIDAY = 'remove-holiday';
const SET_PARCEL = 'set-parcel';

async function categoriesOrNull(staff: Staff): Promise<Category[] | null> {
  if (!can(staff, 'catalogue:read')) return null;
  const res = await coreApi(staff.token)
    .GET('/admin/catalogue/categories')
    .catch(() => null);
  return res?.data?.categories ?? null;
}

function HolidaysTable({
  holidays,
  removeHref,
}: {
  holidays: Holiday[];
  removeHref: ((date: string) => string) | null;
}) {
  return (
    <TableScroll label={`Holidays: ${holidays.length}`}>
      <table>
        <caption>Holidays: {holidays.length}</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Holiday</th>
            <th scope="col">Changed</th>
            {removeHref ? <th scope="col">Remove</th> : null}
          </tr>
        </thead>
        <tbody>
          {holidays.map((h) => (
            <tr key={h.date} data-slot="holiday">
              <td>{calendarDay(h.date)}</td>
              <td>{h.name}</td>
              <td>{moment(h.updatedAt)}</td>
              {removeHref ? (
                <td>
                  <DialogLink
                    href={removeHref(h.date)}
                    dialog={dialogKey(REMOVE_HOLIDAY, h.date)}
                    tone="ghost"
                    size="sm"
                    label={`Remove ${h.name}`}
                  >
                    Remove
                  </DialogLink>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function ParcelsTable({
  defaults,
  paths,
}: {
  defaults: ParcelDefault[];
  paths: Map<string, string>;
}) {
  return (
    <TableScroll label={`Parcel defaults: ${defaults.length}`}>
      <table>
        <caption>Parcel defaults: {defaults.length}</caption>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Weight</th>
            <th scope="col">Size</th>
            <th scope="col">Changed</th>
          </tr>
        </thead>
        <tbody>
          {defaults.map((d) => (
            <tr key={d.categoryId} data-slot="parcel-default">
              <td>{paths.get(d.categoryId) ?? <code className={CODE}>{d.categoryId}</code>}</td>
              <td>{kilograms(d.weightGrams)}</td>
              <td>{sizeMm(d)}</td>
              <td>{moment(d.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function LogisticsSettingsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'logistics:read')) notFound();
  const query = await searchParams;
  const year = holidayYear(one(query.year), new Date());
  const api = coreApi(staff.token);
  const [holidays, defaults, categories] = await Promise.all([
    api.GET('/admin/logistics/holidays', { params: { query: { year } } }).catch(() => null),
    api.GET('/admin/logistics/parcel-defaults').catch(() => null),
    categoriesOrNull(staff),
  ]);
  const canManage = can(staff, 'logistics:manage');
  const open = canManage ? openDialog(query) : undefined;
  const closeHref = dialogHref(LOGISTICS_SETTINGS, query);
  const holidayRows = holidays?.data?.holidays ?? [];
  const removing = open?.startsWith(`${REMOVE_HOLIDAY}:`)
    ? holidayRows.find((h) => dialogKey(REMOVE_HOLIDAY, h.date) === open)
    : undefined;
  const paths = categoryPaths(categories ?? []);
  const options = categoryOptions(categories ?? [], { leavesOnly: false });
  const loadError = !holidays?.data || !defaults?.data ? 'failed' : undefined;
  return (
    <Page>
      <OpsHead
        back={{ href: SHIPMENTS, label: 'Shipments' }}
        title="Holidays and parcel sizes"
        lede="A promise counts only working days: Monday to Saturday, less the holidays here. A variant without its own weight and size ships at its category’s parcel, the nearest category first; without one it cannot be quoted."
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? loadError} />
      <ListCard
        id="holidays"
        title={`Holidays in ${year}`}
        action={
          canManage ? (
            <DialogLink
              href={dialogHref(LOGISTICS_SETTINGS, query, ADD_HOLIDAY)}
              dialog={ADD_HOLIDAY}
              size="sm"
            >
              Add a holiday
            </DialogLink>
          ) : undefined
        }
        toolbar={
          <form
            method="get"
            aria-label="Choose the year"
            className="flex flex-wrap items-end gap-3"
          >
            <Input
              label="Year"
              name="year"
              type="number"
              min={2020}
              max={2100}
              defaultValue={String(year)}
              fieldClassName="w-32"
            />
            <Button type="submit" variant="secondary">
              Show
            </Button>
          </form>
        }
      >
        {holidayRows.length === 0 ? (
          <EmptyState title="None" body={`No holiday is kept for ${year}: only Sundays are off.`} />
        ) : (
          <HolidaysTable
            holidays={holidayRows}
            removeHref={
              canManage
                ? (date) => dialogHref(LOGISTICS_SETTINGS, query, dialogKey(REMOVE_HOLIDAY, date))
                : null
            }
          />
        )}
      </ListCard>
      <ListCard
        id="parcels"
        title="Parcel sizes by category"
        action={
          canManage && options.length > 0 ? (
            <DialogLink
              href={dialogHref(LOGISTICS_SETTINGS, query, SET_PARCEL)}
              dialog={SET_PARCEL}
              size="sm"
            >
              Set a category’s parcel
            </DialogLink>
          ) : undefined
        }
      >
        {(defaults?.data?.defaults.length ?? 0) === 0 ? (
          <EmptyState
            title="None"
            body="No category has a parcel size: only variants with their own weight and size can be quoted."
          />
        ) : (
          <ParcelsTable defaults={defaults?.data?.defaults ?? []} paths={paths} />
        )}
      </ListCard>
      <p>
        <Link href={SHIPMENTS} className={opsCta('ghost')}>
          Back to the shipments
        </Link>
      </p>
      {open === ADD_HOLIDAY && (
        <RouteDialog
          dialog={ADD_HOLIDAY}
          title="Add a holiday"
          description="No pickup or delivery is promised on it. Giving a day already on the list renames it. Promises already made keep their dates."
          closeHref={closeHref}
        >
          <form action={setHoliday} className={DIALOG_FORM}>
            <Input label="Day" name="date" type="date" required />
            <Input label="Name" name="name" required minLength={2} maxLength={100} />
            <DialogActions closeHref={closeHref}>
              <Button type="submit">Save the holiday</Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
      {removing && (
        <RouteDialog
          dialog={dialogKey(REMOVE_HOLIDAY, removing.date)}
          title={`Remove ${removing.name}`}
          description={`${calendarDay(removing.date)} becomes a working day: new promises may pick up or deliver on it. Promises already made keep their dates.`}
          closeHref={closeHref}
        >
          <form action={removeHoliday} className={DIALOG_FORM}>
            <input type="hidden" name="date" value={removing.date} />
            <DialogActions closeHref={closeHref} cancelLabel="Keep it">
              <Button type="submit" variant="danger">
                Remove the holiday
              </Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
      {open === SET_PARCEL && options.length > 0 && (
        <RouteDialog
          dialog={SET_PARCEL}
          title="Set a category’s parcel"
          description="One unit as packed for transport. It covers every variant beneath the category that has no weight and size of its own. Shipments already quoted keep their parcels."
          closeHref={closeHref}
        >
          <form action={setParcelDefault} className={DIALOG_FORM}>
            <Select label="Category" name="categoryId" options={options} required />
            <Input
              label="Weight (kg)"
              name="weightKg"
              required
              inputMode="decimal"
              pattern="[0-9]{1,4}(\.[0-9]{1,3})?"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input
                label="Length (mm)"
                name="lengthMm"
                required
                inputMode="numeric"
                pattern="[0-9]{1,5}"
              />
              <Input
                label="Width (mm)"
                name="widthMm"
                required
                inputMode="numeric"
                pattern="[0-9]{1,5}"
              />
              <Input
                label="Height (mm)"
                name="heightMm"
                required
                inputMode="numeric"
                pattern="[0-9]{1,5}"
              />
            </div>
            <DialogActions closeHref={closeHref}>
              <Button type="submit">Save the parcel</Button>
            </DialogActions>
          </form>
        </RouteDialog>
      )}
    </Page>
  );
}
