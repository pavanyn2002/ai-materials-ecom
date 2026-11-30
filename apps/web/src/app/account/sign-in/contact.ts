// Where the sign-in code went (R1-52): kept in a short-lived cookie on the sign-in path rather
// than in the URL, so the contact stays out of access logs and browser history.

export const SIGN_IN_CONTACT_COOKIE = 'web_sign_in_to';

/** The contact to show back, only when it looks like one. */
export function shownContact(value: string | undefined): string | undefined {
  return value && /^[\w.+@ -]{5,80}$/.test(value) ? value : undefined;
}
