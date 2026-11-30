// The carrier's pickup at the seller's door (docs/design/pickup-otp.md): the vehicle the carrier
// sends, the driver's code read off a form, and what the order page offers for the code now; and
// the buyer's code at the counter for a store pickup (trade-extras.md E4). core-api decides; these only shape the words and the forms. Pure.
import type { SellerOrder } from './orders';
import { moment } from './format';

export type PickupCode = NonNullable<SellerOrder['pickupCode']>;
export type VehicleClass = NonNullable<NonNullable<SellerOrder['shipment']>['vehicleClass']>;

/** P7: the vehicle the carrier sends, in the seller's words. */
export const VEHICLE_TEXT: Record<VehicleClass, string> = {
  two_wheeler: 'A two-wheeler',
  three_wheeler: 'A three-wheeler',
  mini_truck: 'A mini truck',
  pickup_truck: 'A pickup truck',
  truck: 'A truck',
};

/** The driver's six digits, as typed: spaces and dashes are dropped. */
export function pickupCodeFrom(
  value: unknown,
): { ok: true; value: string } | { ok: false; error: 'pickup_code' } {
  const code = String(value ?? '').replace(/[\s-]/g, '');
  return /^\d{6}$/.test(code) ? { ok: true, value: code } : { ok: false, error: 'pickup_code' };
}

export interface PickupPanel {
  /** The panel's tone: for the seller to act, done, or a problem. */
  tone: 'you' | 'done' | 'problem';
  text: string;
  /** The code field is offered. */
  canEnter: boolean;
  /** A new code for the driver can be asked for. */
  canRenew: boolean;
}

/**
 * What the order page offers for the pickup code (P1–P4): enter the driver's code while it is
 * good, ask the carrier for a new one when it has expired or locked (while codes are left), or
 * say it was handed over. Null when the pickup needs no code. An expiry passed since core-api
 * answered reads as expired.
 */
export function pickupPanel(pickup: PickupCode | null, now: Date): PickupPanel | null {
  if (!pickup || !pickup.required) return null;
  if (pickup.state === 'confirmed') {
    return {
      tone: 'done',
      text: `Handed over against the driver’s code${pickup.confirmedAt ? ` on ${moment(pickup.confirmedAt)}` : ''}.`,
      canEnter: false,
      canRenew: false,
    };
  }
  const lapsed =
    pickup.state === 'expired' ||
    (pickup.expiresAt !== null && Date.parse(pickup.expiresAt) <= now.getTime());
  const renewable = pickup.issuesLeft > 0;
  const renew = renewable
    ? 'Ask for a new one: the carrier sends it to the driver.'
    : 'No new codes are left for this pickup; call seller support.';
  if (pickup.state === 'locked') {
    return {
      tone: 'problem',
      text: `Too many wrong codes. ${renew}`,
      canEnter: false,
      canRenew: renewable,
    };
  }
  if (lapsed) {
    return {
      tone: 'problem',
      text: `The pickup code has expired. ${renew}`,
      canEnter: false,
      canRenew: renewable,
    };
  }
  const tries = pickup.attemptsLeft === 1 ? '1 try' : `${pickup.attemptsLeft} tries`;
  return {
    tone: 'you',
    text: `Hand the goods over only against the driver’s pickup code. Enter it here when the driver shows it: it works until ${pickup.expiresAt ? moment(pickup.expiresAt) : 'the day after the pickup'}, ${tries} left.`,
    canEnter: true,
    // A new code replaces the driver's mid-pickup and uses one of five: only once this one is
    // expired or locked (Ops can still issue one on request).
    canRenew: false,
  };
}

// Store pickup at the seller's counter (docs/design/trade-extras.md E4): the buyer brings the code
// we sent them, the counter's staff enter it, and only then are the goods handed over. The buyer,
// not the seller, asks for a new code (at most five), so the seller never renews one.
export type CounterPickup = NonNullable<SellerOrder['counterPickup']>;

/**
 * What the order page offers for a store pickup's code: ready it once packed, enter the buyer's
 * code while it is good, say why not when it is locked, or say it was collected. Null for a
 * delivery, and before acceptance or after cancelling.
 */
export function counterPanel(
  pickup: CounterPickup | null,
  status: SellerOrder['status'],
): Omit<PickupPanel, 'canRenew'> | null {
  if (!pickup) return null;
  if (pickup.state === 'picked_up') {
    return {
      tone: 'done',
      text: `Collected by the buyer against their code${pickup.pickedUpAt ? ` on ${moment(pickup.pickedUpAt)}` : ''}.`,
      canEnter: false,
    };
  }
  if (status === 'confirmed') {
    return {
      tone: 'you',
      text: 'Pack the goods, then mark the order ready: the buyer is sent a pickup code. Hand the goods over only against it.',
      canEnter: false,
    };
  }
  if (status !== 'dispatched') return null;
  if (pickup.state === 'not_issued') {
    return {
      tone: 'problem',
      text: 'The buyer has not been sent a pickup code yet. Mark the order ready again.',
      canEnter: false,
    };
  }
  if (pickup.state === 'locked') {
    return {
      tone: 'problem',
      text:
        pickup.issuesLeft > 0
          ? 'Too many wrong codes: this code is locked. The buyer can get a new one from their order; enter that one.'
          : 'Too many wrong codes, and the buyer has no new codes left; call seller support.',
      canEnter: false,
    };
  }
  const tries = pickup.attemptsLeft === 1 ? '1 try' : `${pickup.attemptsLeft} tries`;
  return {
    tone: 'you',
    text: `Hand the goods over only against the buyer’s pickup code. Enter the 6 digits the buyer shows you: ${tries} left.`,
    canEnter: true,
  };
}

/** The counter's refusals in the buyer's terms; the driver's words name the carrier's driver. */
const COUNTER_ERRORS: Record<string, string> = {
  pickup_code: 'counter_code',
  PICKUP_CODE_INVALID: 'counter_code_invalid',
  PICKUP_CODE_LOCKED: 'counter_code_locked',
};

export const counterErrorCode = (code: string): string => COUNTER_ERRORS[code] ?? code;
