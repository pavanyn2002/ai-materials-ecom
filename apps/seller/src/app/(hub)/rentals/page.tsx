// Machines for hire (equipment-rental.md §4; TX-06 screens): the business's machines with their
// state and rates, and the bookings made of them, those waiting for the owner first. A machine or
// a booking opens on its own page. Members see everything; owners add and change.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_SUB,
  Done,
  EmptyState,
  HubHead,
  ListCard,
  NotDone,
  Page,
  ROW_LINK,
  StateBadge,
  TABLE,
  TableBox,
  hubCta,
} from '../../../components/ds';
import { moment, rupees } from '../../../lib/format';
import {
  BOOKING_STATE,
  errorOf,
  kindLabel,
  MACHINE_STATE,
  noticeOf,
  OWNER_TURN,
  ratesText,
  type Booking,
} from '../../../lib/rentals';
import { coreApi, requireSeller } from '../../../lib/session';

export const metadata: Metadata = { title: 'Machines for hire' };

type Search = Promise<{ notice?: string; error?: string }>;

/** The owner's turn first, then by start. */
const ordered = (bookings: readonly Booking[]) =>
  [...bookings].sort(
    (a, b) =>
      Number(OWNER_TURN.includes(b.status)) - Number(OWNER_TURN.includes(a.status)) ||
      a.startsAt.localeCompare(b.startsAt),
  );

export default async function RentalsPage({ searchParams }: { searchParams: Search }) {
  const search = await searchParams;
  const seller = await requireSeller('/rentals');
  const api = coreApi(seller.token);
  const path = { params: { path: { orgId: seller.org.id } } };
  const [machinesRead, bookingsRead] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/rentals/equipment', path),
    api.GET('/v1/orgs/{orgId}/rentals/bookings', path),
  ]);
  const machines = machinesRead.data?.equipment ?? [];
  const titles = new Map(machines.map((m) => [m.id, m.title]));
  const bookings = ordered(bookingsRead.data?.bookings ?? []);
  const loaded = machinesRead.data && bookingsRead.data;
  return (
    <Page>
      <HubHead
        title="Machines for hire"
        lede="List machines with rates by the hour, day or month. Renters ask for them; you confirm, take a deposit through us, hand over and take back with photos."
      >
        {seller.isOwner ? (
          <Link href="/rentals/new" className={hubCta('brand')}>
            Add a machine
          </Link>
        ) : null}
      </HubHead>
      <Done text={noticeOf(search.notice)} />
      <NotDone text={errorOf(search.error) ?? (loaded ? undefined : 'Machines did not load.')} />
      {machines.length === 0 ? (
        <EmptyState title="No machines yet">
          Add a machine, set its rates and list it: renters then find it.
        </EmptyState>
      ) : (
        <ListCard id="machines" title="Your machines">
          <TableBox label="Your machines" className="border-0">
            <table className={TABLE.table}>
              <caption className={TABLE.caption}>Your machines</caption>
              <thead>
                <tr>
                  <th scope="col" className={TABLE.th}>
                    Machine
                  </th>
                  <th scope="col" className={TABLE.th}>
                    Rates
                  </th>
                  <th scope="col" className={TABLE.th}>
                    State
                  </th>
                </tr>
              </thead>
              <tbody>
                {machines.map((m) => (
                  <tr key={m.id}>
                    <td className={TABLE.td}>
                      <Link href={`/rentals/machines/${m.id}`} className={ROW_LINK}>
                        {m.title}
                      </Link>
                      <span className={CELL_SUB}>
                        {kindLabel(m.kind)} · {m.units} {m.units === 1 ? 'unit' : 'units'}
                        {m.city ? ` · ${m.city}` : ''}
                      </span>
                    </td>
                    <td className={TABLE.td}>{ratesText(m)}</td>
                    <td className={TABLE.td}>
                      <StateBadge tone={MACHINE_STATE[m.status].tone}>
                        {MACHINE_STATE[m.status].label}
                      </StateBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        </ListCard>
      )}
      {bookings.length > 0 ? (
        <ListCard id="bookings" title="Bookings">
          <TableBox label="Bookings" className="border-0">
            <table className={TABLE.table}>
              <caption className={TABLE.caption}>Bookings</caption>
              <thead>
                <tr>
                  <th scope="col" className={TABLE.th}>
                    Booking
                  </th>
                  <th scope="col" className={TABLE.th}>
                    State
                  </th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((b) => (
                  <tr key={b.id} data-slot="rental-booking">
                    <td className={TABLE.td}>
                      <Link href={`/rentals/bookings/${b.id}`} className={ROW_LINK}>
                        {titles.get(b.equipmentId) ?? 'A machine'}
                      </Link>
                      <span className={CELL_SUB}>
                        {moment(b.startsAt)} to {moment(b.endsAt)} · {b.quantity}{' '}
                        {b.quantity === 1 ? 'unit' : 'units'} · {rupees(b.quote.rentPaise)}
                      </span>
                    </td>
                    <td className={TABLE.td}>
                      <StateBadge tone={BOOKING_STATE[b.status].tone} wrap>
                        {BOOKING_STATE[b.status].label}
                      </StateBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        </ListCard>
      ) : null}
    </Page>
  );
}
