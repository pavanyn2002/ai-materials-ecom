// What equipment rental asks of other modules and of Payments (docs/design/equipment-rental.md §6;
// TX-06). Wired in src/rentals-wiring.ts, so this module imports no other module's internals.

/** An intent as Payments reports it, as much of it as a deposit needs. */
export interface DepositIntent {
  intentId: string;
  holdId: string;
  status: 'created' | 'captured' | 'expired';
  /** When Payments gives the intent up by itself: a deposit is never due after it. */
  expiresAt: Date;
  /** What the renter pays through: Payments' checkout details, passed on as they are. */
  checkout: Record<string, unknown>;
}

export interface RentalPorts {
  payments: {
    /** Opens the deposit's hold for a booking; replays by key (I5). */
    openDeposit(
      input: { renterRef: string; bookingId: string; amountPaise: bigint },
      key: string,
    ): Promise<DepositIntent>;
    /** The intent as it stands now. */
    intent(intentId: string): Promise<DepositIntent>;
    /** Gives an unpaid intent up; `INTENT_PAID` when it was paid meanwhile. */
    cancelIntent(intentId: string): Promise<void>;
    /** A refund of part of the held deposit to its source; replays by key (I5). */
    refund(holdId: string, amountPaise: bigint, reason: string, key: string): Promise<void>;
  };
  media: {
    /** Which of these files the person uploaded themselves, and may use as proof. */
    ownedFiles(userId: string, ids: readonly string[]): Promise<Set<string>>;
    /** Keeps them past the unclaimed-upload expiry once a record has been saved. */
    claimFiles(userId: string, ids: readonly string[]): Promise<void>;
  };
}
