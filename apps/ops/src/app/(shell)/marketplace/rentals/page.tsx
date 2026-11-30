// Equipment hire (docs/design/equipment-rental.md §4; TX-06 screens): the disputes waiting for Ops
// first, then every booking of every owner by its state. A booking opens on its own page, where a
// dispute is decided. Read with `commerce:read`; owners and renters run their bookings in their
// own apps.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  HINT,
  ListCard,
  OpsHead,
  Page,
  ROW_LINK,
  cn,
  opsCta,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, ErrorState, TableScroll } from '../../../../components/kit';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { BOOKING_STATE, BOOKING_STATUSES, statusOf } from '../../../../lib/rentals';
import { can, coreApi, requireStaff } from '../../../../lib/server';

export const metadata: Metadata = { title: 'Equipment hire' };

export default async function RentalsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const status = statusOf(one(query.status));
  const api = coreApi(staff.token);
  const [listed, open] = await Promise.all([
    api
      .GET('/admin/rentals/bookings', { params: { query: status ? { status } : {} } })
      .catch(() => null),
    api.GET('/admin/rentals/disputes').catch(() => null),
  ]);
  const bookings = listed?.data ? listed.data.bookings : null;
  const disputes = open?.data ? open.data.disputes : null;
  return (
    <Page>
      <OpsHead
        title="Equipment hire"
        lede="Machines owners hire out and the bookings renters make. The platform holds only the deposit; when a renter disputes the owner’s damage claim, Ops decide how much of it the owner keeps."
        counts={
          disputes ? [{ key: 'disputes', value: disputes.length, label: 'disputes to decide' }] : []
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard id="disputes" title="Disputes to decide">
        {disputes === null ? (
          <div className="p-5">
            <ErrorState title="Disputes did not load" body="Refresh the page in a moment." />
          </div>
        ) : disputes.length === 0 ? (
          <EmptyState title="None" body="No renter disputes a claim just now." />
        ) : (
          <TableScroll label={`Disputes: ${disputes.length}`}>
            <table>
              <caption>Disputes: {disputes.length}</caption>
              <thead>
                <tr>
                  <th scope="col">Booking</th>
                  <th scope="col">The renter says</th>
                  <th scope="col" data-align="end">
                    Raised (IST)
                  </th>
                </tr>
              </thead>
              <tbody>
                {disputes.map((d) => (
                  <tr key={d.id} data-slot="rental-dispute">
                    <td>
                      <Link href={`/marketplace/rentals/${d.bookingId}`} className={ROW_LINK}>
                        <code className={CODE}>{d.bookingId}</code>
                      </Link>
                    </td>
                    <td>{d.reason}</td>
                    <td data-align="end">{moment(d.raisedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      <ListCard
        id="bookings"
        title="Bookings"
        toolbar={
          <nav aria-label="State" className="flex flex-wrap gap-2">
            <Link
              href="/marketplace/rentals"
              className={opsCta(status ? 'ghost' : 'outline')}
              aria-current={status ? undefined : 'page'}
            >
              Every state
            </Link>
            {BOOKING_STATUSES.map((s) => (
              <Link
                key={s}
                href={`/marketplace/rentals?status=${s}`}
                className={opsCta(s === status ? 'outline' : 'ghost')}
                aria-current={s === status ? 'page' : undefined}
              >
                {BOOKING_STATE[s].label}
              </Link>
            ))}
          </nav>
        }
      >
        {bookings === null ? (
          <div className="p-5">
            <ErrorState title="Bookings did not load" body="Refresh the page in a moment." />
          </div>
        ) : bookings.length === 0 ? (
          <EmptyState title="None" body="No booking is in this state." />
        ) : (
          <TableScroll label={`Bookings: ${bookings.length}`}>
            <table>
              <caption>Bookings: {bookings.length}</caption>
              <thead>
                <tr>
                  <th scope="col">Booking</th>
                  <th scope="col">Period (IST)</th>
                  <th scope="col">State</th>
                  <th scope="col" data-align="end">
                    Deposit
                  </th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => (
                  <tr key={b.id} data-slot="rental-booking">
                    <td>
                      <Link href={`/marketplace/rentals/${b.id}`} className={ROW_LINK}>
                        <code className={CODE}>{b.id}</code>
                      </Link>
                      <p className={cn(HINT, 'mt-1')}>
                        {b.quantity} {b.quantity === 1 ? 'unit' : 'units'} of{' '}
                        <code className={CODE}>{b.equipmentId}</code>
                      </p>
                    </td>
                    <td>
                      {moment(b.startsAt)} to {moment(b.endsAt)}
                    </td>
                    <td>
                      <Badge tone={BOOKING_STATE[b.status].tone}>
                        {BOOKING_STATE[b.status].label}
                      </Badge>
                    </td>
                    <td data-align="end">{rupees(b.deposit.amountPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
