// The credit book (docs/design/supplier-credit.md §12; TD-17): what a buying business owes a
// supplier on its credit account, as dated movements each naming the record it comes from. Pure:
// each kind's sign, a period's statement with running balances (CB2), the book's balance from the
// rows that decide credit (CB1), what a reversal moves, and a payment's day. The ledger writes the
// movements; the statement service reads them.

/** CB: `drawn` and `payment_reversed` add to what is owed; `given_back` and `paid` take from it. */
export const BOOK_KINDS = ['drawn', 'given_back', 'paid', 'payment_reversed'] as const;
export type BookKind = (typeof BOOK_KINDS)[number];

const ADDS: readonly BookKind[] = ['drawn', 'payment_reversed'];

/** A positive amount signed as its kind moves the book. */
export function signedFor(kind: BookKind, paise: bigint): bigint {
  if (paise <= 0n) throw new Error(`a ${kind} movement is an amount above zero`);
  return ADDS.includes(kind) ? paise : -paise;
}

export type BookTotals = Record<BookKind, bigint>;

export const emptyBookTotals = (): BookTotals => ({
  drawn: 0n,
  given_back: 0n,
  paid: 0n,
  payment_reversed: 0n,
});

export interface BookMovement {
  kind: BookKind;
  /** Signed: + adds to what the buyer owes. */
  amountPaise: bigint;
  occurredAt: Date;
}

export interface BookStatement<M extends BookMovement> {
  openingPaise: bigint;
  totals: BookTotals;
  closingPaise: bigint;
  /** The movements in the order given, each with the balance after it. */
  lines: (M & { balancePaise: bigint })[];
}

/**
 * CB2: a period's statement from its opening and its movements (oldest first): each line's
 * running balance, the totals by kind and the closing balance; opening + totals = closing.
 */
export function bookStatement<M extends BookMovement>(
  openingPaise: bigint,
  movements: readonly M[],
): BookStatement<M> {
  const totals = emptyBookTotals();
  let running = openingPaise;
  const lines = movements.map((m) => {
    totals[m.kind] += m.amountPaise;
    running += m.amountPaise;
    return { ...m, balancePaise: running };
  });
  return { openingPaise, totals, closingPaise: running, lines };
}

/** Movements before an instant (the opening's) and from it on (the period's). */
export function splitAt<M extends BookMovement>(
  movements: readonly M[],
  start: Date,
): { before: M[]; inside: M[] } {
  return {
    before: movements.filter((m) => m.occurredAt < start),
    inside: movements.filter((m) => m.occurredAt >= start),
  };
}

export interface EntryAmounts {
  amountPaise: bigint;
  reversedPaise: bigint;
  paidPaise: bigint;
}

const owed = (e: EntryAmounts) => e.amountPaise - e.reversedPaise - e.paidPaise;

/** CB1: what is owed on the account's orders less what is paid ahead: the book's balance. */
export function bookBalanceOf(entries: readonly EntryAmounts[], unallocatedPaise: bigint): bigint {
  return entries.reduce((acc, e) => acc + owed(e), 0n) - unallocatedPaise;
}

/**
 * What a reversal (D12) moves the book by: the change in what is owed on the order less what of its
 * payments went back to paid ahead. Never above zero.
 */
export function givenBackPaise(
  before: EntryAmounts,
  after: EntryAmounts,
  toPaidAheadPaise: bigint,
): bigint {
  return owed(after) - owed(before) - toPaidAheadPaise;
}

/** A payment is dated at the start of the IST day the supplier says it received it. */
export const paymentDatedAt = (receivedOn: string): Date =>
  new Date(`${receivedOn}T00:00:00+05:30`);
