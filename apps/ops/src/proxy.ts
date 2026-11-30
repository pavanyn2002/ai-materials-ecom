// Runs before every Ops request: a per-request CSP nonce (R0-15), and the sign-in gate. The
// session itself is checked against Identity in the page (requireStaff); the gate only spares a
// round trip for visitors with no cookie. The edition (editions.md §4.4, FE-03): a page of a module
// this deployment's edition leaves out is not found, by the table in `lib/edition.ts`.
import { NextResponse, type NextRequest } from 'next/server';
import { heldEdition, opsPathOn } from './lib/edition';

/** Where the proxy serves a page the edition leaves out: a route that answers not found. */
export const NOT_IN_EDITION = '/not-in-edition';

// The offline notice is cached by the service worker, never as someone's signed-in page.
const PUBLIC = ['/login', '/auth/', '/offline'];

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

/** Scripts run only with this request's nonce; nothing may frame Ops or load from elsewhere. */
export function contentSecurityPolicy(
  nonce: string,
  development: boolean,
  mediaOrigin?: string,
): string {
  return [
    "default-src 'self'",
    // React refresh evaluates code in development only.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    // next/font and React's style props inject inline styles.
    "style-src 'self' 'unsafe-inline'",
    // Review photos' thumbnails are short-lived Media links on the object store's origin.
    `img-src 'self' data: blob: https:${mediaSource(mediaOrigin)}${development ? ' http:' : ''}`,
    "font-src 'self'",
    `connect-src 'self'${development ? ' ws:' : ''}`,
    // Field mode's service worker and install manifest (field-mode.md §1).
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    ...(development ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!PUBLIC.some((path) => pathname.startsWith(path)) && !request.cookies.has('ops_session')) {
    return NextResponse.redirect(new URL('/login', request.url));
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
  const response = opsPathOn(heldEdition(), pathname)
    ? NextResponse.next({ request: { headers } })
    : NextResponse.rewrite(new URL(NOT_IN_EDITION, request.url), { request: { headers } });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  // Not Next's assets, nor the files in public/ and the manifest that the browser fetches itself:
  // named exactly, so a page whose path ends like a file still gets its CSP (R1-52 APP-15).
  matcher: [
    '/((?!_next/|(?:favicon\\.ico|sw\\.js|icon-(?:192|512)\\.png|manifest\\.webmanifest)$).*)',
  ],
};
