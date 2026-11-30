// Store pickup's codes (docs/design/trade-extras.md E4): the buyer's six digits, checked at the
// seller's counter as pickup-otp.md checks a driver's, with Logistics' digest (HMAC under the
// platform's key over the order, the issue and the code). Five wrong entries lock a code; an order
// is given at most five. The code leaves only in its event to Comms; the order keeps its digest.
import { randomInt } from 'node:crypto';
import {
  PICKUP_CODE_MAX_ATTEMPTS,
  PICKUP_CODE_MAX_ISSUES,
  pickupCodeDigest,
  pickupCodeMatches,
} from '../logistics';

export const COUNTER_PICKUP_STATES = ['not_issued', 'active', 'locked', 'picked_up'] as const;
export type CounterPickupState = (typeof COUNTER_PICKUP_STATES)[number];

/** A pickup order's code columns. */
export interface CounterPickupFacts {
  id: string;
  pickupCodeHmac: string | null;
  pickupCodeIssues: number;
  pickupCodeAttempts: number;
  pickedUpAt: Date | null;
}

/** A new code for the `issue`-th time: the code for the buyer, the digest for the order. */
export function issueCode(key: string, orderId: string, issue: number) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  return { code, hmac: pickupCodeDigest(key, orderId, issue, code) };
}

/** E4: the code entered is the order's current one (in constant time). */
export const checkCode = (key: string, order: CounterPickupFacts, code: string): boolean =>
  pickupCodeMatches(
    key,
    {
      id: order.id,
      pickupCodeIssue: order.pickupCodeIssues,
      pickupCodeDigest: order.pickupCodeHmac,
    },
    code,
  );

/** What the seller can do with the code now. */
export function counterPickupState(order: CounterPickupFacts): CounterPickupState {
  if (order.pickedUpAt) return 'picked_up';
  if (order.pickupCodeIssues === 0) return 'not_issued';
  if (order.pickupCodeAttempts >= PICKUP_CODE_MAX_ATTEMPTS) return 'locked';
  return 'active';
}

/** E4: whether the buyer may be given another code. */
export const mayReissue = (order: CounterPickupFacts): boolean =>
  !order.pickedUpAt && order.pickupCodeIssues < PICKUP_CODE_MAX_ISSUES;

/** The pickup as routes show it: never the code or its digest. */
export function counterPickupView(order: CounterPickupFacts) {
  return {
    state: counterPickupState(order),
    attemptsLeft:
      order.pickupCodeIssues === 0
        ? 0
        : Math.max(0, PICKUP_CODE_MAX_ATTEMPTS - order.pickupCodeAttempts),
    issuesLeft: Math.max(0, PICKUP_CODE_MAX_ISSUES - order.pickupCodeIssues),
    pickedUpAt: order.pickedUpAt,
  };
}
