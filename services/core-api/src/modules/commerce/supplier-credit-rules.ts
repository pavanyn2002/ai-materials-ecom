// Supplier-funded buyer credit's rules (docs/design/supplier-credit.md D6 to D13; TD-17):
// what an account owes and has available, whether a checkout fits, an entry's due day and standing,
// how a payment is allocated and an excess given back, and which reminder is owed on a day. Pure:
// the service reads and writes the rows. Money is whole paise as bigint, days are IST `yyyy-mm-dd`.
import type {
  CreditAccountStatus,
  CreditAllocation,
  CreditEntryStatus,
  CreditOverLimitStatus,
} from './schema-supplier-credit';

const DAY_MS = 86_400_000;

/** The money facts of one entry. */
export interface EntryMoney {
  amountPaise: bigint;
  reversedPaise: bigint;
  paidPaise: bigint;
}

/** D6: what is still owed on an entry: its amount less what was reversed and what was paid. */
export const owedOn = (e: EntryMoney): bigint => {
  const owed = e.amountPaise - e.reversedPaise - e.paidPaise;
  return owed > 0n ? owed : 0n;
};

/** D6: an account's exposure: the sum of what is owed on its entries. */
export const exposureOf = (entries: readonly EntryMoney[]): bigint =>
  entries.reduce((sum, e) => sum + owedOn(e), 0n);

/** D6: the limit less the exposure, never below zero. */
export const availableOf = (limitPaise: bigint, exposurePaise: bigint): bigint =>
  limitPaise > exposurePaise ? limitPaise - exposurePaise : 0n;

export type Capacity = { fits: true } | { fits: false; shortPaise: bigint };

/** D6: whether a checkout of this amount fits what is available. */
export const capacityFor = (availablePaise: bigint, amountPaise: bigint): Capacity =>
  amountPaise <= availablePaise
    ? { fits: true }
    : { fits: false, shortPaise: amountPaise - availablePaise };

