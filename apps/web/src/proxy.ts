// Runs before every page request on the public site: a per-request CSP nonce (R0-15),
// attribution (docs/design/content.md §4, C5), the first and last campaign touch in one
// first-party cookie holding no personal data, and a referral link's code (growth.md G1), kept
// until sign-in claims it. The page's language (R3-02, docs/design/i18n.md §4): `/hi/...` and
// `/kn/...` are served as the plain path in Hindi or Kannada, and `x-locale` tells the page; a
// language added at runtime (R3-34) has its prefix too once the list in force names it. The
// edition (editions.md §4.4, FE-03): a page of a product this deployment leaves out is not found,
// by the table of path prefixes in `lib/edition.ts`; "Your account" without Projects is the orders.
import {
  ATTRIBUTION_COOKIE,
  decodeAttribution,
  encodeAttribution,
  nextAttribution,
  touchFrom,
} from '@platform/attribution';
import { LOCALE_COOKIE, LOCALE_HEADER } from '@platform/contracts/locales';
import { NextResponse, type NextRequest } from 'next/server';
import { LOCALE_COOKIE_DAYS, PATH_HEADER, routeLocale } from './i18n/routing';
import { createLanguagesHolder, readLanguages } from './i18n/remote';
import { isIndexedLocale } from './i18n/seo';
import { REFERRAL_COOKIE, referralFromUrl } from './lib/account/referral-code';
import { env } from './lib/config';
import { createCookieDays } from './lib/cookie-days';
import {
  accountHome,
  createEditionHolder,
  editionOf,
  pathOn,
  type EditionView,
} from './lib/edition';
import { publicSettings } from './lib/public-settings';

/** The cookies' lifetimes in force (`privacy.cookies.*`), held here and read in the background. */
const cookieDays = createCookieDays(async () => publicSettings(env().CORE_API_URL));
/** The languages in force (`GET /v1/i18n/languages`), held here and read in the background. */
const languagesInForce = createLanguagesHolder(async () => readLanguages(env().CORE_API_URL));
/** The edition in force (`platform` in the public settings), held here as the cookie lifetimes. */
const editionInForce = createEditionHolder(async () => editionOf(env().CORE_API_URL));

/** Where the proxy serves a page the edition leaves out: a route that answers not found. */
export const NOT_IN_EDITION = '/not-in-edition';

/**
 * What the edition does to a page (its path without the language prefix): `null` to serve it,
 * `notFound` for a page of a product left out, or a path to go to instead.
 */
export function editionRoute(view: EditionView, path: string): null | 'notFound' | string {
  const home = accountHome(view);
  if (path === '/account/projects' && home !== path) return home;
  return pathOn(view, path) ? null : 'notFound';
}

/**
 * The origin Media's links are served from (`MEDIA_ORIGIN`), as a CSP source: LocalStack's plain
 * http origin locally, which `https:` does not cover; CloudFront and S3 in AWS are https anyway.
 * Empty when unset or not a URL.
 */
function mediaSource(url: string | undefined): string {
  if (!url) return '';
  try {
    return ` ${new URL(url).origin}`;
  } catch {
    return '';
  }
}

/** Scripts run only with this request's nonce; images may come from the CDN (https) and Media. */
export function contentSecurityPolicy(
  nonce: string,
  development: boolean,
  mediaOrigin?: string,
): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    // next/font and React's style props inject inline styles.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: https:${mediaSource(mediaOrigin)}${development ? ' http:' : ''}`,
    "font-src 'self'",
    `connect-src 'self'${development ? ' ws:' : ''}`,
    // The installable site: its service worker and manifest (public-site.md W6).
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    ...(development ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

/** The new cookie value when this visit credits a campaign, or null to leave it as it is. */
export function attributionUpdate(request: NextRequest, now: Date): string | null {
  const touch = touchFrom(request.nextUrl, request.headers.get('referer'), now);
  if (!touch) return null;
  const current = decodeAttribution(request.cookies.get(ATTRIBUTION_COOKIE)?.value);
  return encodeAttribution(nextAttribution(current, touch));
}

export function proxy(request: NextRequest) {
  const languages = languagesInForce();
  const route = routeLocale(
    {
      pathname: request.nextUrl.pathname,
      search: request.nextUrl.search,
      method: request.method,
      cookie: request.cookies.get(LOCALE_COOKIE)?.value,
    },
    languages,
  );
  // A public page read in another language without its prefix: its address in that language.
  if (route.redirectTo) return NextResponse.redirect(new URL(route.redirectTo, request.url), 307);

  const byEdition = editionRoute(editionInForce(), route.path);
  if (byEdition !== null && byEdition !== 'notFound') {
    return NextResponse.redirect(new URL(byEdition, request.url), 307);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(
    nonce,
    process.env.NODE_ENV === 'development',
    process.env.MEDIA_ORIGIN,
  );
  // Next.js reads the nonce from the request's CSP header and stamps its own scripts with it.
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', csp);
  headers.set('x-nonce', nonce);
  // Always the proxy's own values: a client's x-locale or x-page-path never reaches a page.
  headers.set(LOCALE_HEADER, route.locale);
  headers.set(PATH_HEADER, `${route.path}${request.nextUrl.search}`);
  let response: NextResponse;
  if (route.rewrite || byEdition === 'notFound') {
    const target = request.nextUrl.clone();
    target.pathname = byEdition === 'notFound' ? NOT_IN_EDITION : route.path;
    response = NextResponse.rewrite(target, { request: { headers } });
  } else {
    response = NextResponse.next({ request: { headers } });
  }
  response.headers.set('content-security-policy', csp);
  // A language still in draft is readable but not indexed (i18n.md U15).
  if (route.rewrite && !isIndexedLocale(route.locale, languages)) {
    response.headers.set('x-robots-tag', 'noindex');
  }
  if (route.remember) {
    response.cookies.set(LOCALE_COOKIE, route.remember, {
      httpOnly: true,
      secure: request.nextUrl.protocol === 'https:',
      sameSite: 'lax',
      path: '/',
      maxAge: LOCALE_COOKIE_DAYS * 86_400,
    });
  }

  const days = cookieDays();
  const attribution = attributionUpdate(request, new Date());
  if (attribution) {
    response.cookies.set(ATTRIBUTION_COOKIE, attribution, {
      httpOnly: true,
      secure: request.nextUrl.protocol === 'https:',
      sameSite: 'lax',
      path: '/',
      maxAge: days.attributionCookieDays * 86_400,
    });
  }

  // A friend's link (`?ref=CODE`) on any page: the latest code is kept for the days the privacy
  // notice states (a week as shipped); sign-in claims it once (growth.md §4).
  const referral = referralFromUrl(request.nextUrl);
  if (referral) {
    response.cookies.set(REFERRAL_COOKIE, referral, {
      httpOnly: true,
      secure: request.nextUrl.protocol === 'https:',
      sameSite: 'lax',
      path: '/',
      maxAge: days.referralCookieDays * 86_400,
    });
  }
  return response;
}

export const config = {
  // Pages only: not Next's assets, the API, or files.
  matcher: [
    '/((?!_next/|api/|favicon|sw\\.js|sw-push\\.js|.*\\.(?:svg|png|ico|webp|jpg|woff2|xml|txt|webmanifest)$).*)',
  ],
};
