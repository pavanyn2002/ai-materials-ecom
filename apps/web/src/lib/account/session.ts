// The customer area's server plumbing (docs/design/project-home.md §6): Identity's session token in
// an httpOnly cookie, and API clients that act as the signed-in customer. Never imported by client
// components.
import 'server-only';
import { createCommsClient } from '@platform/contracts/clients/comms';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { env } from '../config';
import { forwardedFor } from '../forwarded';
import { signInPath } from './paths';

/** httpOnly so scripts never see it; Lax so a link from a message still signs the customer in. */
export const SESSION_COOKIE = 'web_session';
/** Identity's sessions slide for 30 days; the cookie follows. */
export const SESSION_DAYS = 30;

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export const identity = (token?: string) =>
  createIdentityClient({
    baseUrl: env().IDENTITY_URL,
    getToken: () => token,
    getForwardedFor: forwardedFor,
  });

export const coreApi = (token?: string) =>
  createCoreApiClient({
    baseUrl: env().CORE_API_URL,
    getToken: () => token,
    getForwardedFor: forwardedFor,
  });

/** Notification preferences (docs/design/notification-preferences.md §7). */
export const comms = (token?: string) =>
  createCommsClient({
    baseUrl: env().COMMS_URL,
    getToken: () => token,
    getForwardedFor: forwardedFor,
  });

export interface Customer {
  token: string;
  userId: string;
  displayName: string | null;
}

/**
 * The signed-in customer, once per request. Without a session (or with an expired one) the visitor
 * is sent to sign in and brought back to `next` afterwards.
 */
export const requireCustomer = cache(async (next: string): Promise<Customer> => {
  const token = await sessionToken();
  const signIn = signInPath(next);
  if (!token) redirect(signIn);
  const me = await identity(token).GET('/v1/me');
  if (!me.data) redirect(signIn);
  return { token, userId: me.data.user.id, displayName: me.data.user.displayName };
});
