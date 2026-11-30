// A cookie Identity no longer accepts (expired, revoked, staff disabled): ask the person to sign in
// again. A GET never forgets the cookie (R1-52 APP-8): any site could link here and sign staff out.
// The refused cookie stays harmless until the next sign-in replaces it; every page checks it with
// Identity first (requireStaff) and comes back here.
import { NextResponse } from 'next/server';
import { config } from '../../../lib/server';

export function GET() {
  return NextResponse.redirect(new URL('/login?error=expired', config().OPS_URL));
}
