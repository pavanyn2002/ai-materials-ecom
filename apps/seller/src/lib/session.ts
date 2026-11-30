// Seller Hub's server plumbing (docs/design/seller-hub.md S1): Identity's session token in an
// httpOnly cookie, the seller organisation the session acts for, and API clients that act as the
// signed-in seller. Never imported by client components.
import 'server-only';
import { createCommsClient } from '@platform/contracts/clients/comms';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextResponse } from 'next/server';
import { cache } from 'react';
import { env } from './config';
import { forwardedFor } from './forwarded';
import { safeNext } from './paths';

/** httpOnly so scripts never see it; Lax so a link from an email still signs the seller in. */
export const SESSION_COOKIE = 'seller_session';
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

export interface Seller {
  token: string;
  userId: string;
  displayName: string | null;
  org: { id: string; name: string; role: string };
  /** Owners apply, upload and change offers (Q4); members see everything and change nothing. */
  isOwner: boolean;
}

/** Identity did not answer: not the same as being signed out. */
export class IdentityUnavailable extends Error {
  constructor() {
    super('IDENTITY_UNAVAILABLE');
    this.name = 'IdentityUnavailable';
  }
}

/**
 * The signed-in user and their seller organisations; null when signed out. Identity being down
 * throws, so a hiccup never reads as a signed-out seller.
 */
export const currentUser = cache(async () => {
  const token = await sessionToken();
  if (!token) return null;
  const me = await identity(token)
    .GET('/v1/me')
    .catch(() => {
      throw new IdentityUnavailable();
    });
  if (!me.data) {
    if (me.response.status === 401 || me.response.status === 403) return null;
    throw new IdentityUnavailable();
  }
  return {
    token,
    me: me.data,
    sellerOrgs: me.data.organisations.filter((o) => o.kind === 'seller'),
  };
});

type User = NonNullable<Awaited<ReturnType<typeof currentUser>>>;

const sellerOf = (user: User, org: User['sellerOrgs'][number]): Seller => ({
  token: user.token,
  userId: user.me.user.id,
  displayName: user.me.user.displayName,
  org: { id: org.id, name: org.displayName, role: org.role },
  isOwner: org.role === 'owner',
});

/** The signed-in seller for Seller Hub's own JSON routes: null instead of a redirect. */
export async function sellerOrNull(): Promise<Seller | null> {
  const user = await currentUser();
  const active = user?.sellerOrgs.find((o) => o.id === user.me.activeOrgId);
  return user && active ? sellerOf(user, active) : null;
}

/** For JSON routes: the seller, or the answer to send (401 signed out, 503 Identity down). */
export async function apiSeller(): Promise<{ seller: Seller } | { response: NextResponse }> {
  try {
    const seller = await sellerOrNull();
    return seller
      ? { seller }
      : { response: NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 }) };
  } catch {
    return { response: NextResponse.json({ error: 'IDENTITY_UNAVAILABLE' }, { status: 503 }) };
  }
}

/**
 * The signed-in seller, once per request (S1). Without a session the visitor signs in and comes
 * back to `next`; without a seller organisation, or with several and none active, it is chosen on
 * /setup first.
 */
export const requireSeller = cache(async (next: string): Promise<Seller> => {
  const user = await currentUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(safeNext(next))}`);
  let active = user.sellerOrgs.find((o) => o.id === user.me.activeOrgId);
  if (!active && user.sellerOrgs.length === 1) {
    const only = user.sellerOrgs[0]!;
    const switched = await identity(user.token).POST('/v1/me/active-org', {
      body: { orgId: only.id },
    });
    if (switched.data) active = only;
  }
  if (!active) redirect(`/setup?next=${encodeURIComponent(safeNext(next))}`);
  return sellerOf(user, active);
});

/** Server actions that change things: owners only (Q4); a member is told so. */
export async function requireOwner(next: string): Promise<Seller> {
  const seller = await requireSeller(next);
  if (!seller.isOwner) redirect(`${next}${next.includes('?') ? '&' : '?'}error=owners_only`);
  return seller;
}
