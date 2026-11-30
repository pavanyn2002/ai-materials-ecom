// Equipment rental's routes (docs/design/equipment-rental.md §4): the owner's, the renter's and
// Ops'.
import type { ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import type { SettingsReader } from '../settings';
import { writeLimit } from './limit';
import { registerAdminRoutes } from './routes-admin';
import { registerOwnerRoutes } from './routes-owner';
import { registerRenterRoutes } from './routes-renter';
import type { Rentals } from './service';

export function registerRentalRoutes(
  app: ZodApp,
  deps: { db: Db; clock: Clock; settings: SettingsReader; rentals: Rentals },
): void {
  const rateLimit = writeLimit(deps.settings);
  registerOwnerRoutes(app, deps.rentals, rateLimit);
  registerRenterRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    rentals: deps.rentals,
    rateLimit,
  });
  registerAdminRoutes(app, deps.rentals, rateLimit);
}
