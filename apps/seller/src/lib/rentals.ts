// An owner's machines for hire in Seller Hub (equipment-rental.md §3, §4; TX-06 screens): what a
// machine's and a booking's state are called and what the owner may do next, the forms read
// safely (rupees to paise, India times to instants), and a notice or an error by its code only.
// Pure: unit-tested. core-api decides again (the switch, the machine, the calendar under its lock,
// the deposit, the photos and the renter's window).
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { paiseFromRupees, rupees } from './format';
import type { Tone } from './orders';

type Org = '/v1/orgs/{orgId}/rentals';
type Json<R> = R extends { content: { 'application/json': infer J } } ? J : never;
export type Machine = Json<
  CoreApiPaths[`${Org}/equipment`]['get']['responses'][200]
>['equipment'][number];
export type MachineBody = Json<
  NonNullable<CoreApiPaths[`${Org}/equipment`]['post']['requestBody']>
>;
export type BlockBody = Json<
  NonNullable<CoreApiPaths[`${Org}/equipment/{id}/blocks`]['post']['requestBody']>
>;
export type Detail = Json<CoreApiPaths[`${Org}/bookings/{id}`]['get']['responses'][200]>;
export type Booking = Detail['booking'];
export type RentalRecord = Detail['records'][number];
export type HandoverBody = Json<
  NonNullable<CoreApiPaths[`${Org}/bookings/{id}/handover`]['post']['requestBody']>
>;
export type ReturnBody = Json<
  NonNullable<CoreApiPaths[`${Org}/bookings/{id}/return`]['post']['requestBody']>
