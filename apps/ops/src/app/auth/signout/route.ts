// Ends the staff session at Identity, then forgets the cookie. The browser also clears this
// origin's cache and storage as it follows the redirect (R1-52 APP-4): field mode's queue and
// anything else a shared site phone kept for the staff member who signed out.
import { NextResponse, type NextRequest } from 'next/server';
import { fromOps } from '../../../lib/same-origin';
import { config, identity, SESSION_COOKIE, sessionToken } from '../../../lib/server';

export async function POST(request: NextRequest) {
  // Only Ops' own sign-out button (R1-52 APP-8): another site's form would sign staff out and, with
  // Clear-Site-Data, delete a site phone's unsent reports. Browsers send Origin on every POST.
  if (!fromOps(request)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const token = await sessionToken();
  if (token) await identity(token).POST('/v1/auth/logout');
  const response = NextResponse.redirect(new URL('/login?signedOut=1', config().OPS_URL), 303);
  response.cookies.delete(SESSION_COOKIE);
  response.headers.set('Clear-Site-Data', '"cache", "storage"');
  return response;
}
