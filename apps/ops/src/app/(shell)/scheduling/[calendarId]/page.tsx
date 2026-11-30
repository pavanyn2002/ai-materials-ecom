// One calendar in Ops (docs/design/scheduling.md §2–§4, FS-06): its name, the types it takes and
// its status; its working week in India time; its time off (add, remove); its bookings from
// yesterday to two weeks ahead; and booking someone on it at one of its free times. Read with
// `scheduling:read`; the forms are for `scheduling:manage`, and core-api checks them again.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CHECK,
  CHECK_BOX,
  CODE,
  HINT,
  OpsHead,
  Page,
  SUMMARY_CTA,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Select,
  TableScroll,
} from '../../../../components/kit';
import {
  BOOKING_TYPES,
  bookingsWindow,
  CALENDAR_ID,
  FREE_DAYS,
  FREE_SHOWN,
  istDay,
  timeOffRows,
  weekRows,
  type Calendar,
} from '../../../../lib/calendars';
import { moment } from '../../../../lib/orders';
import { BOOKING_STATUS, bookingType } from '../../../../lib/project-bookings';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import {
  addCalendarTimeOff,
  bookOnCalendar,
  removeCalendarTimeOff,
  saveCalendarHours,
  updateCalendar,
} from '../actions';

export const metadata: Metadata = { title: 'Calendar' };

const Hidden = ({ id }: { id: string }) => <input type="hidden" name="calendarId" value={id} />;

function EditForm({ calendar }: { calendar: Calendar }) {
  return (
    <details>
      <summary className={SUMMARY_CTA}>Edit the name, types or status…</summary>
      <form action={updateCalendar} className="mt-4 flex flex-col items-start gap-3">
        <Hidden id={calendar.id} />
        <Input label="Name" name="name" defaultValue={calendar.name} required maxLength={120} />
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-1 text-sm font-semibold">Takes</legend>
          {Object.entries(BOOKING_TYPES).map(([value, label]) => (
            <label key={value} className={CHECK}>
              <input
                type="checkbox"
                name="skills"
                value={value}
                defaultChecked={calendar.skills.includes(value as Calendar['skills'][number])}
                className={CHECK_BOX}
              />{' '}
              {label}
            </label>
          ))}
        </fieldset>
        <Select
          label="Status"
          name="status"
          defaultValue={calendar.status}
          options={[
            { value: 'active', label: 'Active: takes bookings' },
            { value: 'inactive', label: 'Inactive: takes none' },
          ]}
        />
        <Button type="submit">Save</Button>
      </form>
    </details>
  );
}

