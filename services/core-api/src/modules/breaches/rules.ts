// Personal-data breach rules (docs/design/dpdp-loose-ends.md §2, §6): what a breach affected,
// the notices it owes and their clocks, when a clock is overdue, the register's order and when a
// breach may close. Pure, so tested without a database. An engineering reading of the DPDP Act 2023
// s.8(6) and the DPDP Rules 2025 r.7, not legal advice.

/** B1: what kind of personal data a breach touched (the runbook's data map, §4). */
export const DATA_CATEGORIES = [
  'contact',
  'identity',
  'address',
  'financial',
  'kyc',
  'messages',
  'photos',
  'location',
  'credentials',
  'other',
] as const;
export type DataCategory = (typeof DATA_CATEGORIES)[number];

/** B1: whose data: the kinds of people, never their names. */
export const PRINCIPAL_KINDS = ['customers', 'vendors', 'sellers', 'staff', 'leads'] as const;
export type PrincipalKind = (typeof PRINCIPAL_KINDS)[number];

export const BREACH_STATUSES = ['open', 'closed'] as const;
export type BreachStatus = (typeof BREACH_STATUSES)[number];

/** B4: a step taken, in the runbook's order. */
export const STEP_KINDS = [
  'contain',
  'evidence',
  'assess',
  'remediate',
  'notify_other',
  'other',
] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/**
 * B2: the notices r.7 asks for. The Board's intimation without delay (r.7(2)(a)) and its detailed
 * report within 72 hours (r.7(2)(b)); each affected data principal without delay (r.7(1)).
 */
