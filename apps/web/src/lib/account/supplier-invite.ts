// A supplier's invite to the trade account (docs/design/supplier-invites.md §1, V1–V3; R2-53): the
// code a seller's link brings to `/trade/join`, kept in a short-lived cookie through sign-in (V3),
// claimed once by the signed-in person, and what the Trade page then says. Pure: unit-tested.
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountSupplierInvite } from '../../i18n/messages/lib-account-supplier-invite';
import { referralCode, TRADE_PAGE } from './referral-code';

const t = (locale: Locale) => translator(locale, libAccountSupplierInvite);

/** Where a seller's invite link lands (Seller Hub's JOIN_PATH): `/trade/join?invite=CODE`. */
export const JOIN_PATH = '/trade/join';
/** The code waits here, httpOnly, until sign-in claims it (V3). */
export const INVITE_COOKIE = 'trade_invite';
/** Growth's claim window (G1): an invite counts within a week of the account being made. */
export const INVITE_DAYS = 7;
/** The query that carries the claim's outcome to the Trade page (W5: a code, never text). */
export const INVITED_PARAM = 'invited';

/** Growth's codes: 8 capitals and digits from 2, as a referral code; typed in any case. */
export const inviteCode = (value: unknown): string | null => referralCode(value);

/** The cookie that keeps `code` through sign-in: first-party, httpOnly, Lax, a week. */
export const inviteCookie = (code: string, secure: boolean) => ({
  name: INVITE_COOKIE,
  value: code,
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  path: '/',
  maxAge: INVITE_DAYS * 86_400,
});

export type InviteOutcome =
  'invited' | 'already' | 'existing' | 'self' | 'unknown' | 'unavailable' | 'signed_out';

/** core-api's answer to `POST /v1/me/supplier-invite` as an outcome; a refusal is one too. */
export function inviteOutcome(status: number, error: unknown): InviteOutcome {
  if (status >= 200 && status < 300) return 'invited';
  if (status === 401) return 'signed_out';
  const code = (error as { error?: { code?: unknown } } | undefined)?.error?.code;
  switch (code) {
    case 'ALREADY_INVITED':
      return 'already';
    case 'INVITE_EXISTING_ACCOUNT':
      return 'existing';
    case 'INVITE_SELF':
      return 'self';
    case 'INVITE_UNKNOWN':
      return 'unknown';
  }
  return status === 400 || status === 404 ? 'unknown' : 'unavailable';
}

/** The Trade page after a claim: the outcome added to its query. */
export const invitedPath = (outcome: InviteOutcome) =>
  `${TRADE_PAGE}?${INVITED_PARAM}=${outcome}#application`;

type Refusal = Exclude<InviteOutcome, 'invited'>;
const REFUSALS: readonly Refusal[] = [
  'already',
  'existing',
  'self',
  'unknown',
  'unavailable',
  'signed_out',
];

/** What the person sees when an invite was not added; the application goes ahead either way. */
export const inviteRefusals = (locale: Locale): Record<Refusal, string> => {
  const say = t(locale);
  return Object.fromEntries(
    REFUSALS.map((outcome) => [outcome, say(`refusal.${outcome}`)] as const),
  ) as Record<Refusal, string>;
};

/** The outcome from the page's query, or null for none or one we did not write. */
export const inviteOutcomeOf = (value: string | undefined): InviteOutcome | null =>
  value === 'invited' || (value !== undefined && (REFUSALS as readonly string[]).includes(value))
    ? (value as InviteOutcome)
    : null;

/** The person's attribution, as far as the page needs it (`GET /v1/me/supplier-invite`). */
export interface SupplierAttribution {
  sellerName: string | null;
}

/** V5: the fast track orders the queue, so it is said only while the application waits for it. */
export const invitedBy = (sellerName: string | null, locale: Locale) =>
  t(locale)('invitedBy', { seller: sellerName ?? t(locale)('aSupplier') });

/**
 * The Trade page's invite notices: who invited them while the application is undecided (from the
 * attribution, or the claim just made), then why a link was not added. Never an alert: an invite
 * never blocks applying.
 */
export function inviteNotices(
  outcome: InviteOutcome | null,
  attribution: SupplierAttribution | null,
  undecided: boolean,
  locale: Locale,
): string[] {
  const notes: string[] = [];
  if (undecided && (attribution || outcome === 'invited')) {
    notes.push(invitedBy(attribution?.sellerName ?? null, locale));
  }
  if (outcome && outcome !== 'invited') notes.push(t(locale)(`refusal.${outcome}`));
  return notes;
}
