// Server-side plumbing for Ops: config, the staff session cookie, and API clients that act as the
// signed-in staff member. Never imported by client components.
import 'server-only';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import { COMBINED_VIEW, editionFrom, type EditionView } from '@platform/kernel';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { z } from 'zod';
import { parseTheme, THEME_COOKIE, type Theme } from './theme';

const Config = z.object({
  IDENTITY_URL: z.url(),
  /** Where browsers reach Identity for staff sign-in; defaults to IDENTITY_URL (local). */
  IDENTITY_PUBLIC_URL: z.url().optional(),
  PAYMENTS_URL: z.url(),
  /**
   * Commerce: price lists, materials lists and materials orders (materials-orders.md §5).
   * Optional so the rest of Ops runs where it is not set yet; the commerce pages need it.
   */
  CORE_API_URL: z.url().optional(),
  /** Where Ops is reached in the browser; Identity sends staff back here after sign-in. */
  OPS_URL: z.url(),
  APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
});

export const config = cache(() => {
  const parsed = Config.safeParse(process.env);
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Ops is missing configuration: ${names}`);
  }
  return parsed.data;
});

/** httpOnly so scripts never see the session; Lax so the IdP round trip keeps it. */
export const SESSION_COOKIE = 'ops_session';

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

/** This browser's theme choice (R2-65), read on the server so the first paint is already right. */
export async function themePreference(): Promise<Theme> {
  return parseTheme((await cookies()).get(THEME_COOKIE)?.value);
}

export const identity = (token?: string) =>
  createIdentityClient({ baseUrl: config().IDENTITY_URL, getToken: () => token });

export const payments = (token?: string) =>
  createPaymentsClient({ baseUrl: config().PAYMENTS_URL, getToken: () => token });

export function coreApi(token?: string) {
  const baseUrl = config().CORE_API_URL;
  if (!baseUrl) throw new Error('Ops is missing configuration: CORE_API_URL');
  return createCoreApiClient({ baseUrl, getToken: () => token });
}

/** A page waits this long for settings before its copy goes without the number. */
const SETTINGS_TIMEOUT_MS = 1_500;

/**
 * The deployment's public settings (`GET /v1/settings/public`, R2-73), once per request: copy that
 * states a tax value reads it here rather than a copy in this app. Empty when core-api cannot
 * answer in time, so the copy is phrased without the number instead of with a stale one.
 */
export const publicSettings = cache(async (): Promise<Record<string, unknown>> => {
  try {
    const { data } = await coreApi().GET('/v1/settings/public', {
      signal: AbortSignal.timeout(SETTINGS_TIMEOUT_MS),
    });
    return data?.values ?? {};
  } catch {
    return {};
  }
});

/**
 * The edition (editions.md §4.4, FE-03), once per request from the public settings' `platform`:
 * which product this deployment is and each part's state. Combined when core-api cannot answer, so
 * a failed read never hides a module.
 */
export const edition = cache(async (): Promise<EditionView> => {
  try {
    const { data } = await coreApi().GET('/v1/settings/public', {
      signal: AbortSignal.timeout(SETTINGS_TIMEOUT_MS),
    });
    return editionFrom(data?.platform);
  } catch {
    return COMBINED_VIEW;
  }
});

/**
 * The public settings in force at an instant (`?at=`, at or before now), once per request: a
 * report for a past period names what was in force then (TC-02). Empty when core-api cannot answer.
 */
export const publicSettingsAt = cache(async (at: string): Promise<Record<string, unknown>> => {
  try {
    const { data } = await coreApi().GET('/v1/settings/public', {
      params: { query: { at } },
      signal: AbortSignal.timeout(SETTINGS_TIMEOUT_MS),
    });
    return data?.values ?? {};
  } catch {
    return {};
  }
});

/** One key's value in force (default scope) for a config:read holder; undefined when unreadable. */
export const settingInForce = cache(async (token: string, key: string): Promise<unknown> => {
  try {
    const { data } = await coreApi(token).GET('/admin/settings', {
      params: { query: { q: key } },
      signal: AbortSignal.timeout(SETTINGS_TIMEOUT_MS),
    });
    return data?.settings.find((s) => s.key === key)?.scopes.find((v) => v.scope === 'default')
      ?.value;
  } catch {
    return undefined;
  }
});

export interface Staff {
  token: string;
  userId: string;
  displayName: string | null;
  roles: string[];
  permissions: string[];
}

/** The signed-in staff member, once per request; signs out on an expired or revoked session. */
export const requireStaff = cache(async (): Promise<Staff> => {
  const token = await sessionToken();
  if (!token) redirect('/login');
  const me = await identity(token).GET('/admin/me');
  if (!me.data) redirect('/auth/expired');
  return { token, ...me.data };
});

/** The signed-in staff member for a route handler: null instead of a redirect. */
export async function staffOrNull(): Promise<Staff | null> {
  const token = await sessionToken();
  if (!token) return null;
  const me = await identity(token).GET('/admin/me');
  return me.data ? { token, ...me.data } : null;
}

export const can = (staff: Staff, permission: string) => staff.permissions.includes(permission);
