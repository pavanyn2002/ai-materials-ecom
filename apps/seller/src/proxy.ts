// Runs before every page request: a per-request CSP nonce (R0-15, S7). Seller Hub talks to its own
// origin only: files are read in the browser and sent to its own route handlers.
import { NextResponse, type NextRequest } from 'next/server';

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

/** Scripts run only with this request's nonce; nothing else connects but Seller Hub itself. */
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
    // Catalogue images are served from the media bucket's public prefix (CloudFront in AWS).
    `img-src 'self' data: blob: https:${mediaSource(mediaOrigin)}${development ? ' http:' : ''}`,
    "font-src 'self'",
    `connect-src 'self'${development ? ' ws:' : ''}`,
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
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  // Pages only: not Next's assets, the API, nor the files in public/. Named exactly, so a page
  // whose path ends like a file still gets its CSP (R1-52 APP-15).
  matcher: ['/((?!_next/|api/|(?:favicon\\.ico|icon-(?:192|512)\\.png)$).*)'],
};
