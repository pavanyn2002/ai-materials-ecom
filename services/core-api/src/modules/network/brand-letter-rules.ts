// Brand-authorisation letters (docs/design/buyer-extras.md DL8–DL10; FG-13): a seller whose
// brand is not on the platform uploads the brand's letter; Ops verify it; while it is verified and
// in force the seller's listings of the brand carry the "authorised" badge. Pure.
import { stateMachine } from '@platform/kernel';
import { AUTHORISATION_ROLES, GST_STATE_CODE, type AuthorisationRole } from './supply-rules';

export const LETTER_STATUSES = ['pending', 'verified', 'rejected', 'revoked', 'withdrawn'] as const;
export type LetterStatus = (typeof LETTER_STATUSES)[number];
/** The statuses a letter is live in: one live letter per seller and brand (DL8). */
export const LIVE_LETTER: readonly LetterStatus[] = ['pending', 'verified'];

/** DL9: Ops decide a pending letter and may revoke a verified one; the seller withdraws a live one. */
export const LETTER = stateMachine<LetterStatus>('brand letter', {
  pending: ['verified', 'rejected', 'withdrawn'],
  verified: ['revoked', 'withdrawn'],
  rejected: [],
  revoked: [],
  withdrawn: [],
});

export const LETTER_DECISIONS = ['verify', 'reject', 'revoke'] as const;
export type LetterDecision = (typeof LETTER_DECISIONS)[number];
export const LETTER_DECISION_TO: Record<LetterDecision, LetterStatus> = {
  verify: 'verified',
  reject: 'rejected',
  revoke: 'revoked',
};

export const LETTER_ROLES = AUTHORISATION_ROLES;
/** At most this many live letters a seller (a payload and abuse bound). */
export const MAX_LIVE_LETTERS = 50;
/** India's GST state codes number 38 today; a letter names one to all of them. */
export const MAX_LETTER_STATES = 38;

export const LETTER_PROBLEMS = [
  'brand',
  'states',
  'issued_after_today',
  'expired',
  'too_long',
  'until_before_issue',
] as const;
export type LetterProblem = (typeof LETTER_PROBLEMS)[number];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Adds whole months to a YYYY-MM-DD day, clamped to the month's end. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export interface LetterInput {
  brand: string;
  role: AuthorisationRole;
  stateCodes: readonly string[];
  issuedOn: string;
  validUntil: string;
}

/**
 * DL8: the first problem with a letter as typed, or null. `today` is India's day (YYYY-MM-DD);
 * `maxMonths` is `network.brand_letters.max_months`. Which state codes exist is checked by the
 * service against the GST register.
 */
export function letterProblem(
  input: LetterInput,
  today: string,
  maxMonths: number,
): LetterProblem | null {
  const name = input.brand.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 80) return 'brand';
  const states = new Set(input.stateCodes);
  if (
    states.size === 0 ||
    states.size !== input.stateCodes.length ||
    states.size > MAX_LETTER_STATES ||
    [...states].some((s) => !GST_STATE_CODE.test(s))
  ) {
    return 'states';
  }
  if (!DAY.test(input.issuedOn) || !DAY.test(input.validUntil)) return 'until_before_issue';
  if (input.issuedOn > today) return 'issued_after_today';
  if (input.validUntil < input.issuedOn) return 'until_before_issue';
  if (input.validUntil <= today) return 'expired';
  if (input.validUntil > addMonths(input.issuedOn, maxMonths)) return 'too_long';
  return null;
}

export interface LetterFacts {
  orgId: string;
  role: AuthorisationRole;
  status: LetterStatus;
  validUntil: string;
}

/** DL10: a letter badges while verified and in force on `today` (its last day included). */
export const letterInForce = (l: Pick<LetterFacts, 'status' | 'validUntil'>, today: string) =>
  l.status === 'verified' && l.validUntil >= today;

/**
 * DL10: the badges letters give these sellers, merged under the brand's own: a brand's own badge
 * wins over a letter's, and a distributor's over a dealer's.
 */
export function mergeBadges(
  own: ReadonlyMap<string, AuthorisationRole>,
  letters: readonly LetterFacts[],
  today: string,
): Map<string, AuthorisationRole> {
  const out = new Map(own);
  for (const l of letters) {
    if (!letterInForce(l, today) || own.has(l.orgId)) continue;
    if (l.role === 'distributor' || !out.has(l.orgId)) out.set(l.orgId, l.role);
  }
  return out;
}
