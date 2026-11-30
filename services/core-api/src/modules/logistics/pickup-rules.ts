// Pickup codes and vehicle classes (docs/design/pickup-otp.md, R2-55): which shipments need the
// driver's code, how long a code lives, what a shipment's pickup shows, the code's digest bound to
// its shipment and issue, and the vehicle a consignment's weight calls for. Pure but for the HMAC.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ReferenceKind } from './rules';

/**
 * Smallest first. TD-19 (handover.md V1) adds the pickup truck and the truck, for loads too long
 * or bulky for a mini truck (pipes, steel, tiles by the pallet); the weight bands below still
 * stop at the mini truck, and the size of the load picks a larger one (vehicle-rules.ts).
 */
export const VEHICLE_CLASSES = [
  'two_wheeler',
  'three_wheeler',
  'mini_truck',
  'pickup_truck',
  'truck',
] as const;
export type VehicleClass = (typeof VEHICLE_CLASSES)[number];

/** P7: the heaviest chargeable weight each smaller vehicle takes; above both, a mini truck. */
export interface VehicleBands {
  twoWheelerMaxGrams: number;
  threeWheelerMaxGrams: number;
}

/** Q5: until Ops change them. */
export const DEFAULT_VEHICLE_BANDS: VehicleBands = {
  twoWheelerMaxGrams: 20_000,
  threeWheelerMaxGrams: 500_000,
};
/** P7's bounds: a three-wheeler never takes more than two tonnes. */
export const MAX_THREE_WHEELER_GRAMS = 2_000_000;

/** P7: what is wrong with a pair of bands, in words; empty when they hold. */
export function vehicleBandsProblems(bands: VehicleBands): string[] {
  const problems: string[] = [];
  const { twoWheelerMaxGrams: two, threeWheelerMaxGrams: three } = bands;
  if (!Number.isInteger(two) || two < 1) {
    problems.push('A two-wheeler takes at least 1 gram.');
  }
  if (!Number.isInteger(three) || three <= two) {
    problems.push('A three-wheeler takes more than a two-wheeler.');
  }
  if (three > MAX_THREE_WHEELER_GRAMS) {
    problems.push('A three-wheeler takes at most 2,000 kg.');
  }
  return problems;
}

/** P7: the band above both: every chargeable weight past the three-wheeler's, without a top. */
export const TOP_BAND_VEHICLE: VehicleClass = 'mini_truck';

/** P7: the vehicle a consignment of this chargeable weight needs. */
export function vehicleClassFor(grams: number, bands: VehicleBands): VehicleClass {
  if (grams <= bands.twoWheelerMaxGrams) return 'two_wheeler';
  if (grams <= bands.threeWheelerMaxGrams) return 'three_wheeler';
  return TOP_BAND_VEHICLE;
}

/**
 * P1: the kinds collected from a seller's location; a return's pickup is at the customer's site.
 * A replacement's pickup keeps R1's flow until Seller Hub and Ops show its code (Q8).
 */
export const PICKUP_CODE_KINDS: readonly ReferenceKind[] = ['materials_order', 'seller_order'];
export const needsPickupCode = (kind: ReferenceKind) => PICKUP_CODE_KINDS.includes(kind);

export const PICKUP_CODE = /^\d{6}$/;
/** P4: wrong entries that lock one code. */
export const PICKUP_CODE_MAX_ATTEMPTS = 5;
/** P4: codes a shipment can ever be given. */
export const PICKUP_CODE_MAX_ISSUES = 5;
/** P3: a code lives through its pickup day and this many days after it. */
export const PICKUP_CODE_GRACE_DAYS = 1;

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/**
 * P3: the end of the IST day `PICKUP_CODE_GRACE_DAYS` after the pickup day, or after today when
 * the pickup has slipped past its day.
 */
export function pickupCodeExpiry(pickupDate: string, today: string): Date {
  const from = pickupDate > today ? pickupDate : today;
  const midnightIst = new Date(`${from}T00:00:00.000Z`).getTime() - IST_MS;
  return new Date(midnightIst + (PICKUP_CODE_GRACE_DAYS + 1) * DAY_MS);
}

export const PICKUP_STATES = ['not_required', 'active', 'expired', 'locked', 'confirmed'] as const;
export type PickupState = (typeof PICKUP_STATES)[number];

/** The pickup columns of a shipment. */
export interface PickupFacts {
  status: string;
  pickupCodeRequired: boolean;
  pickupCodeIssue: number;
  pickupCodeExpiresAt: Date | null;
  pickupCodeAttempts: number;
  pickupCodeLockedAt: Date | null;
  pickupConfirmedAt: Date | null;
}

/** What the seller's staff can do with the code now. */
export function pickupState(s: PickupFacts, now: Date): PickupState {
  if (!s.pickupCodeRequired) return 'not_required';
  if (s.pickupConfirmedAt) return 'confirmed';
  if (s.pickupCodeLockedAt) return 'locked';
  if (!s.pickupCodeExpiresAt || s.pickupCodeExpiresAt.getTime() <= now.getTime()) return 'expired';
  return 'active';
}

/** P6: a shipment whose carrier updates wait for the code. */
export const awaitingPickupCode = (s: {
  status: string;
  pickupCodeRequired: boolean;
  pickupConfirmedAt: Date | null;
}) => s.status === 'booked' && s.pickupCodeRequired && s.pickupConfirmedAt === null;

/** The pickup as routes show it: never the code or its digest. */
export function pickupView(s: PickupFacts, now: Date) {
  const required = s.pickupCodeRequired;
  return {
    required,
    state: pickupState(s, now),
    expiresAt: required ? s.pickupCodeExpiresAt : null,
    attemptsLeft: required ? Math.max(0, PICKUP_CODE_MAX_ATTEMPTS - s.pickupCodeAttempts) : 0,
    issuesLeft: required ? Math.max(0, PICKUP_CODE_MAX_ISSUES - s.pickupCodeIssue) : 0,
    confirmedAt: s.pickupConfirmedAt,
  };
}

/** P2: the code's digest, bound to its shipment and issue, under core-api's hash key (base64). */
export function pickupCodeDigest(
  key: string,
  shipmentId: string,
  issue: number,
  code: string,
): string {
  return createHmac('sha256', Buffer.from(key, 'base64'))
    .update(`pickup:${shipmentId}:${issue}:${code}`)
    .digest('hex');
}

/** P2: in constant time; a code of the wrong shape never matches. */
export function pickupCodeMatches(
  key: string,
  shipment: { id: string; pickupCodeIssue: number; pickupCodeDigest: string | null },
  code: string,
): boolean {
  if (!shipment.pickupCodeDigest || !PICKUP_CODE.test(code)) return false;
  const expected = Buffer.from(
    pickupCodeDigest(key, shipment.id, shipment.pickupCodeIssue, code),
    'hex',
  );
  const actual = Buffer.from(shipment.pickupCodeDigest, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
