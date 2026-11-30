// Owned plant's rules (docs/design/owned-plant.md §2, §4; FG-26): a machine's status, a
// deployment's charge at its own rate, utilisation over a window, date spans and the checks on
// what a person types. Pure: the service hands in rows and today; nothing here reads or writes.
// Money is bigint paise; days are YYYY-MM-DD.

export const RATE_BASES = ['day', 'hour'] as const;
export type RateBasis = (typeof RATE_BASES)[number];
export const CONDITIONS = ['working', 'under_repair', 'retired'] as const;
export type Condition = (typeof CONDITIONS)[number];
/** What a person reads: the condition and whether it is on a project (§4). */
export const MACHINE_STATUSES = ['idle', 'deployed', 'under_repair', 'retired'] as const;
export type MachineStatus = (typeof MACHINE_STATUSES)[number];
export const DEPLOYMENT_STATUSES = ['open', 'closed', 'voided'] as const;
export type DeploymentStatus = (typeof DEPLOYMENT_STATUSES)[number];
export const RUNNING_COST_KINDS = ['fuel', 'maintenance'] as const;
export type RunningCostKind = (typeof RUNNING_COST_KINDS)[number];
export const COST_STATUSES = ['recorded', 'voided'] as const;
export type CostStatus = (typeof COST_STATUSES)[number];

/** Upper bound on any amount typed in (₹1,000 crore), as other modules bound theirs. */
export const AMOUNT_MAX = 10_000_000_000_000n;
/** A rate a day or an hour at most (₹10 lakh). */
export const RATE_MAX = 100_000_000n;
export const CODE = /^[A-Z0-9][A-Z0-9/-]{0,19}$/;
export const KIND_CODE = /^[a-z][a-z0-9_]{0,29}$/;
export const NAME_MIN = 2;
export const NAME_MAX = 120;
export const NOTE_MAX = 300;
/** Hours a day, in tenths. */
export const HOURS_TENTHS_MAX = 240;

const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day written YYYY-MM-DD. */
export const isDay = (s: string): boolean =>
  DAY.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** A calendar day `n` days after `day`. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Days from `from` to `to`, both counted; 0 when `to` is before `from`. */
export function daysInclusive(from: string, to: string): number {
  const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
  return n < 0 ? 0 : n + 1;
}

/** §4: what a person reads of a machine. */
export function machineStatus(condition: Condition, hasOpenDeployment: boolean): MachineStatus {
  if (condition === 'retired') return 'retired';
  if (condition === 'under_repair') return 'under_repair';
  return hasOpenDeployment ? 'deployed' : 'idle';
}

/** Half-up division of a non-negative bigint. */
const divHalfUp = (n: bigint, d: bigint) => (n * 2n + d) / (2n * d);

export interface ChargeInput {
  basis: RateBasis;
  ratePaise: bigint;
  fromOn: string;
  /** Null while open. */
  toOn: string | null;
  /** Hours logged, in tenths, each day (hour basis only). */
  hoursTenths: readonly number[];
}

export interface Charge {
  /** Days on the project up to today, both ends counted. */
  days: number;
  hoursTenths: number;
  chargePaise: bigint;
}

/** P2: a deployment's use and its charge at its own rate, up to today. */
export function deploymentCharge(input: ChargeInput, today: string): Charge {
  const end = input.toOn === null || input.toOn > today ? today : input.toOn;
  const days = daysInclusive(input.fromOn, end);
  const hoursTenths = input.hoursTenths.reduce((s, h) => s + (h > 0 ? h : 0), 0);
  const chargePaise =
    input.basis === 'day'
      ? BigInt(days) * input.ratePaise
      : divHalfUp(BigInt(hoursTenths) * input.ratePaise, 10n);
  return { days, hoursTenths, chargePaise };
}

export interface Span {
  from: string;
  /** Null: still open, so to today. */
  to: string | null;
}

/** P1: two day spans share a day; an open end runs for ever. */
export function overlaps(a: Span, b: Span): boolean {
  const aTo = a.to ?? '9999-12-31';
  const bTo = b.to ?? '9999-12-31';
  return a.from <= bTo && b.from <= aTo;
}

export interface Utilisation {
  from: string;
  to: string;
  usedDays: number;
  availableDays: number;
  /** used ÷ available in basis points; null when nothing was available. */
  bps: number | null;
}

/**
 * §4, D5: the days in the window the machine was on a project (each day once), against the days
 * it was there to be used: from the later of the window's start and `since` (bought or
 * registered) to today.
 */
