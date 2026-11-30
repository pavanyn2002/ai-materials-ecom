// Sends the browser to Identity's staff sign-in, which returns to /auth/callback.
import { NextResponse } from 'next/server';
import { env } from '../session';

export function GET() {
  const { IDENTITY_URL, IDENTITY_PUBLIC_URL, CMS_URL } = env();
  const start = new URL('/v1/auth/staff/start', IDENTITY_PUBLIC_URL ?? IDENTITY_URL);
  start.searchParams.set('returnTo', `${CMS_URL}/auth/callback`);
  return NextResponse.redirect(start);
}
