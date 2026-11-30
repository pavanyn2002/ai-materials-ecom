// What every rental service shares: its dependencies, who acts, and the audit row written in the
// change's transaction (docs/design/equipment-rental.md §5). No audit row holds a site address or a
// note.
import { writeAudit } from '@platform/db-kit';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import type { SettingsReader } from '../settings';
import type { RentalPorts } from './ports';
import { RENTALS_ENABLED } from './settings';

export interface Actor {
  type: 'user' | 'staff' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}

export const SYSTEM: Actor = { type: 'system' };

export interface RentalsContext {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: RentalPorts;
}

/** The scope a machine's owner's own settings are read in. */
export const ownerScope = (ownerOrgId: string) => `party:${ownerOrgId}`;

/** I1: whether this owner may list and take bookings now. */
export const isEnabled = (ctx: RentalsContext, ownerOrgId: string, at = ctx.clock.now()) =>
  ctx.settings.at(RENTALS_ENABLED, at, ownerScope(ownerOrgId));

export function audit(
  ctx: RentalsContext,
  tx: Tx,
  actor: Actor,
  action: string,
  aggregate: { type: string; id: string },
  after?: unknown,
): Promise<string> {
  return writeAudit(
    tx,
    {
      actor: { type: actor.type, ...(actor.id ? { id: actor.id } : {}) },
      action: `rentals.${action}`,
      aggregate,
      ...(after === undefined ? {} : { after }),
      ...(actor.requestId ? { requestId: actor.requestId } : {}),
    },
    ctx.clock,
  );
}
