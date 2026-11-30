// Editors are staff signed in through Identity (docs/design/content.md C6, ADR-0006). The CMS
// keeps Identity's staff session in an httpOnly cookie and asks Identity who it belongs to; it
// has no passwords of its own. Payload sees each staff member as an `editors` document.
import { createIdentityClient } from '@platform/contracts/clients/identity';
import type { AuthStrategy, Payload } from 'payload';

export const SESSION_COOKIE = 'cms_session';
export const STRATEGY = 'identity-staff';
export const EDIT = 'content:edit';
export const PUBLISH = 'content:publish';

export interface StaffProfile {
  userId: string;
  displayName: string | null;
  permissions: string[];
}

/** Who a staff session belongs to, or null when it is unknown, expired or revoked. */
export type FetchStaff = (token: string) => Promise<StaffProfile | null>;

export const identityStaff =
  (identityUrl: string): FetchStaff =>
  async (token) => {
    const me = await createIdentityClient({
      baseUrl: identityUrl,
      getToken: () => token,
    }).GET('/admin/me');
    return me.data ?? null;
  };

/**
 * The admin UI calls the API many times per screen, so a profile is reused for a short while.
 * A revoked session therefore keeps working for at most `ttlMs`.
 */
export function cachedStaff(fetchStaff: FetchStaff, ttlMs = 30_000, now = () => Date.now()) {
  const cache = new Map<string, { profile: StaffProfile | null; until: number }>();
  return async (token: string) => {
    const hit = cache.get(token);
    if (hit && hit.until > now()) return hit.profile;
    const profile = await fetchStaff(token);
    if (cache.size > 1000) cache.clear();
    cache.set(token, { profile, until: now() + ttlMs });
    return profile;
  };
}

export function readCookie(headers: Headers, name: string): string | undefined {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return undefined;
}

export interface EditorUser {
  id: number | string;
  identityUserId: string;
  displayName?: string | null;
  permissions: string[];
  collection: 'editors';
  _strategy: string;
}

/** The editors document for a staff member, created on their first visit. */
async function editorFor(payload: Payload, staff: StaffProfile) {
  const find = () =>
    payload.find({
      collection: 'editors',
      where: { identityUserId: { equals: staff.userId } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
  const [found] = (await find()).docs;
  if (found) return found;
  try {
    return await payload.create({
      collection: 'editors',
      data: { identityUserId: staff.userId, displayName: staff.displayName },
      overrideAccess: true,
    });
  } catch (error) {
    // Two first requests at once: the unique index lets one create, the other reads it.
    const [raced] = (await find()).docs;
    if (raced) return raced;
    throw error;
  }
}

export function staffStrategy(fetchStaff: FetchStaff): AuthStrategy {
  return {
    name: STRATEGY,
    authenticate: async ({ headers, payload }) => {
      const token = readCookie(headers, SESSION_COOKIE);
      const staff = token ? await fetchStaff(token) : null;
      if (!staff?.permissions.includes(EDIT)) return { user: null };
      const editor = await editorFor(payload, staff);
      const user: EditorUser = {
        ...editor,
        identityUserId: staff.userId,
        permissions: staff.permissions,
        collection: 'editors',
        _strategy: STRATEGY,
      };
      return { user: user as never };
    },
  };
}
