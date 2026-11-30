// A referral code as people type it, and the one a `?ref=` link brings (docs/design/growth.md §4,
// G1; R2-02). The middleware keeps it in a first-party cookie until the visitor signs in, so this
// file stays small and edge-safe: no schema library, no API types.

/**
 * The code from a `?ref=` link, kept until sign-in claims it once. httpOnly; never personal data.
 * It is kept for `privacy.cookies.referral_days` (a week as shipped), which the privacy notice
 * states; the proxy reads it. core-api decides whether a code still counts (G1).
 */
export const REFERRAL_COOKIE = 'web_ref';
/** Pro's own cookie for a business's referral code (its `src/lib/referral.ts`). */
export const PRO_REFERRAL_COOKIE = 'pro_referral';
/** core-api's codes: 8 capitals and digits from 2 (no 0 or 1, which read as O and I). */
const CODE = /^[A-Z2-9]{8}$/;

/** The code trimmed and in capitals, or null when it cannot be one. */
export function referralCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return CODE.test(code) ? code : null;
}

/** Where a trade account's code is entered: its link carries the code in that page's own query. */
export const TRADE_PAGE = '/account/trade';

/**
 * The code to keep from this page view's `?ref=`, or null. A trade account's link goes to the
 * Trade page, which reads its own query, so it is not kept for the person's claim at sign-in.
 */
export function referralFromUrl(url: URL): string | null {
  if (url.pathname === TRADE_PAGE || url.pathname.startsWith(`${TRADE_PAGE}/`)) return null;
  return referralCode(url.searchParams.get('ref'));
}
