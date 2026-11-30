// Where the sign-in code went (R1-52 APP-11): kept in a short-lived cookie on the sign-in path
// rather than in the URL, so the email or phone number stays out of access logs and browser
// history. Apart from actions.ts, which as a 'use server' file exports async functions only.

export const SIGN_IN_CONTACT_COOKIE = 'seller_sign_in_to';
export const SIGN_IN_PATH = '/sign-in';

/** The contact to show back, only when it looks like one. */
export function shownContact(value: string | undefined): string | undefined {
  return value && /^[\w.+@ -]{5,80}$/.test(value) ? value : undefined;
}
