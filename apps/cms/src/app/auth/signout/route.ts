// Ends the staff session at Identity and forgets the cookie.
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { NextResponse, type NextRequest } from 'next/server';
import { env, SESSION_COOKIE } from '../session';

export async function GET(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    // Best effort: the cookie goes regardless, and the session expires on its own.
    await createIdentityClient({ baseUrl: env().IDENTITY_URL, getToken: () => token })
      .POST('/v1/auth/logout')
      .catch(() => undefined);
  }
  const response = new NextResponse('You are signed out of the CMS.', {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