export const NOTICE_KINDS = ['board_intimation', 'board_report', 'principals'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

/** B3: a notice was given, or counsel decided it is not owed (with the reason as its text). */
export const NOTICE_OUTCOMES = ['sent', 'not_owed'] as const;
export type NoticeOutcome = (typeof NOTICE_OUTCOMES)[number];

/** A clock as the register shows it, now. */
export const CLOCK_STATES = ['due', 'overdue', 'sent', 'sent_late', 'not_owed'] as const;
export type ClockState = (typeof CLOCK_STATES)[number];

/** The shipped hours (the settings' defaults). CA/lawyer to confirm each. */
export const INTIMATION_HOURS = 24;
export const REPORT_HOURS = 72;
export const PRINCIPAL_HOURS = 72;

export const MAX_TITLE = 200;
export const MAX_SUMMARY = 4000;
export const MAX_NOTE = 2000;
export const MAX_CHANNEL = 200;
export const MAX_REFERENCE = 200;
export const MAX_NOTICE_BODY = 8000;
export const MIN_NOTICE_BODY = 20;
export const MAX_AFFECTED = 1_000_000_000;
export const SWEEP_BATCH = 100;
export const CLOSED_LIMIT = 100;
export const OPEN_LIMIT = 500;
/** A time this far ahead of the clock is a mistake, not clock skew. */
export const FUTURE_SKEW_MS = 5 * 60_000;

const HOUR_MS = 3_600_000;

export interface ClockHours {
  intimation: number;
  report: number;
  principals: number;
}

export interface Clocks {
  intimationDueAt: Date;
  reportDueAt: Date;
  principalsDueAt: Date;
}

/** B2: every clock runs from when the platform became aware, by the hours in force then. */
export function clocksFrom(awareAt: Date, hours: ClockHours): Clocks {
  const after = (h: number) => new Date(awareAt.getTime() + h * HOUR_MS);
  return {
    intimationDueAt: after(hours.intimation),
    reportDueAt: after(hours.report),
    principalsDueAt: after(hours.principals),
  };
}

export interface BreachClocks extends Clocks {
  /** r.7(2)(b): a longer period the Board allowed for the report, on a request in writing. */
  reportExtendedTo: Date | null;
}

/** The deadline a kind runs to now: the report's extension when the Board allowed one. */
export function dueOf(kind: NoticeKind, breach: BreachClocks): Date {
  if (kind === 'board_intimation') return breach.intimationDueAt;
  if (kind === 'principals') return breach.principalsDueAt;
  return breach.reportExtendedTo ?? breach.reportDueAt;
}

export interface NoticeFact {
  kind: NoticeKind;
  outcome: NoticeOutcome;
  sentAt: Date;
}

/**
 * B3: a clock's state. Recorded: sent (late when after its deadline) or not owed. Not recorded:
 * due, or overdue at or past its deadline. A closed breach's unrecorded clock cannot be, since
 * closing needs every notice (`closeProblem`).
 */
export function clockState(due: Date, notice: NoticeFact | undefined, now: Date): ClockState {
  if (notice) {
    if (notice.outcome === 'not_owed') return 'not_owed';
    return notice.sentAt.getTime() > due.getTime() ? 'sent_late' : 'sent';
  }
  return due.getTime() <= now.getTime() ? 'overdue' : 'due';
}

export interface ClockView {
  kind: NoticeKind;
  dueAt: Date;
  state: ClockState;
}

/** Every clock of a breach, in the order they fall due (intimation, then the others by date). */
export function clocksOf(
  breach: BreachClocks,
  notices: readonly NoticeFact[],
  now: Date,
): ClockView[] {
  return NOTICE_KINDS.map((kind) => {
    const dueAt = dueOf(kind, breach);
    return {
      kind,
      dueAt,
      state: clockState(
        dueAt,
        notices.find((n) => n.kind === kind),
        now,
      ),
    };
  });
}

/** The clocks overdue now. */
export const overdueKinds = (
  breach: BreachClocks,
  notices: readonly NoticeFact[],
  now: Date,
): NoticeKind[] =>
  clocksOf(breach, notices, now)
    .filter((c) => c.state === 'overdue')
    .map((c) => c.kind);

/** The next deadline still waiting, or null when every notice is recorded. */
export function nextDue(
  breach: BreachClocks,
  notices: readonly NoticeFact[],
  now: Date,
): Date | null {
  const waiting = clocksOf(breach, notices, now).filter(
    (c) => c.state === 'due' || c.state === 'overdue',
  );
  if (waiting.length === 0) return null;
  return new Date(Math.min(...waiting.map((c) => c.dueAt.getTime())));
}

/**
 * B5: why a breach cannot close now; null when it can. Every notice is recorded, sent or not
 * owed, and it is contained.
 */
export function closeProblem(
  status: BreachStatus,
  containedAt: Date | null,
  notices: readonly NoticeFact[],
): 'BREACH_CLOSED' | 'BREACH_NOT_CONTAINED' | 'BREACH_NOTICES_OPEN' | null {
  if (status === 'closed') return 'BREACH_CLOSED';
  if (!containedAt) return 'BREACH_NOT_CONTAINED';
  if (NOTICE_KINDS.some((kind) => !notices.some((n) => n.kind === kind)))
    return 'BREACH_NOTICES_OPEN';
  return null;
}

/**
 * B6: the order of the facts in time. Started (when known) is no later than aware, and contained
 * (when known) is no earlier than started; none is in the future. A problem's code, or null.
 */
export function timelineProblem(
  facts: { awareAt: Date; startedAt: Date | null; containedAt: Date | null },
  now: Date,
): 'BREACH_IN_FUTURE' | 'BREACH_TIMELINE' | null {
  const limit = now.getTime() + FUTURE_SKEW_MS;
  const times = [facts.awareAt, facts.startedAt, facts.containedAt].filter(
    (d): d is Date => d !== null,
  );
  if (times.some((d) => d.getTime() > limit)) return 'BREACH_IN_FUTURE';
  if (facts.startedAt && facts.startedAt.getTime() > facts.awareAt.getTime())
    return 'BREACH_TIMELINE';
  if (facts.startedAt && facts.containedAt && facts.containedAt < facts.startedAt)
    return 'BREACH_TIMELINE';
  return null;
}

/** B3: a notice's time is no earlier than awareness and not in the future. */
export function noticeTimeProblem(awareAt: Date, sentAt: Date, now: Date): boolean {
  return sentAt.getTime() < awareAt.getTime() || sentAt.getTime() > now.getTime() + FUTURE_SKEW_MS;
}

/** B2: the Board's extension runs later than the report's own deadline. */
export const extensionProblem = (reportDueAt: Date, until: Date): boolean =>
  until.getTime() <= reportDueAt.getTime();

/**
 * The register's order: open ones with an overdue clock first, then open by their next deadline,
 * then open with nothing waiting (oldest awareness first); closed ones newest closed first. Ties by
 * id. A new array: the input is not changed.
 */
export function registerOrder<
  T extends { id: string; status: BreachStatus; awareAt: Date; closedAt: Date | null },
>(rows: readonly T[], next: (row: T) => { overdue: boolean; nextDue: Date | null }): T[] {
  const rank = (row: T) => {
    if (row.status === 'closed') return 3;
    const n = next(row);
    return n.overdue ? 0 : n.nextDue ? 1 : 2;
  };
  const key = (row: T) => {
    if (row.status === 'closed') return -(row.closedAt?.getTime() ?? 0);
    return next(row).nextDue?.getTime() ?? row.awareAt.getTime();
  };
  return [...rows].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    const byKey = key(a) - key(b);
    if (byKey !== 0) return byKey;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
