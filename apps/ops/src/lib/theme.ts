// The Ops theme (R2-65, ops-dark-theme.md): one choice per browser, kept in a cookie the server
// reads, so the page arrives already in its theme with no flash. `system` follows the device.
export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_COOKIE = 'ops_theme';
/** A year: a preference, not a session; sign-out keeps it (it clears storage, not cookies). */
export const THEME_MAX_AGE = 365 * 86_400;

/** A stored or submitted value as a theme: anything unknown, missing or tampered is `system`. */
export const parseTheme = (value: unknown): Theme =>
  THEMES.find((theme) => theme === value) ?? 'system';
