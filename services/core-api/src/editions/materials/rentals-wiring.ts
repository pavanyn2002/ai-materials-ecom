// Equipment rental (docs/design/equipment-rental.md, TX-06). Wired by the composition root
// (app.ts). Reaches Payments for a booking's deposit and Media for proof photos, both when
// called; no other module reads rentals' tables.
import type { ZodApp } from '@platform/http';
import { createRentals, registerRentalRoutes, type RentalPorts } from '../../modules/rentals';
import type { Wiring } from '../../module-bag';

/** What rentalsCore adds to the module bag. */
export interface RentalsCoreModules {
  rentals: ReturnType<typeof createRentals>;
}

export function rentalsCore({ deps, m }: Wiring): RentalsCoreModules {
  const payments = deps.milestonePayments;
  const ports: RentalPorts = {
    payments: {
      // The hold purpose is `order` with the booking's own `rqb_` reference, which every consumer
      // of that purpose skips (design §6, Q2).
      async openDeposit(input, key) {
        const intent = await payments.createIntent(
          {
            customerRef: input.renterRef,
            purpose: 'order',
            purposeRef: input.bookingId,
            amountPaise: input.amountPaise,
          },
          key,
        );
        return {
          intentId: intent.intentId,
          holdId: intent.holdId,
          status: intent.status,
          expiresAt: intent.expiresAt,
          checkout: intent.checkout,
        };
      },
      async intent(intentId) {
        const intent = await payments.intent(intentId);
        return {
          intentId: intent.intentId,
          holdId: intent.holdId,
          status: intent.status,
          expiresAt: intent.expiresAt,
          checkout: intent.checkout,
        };
      },
      cancelIntent: (intentId) => payments.cancelIntent(intentId),
      async refund(holdId, amountPaise, reason, key) {
        await payments.refund(holdId, amountPaise, reason, key);
      },
    },
    media: {
      ownedFiles: (userId, ids) => m.media.attachmentsOf(userId, ids),
      claimFiles: (userId, ids) => m.media.claimAttachments(userId, ids),
    },
  };
  return {
    rentals: createRentals({ db: deps.db, clock: deps.clock, settings: deps.settings, ports }),
  };
}

export function rentalsRoutes(app: ZodApp, { deps, m }: Wiring): void {
  registerRentalRoutes(app, {
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    rentals: m.rentals,
  });
}