>;
export type BookingStatus = Booking['status'];
export type MachineStatus = Machine['status'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const MACHINE_ID = new RegExp(`^rqe_${ULID}$`);
export const BOOKING_ID = new RegExp(`^rqb_${ULID}$`);
export const BLOCK_ID = new RegExp(`^rqk_${ULID}$`);
const MEDIA = new RegExp(`^med_${ULID}$`);

/** core-api's limits (rentals/rules.ts). */
export const LIMITS = {
  title: 120,
  words: 2000,
  address: 300,
  units: 10_000,
  reason: [3, 500],
  blockReason: 200,
  photos: 10,
  hoursRun: 100_000,
  note: 1000,
} as const;

/** The kinds of machine shipped (design §9 Q10); a business that adds its own keeps its codes. */
export const KINDS: readonly { code: string; label: string }[] = [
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
];

export const kindLabel = (code: string): string =>
  KINDS.find((k) => k.code === code)?.label ?? code.replace(/_/g, ' ');

/** TD-19's vehicle classes, smallest first. */
export const VEHICLES: readonly {
  value: NonNullable<MachineBody['transportVehicle']>;
  label: string;
}[] = [
  { value: 'two_wheeler', label: 'Two-wheeler' },
  { value: 'three_wheeler', label: 'Three-wheeler' },
  { value: 'mini_truck', label: 'Mini truck' },
  { value: 'pickup_truck', label: 'Pickup truck' },
  { value: 'truck', label: 'Truck' },
];

export const CONDITIONS: readonly { value: HandoverBody['condition']; label: string }[] = [
  { value: 'good', label: 'Good' },
  { value: 'fair', label: 'Fair, with wear' },
  { value: 'damaged', label: 'Damaged' },
];

export const MACHINE_STATE: Readonly<Record<MachineStatus, { label: string; tone: Tone }>> = {
  draft: { label: 'Draft, not listed', tone: 'you' },
  listed: { label: 'Listed for hire', tone: 'safe' },
  paused: { label: 'Paused', tone: 'waiting' },
  retired: { label: 'Retired', tone: 'done' },
};

/** A machine's next states (§4): list, pause or retire; a retired one is final. */
export const MACHINE_MOVES: Readonly<
  Record<MachineStatus, readonly { status: 'listed' | 'paused' | 'retired'; label: string }[]>
> = {
  draft: [
    { status: 'listed', label: 'List for hire' },
    { status: 'retired', label: 'Retire' },
  ],
  listed: [
    { status: 'paused', label: 'Pause' },
    { status: 'retired', label: 'Retire' },
  ],
  paused: [
    { status: 'listed', label: 'List again' },
    { status: 'retired', label: 'Retire' },
  ],
  retired: [],
};

export const BOOKING_STATE: Readonly<Record<BookingStatus, { label: string; tone: Tone }>> = {
  requested: { label: 'Asked for: confirm or decline', tone: 'you' },
  awaiting_deposit: { label: 'Waiting for the deposit', tone: 'waiting' },
  confirmed: { label: 'Confirmed: hand it over', tone: 'you' },
  on_hire: { label: 'On hire', tone: 'waiting' },
  returned: { label: 'Returned: the renter answers your claim', tone: 'waiting' },
  disputed: { label: 'Claim disputed: Ops decide', tone: 'problem' },
  settled: { label: 'Settled', tone: 'done' },
  declined: { label: 'Declined', tone: 'done' },
  cancelled: { label: 'Cancelled', tone: 'done' },
  expired: { label: 'Expired unpaid', tone: 'done' },
};

/** The bookings that wait for the owner, first on the page. */
export const OWNER_TURN: readonly BookingStatus[] = ['requested', 'confirmed', 'on_hire'];

export interface OwnerMoves {
  confirm: boolean;
  decline: boolean;
  cancel: boolean;
  handover: boolean;
  takeBack: boolean;
  settle: boolean;
}

/**
 * What the owner may do on a booking now (§3): confirm or decline a request, cancel before the
 * machine goes out, hand it over once confirmed, take it back while on hire, and settle a claim
 * the renter has not answered (core-api says whether the window has closed). Members only read.
 */
export function ownerMoves(
  booking: Pick<Booking, 'status'>,
  claim: boolean,
  owner: boolean,
): OwnerMoves {
  const s = booking.status;
  return {
    confirm: owner && s === 'requested',
    decline: owner && s === 'requested',
    cancel: owner && (s === 'requested' || s === 'awaiting_deposit' || s === 'confirmed'),
    handover: owner && s === 'confirmed',
    takeBack: owner && s === 'on_hire',
    settle: owner && s === 'returned' && claim,
  };
}

/** The return's claim on the deposit, when one was made. */
export const claimOf = (records: readonly RentalRecord[]): RentalRecord | null =>
  records.find((r) => r.kind === 'return' && r.claimPaise !== null) ?? null;

const BILLING: Record<Booking['billingUnit'], [string, string]> = {
  hour: ['hour', 'hours'],
  day: ['day', 'days'],
  month: ['month', 'months'],
};

/** "3 days at ₹4,000 a day", from the frozen quote. */
export const billedText = (quote: Booking['quote'], rupees: (p: string) => string): string => {
  const [one, many] = BILLING[quote.unit];
  return `${quote.unitCount} ${quote.unitCount === 1 ? one : many} at ${rupees(quote.unitPricePaise)} a ${one}`;
};

/** A machine's rates in one line: "₹900 an hour · ₹6,000 a day". */
export function ratesText(m: Machine): string {
  const parts = [
    m.rateHourPaise ? `${rupees(m.rateHourPaise)} an hour` : null,
    m.rateDayPaise ? `${rupees(m.rateDayPaise)} a day` : null,
    m.rateMonthPaise ? `${rupees(m.rateMonthPaise)} a month` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'No rate yet';
}

// ---- Forms ----

type Read = (name: string) => string;
type Problem = { problem: string };

/** India time typed in a `datetime-local` field ("2026-12-01T09:00") as an instant; else null. */
export function istInstant(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const at = new Date(`${local}:00+05:30`);
  if (Number.isNaN(at.getTime())) return null;
  // A date the calendar does not have (31 February) rolls over: refuse it.
  const back = new Date(at.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);
  return back === local ? at.toISOString() : null;
}

/** An instant as India time for a `datetime-local` field. */
export const istLocal = (iso: string): string =>
  new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);

/** Rupees typed (optional): paise, null for an empty field, or a problem. */
function optionalPaise(value: string, allowZero = false): string | null | Problem {
  if (value === '') return null;
  if (allowZero && /^0+(\.0{1,2})?$/.test(value)) return '0';
  const paise = paiseFromRupees(value);
  return paise === null ? { problem: 'rental_amount' } : paise;
}

const isProblem = (v: unknown): v is Problem =>
  typeof v === 'object' && v !== null && 'problem' in v;

/** The machine form (new or edited) as core-api's body, or the problem to show. */
export function machineFrom(read: Read): MachineBody | Problem {
  const kind = read('kind');
  const title = read('title');
  const units = Number(read('units'));
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(kind)) return { problem: 'rental_kind' };
  if (title.length < 1 || title.length > LIMITS.title) return { problem: 'rental_title' };
  if (!Number.isInteger(units) || units < 1 || units > LIMITS.units) {
    return { problem: 'rental_units' };
  }
  const rates = {
    rateHourPaise: optionalPaise(read('rateHour')),
    rateDayPaise: optionalPaise(read('rateDay')),
    rateMonthPaise: optionalPaise(read('rateMonth')),
    depositPaise: optionalPaise(read('deposit'), true),
    operatorRateDayPaise: optionalPaise(read('operatorRateDay')),
  };
  for (const v of Object.values(rates)) if (isProblem(v)) return v;
  const selfPickup = read('selfPickup') === 'on';
  const delivers = read('delivers') === 'on';
  if (!selfPickup && !delivers) return { problem: 'rental_handover' };
  const operatorAvailable = read('operatorAvailable') === 'on';
  const vehicle = read('transportVehicle');
  const transportVehicle = VEHICLES.find((v) => v.value === vehicle)?.value ?? null;
  const words = (name: string, max: number) => read(name).slice(0, max) || null;
  return {
    kind,
    title,
    description: words('description', LIMITS.words),
    makeModel: words('makeModel', LIMITS.title),
    city: words('city', 80),
    locationNote: words('locationNote', LIMITS.address),
    units,
    rateHourPaise: rates.rateHourPaise as string | null,
    rateDayPaise: rates.rateDayPaise as string | null,
    rateMonthPaise: rates.rateMonthPaise as string | null,
    depositPaise: rates.depositPaise as string | null,
    operatorAvailable,
    operatorRateDayPaise: operatorAvailable ? (rates.operatorRateDayPaise as string | null) : null,
    selfPickup,
    delivers,
    transportVehicle,
  };
}

