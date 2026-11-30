// Exchanges Identity's hand-off code for a staff session, so the token never appears in a URL
// or in browser JavaScript (ADR-0006).
import { NextResponse, type NextRequest } from 'next/server';
import { env, identity, SESSION_COOKIE } from '../session';

export async function GET(request: NextRequest) {
  const { CMS_URL } = env();
  const failed = (reason: string) =>
    new NextResponse(`Sign-in failed: ${reason}. Try again from ${CMS_URL}/admin.`, {
      status: 401,
    });
  // The IdP's error is not echoed: a link could otherwise put any words on this page (R1-52).
  if (request.nextUrl.searchParams.has('error')) return failed('the sign-in was not completed');
  const code = request.nextUrl.searchParams.get('code');
  if (!code) return failed('missing_code');

  const exchanged = await identity().POST('/v1/auth/staff/exchange', { body: { code } });
  if (!exchanged.data) return failed('exchange_failed');

  const response = NextResponse.redirect(new URL('/admin', CMS_URL));
  response.cookies.set(SESSION_COOKIE, exchanged.data.sessionToken, {
    httpOnly: true,
    secure: CMS_URL.startsWith('https:'),
    sameSite: 'lax',
    path: '/',
    expires: new Date(exchanged.data.expiresAt),
  });
  return response;
}
