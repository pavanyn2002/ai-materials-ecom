// Runs before every CMS request (docs/design/content.md C6): staff without a session go to the
// staff sign-in, Payload's log-out ends the Identity-backed session too, a cookie-carrying write
// must come from the CMS itself, and only staff may list the images (R1-52: `web` reads images
// through the pages that use them, so a listing would only expose unpublished photos).
import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIE = 'cms_session';
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === '/admin/logout') {
    return NextResponse.redirect(new URL('/auth/signout', request.url));
  }
  if (pathname.startsWith('/admin') && !request.cookies.has(SESSION_COOKIE)) {
    return NextResponse.redirect(new URL('/auth/start', request.url));
  }
  if (/^\/api\/media\/?$/.test(pathname) && !request.cookies.has(SESSION_COOKIE)) {
    return new NextResponse('Not found', { status: 404 });
  }
  const origin = request.headers.get('origin');
  if (
    !SAFE.has(request.method) &&
    request.cookies.has(SESSION_COOKIE) &&
    origin !== null &&
    origin !== request.nextUrl.origin
  ) {
    return new NextResponse('Cross-site request refused', { status: 403 });
  }
  return NextResponse.next();
}

export const config = { matcher: ['/admin/:path*', '/api/:path*'] };