export default async function CalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ calendarId: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'scheduling:read')) notFound();
  const { calendarId: id } = await params;
  if (!CALENDAR_ID.test(id)) notFound();
  const query = await searchParams;
  const api = coreApi(staff.token);
  const now = new Date();
  const path = { params: { path: { id } } };
  const [list, hours, timeOff, bookings] = await Promise.all([
    api.GET('/admin/scheduling/resources', { params: { query: {} } }).catch(() => null),
    api.GET('/admin/scheduling/resources/{id}/hours', path).catch(() => null),
    api.GET('/admin/scheduling/resources/{id}/time-off', path).catch(() => null),
    api
      .GET('/admin/scheduling/bookings', {
        params: { query: { resourceId: id, ...bookingsWindow(now) } },
      })
      .catch(() => null),
  ]);
  if (!list?.data) throw new Error('calendars did not load');
  const calendar = list.data.resources.find((c) => c.id === id);
  if (!calendar) notFound();
  const manage = can(staff, 'scheduling:manage');
  // Free times for the booking form, of the first type it takes; an unreadable answer leaves the
  // typed time only.
  const freeType = calendar.skills[0];
  const free =
    manage && freeType && calendar.status === 'active'
      ? await api
          .GET('/admin/scheduling/resources/{id}/slots', {
            params: {
              path: { id },
              query: { type: freeType, from: istDay(now), days: FREE_DAYS },
            },
          })
          .then((r) => r.data?.slots.slice(0, FREE_SHOWN) ?? [])
          .catch(() => [])
      : [];
  const week = hours?.data ? weekRows(hours.data.hours) : null;
  const off = timeOff?.data ? timeOffRows(timeOff.data.timeOff) : null;
  const booked = bookings?.data?.bookings ?? null;
  return (
    <Page>
      <OpsHead
        title={calendar.name}
        lede={`${calendar.kind === 'staff' ? 'Staff' : 'Vendor'} calendar ${calendar.ref}. Takes ${calendar.skills.map((s) => BOOKING_TYPES[s]).join(', ')}.`}
        back={{ href: '/scheduling', label: 'Calendars' }}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <Card title="Calendar">
        <div className="flex flex-col gap-3">
          <Badge tone={calendar.status === 'active' ? 'success' : 'neutral'}>
            {calendar.status === 'active' ? 'Active' : 'Inactive'}
          </Badge>
          {manage ? <EditForm calendar={calendar} /> : null}
        </div>
      </Card>

      <Card title="Working week (India time)" id="hours">
        {week === null ? (
          <ErrorState title="Hours did not load" body="Refresh the page in a moment." />
        ) : (
          <form action={saveCalendarHours} className="flex flex-col gap-2">
            <Hidden id={calendar.id} />
            {week.map((d) => (
              <div key={d.weekday} data-slot="weekday" className="flex flex-wrap items-end gap-3">
                <label className={CHECK}>
                  <input
                    type="checkbox"
                    name={`d${d.weekday}_on`}
                    defaultChecked={d.on}
                    disabled={!manage}
                    className={CHECK_BOX}
                  />{' '}
                  {d.label}
                </label>
                <Input
                  label="From"
                  type="time"
                  name={`d${d.weekday}_start`}
                  defaultValue={d.start}
                  disabled={!manage}
                />
                <Input
                  label="To"
                  type="time"
                  name={`d${d.weekday}_end`}
                  defaultValue={d.end}
                  disabled={!manage}
                />
              </div>
            ))}
            {manage ? (
              <div>
                <Button type="submit">Save the week</Button>
              </div>
            ) : null}
          </form>
        )}
      </Card>

      <Card title="Time off" id="time-off">
        <div className="flex flex-col gap-3">
          {off === null ? (
            <ErrorState title="Time off did not load" body="Refresh the page in a moment." />
          ) : off.length === 0 ? (
            <EmptyState title="None ahead" body="No time off is booked on this calendar." />
          ) : (
            <ul className="flex flex-col gap-2">
              {off.map((t) => (
                <li key={t.id} data-slot="time-off" className="flex flex-wrap items-center gap-3">
                  <span>
                    {t.when}: {t.reason}
                  </span>
                  {manage ? (
                    <form action={removeCalendarTimeOff}>
                      <Hidden id={calendar.id} />
                      <input type="hidden" name="timeOffId" value={t.id} />
                      <Button type="submit" variant="secondary">
                        Remove
                      </Button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {manage ? (
            <details>
              <summary className={SUMMARY_CTA}>Add time off…</summary>
              <form action={addCalendarTimeOff} className="mt-4 flex flex-col items-start gap-3">
                <Hidden id={calendar.id} />
                <p className={HINT}>
                  Whole days in India time. Refused over a confirmed booking: move or cancel it
                  first.
                </p>
                <Input label="From" type="date" name="from" required />
                <Input label="To (inclusive)" type="date" name="to" />
                <Input label="Why" name="reason" required minLength={2} maxLength={200} />
                <Button type="submit">Add the time off</Button>
              </form>
            </details>
          ) : null}
        </div>
      </Card>

      <Card title="Bookings, yesterday to two weeks ahead" id="bookings">
        {booked === null ? (
          <ErrorState title="Bookings did not load" body="Refresh the page in a moment." />
        ) : booked.length === 0 ? (
          <EmptyState title="No bookings" body="Nothing is booked on this calendar in that time." />
        ) : (
          <TableScroll label={`Bookings: ${booked.length}`}>
            <table>
              <caption>Bookings: {booked.length}</caption>
              <thead>
                <tr>
                  <th scope="col">When (IST)</th>
                  <th scope="col">What</th>
                  <th scope="col">For</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {booked.map((b) => (
                  <tr key={b.id} data-slot="calendar-booking">
                    <td>{moment(b.startsAt)}</td>
                    <td>
                      {bookingType(b.type)}
                      {b.contextRef ? (
                        <>
                          {' '}
                          <code className={CODE}>{b.contextRef}</code>
                        </>
                      ) : null}
                    </td>
                    <td>
                      <code className={CODE}>{b.subjectRef}</code>
                    </td>
                    <td>
                      <Badge tone={BOOKING_STATUS[b.status].tone}>
                        {BOOKING_STATUS[b.status].label}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Card>

      {manage && calendar.status === 'active' ? (
        <Card title="Book someone on this calendar" id="book">
          <form action={bookOnCalendar} className="flex flex-col items-start gap-3">
            <Hidden id={calendar.id} />
            <input type="hidden" name="submitKey" value={crypto.randomUUID()} />
            <Select
              label="What"
              name="type"
              required
              options={calendar.skills.map((s) => ({ value: s, label: BOOKING_TYPES[s] }))}
            />
            <Input
              label="For (a person’s usr_… or a business’s org_… id)"
              name="subjectRef"
              required
              fieldClassName="w-full"
            />
            {free.length > 0 ? (
              <Select
                label={`A free time (${BOOKING_TYPES[freeType!]})`}
                name="slot"
                placeholder="Or type a time below"
                options={free.map((s) => ({ value: s.startsAt, label: moment(s.startsAt) }))}
              />
            ) : null}
            <Input label="Or a time (India)" type="datetime-local" name="startsAt" />
            <Input
              label="Site address id (adr_…), for a site visit or a job"
              name="locationRef"
              fieldClassName="w-full"
            />
            <Input label="A job’s length in minutes (30–480)" name="minutes" inputMode="numeric" />
            <Input label="About (a project, lead or job id), optional" name="contextRef" />
            <Button type="submit">Book</Button>
          </form>
        </Card>
      ) : null}
    </Page>
  );
}
