// A supplier's own delivery's code (docs/design/own-delivery.md D1–D5, FG-14): the buyer reads a
// six-digit code on their order and gives it to the driver; the driver or the seller enters it in
// Seller Hub when the goods are handed over. As the pickup code (pickup-otp.md P2–P5): one code
// per delivery (the whole order, or one part) and per issue, five wrong entries lock it, at most
// five issues. The code is not kept: it is worked out from the platform's key, so the buyer's page
// can show it again and nothing at rest reveals it; only who confirmed it and when are kept.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const DELIVERY_CODE = /^\d{6}$/;
/** D3: wrong entries that lock one code. */
export const DELIVERY_CODE_MAX_ATTEMPTS = 5;
/** D3: codes one delivery can ever be given. */
export const DELIVERY_CODE_MAX_ISSUES = 5;

export const DELIVERY_CODE_POLICIES = ['off', 'optional', 'required'] as const;
export type DeliveryCodePolicy = (typeof DELIVERY_CODE_POLICIES)[number];

export const DELIVERY_CODE_STATES = ['active', 'locked', 'confirmed'] as const;
export type DeliveryCodeState = (typeof DELIVERY_CODE_STATES)[number];

/** A delivery's code as kept: never the code itself. */
export interface DeliveryCodeFacts {
  /** The whole order's id, or the part's (`odp_…`). */
  targetId: string;
  issue: number;
  attempts: number;
  confirmedAt: Date | null;
}

/**
 * D1: the code of `targetId`'s `issue`-th issue: six digits of HMAC-SHA256 under the platform's
 * key over the delivery and the issue (the first 15 hex digits mod 10⁶), so another delivery's
 * code or an earlier issue's never matches.
 */
export function deliveryCode(key: string, targetId: string, issue: number): string {
  const hex = createHmac('sha256', Buffer.from(key, 'base64'))
    .update(`delivery:${targetId}:${issue}`)
    .digest('hex')
    .slice(0, 15);
  return String(Number(BigInt(`0x${hex}`) % 1_000_000n)).padStart(6, '0');
}

/** D2: the code entered is the delivery's current one, compared in constant time. */
export function deliveryCodeMatches(key: string, facts: DeliveryCodeFacts, code: string): boolean {
  if (!DELIVERY_CODE.test(code)) return false;
  const expected = Buffer.from(deliveryCode(key, facts.targetId, facts.issue));
  const actual = Buffer.from(code);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function deliveryCodeState(facts: DeliveryCodeFacts): DeliveryCodeState {
  if (facts.confirmedAt) return 'confirmed';
  return facts.attempts >= DELIVERY_CODE_MAX_ATTEMPTS ? 'locked' : 'active';
}

/** D3: whether the buyer may be given another code. */
export const mayRenew = (facts: DeliveryCodeFacts): boolean =>
  !facts.confirmedAt && facts.issue < DELIVERY_CODE_MAX_ISSUES;

/**
 * D4: what the seller's step needs. `required`: a code, right. `optional`: a code is checked when
 * given; photos stand in when it is not. `off`: no code is read, even when given.
 */
export function codeNeeded(
  policy: DeliveryCodePolicy,
  given: boolean,
): 'check' | 'skip' | 'missing' {
  if (policy === 'off') return 'skip';
  if (given) return 'check';
  return policy === 'required' ? 'missing' : 'skip';
}

/** The code's state as the routes show it to the seller: never the code. */
export function deliveryCodeView(facts: DeliveryCodeFacts | null) {
  if (!facts) {
    return {
      state: 'active' as DeliveryCodeState,
      attemptsLeft: DELIVERY_CODE_MAX_ATTEMPTS,
      issuesLeft: DELIVERY_CODE_MAX_ISSUES - 1,
      confirmedAt: null,
    };
  }
  return {
    state: deliveryCodeState(facts),
    attemptsLeft: Math.max(0, DELIVERY_CODE_MAX_ATTEMPTS - facts.attempts),
    issuesLeft: Math.max(0, DELIVERY_CODE_MAX_ISSUES - facts.issue),
    confirmedAt: facts.confirmedAt,
  };
}
