// Ops' calendars (docs/design/scheduling.md §4, FS-06): every staff and vendor calendar with the
// booking types it serves, and a new one for a staff member or a vendor. A calendar opens on its
// own page: its week, time off, bookings, and booking someone on it. Read with `scheduling:read`;
// `scheduling:manage` creates and changes.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CHECK,
  CHECK_BOX,
  CODE,
  HINT,
  ListCard,
  OpsHead,
  Page,
  ROW_LINK,
  SUMMARY_CTA,
} from '../../../components/ds';
import { Flash, one, type SearchParams } from '../../../components/flash';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Select,
  TableScroll,
} from '../../../components/kit';
import { BOOKING_TYPES, calendarRows } from '../../../lib/calendars';
import { can, coreApi, requireStaff } from '../../../lib/server';
import { createCalendar } from './actions';

export const metadata: Metadata = { title: 'Calendars' };

function NewCalendar() {
  return (
    <Card title="New calendar">
      <details>
        <summary className={SUMMARY_CTA}>Add a calendar…</summary>
        <form action={createCalendar} className="mt-4 flex flex-col items-start gap-3">
          <p className={HINT}>
            A staff member’s calendar names their user id (usr_…); a vendor’s names its business
            (org_…). A vendor’s calendar is also made when the vendor first sets its hours in Pro.
          </p>
          <Select
            label="Whose"
            name="kind"
            required
            options={[
              { value: 'staff', label: 'A staff member' },
              { value: 'vendor', label: 'A vendor business' },
            ]}
          />
          <Input label="User or business id" name="ref" required fieldClassName="w-full" />
          <Input label="Name shown to staff" name="name" required minLength={2} maxLength={120} />
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1 text-sm font-semibold">Takes</legend>
            {Object.entries(BOOKING_TYPES).map(([value, label]) => (
              <label key={value} className={CHECK}>
                <input type="checkbox" name="skills" value={value} className={CHECK_BOX} /> {label}
              </label>
            ))}
          </fieldset>
          <Button type="submit">Add the calendar</Button>
        </form>
      </details>
    </Card>
  );
}

export default async function CalendarsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'scheduling:read')) notFound();
  const query = await searchParams;
  const kind = one(query.kind);
  const filter = kind === 'staff' || kind === 'vendor' ? kind : undefined;
  const read = await coreApi(staff.token)
    .GET('/admin/scheduling/resources', { params: { query: filter ? { kind: filter } : {} } })
    .catch(() => null);
  const rows = read?.data ? calendarRows(read.data.resources) : null;
  return (
    <Page>
      <OpsHead
        title="Calendars"
        lede="The consultation pool, field staff and vendors’ crews: when each works, its time off and its bookings. Book someone on a calendar from its page."
        counts={rows ? [{ key: 'calendars', value: rows.length, label: 'calendars' }] : []}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard
        id="calendars"
        title="Calendars"
        toolbar={
          <nav aria-label="Whose" className="flex flex-wrap gap-2">
            <Link href="/scheduling" aria-current={filter ? undefined : 'page'}>
              All
            </Link>
            <Link
              href="/scheduling?kind=staff"
              aria-current={filter === 'staff' ? 'page' : undefined}
            >
              Staff
            </Link>
            <Link
              href="/scheduling?kind=vendor"
              aria-current={filter === 'vendor' ? 'page' : undefined}
            >
              Vendors
            </Link>
          </nav>
        }
      >
        {rows === null ? (
          <div className="p-5">
            <ErrorState title="Calendars did not load" body="Refresh the page in a moment." />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title="No calendars"
            body="Add one below, or a vendor sets its hours in Pro."
          />
        ) : (
          <TableScroll label={`Calendars: ${rows.length}`}>
            <table>
              <caption>Calendars: {rows.length}</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Whose</th>
                  <th scope="col">Takes</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-slot="calendar">
                    <td>
                      <Link href={`/scheduling/${r.id}`} className={ROW_LINK}>
                        {r.name}
                      </Link>
                    </td>
                    <td>
                      {r.kind} <code className={CODE}>{r.ref}</code>
                    </td>
                    <td>{r.skills}</td>
                    <td>
                      <Badge tone={r.active ? 'success' : 'neutral'}>
                        {r.active ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {can(staff, 'scheduling:manage') ? <NewCalendar /> : null}
    </Page>
  );
}