/** A block of units out of hire, or the problem. */
export function blockFrom(read: Read): BlockBody | Problem {
  const startsAt = istInstant(read('startsAt'));
  const endsAt = istInstant(read('endsAt'));
  const units = Number(read('units'));
  const reason = read('reason');
  if (!startsAt || !endsAt || !(endsAt > startsAt)) return { problem: 'rental_period' };
  if (!Number.isInteger(units) || units < 1 || units > LIMITS.units) {
    return { problem: 'rental_units' };
  }
  if (reason.length < 1 || reason.length > LIMITS.blockReason) return { problem: 'rental_reason' };
  return { startsAt, endsAt, units, reason };
}

/** A reason to decline or cancel (3 to 500 characters), or the problem. */
export function reasonFrom(read: Read): { reason: string } | Problem {
  const reason = read('reason');
  return reason.length >= LIMITS.reason[0] && reason.length <= LIMITS.reason[1]
    ? { reason }
    : { problem: 'rental_reason' };
}

/** The proof photos picked: media ids only, once each, at most ten; uploading still is a problem. */
export function photosFrom(values: readonly unknown[], uploading: boolean): string[] | Problem {
  if (uploading) return { problem: 'photos_uploading' };
  const ids = [...new Set(values.filter((v): v is string => typeof v === 'string'))];
  if (ids.some((id) => !MEDIA.test(id))) return { problem: 'form' };
  if (ids.length === 0) return { problem: 'rental_photos' };
  if (ids.length > LIMITS.photos) return { problem: 'rental_photos_many' };
  return ids;
}

/** The handover record: condition, the vehicle sent and its last four, a note, the photos. */
export function handoverFrom(read: Read, photos: string[]): HandoverBody | Problem {
  const condition = CONDITIONS.find((c) => c.value === read('condition'))?.value;
  if (!condition) return { problem: 'form' };
  const vehicle = read('vehicleClass');
  const last4 = read('vehicleLast4').toUpperCase();
  if (last4 !== '' && !/^[A-Z0-9]{1,4}$/.test(last4)) return { problem: 'rental_vehicle' };
  const hours = read('hoursRun');
  const hoursRun = hours === '' ? null : Number(hours);
  if (
    hoursRun !== null &&
    (!Number.isInteger(hoursRun) || hoursRun < 0 || hoursRun > LIMITS.hoursRun)
  ) {
    return { problem: 'rental_hours' };
  }
  return {
    condition,
    hoursRun,
    vehicleClass: VEHICLES.find((v) => v.value === vehicle)?.value ?? null,
    vehicleLast4: last4 || null,
    note: read('note').slice(0, LIMITS.note) || null,
    photoMediaIds: photos,
  };
}

