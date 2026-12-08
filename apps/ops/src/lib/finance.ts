// Finance's rules behind the screens (ops-finance.md §3): who may decide an item waiting for a
// second person (F1), a manual entry's lines as staff type them, India days as instants for the
// ledger export, and the periods the forms start on. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import { paiseFromRupees } from './money';

type Status = { label: string; tone: Tone };

export const HOLD_STATUS: Record<string, Status> = {
  requested: { label: 'Waiting for payment', tone: 'neutral' },
  held: { label: 'Held', tone: 'info' },
  releasing: { label: 'Releasing', tone: 'warning' },
  released: { label: 'Released', tone: 'success' },
  refunding: { label: 'Refunding', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  void: { label: 'Void', tone: 'neutral' },
};

export const PAYOUT_STATUS: Record<string, Status> = {
  pending: { label: 'Pending', tone: 'neutral' },
  instructed: { label: 'Sent to the aggregator', tone: 'info' },
  settled: { label: 'Settled', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
};

export const REFUND_STATUS: Record<string, Status> = {
  awaiting_approval: { label: 'Waiting for a second approver', tone: 'warning' },
  requested: { label: 'Requested', tone: 'neutral' },
  instructed: { label: 'Sent to the aggregator', tone: 'info' },
  completed: { label: 'Completed', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  rejected: { label: 'Rejected', tone: 'neutral' },
};

/**
 * Whether a payout is still on its way (FI-07): `pending` waits to be sent and `instructed` waits
 * for the aggregator to settle it. Both end without anyone acting, so the screen reads itself
 * again while one shows.
 */
export const payoutInFlight = (payout: { status: string }): boolean =>
  payout.status === 'pending' || payout.status === 'instructed';

/**
 * Whether a refund is still on its way: asked for and not yet completed or failed at the
 * aggregator. One waiting for a second approver waits for a person, not for the aggregator.
 */
export const refundInFlight = (refund: { status: string }): boolean =>
  refund.status === 'requested' || refund.status === 'instructed';

/** A status in words; one Payments adds later shows as itself until it is named here. */
export const statusOf = (map: Record<string, Status>, status: string): Status =>
  map[status] ?? { label: status, tone: 'neutral' };

type Wire = { amountPaise: string };

export interface HoldSplit {
  /** The platform paid part of the order for a promotion. */
  promoted: boolean;
  customerPaidPaise: string;
  /** What the customer paid and has not had back: the most a refund sends to source. */
  paidLeftPaise: string;
  /** What of the platform's contribution has not gone back to it. */
  contributionLeftPaise: string;
}

/**
 * A hold as the customer and the platform paid into it (promotions.md §5, P5). Payments refuses a
 * refund to source above what the customer paid and has not had back (REFUND_EXCEEDS_PAID), and
 * a contribution back above what is left of it (CONTRIBUTION_EXCEEDS_HOLD).
 */
export function holdSplit(hold: {
  amount: Wire;
  refunded: Wire;
  contribution: Wire;
  contributionReturned: Wire;
}): HoldSplit {
  const amount = BigInt(hold.amount.amountPaise);
  const contribution = BigInt(hold.contribution.amountPaise);
  const returned = BigInt(hold.contributionReturned.amountPaise);
  const refundedToSource = BigInt(hold.refunded.amountPaise) - returned;
  const atLeastZero = (paise: bigint) => (paise > 0n ? paise : 0n).toString();
  return {
    promoted: contribution > 0n,
    customerPaidPaise: atLeastZero(amount - contribution),
    paidLeftPaise: atLeastZero(amount - contribution - refundedToSource),
    contributionLeftPaise: atLeastZero(contribution - returned),
  };
}

/** A customer, purpose or payee reference typed into a filter, as Payments takes it. */
export const isRef = (value: string) => /^[A-Za-z0-9_:.-]{1,64}$/.test(value);

/** A dispute's reference: its id in Support or the aggregator. */
export const isDisputeRef = (value: string) => /^[A-Za-z0-9_-]{1,64}$/.test(value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The Idempotency-Key a form carries: one per render, so a double submit is one request. */
export const isIdempotencyKey = (value: string) => UUID.test(value);

/**
 * F1: what the signed-in person may do with a refund or manual entry awaiting approval. The
 * requester never decides their own (Payments refuses it with MAKER_CHECKER; the screen never
 * offers it); anyone else decides only with the permission.
 */
export type Approval = 'decide' | 'own' | 'view';

export function approvalFor(
  requestedBy: string,
  staffUserId: string,
  mayDecide: boolean,
): Approval {
  if (requestedBy === staffUserId) return 'own';
  return mayDecide ? 'decide' : 'view';
}

/**
 * What the signed-in person may do about retrying a payout (SVC-8): a retry sends money again,
 * so one Finance person asks and another approves. `ask` on a failed payout no one has asked
 * about; once asked, the asker sees theirs as `own`, others `decide` (or `view` without the
 * permission). `none` for a payout that is not failed.
 */
export type RetryAction = 'ask' | Approval | 'none';

export function retryFor(
  payout: { status: string; retryRequestedBy: string | null },
  staffUserId: string,
  mayRetry: boolean,
): RetryAction {
  if (payout.status !== 'failed') return 'none';
  if (payout.retryRequestedBy) return approvalFor(payout.retryRequestedBy, staffUserId, mayRetry);
  return mayRetry ? 'ask' : 'none';
}

export const ENTRY_KINDS = ['adjustment', 'tax_remittance', 'reversal', 'write_off'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const isEntryKind = (value: string): value is EntryKind =>
  (ENTRY_KINDS as readonly string[]).includes(value);

/** An entry's lines with each account's name from the chart (`/v1/ledger/accounts`) where known. */
export function namedLines<L extends { account: string }>(
  lines: readonly L[],
  accounts: readonly { code: string; name: string }[],
): (L & { accountName: string | undefined })[] {
  const names = new Map(accounts.map((account) => [account.code, account.name]));
  return lines.map((line) => ({ ...line, accountName: names.get(line.account) }));
}

export const ENTRY_KIND_LABEL: Record<string, string> = {
  adjustment: 'Adjustment',
  tax_remittance: 'Tax remittance',
  reversal: 'Reversal',
  write_off: 'Write-off',
};

/** One line of the propose form, as typed: an account, an optional party, a debit or a credit. */
export interface LineInput {
  account: string;
  partyRef: string;
  debit: string;
  credit: string;
}

/** A line as Payments takes it: signed paise, + for a debit and − for a credit. */
export interface EntryLine {
  account: string;
  partyRef?: string;
  amountPaise: string;
  role: 'debit' | 'credit';
}

export type LinesError = 'entry_lines_few' | 'entry_lines_many' | 'entry_line' | 'entry_unbalanced';

export interface LinesCheck {
  lines: EntryLine[];
  debitPaise: bigint;
  creditPaise: bigint;
  /** The first problem; null when the lines can be proposed. */
  error: LinesError | null;
}

/** Payments' limit on an entry's lines. */
export const MAX_LINES = 50;
const ACCOUNT = /^[a-z0-9_]{1,64}$/;
const PARTY = /^[A-Za-z0-9_]{1,64}$/;

const blank = (row: LineInput) =>
  !row.account && !row.partyRef.trim() && !row.debit.trim() && !row.credit.trim();

/**
 * The typed lines as a balanced entry (payments-ledger.md I1): untouched rows dropped, at least two
 * lines, each with a known-looking account and exactly one positive amount, debits equal to
 * credits. Totals cover the valid lines, so the form can show them while it is being filled in.
 */
export function entryLines(rows: readonly LineInput[]): LinesCheck {
  const filled = rows.filter((row) => !blank(row));
  const lines: EntryLine[] = [];
  let debitPaise = 0n;
  let creditPaise = 0n;
  let error: LinesError | null = null;
  for (const row of filled) {
    const debit = row.debit.trim();
    const credit = row.credit.trim();
    const party = row.partyRef.trim();
    const paise = paiseFromRupees(debit || credit);
    const oneSide = (debit === '') !== (credit === '');
    if (!ACCOUNT.test(row.account) || !oneSide || !paise || (party && !PARTY.test(party))) {
      error ??= 'entry_line';
      continue;
    }
    if (debit) debitPaise += BigInt(paise);
    else creditPaise += BigInt(paise);
    lines.push({
      account: row.account,
      ...(party ? { partyRef: party } : {}),
      amountPaise: debit ? paise : `-${paise}`,
      role: debit ? 'debit' : 'credit',
    });
  }
  if (filled.length < 2) error = 'entry_lines_few';
  else if (filled.length > MAX_LINES) error = 'entry_lines_many';
  else if (!error && debitPaise !== creditPaise) error = 'entry_unbalanced';
  return { lines, debitPaise, creditPaise, error };
}

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;
/** The export's longest period, as Payments enforces it: a year, 366 days with a leap day. */
export const MAX_PERIOD_DAYS = 366;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Midnight in India at the start of a `YYYY-MM-DD` day, as an instant; null if no such day. */
export function istDayStart(day: string): Date | null {
  const match = DAY.exec(day.trim());
  if (!match) return null;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const utc = new Date(Date.UTC(year, month - 1, date));
  if (utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== date) return null;
  return new Date(utc.getTime() - IST_OFFSET_MS);
}

export const isDay = (day: string) => istDayStart(day) !== null;

/**
 * India days `from` to `to`, both included, as the export's instants [from, to); null when either
 * is not a day, `to` is before `from`, or the period is longer than a year.
 */
export function exportPeriod(from: string, to: string): { from: string; to: string } | null {
  const start = istDayStart(from);
  const last = istDayStart(to);
  if (!start || !last) return null;
  const end = last.getTime() + DAY_MS;
  if (end <= start.getTime() || end - start.getTime() > MAX_PERIOD_DAYS * DAY_MS) return null;
  return { from: start.toISOString(), to: new Date(end).toISOString() };
}

/** `YYYY-MM-DD` in India, `days` from now (negative for the past). */
export function istDay(now: Date, days = 0): string {
  return new Date(now.getTime() + IST_OFFSET_MS + days * DAY_MS).toISOString().slice(0, 10);
}

/** The month before this one in India, `YYYY-MM`: the GSTR-8 being prepared. */
export function lastIstMonth(now: Date): string {
  const today = istDay(now);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (month: string) => MONTH.test(month);

/** The financial year (`2026-27`) and TDS quarter (1 = April–June) a moment falls in, in India. */
export function istQuarter(now: Date): { fy: string; quarter: number } {
  const today = istDay(now);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  const quarter = month >= 4 ? Math.floor((month - 4) / 3) + 1 : 4;
  return { fy: `${start}-${String((start + 1) % 100).padStart(2, '0')}`, quarter };
}

/** A financial year as Payments takes it: `2026-27`, the second year following the first. */
export function isFinancialYear(fy: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(fy);
  return match !== null && (Number(match[1]) + 1) % 100 === Number(match[2]);
}

export const isQuarter = (quarter: string) => /^[1-4]$/.test(quarter);

/**
 * The instant a TDS quarter of a financial year starts, midnight in India (Q1 on 1 April, Q4 on
 * 1 January): the date its return's and certificates' names are read at (TC-02).
 */
export function quarterStart(fy: string, quarter: number): Date {
  const first = Number(fy.slice(0, 4));
  const day =
    quarter === 4
      ? `${first + 1}-01-01`
      : `${first}-${String(quarter * 3 + 1).padStart(2, '0')}-01`;
  return istDayStart(day)!;
}
