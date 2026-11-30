// Which language a request is served in (docs/design/i18n.md §4, U3–U5). Public pages exist three
// times: English at its path, Hindi under `/hi`, Kannada under `/kn`; the proxy serves a prefixed
// path as the plain one in that language. A person's own pages and the steps of a flow (the
// account, checkout, a payment, a signing, a shared link) have no prefix and follow the `locale`
// cookie. Pure, so the proxy's choices are tested without Next.
//
// R3-34 (adaptability.md §9): every language on the list in force that is not hidden has its
// prefix (`/ta/...`) and is taken from the cookie; without a list, the one this module holds
// (`languages()`, the shipped three until core-api answers).
import {
  DEFAULT_LOCALE,
  localePath,
  parseLocale,
  splitLocalePath,
  type LanguageEntry,
} from '@platform/contracts/locales';
import { languages as languagesInForce, type Locale } from './catalogue';

/** The page's own path and query without a language prefix, set by the proxy (the switch). */
export const PATH_HEADER = 'x-page-path';

/** The language cookie lasts a year; it holds only a language's code (i18n.md §7). */
export const LOCALE_COOKIE_DAYS = 365;

/** Paths that are never under a language prefix: a person's own pages and the steps of a flow. */
export const UNPREFIXED_PATHS = [
  '/account',
  '/pay',
  '/sign',
  '/q',
  '/b',
  '/c',
  '/cart',
  '/compare',
  '/boards',
  '/search',
  '/offline',
  '/trade/join',
] as const;

/** A page search engines index, in three languages (hreflang): every page but the above. */
export const isLocalisedPage = (path: string): boolean =>
  !UNPREFIXED_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

/** The app's route handlers and build assets: never under a language prefix. */
const APP_INTERNAL = /^\/(api|_next)(\/|$)/;

export interface LocaleRoute {
  /** The language the page renders in. */
  locale: Locale;
  /** The path the app serves (the prefix taken off). */
  path: string;
  /** Whether the proxy rewrites to `path` (the request had a prefix). */
  rewrite: boolean;
  /** Where to send the browser instead (its chosen language's public page), else null. */
  redirectTo: string | null;
  /** The language to remember in the cookie (a prefixed page was visited), else null. */
  remember: Locale | null;
}

/**
 * The language for a request: a prefix wins (and is remembered); otherwise the cookie's language,
 * and a public page read without a prefix in Hindi or Kannada is sent to its prefixed address so
 * the URL always says the language (GET and HEAD only, never a form's POST).
 */
export function routeLocale(
  request: {
    pathname: string;
    search: string;
    method: string;
    cookie: string | undefined;
  },
  languages: readonly LanguageEntry[] = languagesInForce(),
): LocaleRoute {
  const { locale: prefixed, path } = splitLocalePath(request.pathname, languages);
  // A prefix never reaches the app's routes or assets: `/hi/api/...` is served as written (a 404),
  // so a path-based rule in front of `/api` cannot be stepped around through a language.
  if (prefixed && APP_INTERNAL.test(path)) {
    const locale = parseLocale(request.cookie, languages) ?? DEFAULT_LOCALE;
    return { locale, path: request.pathname, rewrite: false, redirectTo: null, remember: null };
  }
  if (prefixed) {
    const remembered = parseLocale(request.cookie, languages);
    return {
      locale: prefixed,
      path,
      rewrite: true,
      redirectTo: null,
      remember: remembered === prefixed ? null : prefixed,
    };
  }
  const chosen = parseLocale(request.cookie, languages) ?? DEFAULT_LOCALE;
  const reading = request.method === 'GET' || request.method === 'HEAD';
  if (chosen !== DEFAULT_LOCALE && reading && isLocalisedPage(path)) {
    return {
      locale: chosen,
      path,
      rewrite: false,
      redirectTo: `${localePath(chosen, path)}${request.search}`,
      remember: null,
    };
  }
  return { locale: chosen, path, rewrite: false, redirectTo: null, remember: null };
}

/**
 * Where the language switch returns to: a path on this site only (no other origin, no scheme, no
 * `//`, no backslash), with its language prefix replaced by the new language's on public pages.
 * Anything else returns to the home page in that language.
 */
export function switchTarget(locale: Locale, returnTo: unknown): string {
  const home = localePath(locale, '/');
  if (typeof returnTo !== 'string' || returnTo.length > 2_000) return home;
  if (!returnTo.startsWith('/') || returnTo.startsWith('//') || /[\\\s]/.test(returnTo)) {
    return home;
  }
  let url: URL;
  try {
    url = new URL(returnTo, 'https://site.invalid');
  } catch {
    return home;
  }
  if (url.origin !== 'https://site.invalid') return home;
  const { path } = splitLocalePath(url.pathname, languagesInForce());
  const target = isLocalisedPage(path) ? localePath(locale, path) : path;
  // Checked again after normalisation: `/.//evil.com` and `/hi//evil.com` come out as `//evil.com`.
  if (!target.startsWith('/') || target.startsWith('//') || target.startsWith('/\\')) return home;
  return `${target}${url.search}`;
}

/**
 * An internal link in a language: a public page gets the language's prefix (`/services` in Hindi
 * is `/hi/services`, `/#how` is `/hi#how`); a person's own pages, other origins and English links
 * are left as they are.
 */
export function localeHref(locale: Locale, href: string): string {
  if (locale === DEFAULT_LOCALE || !href.startsWith('/') || href.startsWith('//')) return href;
  const cut = href.search(/[?#]/);
  const path = cut === -1 ? href : href.slice(0, cut);
  const rest = cut === -1 ? '' : href.slice(cut);
  if (splitLocalePath(path, languagesInForce()).locale || !isLocalisedPage(path)) return href;
  return `${localePath(locale, path)}${rest}`;
}
