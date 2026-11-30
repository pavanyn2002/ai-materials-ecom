// Store pickup and proof of handover (docs/design/handover.md P1–P6, H1–H6; plan TD-19),
// pure: a pickup slot and who may collect, an identity document kept as its kind and last four
// characters only, the counter's check of the collector, a handover's proof and its method, and
// what each party is shown of it.
import { AppError } from '@platform/kernel';
import { createHash, timingSafeEqual } from 'node:crypto';

const refused = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(code, 422, message, details);

export const COLLECTOR_KINDS = ['self', 'other'] as const;
export type CollectorKind = (typeof COLLECTOR_KINDS)[number];
/** The documents a counter may see; `other` is any photo identity the business accepts. */
export const ID_KINDS = [
  'aadhaar',
  'driving_licence',
  'voter_id',
  'pan',
  'passport',
  'employee_id',
  'other',
] as const;
export type IdKind = (typeof ID_KINDS)[number];

export const HANDOVER_KINDS = ['delivery', 'pickup'] as const;
export type HandoverKind = (typeof HANDOVER_KINDS)[number];
/** The strongest proof a handover has: a code checked (an OTP), a signature, else photos. */
export const HANDOVER_METHODS = ['code', 'signature', 'photo'] as const;
export type HandoverMethod = (typeof HANDOVER_METHODS)[number];
export const HANDED_BY_TYPES = ['seller', 'carrier', 'staff'] as const;
export type HandedByType = (typeof HANDED_BY_TYPES)[number];
export const RECEIVER_ROLES = ['buyer', 'collector', 'site_staff', 'other'] as const;
export type ReceiverRole = (typeof RECEIVER_ROLES)[number];
export const HANDOVER_PLACES = ['site', 'counter'] as const;
export type HandoverPlace = (typeof HANDOVER_PLACES)[number];

/** What a counter reports of a pickup that did not happen (P5). */
export const PICKUP_FAILURES = ['collector_absent', 'not_authorized', 'code_failed'] as const;
export type PickupFailure = (typeof PICKUP_FAILURES)[number];
/**
 * P5: how a failed pickup's note begins in Ops' exception; the counter's words after it may name
 * the collector, so erasure clears them with the customer (personal-data.ts).
 */
export const PICKUP_NOTE = 'Pickup: ';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const PHONE = /^[6-9]\d{9}$/;
const VEHICLE_NUMBER = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/;
const LAST4 = /^[A-Z0-9]{4}$/;
const NAME_MIN = 2;
const NAME_MAX = 120;

// ---------------------------------------------------------------------------------------------
// Identity documents (P2): never kept whole

/**
 * The last four letters or digits of an identity document, upper-cased. Only four are taken: a
 * whole number is refused, so it never reaches a record, a log or an error message.
 */
export function idLast4Of(given: string): string {
  const last4 = given.toUpperCase().replace(/[\s-]/g, '');
  if (!LAST4.test(last4)) {
    throw refused('ID_INVALID', 'Give only the last four letters or digits of the document.');
  }
  return last4;
}

const digestOf = (value: string) => createHash('sha256').update(value).digest();

/** P4: whether two identity documents are the same kind and end the same (constant time). */
export function sameDocument(
  expected: { kind: IdKind; last4: string },
  shown: { kind: IdKind; last4: string },
): boolean {
  const left = digestOf(`${expected.kind}:${expected.last4}`);
  const right = digestOf(`${shown.kind}:${shown.last4}`);
  return timingSafeEqual(left, right);
}

/** As the seller and the buyer see a document: its kind and the last four only. */
export const maskedId = (kind: IdKind | null, last4: string | null) =>
  kind && last4 ? { kind, last4 } : null;

// ---------------------------------------------------------------------------------------------
// Pickup booking (P1, P2)

export interface BookingInput {
  slotDate: string;
  slotFrom: string;
  slotTo: string;
  collector: string;
  collectorName?: string | null | undefined;
  collectorPhone?: string | null | undefined;
  idKind?: string | null | undefined;
  /** The document's last four letters or digits only. */
  idLast4?: string | null | undefined;
  vehicleClass?: string | null | undefined;
  vehicleNumber?: string | null | undefined;
}

export interface Booking {
  slotDate: string;
  slotFrom: string;
  slotTo: string;
  collector: CollectorKind;
  collectorName: string | null;
  collectorPhone: string | null;
  collectorIdKind: IdKind | null;
  collectorIdLast4: string | null;
  vehicleNumber: string | null;
}

export interface BookingLimits {
  /** Today in IST. */
  today: string;
  /** The last day a slot may be on. */
  lastDay: string;
  /** The counter's hours (IST, whole hours). */
  opensHour: number;
  closesHour: number;
  /** The business checks a named collector's identity at the counter. */
  idCheck: boolean;
}

