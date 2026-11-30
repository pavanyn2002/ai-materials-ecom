// Staff names by user id, for screens that would otherwise show a raw `usr_…` id (the audit log,
// Approvals in Settings). Only those who may read the staff list (admins) get names; everyone
// else sees ids. Never throws: an outage leaves the ids.
import 'server-only';
import { isId } from '@platform/kernel';
import { cache } from 'react';
import { personTitle, type Names } from './people';
import { can, identity, type Staff } from './server';

/** Staff names by user id, for those who may read the staff list (admins); else empty. */
export const staffNames = cache(async (staff: Staff): Promise<Map<string, string>> => {
  if (!can(staff, 'staff:manage')) return new Map();
  try {
    const { data } = await identity(staff.token).GET('/admin/staff');
    const named = (data?.staff ?? []).flatMap((s) =>
      s.displayName ? [[s.userId, s.displayName] as const] : [],
    );
    return new Map(named);
  } catch {
    return new Map();
  }
});

/** At most this many people are looked up one by one for a page. */
const MAX_LOOKUPS = 20;

/** One person's name (or masked contact) from Identity, for those with users:read; else null. */
async function lookUp(staff: Staff, userId: string): Promise<readonly [string, string] | null> {
  try {
    const { data } = await identity(staff.token).GET('/admin/users/{userId}', {
      params: { path: { userId } },
    });
    if (!data) return null;
    const title = personTitle(data);
    return title === personTitle({ displayName: null }) ? null : [userId, title];
  } catch {
    return null;
  }
}

/**
 * Names for the people a page shows (staff and customers), by user id: the viewer themself, then
 * the staff list (admins), then each remaining person from Identity for staff with users:read.
 * Anyone left unnamed is shown by `personLabel`'s short label. Never throws.
 */
export async function peopleNames(
  staff: Staff,
  ids: Iterable<string | null | undefined>,
): Promise<Names> {
  const wanted = [...new Set(ids)].filter((id): id is string => isId('usr', id));
  if (wanted.length === 0) return new Map();
  const staffList = await staffNames(staff);
  const known = new Map<string, string>(
    wanted.flatMap((id) => {
      const name = id === staff.userId ? (staff.displayName ?? undefined) : staffList.get(id);
      return name ? [[id, name] as const] : [];
    }),
  );
  const missing = wanted.filter((id) => !known.has(id)).slice(0, MAX_LOOKUPS);
  if (missing.length === 0 || !can(staff, 'users:read')) return known;
  const found = await Promise.all(missing.map((id) => lookUp(staff, id)));
  return new Map([...known, ...found.filter((row) => row !== null)]);
}