/** The return record: as a handover, the hours run, and a claim on the deposit if any. */
export function returnFrom(
  read: Read,
  photos: string[],
  depositPaise: string,
): ReturnBody | Problem {
  const base = handoverFrom(read, photos);
  if (isProblem(base)) return base;
  const claim = optionalPaise(read('claim'));
  if (isProblem(claim)) return claim;
  if (claim !== null && BigInt(claim) > BigInt(depositPaise)) return { problem: 'rental_claim' };
  const claimNote = read('claimNote').slice(0, LIMITS.note) || null;
  if (claim !== null && !claimNote) return { problem: 'rental_claim_note' };
  return { ...base, claimPaise: claim, claimNote: claim === null ? null : claimNote };
}

// ---- Words ----

const NOTICES: Readonly<Record<string, string>> = {
  machine_added: 'Machine saved as a draft. List it when its rates are right.',
  machine_saved: 'Machine saved.',
  machine_listed: 'Listed: renters can find it and ask for it.',
  machine_paused: 'Paused: no new bookings; those made stand.',
  machine_retired: 'Retired. Bookings made stand until they end.',
  block_added: 'Those units are out of hire for that period.',
  block_removed: 'Block removed: the units are free again.',
  booking_confirmed: 'Confirmed. The renter pays the deposit next, when one is due.',
  booking_declined: 'Declined. The renter is told.',
  booking_cancelled: 'Cancelled. A deposit held is refunded in full.',
  handed_over: 'Handover recorded: the machine is on hire.',
  taken_back: 'Return recorded.',
  settled: 'Settled: the deposit less your claim is refunded; what you kept waits for Finance.',
};

const ERRORS: Readonly<Record<string, string>> = {
  form: 'That did not work. Open the page again.',
  owners_only: 'Only an owner of your business may do this.',
  photos_uploading: 'A photo is still uploading. Wait for it, then save.',
  rental_kind: 'Choose the kind of machine.',
  rental_title: 'Give the machine a name of up to 120 characters.',
  rental_units: 'Say how many units, from 1.',
  rental_amount: 'Type amounts in rupees, like 4500 or 4500.50.',
  rental_handover: 'Offer pickup, delivery or both.',
  rental_period: 'Give a start and an end, the end after the start.',
  rental_reason: 'Say why, in 3 to 500 characters.',
  rental_photos: 'Add at least one photo of the machine.',
  rental_photos_many: 'Add at most ten photos.',
  rental_vehicle: 'Give only the last four letters or digits of the vehicle’s number.',
  rental_hours: 'Type the hours run as a whole number.',
  rental_claim: 'A claim cannot be more than the deposit held.',
  rental_claim_note: 'Say what the claim is for.',
  RENTALS_OFF:
    'Equipment hire is not switched on for your business. Ask us to switch it on for you.',
  RENTAL_KIND_UNKNOWN: 'That kind of machine is not offered. Choose another.',
  RENTAL_NOT_LISTABLE: 'Set a rate by the hour, day or month, and pickup or delivery, first.',
  RENTAL_CHANGED: 'Someone else changed this machine. Look at it again.',
  RENTAL_RETIRED: 'A retired machine cannot be changed.',
  RENTAL_IN_USE: 'The machine has bookings still running.',
  RENTAL_UNITS_IN_USE: 'More units are booked than that. Keep at least as many.',
  RENTAL_UNITS_TAKEN: 'Those units are booked for that period.',
  RENTAL_UNITS_INVALID: 'The machine has fewer units than that.',
  RENTAL_PERIOD_INVALID: 'The end must come after the start.',
  RENTAL_DEPOSIT_PAID: 'The deposit has just been paid. Look at the booking again.',
  RENTAL_PROOF_REQUIRED: 'Add the photos asked for.',
  RENTAL_PROOF_INVALID: 'Use photos you uploaded yourself, each once.',
  RENTAL_PROOF_REUSED: 'A photo already proves another record. Take a new one.',
  RENTAL_CLAIM_INVALID: 'A claim cannot be more than the deposit held.',
  RENTAL_WINDOW_OPEN: 'The renter still has time to accept or dispute your claim.',
  INVALID_TRANSITION: 'The booking has moved on. Look at it again.',
  PAYMENTS_UNAVAILABLE: 'Payments did not answer. Nothing changed; try again shortly.',
  NOT_FOUND: 'Not found. It may have been removed.',
};

/** A notice's words; undefined for a code we did not write. */
export const noticeOf = (code: string | undefined): string | undefined =>
  code && Object.hasOwn(NOTICES, code) ? NOTICES[code] : undefined;

/** An error's words; an unknown code gets the generic text, no code nothing. */
export const errorOf = (code: string | undefined): string | undefined =>
  code ? (Object.hasOwn(ERRORS, code) ? ERRORS[code] : 'That did not work. Try again.') : undefined;
