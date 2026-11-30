// Sends the browser to Identity, which runs the OIDC round trip with the company IdP and comes
// back to /auth/callback with a one-time hand-off code (ADR-0006).
import { NextResponse } from 'next/server';
import { config } from '../../../lib/server';

export function GET() {
  const { IDENTITY_URL, IDENTITY_PUBLIC_URL, OPS_URL } = config();
  // In AWS, Ops reaches Identity internally but the browser needs its public address.
  const start = new URL('/v1/auth/staff/start', IDENTITY_PUBLIC_URL ?? IDENTITY_URL);
  start.searchParams.set('returnTo', `${OPS_URL}/auth/callback`);
  return NextResponse.redirect(start);
}