const hh = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** P1, P2: a booking as it may be kept, or 422 `BOOKING_INVALID` saying what is wrong. */
export function bookingOf(input: BookingInput, limits: BookingLimits): Booking {
  const bad = (message: string) => refused('BOOKING_INVALID', message);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.slotDate)) throw bad('Choose the day you will come.');
  if (input.slotDate < limits.today || input.slotDate > limits.lastDay) {
    throw bad(`Choose a day from ${limits.today} to ${limits.lastDay}.`);
  }
  if (!TIME.test(input.slotFrom) || !TIME.test(input.slotTo) || input.slotFrom >= input.slotTo) {
    throw bad('Give a time window, HH:MM to HH:MM.');
  }
  const [opens, closes] = [hh(limits.opensHour), hh(limits.closesHour)];
  if (input.slotFrom < opens || input.slotTo > closes) {
    throw bad(`The counter is open from ${opens} to ${closes}.`);
  }
  if (!(COLLECTOR_KINDS as readonly string[]).includes(input.collector)) {
    throw bad('Say whether you collect yourself or name someone.');
  }
  const collector = input.collector as CollectorKind;
  const name = input.collectorName?.trim() || null;
  const phone = input.collectorPhone?.replace(/[\s-]/g, '') || null;
  if (collector === 'other') {
    if (!name || name.length < NAME_MIN || name.length > NAME_MAX) {
      throw bad(`Give the collector’s name, ${NAME_MIN} to ${NAME_MAX} characters.`);
    }
    if (phone !== null && !PHONE.test(phone)) throw bad('Give a 10-digit mobile number.');
  }
  const idKind = input.idKind?.trim() || null;
  const idNumber = input.idLast4?.trim() || null;
  if ((idKind === null) !== (idNumber === null)) {
    throw bad('Give both the kind of identity document and its last four characters.');
  }
  if (idKind !== null && !(ID_KINDS as readonly string[]).includes(idKind)) {
    throw bad('Choose the kind of identity document.');
  }
  // A named collector is checked against their document at the counter (P4).
  if (collector === 'other' && limits.idCheck && idKind === null) {
    throw bad('Give the identity document the collector will show, and its last four characters.');
  }
  const vehicleNumber = input.vehicleNumber?.toUpperCase().replace(/[\s-]/g, '') || null;
  if (vehicleNumber !== null && !VEHICLE_NUMBER.test(vehicleNumber)) {
    throw bad('Give the vehicle’s registration number, as KA01AB1234.');
  }
  return {
    slotDate: input.slotDate,
    slotFrom: input.slotFrom,
    slotTo: input.slotTo,
    collector,
    collectorName: collector === 'other' ? name : null,
    collectorPhone: collector === 'other' ? phone : null,
    collectorIdKind: idKind as IdKind | null,
    collectorIdLast4: idNumber === null ? null : idLast4Of(idNumber),
    vehicleNumber,
  };
}

// ---------------------------------------------------------------------------------------------
// The counter (P3, P4)

export interface CollectorShown {
  name: string;
  idKind?: string | null | undefined;
  idLast4?: string | null | undefined;
}

export interface CounterCheck {
  /** Who took the goods, for the handover. */
  receivedBy: string;
  receiverRole: ReceiverRole;
  idKind: IdKind | null;
  idLast4: string | null;
}

/**
 * P3, P4: who the counter hands the goods to. Without a booking naming someone, whoever brings
 * the code (the buyer's authorisation) collects, and what was shown is evidence. With a named
 * collector and the identity check on, the document shown must be the one the buyer gave:
 * otherwise `{ authorized: false }` (counted as a wrong code by the caller).
 */
export function counterCheck(
  booking: Pick<
    Booking,
    'collector' | 'collectorName' | 'collectorIdKind' | 'collectorIdLast4'
  > | null,
  shown: CollectorShown | null | undefined,
  idCheck: boolean,
  buyerName: string,
): { authorized: true; check: CounterCheck } | { authorized: false } {
  const name = shown?.name.trim() || null;
  if (name !== null && (name.length < NAME_MIN || name.length > NAME_MAX)) {
    throw refused('COLLECTOR_INVALID', `Give who collects, ${NAME_MIN} to ${NAME_MAX} characters.`);
  }
  const idKind = shown?.idKind?.trim() || null;
  const idNumber = shown?.idLast4?.trim() || null;
  if ((idKind === null) !== (idNumber === null)) {
    throw refused(
      'COLLECTOR_INVALID',
      'Give both the kind of document shown and its last four characters.',
    );
  }
  if (idKind !== null && !(ID_KINDS as readonly string[]).includes(idKind)) {
    throw refused('COLLECTOR_INVALID', 'Choose the kind of document shown.');
  }
  const last4 = idNumber === null ? null : idLast4Of(idNumber);
  const named = booking?.collector === 'other';
  if (named && idCheck && booking.collectorIdKind && booking.collectorIdLast4) {
    if (
      idKind === null ||
      last4 === null ||
      !sameDocument(
        { kind: booking.collectorIdKind, last4: booking.collectorIdLast4 },
        { kind: idKind as IdKind, last4 },
      )
    ) {
      return { authorized: false };
    }
  }
  return {
    authorized: true,
    check: {
      receivedBy: name ?? (named ? booking.collectorName! : buyerName),
      receiverRole: named ? 'collector' : 'buyer',
      idKind: idKind as IdKind | null,
      idLast4: last4,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Handover proof (H1, H3)

export interface WhereInput {
  lat: number;
  lng: number;
}

/** H1: a handover's device position, when given: both, within the globe. */
export function whereOf(where: WhereInput | null | undefined): WhereInput | null {
  if (!where) return null;
  const { lat, lng } = where;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw refused('WHERE_INVALID', 'The position is a latitude and a longitude.');
  }
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
}

/** H1: the strongest proof a handover has. */
export function methodOf(proof: {
  codeVerified: boolean;
  signatureMediaId: string | null;
  photoIds: readonly string[];
}): HandoverMethod {
  if (proof.codeVerified) return 'code';
  if (proof.signatureMediaId) return 'signature';
  if (proof.photoIds.length > 0) return 'photo';
  throw refused('PROOF_PHOTOS_INVALID', 'Add your own uploaded photos of this delivery.');
}

/** H6: a buyer's dispute is in time while the window from the handover is open. */
export const disputeOpen = (handedAt: Date, now: Date, hours: number) =>
  now.getTime() <= handedAt.getTime() + hours * 3_600_000;

export function disputeReasonOf(given: string): string {
  const reason = given.trim();
  if (reason.length < 10 || reason.length > 1000) {
    throw refused('REASON_INVALID', 'Say what is wrong, in 10 to 1,000 characters.');
  }
  return reason;
}
