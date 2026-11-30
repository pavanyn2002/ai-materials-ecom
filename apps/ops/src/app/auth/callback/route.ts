// Exchanges Identity's hand-off code for a staff session server-side, so the session token never
// appears in a URL or in browser JavaScript (ADR-0006).
import { NextResponse, type NextRequest } from 'next/server';
import { config, identity, SESSION_COOKIE } from '../../../lib/server';

export async function GET(request: NextRequest) {
  const { OPS_URL } = config();
  const failed = (reason: string) =>
    NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(reason)}`, OPS_URL));
  const error = request.nextUrl.searchParams.get('error');
  if (error) return failed(error);
  const code = request.nextUrl.searchParams.get('code');
  if (!code) return failed('missing_code');

  const exchanged = await identity().POST('/v1/auth/staff/exchange', { body: { code } });
  if (!exchanged.data) return failed('exchange_failed');

  const response = NextResponse.redirect(new URL('/', OPS_URL));
  response.cookies.set(SESSION_COOKIE, exchanged.data.sessionToken, {
    httpOnly: true,
    secure: OPS_URL.startsWith('https:'),
    sameSite: 'lax',
    path: '/',
    expires: new Date(exchanged.data.expiresAt),
  });
  return response;
}
