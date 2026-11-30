// What holds a machine on its calendar (docs/design/equipment-rental.md I2): the bookings in
// `HOLDING` and the owner's blocks, as units taken for periods. Read under the machine's lock when
// a booking is confirmed; read without it for the availability a renter sees.
import type { Db, Tx } from '@platform/outbox';
import { and, eq, gt, inArray, lt, or } from 'drizzle-orm';
import { HOLDING, isLapsed, type Taking } from './rules';
import { rentalBlocks, rentalBookings } from './schema';

type Exec = Db | Tx;

/** Units taken of one machine in [from, to), at `now`, leaving out `exceptBooking`. */
export async function takingsOf(
  exec: Exec,
  equipmentId: string,
  from: Date,
  to: Date,
  now: Date,
  exceptBooking?: string,
): Promise<Taking[]> {
  const bookings = await exec
    .select()
    .from(rentalBookings)
    .where(
      and(
        eq(rentalBookings.equipmentId, equipmentId),
        inArray(rentalBookings.status, [...HOLDING]),
        lt(rentalBookings.startsAt, to),
        // A machine still out past its planned end holds its units until it is back.
        or(gt(rentalBookings.endsAt, from), eq(rentalBookings.status, 'on_hire')),
      ),
    );
  const blocks = await exec
    .select()
    .from(rentalBlocks)
    .where(
      and(
        eq(rentalBlocks.equipmentId, equipmentId),
        lt(rentalBlocks.startsAt, to),
        gt(rentalBlocks.endsAt, from),
      ),
    );
  const held = bookings
    .filter((b) => b.id !== exceptBooking && !isLapsed(b, now))
    .map((b) => ({
      startsAt: b.startsAt,
      // Out past its planned end, it is held until it is back: through the whole window.
      endsAt: b.status === 'on_hire' && b.endsAt < now ? (to > now ? to : now) : b.endsAt,
      units: b.quantity,
    }));
  return [
    ...held,
    ...blocks.map((b) => ({ startsAt: b.startsAt, endsAt: b.endsAt, units: b.units })),
  ];
}
