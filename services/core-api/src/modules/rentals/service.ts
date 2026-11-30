// Equipment rental, assembled (docs/design/equipment-rental.md; TX-06): machines and their
// calendar, bookings with a deposit, and the hire's handover, return and settlement.
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import type { SettingsReader } from '../settings';
import { createBookings } from './bookings';
import type { RentalsContext } from './context';
import { createDeposits } from './deposits';
import { createEquipment } from './equipment';
import { createLifecycle } from './lifecycle';
import type { RentalPorts } from './ports';

export interface RentalsDeps {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: RentalPorts;
}

export function createRentals(deps: RentalsDeps) {
  const ctx: RentalsContext = deps;
  const equipment = createEquipment(ctx);
  const deposits = createDeposits(ctx);
  const bookings = createBookings(ctx, deposits, equipment.listed);
  const lifecycle = createLifecycle(ctx, deposits);
  return { equipment, bookings, lifecycle, deposits };
}

export type Rentals = ReturnType<typeof createRentals>;