export function utilisation(input: {
  spans: readonly Span[];
  today: string;
  windowDays: number;
  since: string;
}): Utilisation {
  const windowStart = addDays(input.today, -(input.windowDays - 1));
  const from = input.since > windowStart ? input.since : windowStart;
  const availableDays = daysInclusive(from, input.today);
  const clipped = input.spans
    .map((s) => ({
      from: s.from < from ? from : s.from,
      to: s.to === null || s.to > input.today ? input.today : s.to,
    }))
    .filter((s) => s.from <= s.to)
    .sort((a, b) => a.from.localeCompare(b.from));
  let usedDays = 0;
  let reach: string | null = null;
  for (const s of clipped) {
    if (reach === null || s.from > reach) {
      usedDays += daysInclusive(s.from, s.to);
      reach = s.to;
    } else if (s.to > reach) {
      usedDays += daysInclusive(addDays(reach, 1), s.to);
      reach = s.to;
    }
  }
  return {
    from,
    to: input.today,
    usedDays,
    availableDays,
    bps: availableDays === 0 ? null : Math.round((usedDays * 10_000) / availableDays),
  };
}

/** "7.5" hours as tenths (75); null when it is not 0 to 24 in at most one decimal. */
export function hoursToTenths(text: string): number | null {
  const m = /^(\d{1,2})(?:\.(\d))?$/.exec(text.trim());
  if (!m) return null;
  const tenths = Number(m[1]) * 10 + Number(m[2] ?? '0');
  return tenths > HOURS_TENTHS_MAX ? null : tenths;
}

export interface MachineInput {
  code: string;
  name: string;
  kind: string;
  purchasedOn: string | null;
  purchaseValuePaise: bigint;
  rateBasis: RateBasis;
  ratePaise: bigint;
  note: string | null;
}

/** Why a machine cannot be kept as written; empty when it can. */
export function machineProblems(
  input: MachineInput,
  today: string,
  kinds: readonly string[],
): string[] {
  const problems: string[] = [];
  if (!CODE.test(input.code)) {
    problems.push('A code of 1 to 20 capital letters, digits, "-" or "/".');
  }
  const name = input.name.trim();
  if (name.length < NAME_MIN || name.length > NAME_MAX) {
    problems.push(`A name of ${NAME_MIN} to ${NAME_MAX} characters.`);
  }
  if (!kinds.includes(input.kind)) problems.push('Choose a kind of machine.');
  if (input.purchasedOn !== null && (!isDay(input.purchasedOn) || input.purchasedOn > today)) {
    problems.push('The purchase date, not in the future.');
  }
  if (input.purchaseValuePaise < 0n || input.purchaseValuePaise > AMOUNT_MAX) {
    problems.push('The purchase value is out of range.');
  }
  if (!(RATE_BASES as readonly string[]).includes(input.rateBasis)) {
    problems.push('A rate a day or an hour.');
  }
  if (input.ratePaise <= 0n || input.ratePaise > RATE_MAX) {
    problems.push('An internal rate above nothing.');
  }
  if (input.note !== null && input.note.length > NOTE_MAX) {
    problems.push(`A note of ${NOTE_MAX} characters at most.`);
  }
  return problems;
}

export interface RunningCostInput {
  kind: RunningCostKind;
  on: string;
  amountPaise: bigint;
  gstPaise: bigint;
  notes: string | null;
  chargeToProject: boolean;
}

/** Why a fuel or maintenance cost cannot be recorded; empty when it can. */
export function runningCostProblems(input: RunningCostInput, today: string): string[] {
  const problems: string[] = [];
  if (!(RUNNING_COST_KINDS as readonly string[]).includes(input.kind)) {
    problems.push('Fuel or maintenance.');
  }
  if (!isDay(input.on) || input.on > today) problems.push('The day, not in the future.');
  if (input.amountPaise <= 0n || input.amountPaise > AMOUNT_MAX) {
    problems.push('An amount above nothing.');
  }
  if (input.gstPaise < 0n || input.gstPaise > input.amountPaise) {
    problems.push('GST between nothing and the amount.');
  }
  if (input.notes !== null && input.notes.length > NOTE_MAX) {
    problems.push(`Notes of ${NOTE_MAX} characters at most.`);
  }
  return problems;
}

/** Rupees typed (up to two decimals) as paise; null when it is not an amount. */
export function rupeesToPaise(value: string): bigint | null {
  const m = /^(\d{1,11})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!m) return null;
  return BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}
