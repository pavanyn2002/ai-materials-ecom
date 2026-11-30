// Equipment rental's pure rules (docs/design/equipment-rental.md; TX-06): the quote, the
// calendar's arithmetic, the booking's state machine and the deposit's settlement. Nothing here
// reads the clock, a setting or the database: callers pass what they need. Money is bigint paise.
import { AppError, stateMachine } from '@platform/kernel';

export const BILLING_UNITS = ['hour', 'day', 'month'] as const;
export type BillingUnit = (typeof BILLING_UNITS)[number];

export const HANDOVER_MODES = ['pickup', 'delivery'] as const;
export type HandoverMode = (typeof HANDOVER_MODES)[number];

export const EQUIPMENT_STATUSES = ['draft', 'listed', 'paused', 'retired'] as const;
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number];

export const BOOKING_STATUSES = [
  'requested',
  'awaiting_deposit',
  'confirmed',
  'on_hire',
  'returned',
  'disputed',
  'settled',
  'declined',
  'cancelled',
  'expired',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const CONDITIONS = ['good', 'fair', 'damaged'] as const;
export type Condition = (typeof CONDITIONS)[number];

export const RECORD_KINDS = ['handover', 'return'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export const DISPUTE_OUTCOMES = ['renter', 'owner', 'split'] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

/** TD-19's vehicle classes (handover.md V1), smallest first: what carries a machine. */
export const VEHICLE_CLASSES = [
  'two_wheeler',
  'three_wheeler',
  'mini_truck',
  'pickup_truck',
  'truck',
] as const;

/** Column and input limits, shared by the database's checks and the routes' schemas. */
export const TITLE_MAX = 120;
export const WORDS_MAX = 2000;
export const NOTE_MAX = 500;
export const ADDRESS_MAX = 300;
export const KIND_MAX = 40;
export const UNITS_MAX = 10_000;
export const PHOTOS_MAX = 10;
export const HOURS_RUN_MAX = 100_000;
/** The most a rate, a deposit or a claim may be: below a safe integer, as the wire's Paise is. */
export const PAISE_MAX = 100_000_000_000_000n;
/** The most a machine's rate or deposit may be set to: far under what the wire and a sum allow. */
export const RATE_MAX = 100_000_000_000n;
/** Open requests and unpaid confirmations one renter may have on one machine. */
export const OPEN_PER_RENTER_MAX = 3;

/** The kinds of machine shipped as the default list (design §9 Q10). */
export const DEFAULT_KINDS = [
  { code: 'excavator', label: 'Excavator or backhoe loader' },
  { code: 'mixer', label: 'Concrete mixer' },
  { code: 'crane', label: 'Crane' },
  { code: 'scaffolding', label: 'Scaffolding' },
  { code: 'shuttering', label: 'Shuttering and formwork' },
  { code: 'compactor', label: 'Compactor or roller' },
  { code: 'generator', label: 'Generator' },
  { code: 'loader', label: 'Loader' },
  { code: 'dumper', label: 'Dumper or tipper' },
  { code: 'pump', label: 'Pump' },
  { code: 'breaker', label: 'Breaker or drill' },
  { code: 'other', label: 'Other equipment' },
] as const;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const refuse = (code: string, status: number, message: string) =>
  new AppError(code, status, message);

// ---- The booking's state machine (§3) ----

export const bookingMachine = stateMachine<BookingStatus>('rental_booking', {
  requested: ['awaiting_deposit', 'confirmed', 'declined', 'cancelled'],
  awaiting_deposit: ['confirmed', 'expired', 'cancelled'],
  confirmed: ['on_hire', 'cancelled'],
  on_hire: ['returned'],
  returned: ['settled', 'disputed'],
  disputed: ['settled'],
  settled: [],
  declined: [],
  cancelled: [],
  expired: [],
});

/** The statuses in which a booking holds the machine on the calendar (I2). */
export const HOLDING: readonly BookingStatus[] = ['awaiting_deposit', 'confirmed', 'on_hire'];

/** A booking waiting for its deposit past its due time holds nothing. */
export const isLapsed = (
  b: { status: BookingStatus; depositDueAt: Date | null },
  now: Date,
): boolean => b.status === 'awaiting_deposit' && b.depositDueAt !== null && b.depositDueAt <= now;

// ---- The quote (I3) ----

export interface Rates {
  hourPaise: bigint | null;
  dayPaise: bigint | null;
  monthPaise: bigint | null;
}

export interface QuoteTerms {
  now: Date;
  monthDays: number;
  minNoticeHours: number;
  maxHireDays: number;
  horizonDays: number;
  depositPercentBps: number;
  depositMinPaise: bigint;
}

export interface QuoteInput {
  unit: BillingUnit;
  startsAt: Date;
  endsAt: Date;
  quantity: number;
  rates: Rates;
  withOperator: boolean;
  operatorAvailable: boolean;
  operatorRateDayPaise: bigint | null;
  /** The machine's own deposit for one unit, when it sets one. */
  depositPerUnitPaise: bigint | null;
  terms: QuoteTerms;
}

export interface Quote {
  unit: BillingUnit;
  unitCount: number;
  unitPricePaise: bigint;
  rentPaise: bigint;
  operatorDays: number;
  operatorPaise: bigint;
  depositPaise: bigint;
  /** Rent and operator: what the parties settle between them (design §9 Q1). */
  totalPaise: bigint;
}

const rateOf = (rates: Rates, unit: BillingUnit): bigint | null =>
  unit === 'hour' ? rates.hourPaise : unit === 'day' ? rates.dayPaise : rates.monthPaise;

/** Which units a machine can be billed in: those it has a rate for. */
export const offeredUnits = (rates: Rates): BillingUnit[] =>
  BILLING_UNITS.filter((unit) => rateOf(rates, unit) !== null);

/** How many whole units a period is, rounded up (a started hour, day or month counts). */
export function unitCount(unit: BillingUnit, startsAt: Date, endsAt: Date, monthDays: number) {
  const span = endsAt.getTime() - startsAt.getTime();
  const size = unit === 'hour' ? HOUR_MS : unit === 'day' ? DAY_MS : monthDays * DAY_MS;
  return Math.ceil(span / size);
}

/** Whole paise of `bps` basis points of `amount`, rounded up (a deposit is never under-held). */
export const bpsOf = (amount: bigint, bps: number): bigint =>
  (amount * BigInt(bps) + 9_999n) / 10_000n;

function assertPeriod(input: QuoteInput): void {
  const { startsAt, endsAt, quantity, terms } = input;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > UNITS_MAX) {
    throw refuse('RENTAL_QUANTITY_INVALID', 422, 'Ask for a whole number of units, at least one.');
  }
  if (!(endsAt > startsAt)) {
    throw refuse('RENTAL_PERIOD_INVALID', 422, 'The hire must end after it starts.');
  }
  if (startsAt.getTime() < terms.now.getTime() + terms.minNoticeHours * HOUR_MS) {
    throw refuse(
      'RENTAL_NOTICE_TOO_SHORT',
      422,
      `A hire must start at least ${terms.minNoticeHours} hours from now.`,
    );
  }
  if (startsAt.getTime() > terms.now.getTime() + terms.horizonDays * DAY_MS) {
    throw refuse(
      'RENTAL_TOO_FAR_AHEAD',
      422,
      `A hire can be asked for ${terms.horizonDays} days ahead.`,
    );
  }
  if (endsAt.getTime() - startsAt.getTime() > terms.maxHireDays * DAY_MS) {
    throw refuse('RENTAL_TOO_LONG', 422, `A hire may last at most ${terms.maxHireDays} days.`);
  }
}

/** The price of a hire (I3). Throws a 422 `AppError` naming what is wrong. */
export function quoteRent(input: QuoteInput): Quote {
  assertPeriod(input);
  const { unit, rates, quantity, terms } = input;
  const unitPricePaise = rateOf(rates, unit);
  if (unitPricePaise === null) {
    throw refuse('RENTAL_UNIT_NOT_OFFERED', 422, `This machine has no rate by the ${unit}.`);
  }
  const units = unitCount(unit, input.startsAt, input.endsAt, terms.monthDays);
  const rentPaise = unitPricePaise * BigInt(units) * BigInt(quantity);

  let operatorDays = 0;
  let operatorPaise = 0n;
  if (input.withOperator) {
    if (!input.operatorAvailable || input.operatorRateDayPaise === null) {
      throw refuse('RENTAL_OPERATOR_UNAVAILABLE', 422, 'This owner offers no operator.');
    }
    operatorDays = unitCount('day', input.startsAt, input.endsAt, terms.monthDays);
    // One operator per machine on hire, per started day.
    operatorPaise = input.operatorRateDayPaise * BigInt(operatorDays) * BigInt(quantity);
  }

  const depositPaise =
    input.depositPerUnitPaise !== null
      ? input.depositPerUnitPaise * BigInt(quantity)
      : depositFromRent(rentPaise, terms);
  if (rentPaise + operatorPaise > PAISE_MAX || depositPaise > PAISE_MAX) {
    throw refuse('RENTAL_AMOUNT_TOO_LARGE', 422, 'That hire is priced too high to book.');
  }
  return {
    unit,
    unitCount: units,
    unitPricePaise,
    rentPaise,
    operatorDays,
    operatorPaise,
    depositPaise,
    totalPaise: rentPaise + operatorPaise,
  };
}

/** A share of the rent, at least the floor; no deposit at all when the share is set to 0. */
function depositFromRent(rentPaise: bigint, terms: QuoteTerms): bigint {
  if (terms.depositPercentBps === 0) return 0n;
  const share = bpsOf(rentPaise, terms.depositPercentBps);
  return share < terms.depositMinPaise ? terms.depositMinPaise : share;
}

// ---- The calendar (I2) ----

/** Units of a machine taken for a period: a booking holding it, or the owner's block. */
export interface Taking {
  startsAt: Date;
  endsAt: Date;
  units: number;
}

interface Edge {
  at: number;
  delta: number;
}

function edgesWithin(takings: readonly Taking[], from: Date, to: Date): Edge[] {
  const lo = from.getTime();
  const hi = to.getTime();
  return takings.flatMap((t) => {
    const start = Math.max(t.startsAt.getTime(), lo);
    const end = Math.min(t.endsAt.getTime(), hi);
    return end > start
      ? [
          { at: start, delta: t.units },
          { at: end, delta: -t.units },
        ]
      : [];
  });
}

/** Half-open periods: at one instant a period that ends frees its units before one that starts. */
const byTime = (a: Edge, b: Edge) => a.at - b.at || a.delta - b.delta;

/** The most units taken at any instant of [from, to). */
export function peakTaken(takings: readonly Taking[], from: Date, to: Date): number {
  let taken = 0;
  let peak = 0;
  for (const edge of edgesWithin(takings, from, to).sort(byTime)) {
    taken += edge.delta;
    peak = Math.max(peak, taken);
  }
  return peak;
}

/** Whether `quantity` more units fit alongside everything already taken (I2). */
export const fits = (
  total: number,
  takings: readonly Taking[],
  from: Date,
  to: Date,
  quantity: number,
): boolean => peakTaken(takings, from, to) + quantity <= total;

export interface FreeSegment {
  from: Date;
  to: Date;
  free: number;
}

/** Units free across [from, to), as consecutive segments with a different number free. */
export function freeSegments(
  total: number,
  takings: readonly Taking[],
  from: Date,
  to: Date,
): FreeSegment[] {
  const edges = edgesWithin(takings, from, to).sort(byTime);
  const marks = [...new Set([from.getTime(), to.getTime(), ...edges.map((e) => e.at)])].sort(
    (a, b) => a - b,
  );
  const segments: FreeSegment[] = [];
  for (let i = 0; i + 1 < marks.length; i += 1) {
    const start = marks[i] as number;
    const end = marks[i + 1] as number;
    const taken = takings
      .filter((t) => t.startsAt.getTime() <= start && t.endsAt.getTime() >= end)
      .reduce((sum, t) => sum + t.units, 0);
    const free = Math.max(0, total - taken);
    const last = segments[segments.length - 1];
    if (last && last.free === free) segments[segments.length - 1] = { ...last, to: new Date(end) };
    else segments.push({ from: new Date(start), to: new Date(end), free });
  }
  return segments;
}

// ---- The deposit's settlement (I4, I9) ----

export interface Settlement {
  refundPaise: bigint;
  retainedPaise: bigint;
}

/** What goes back to the renter and what is kept for the owner; never more than was held. */
export function settle(depositPaise: bigint, retainedPaise: bigint): Settlement {
  if (retainedPaise < 0n || retainedPaise > depositPaise) {
    throw refuse(
      'RENTAL_AMOUNT_INVALID',
      422,
      'The amount kept must be between nothing and the deposit.',
    );
  }
  return { refundPaise: depositPaise - retainedPaise, retainedPaise };
}

/** A damage claim: none, or between one paise and the deposit (I9). */
export function assertClaim(claimPaise: bigint | null, depositPaise: bigint): void {
  if (claimPaise === null) return;
  if (claimPaise < 1n || claimPaise > depositPaise) {
    throw refuse(
      'RENTAL_CLAIM_INVALID',
      422,
      'A damage claim is at least one paise and at most the deposit held.',
    );
  }
}

/** The amount Ops keep for the owner for each outcome of a dispute (I9). */
export function decidedRetained(
  outcome: DisputeOutcome,
  claimPaise: bigint,
  depositPaise: bigint,
  splitPaise: bigint | null,
): bigint {
  if (outcome === 'renter') return 0n;
  if (outcome === 'owner') return claimPaise;
  if (splitPaise === null || splitPaise < 0n || splitPaise > depositPaise) {
    throw refuse(
      'RENTAL_AMOUNT_INVALID',
      422,
      'A split needs an amount between nothing and the deposit.',
    );
  }
  return splitPaise;
}

/** The renter's window to accept or dispute a claim, from the return. */
export const disputeWindowEnds = (returnedAt: Date, disputeHours: number): Date =>
  new Date(returnedAt.getTime() + disputeHours * HOUR_MS);

/** A deposit's due time from the owner's confirmation. */
export const depositDueAt = (confirmedAt: Date, dueHours: number): Date =>
  new Date(confirmedAt.getTime() + dueHours * HOUR_MS);

/** Photos of a record: distinct ids, at least the business's minimum, at most the limit. */
export function assertPhotos(ids: readonly string[], min: number): void {
  if (new Set(ids).size !== ids.length) {
    throw refuse('RENTAL_PROOF_INVALID', 422, 'A photo may be listed once.');
  }
  if (ids.length < min) {
    throw refuse('RENTAL_PROOF_REQUIRED', 422, `Add at least ${min} photo${min === 1 ? '' : 's'}.`);
  }
  if (ids.length > PHOTOS_MAX) {
    throw refuse('RENTAL_PROOF_INVALID', 422, `At most ${PHOTOS_MAX} photos.`);
  }
}

/** A machine can be listed only with a rate to bill by and a way to hand it over. */
export function listingProblem(m: {
  rates: Rates;
  selfPickup: boolean;
  delivers: boolean;
}): string | null {
  if (offeredUnits(m.rates).length === 0) return 'Set a rate by the hour, day or month first.';
  if (!m.selfPickup && !m.delivers) return 'Offer pickup, delivery or both.';
  return null;
}