/** An entry's stored state from its money: reversed away, paid in full, or still open. */
export function entryStatus(e: EntryMoney): CreditEntryStatus {
  if (e.reversedPaise >= e.amountPaise) return 'reversed';
  return e.reversedPaise + e.paidPaise >= e.amountPaise ? 'paid' : 'open';
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayMs(day: string): number {
  const m = DAY.exec(day);
  const ms = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : Number.NaN;
  if (Number.isNaN(ms)) throw new Error(`Not a day: ${day}`);
  return ms;
}

/** A day some days later (or earlier, when negative). */
export const addDays = (day: string, days: number): string =>
  new Date(dayMs(day) + days * DAY_MS).toISOString().slice(0, 10);

/** Whole days from one day to another (negative when the second is earlier). */
export const daysBetween = (from: string, to: string): number =>
  Math.round((dayMs(to) - dayMs(from)) / DAY_MS);

/** D8: an entry falls due its account's terms after the day the order was delivered in full. */
export const dueDay = (deliveredOn: string, termsDays: number): string =>
  addDays(deliveredOn, termsDays);

/** An entry's standing on a day: stored as paid or reversed, else read from its due day. */
export const STANDINGS = ['paid', 'reversed', 'disputed', 'not_due', 'due', 'overdue'] as const;
export type Standing = (typeof STANDINGS)[number];

/** The facts of an entry that decide its standing. */
export interface EntryStanding {
  status: CreditEntryStatus;
  disputed: boolean;
  dueOn: string | null;
}

/**
 * D8, D11: where an entry stands on a day. A disputed entry is not due and not overdue; one not
 * yet delivered has no day, so it is not due; the due day itself is due, the days after overdue.
 */
export function standingOf(e: EntryStanding, today: string): Standing {
  if (e.status !== 'open') return e.status;
  if (e.disputed) return 'disputed';
  if (e.dueOn === null || today < e.dueOn) return 'not_due';
  return today === e.dueOn ? 'due' : 'overdue';
}

/** D9: days past the due day; zero on or before it, and for an entry with no day. */
export const daysPastDue = (dueOn: string | null, today: string): number =>
  dueOn === null ? 0 : Math.max(0, daysBetween(dueOn, today));

/** D9's settings for one supplier. */
export interface OverdueRule {
  enabled: boolean;
  /** An entry is blocking once it is more than this many days past its due day. */
  graceDays: number;
}

/** D9, D11: whether an account's entries block a new order on credit today. */
export function overdueBlocks(
  entries: readonly (EntryStanding & EntryMoney)[],
  today: string,
  rule: OverdueRule,
): boolean {
  if (!rule.enabled) return false;
  return entries.some(
    (e) =>
      standingOf(e, today) === 'overdue' &&
      owedOn(e) > 0n &&
      daysPastDue(e.dueOn, today) > rule.graceDays,
  );
}

/** What an entry takes from a payment. */
export interface Open {
  id: string;
  /** What is owed on it now. */
  owedPaise: bigint;
  dueOn: string | null;
  createdAt: Date;
}

export interface Allocation {
  allocations: CreditAllocation[];
  unallocatedPaise: bigint;
}

/** D10: entries in the order a payment takes them: oldest due first, undelivered ones last. */
export function oldestFirst<T extends Pick<Open, 'id' | 'dueOn' | 'createdAt'>>(
  entries: readonly T[],
): T[] {
  return [...entries].sort((a, b) => {
    if (a.dueOn !== b.dueOn) {
      if (a.dueOn === null) return 1;
      if (b.dueOn === null) return -1;
      return a.dueOn < b.dueOn ? -1 : 1;
    }
    const byTime = a.createdAt.getTime() - b.createdAt.getTime();
    return byTime !== 0 ? byTime : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export type NamedProblem = 'unknown_entry' | 'duplicate_entry' | 'exceeds_owed' | 'exceeds_payment';

/** A named share the supplier gave for a payment: an entry and how much of the payment it takes. */
export interface Named {
  entryId: string;
  paise: bigint;
}

/** D10: the problem with the entries a payment was told to pay, or null when it is sound. */
export function namedProblem(
  amountPaise: bigint,
  entries: readonly Open[],
  named: readonly Named[],
): NamedProblem | null {
  const owed = new Map(entries.map((e) => [e.id, e.owedPaise]));
  const seen = new Set<string>();
  let total = 0n;
  for (const n of named) {
    if (!owed.has(n.entryId)) return 'unknown_entry';
    if (seen.has(n.entryId)) return 'duplicate_entry';
    seen.add(n.entryId);
    if (n.paise <= 0n || n.paise > owed.get(n.entryId)!) return 'exceeds_owed';
    total += n.paise;
  }
  return total > amountPaise ? 'exceeds_payment' : null;
}

/**
 * D10: how a payment is applied. Naming entries applies exactly those shares; without names it
 * pays the entries oldest due first. What no entry takes is left unallocated, kept on the account.
 */
export function allocate(
  amountPaise: bigint,
  entries: readonly Open[],
  named?: readonly Named[],
): Allocation {
  const allocations: CreditAllocation[] = [];
  let left = amountPaise;
  if (named && named.length > 0) {
    for (const n of named) {
      allocations.push({ entryId: n.entryId, paise: String(n.paise) });
      left -= n.paise;
    }
    return { allocations, unallocatedPaise: left };
  }
  for (const entry of oldestFirst(entries)) {
    if (left <= 0n) break;
    if (entry.owedPaise <= 0n) continue;
    const take = left < entry.owedPaise ? left : entry.owedPaise;
    allocations.push({ entryId: entry.id, paise: String(take) });
    left -= take;
  }
  return { allocations, unallocatedPaise: left };
}

/** A recorded payment's money that no entry has taken, as the next entry may take it (D10). */
export interface Unallocated {
  id: string;
  unallocatedPaise: bigint;
  allocations: CreditAllocation[];
}

/** What one payment now takes for an entry, and what it keeps unallocated. */
export interface Taken {
  id: string;
  takenPaise: bigint;
}

/**
 * D10: a new entry takes unallocated money, the oldest recorded payment first, up to what it owes.
 * Returns each payment's part; the payments are updated by `appliedTo`.
 */
export function takeUnallocated(
  owedPaise: bigint,
  payments: readonly Pick<Unallocated, 'id' | 'unallocatedPaise'>[],
): Taken[] {
  const taken: Taken[] = [];
  let left = owedPaise;
  for (const p of payments) {
    if (left <= 0n) break;
    if (p.unallocatedPaise <= 0n) continue;
    const part = left < p.unallocatedPaise ? left : p.unallocatedPaise;
    taken.push({ id: p.id, takenPaise: part });
    left -= part;
  }
  return taken;
}

/** The payment with an entry's share added to its allocations and taken from its unallocated. */
export function appliedTo(payment: Unallocated, entryId: string, paise: bigint): Unallocated {
  const at = payment.allocations.findIndex((a) => a.entryId === entryId);
  const allocations =
    at < 0
      ? [...payment.allocations, { entryId, paise: String(paise) }]
      : payment.allocations.map((a, i) =>
          i === at ? { entryId, paise: String(BigInt(a.paise) + paise) } : a,
        );
  return { ...payment, allocations, unallocatedPaise: payment.unallocatedPaise - paise };
}

/**
 * D12: an entry that was paid beyond what is left of it gives the excess back: taken from the
 * payments that paid it, the most recent first, and left unallocated on each. Returns the payments
 * that changed, and any part no payment could give back (never more than the entry was paid).
 */
export function giveBack(
  entryId: string,
  excessPaise: bigint,
  payments: readonly Unallocated[],
): { changed: Unallocated[]; leftPaise: bigint } {
  const changed: Unallocated[] = [];
  let left = excessPaise;
  for (const p of [...payments].reverse()) {
    if (left <= 0n) break;
    const share = p.allocations.find((a) => a.entryId === entryId);
    if (!share) continue;
    const held = BigInt(share.paise);
    const back = left < held ? left : held;
    changed.push({
      ...p,
      allocations:
        back === held
          ? p.allocations.filter((a) => a.entryId !== entryId)
          : p.allocations.map((a) =>
              a.entryId === entryId ? { entryId, paise: String(held - back) } : a,
            ),
      unallocatedPaise: p.unallocatedPaise + back,
    });
    left -= back;
  }
  return { changed, leftPaise: left };
}

/** D13: the offsets of one entry's reminders, validated: whole days around the due day, once each. */
export const MAX_OFFSETS = 10;
export const OFFSET_BOUND_DAYS = 365;

export function validOffsets(offsets: readonly number[]): boolean {
  return (
    offsets.length > 0 &&
    offsets.length <= MAX_OFFSETS &&
    new Set(offsets).size === offsets.length &&
    offsets.every((o) => Number.isInteger(o) && Math.abs(o) <= OFFSET_BOUND_DAYS)
  );
}

export interface ReminderPlan {
  /** The offset to send now, or null when none is owed. */
  send: number | null;
  /** Every offset now passed, sent or skipped: kept so none is sent twice or late. */
  passed: number[];
}

/**
 * D13: the reminder owed on a day for an entry due on `dueOn`. An offset is owed from its own day
 * (the due day plus the offset). Several passed and unsent (the sweep did not run, or the order was
 * delivered late) send only the latest, and all are marked, so none arrives stale or twice.
 */
export function reminderPlan(
  dueOn: string,
  today: string,
  offsets: readonly number[],
  sent: readonly number[],
): ReminderPlan {
  const passed = [...offsets].filter((o) => addDays(dueOn, o) <= today).sort((a, b) => a - b);
  const unsent = passed.filter((o) => !sent.includes(o));
  return { send: unsent.length > 0 ? unsent[unsent.length - 1]! : null, passed };
}

/** D7: who decides an over-limit approval, as the supplier's setting names them. */
export type OverLimitApprover = 'owner' | 'money' | 'nobody';
export const OVER_LIMIT_APPROVERS = ['owner', 'money', 'nobody'] as const;

/** What the signed-in member of the supplier has: an owner's role, and `org:money:manage`. */
export interface Decider {
  isOwner: boolean;
  canManageMoney: boolean;
}

export function mayDecide(approver: OverLimitApprover, who: Decider): boolean {
  if (approver === 'nobody') return false;
  return approver === 'owner' ? who.isOwner : who.canManageMoney;
}

/** The facts of an over-limit approval that decide whether it can be used. */
export interface OverLimitFacts {
  status: CreditOverLimitStatus;
  amountPaise: bigint;
  expiresAt: Date | null;
}

/** D7: an approved approval past its hours is expired, whatever its row still says. */
export function overLimitStatus(row: OverLimitFacts, now: Date): CreditOverLimitStatus {
  return row.status === 'approved' && row.expiresAt !== null && row.expiresAt <= now
    ? 'expired'
    : row.status;
}

/** D7, SC5: one checkout of at most the approved amount, within its hours, once. */
export function overLimitUsable(row: OverLimitFacts, amountPaise: bigint, now: Date): boolean {
  return overLimitStatus(row, now) === 'approved' && amountPaise <= row.amountPaise;
}

/** D3: whether an account takes a new order now. */
export const takesOrders = (status: CreditAccountStatus): boolean => status === 'active';

/** Q7: the buyer's acceptance of the terms in force, when the supplier asks for one. */
export function termsAccepted(
  account: { termsVersion: number; acceptedVersion: number | null },
  required: boolean,
): boolean {
  return !required || account.acceptedVersion === account.termsVersion;
}
