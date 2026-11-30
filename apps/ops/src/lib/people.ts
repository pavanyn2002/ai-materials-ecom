// Ops' user administration (identity.md §5 admin routes, FS-03): a person's account status, what a
// staff member may do to it, whom they may disable, and the roles list read in groups. Identity
// enforces every permission again; these only decide what the pages offer. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import { statusWords } from './search';

/** A user's status in words and a tone (identity.md §2: active, suspended, deleted). */
const USER_STATUS: Record<string, { label: string; tone: Tone }> = {
  active: { label: 'Active', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'danger' },
  deleted: { label: 'Erased', tone: 'neutral' },
};

export const userStatus = (status: string): { label: string; tone: Tone } =>
  USER_STATUS[status] ?? { label: statusWords(status), tone: 'neutral' };

/**
 * What to call a person: their name, else their first contact as Ops sees it (masked), else
 * "No name yet". A person who signed up with only a phone or an email has no name yet.
 */
export const personTitle = (user: {
  displayName: string | null;
  identities?: readonly { masked: string }[];
}): string => user.displayName ?? user.identities?.[0]?.masked ?? 'No name yet';

/** People's names (or masked contacts) by user id, as `peopleNames` reads them. */
export type Names = ReadonlyMap<string, string>;

/** The last characters of an id, enough to tell two apart when no name is known. */
const TAIL = 4;
export const idTail = (id: string): string => id.slice(-TAIL).toUpperCase();

/**
 * A person by name where one is known, else a short label ("Customer · ending 7QX5") instead of
 * the full `usr_…` id. The id itself belongs in a muted reference or a tooltip.
 */
export const personLabel = (
  id: string,
  names: Names,
  role: 'Staff' | 'Customer' | 'Person' = 'Staff',
): string => names.get(id) ?? `${role} · ending ${idTail(id)}`;

/** Who did a step in a record's trail: staff by name, a customer, or the system. */
export function trailActor(actorType: string, actorId: string | null, names: Names): string {
  if (actorType === 'system') return 'System';
  if (!actorId) return statusWords(actorType);
  return personLabel(actorId, names, actorType === 'user' ? 'Customer' : 'Staff');
}

export type UserAction = 'suspend' | 'reactivate' | 'revoke';

/** Each action on a person: the permission Identity checks, its dialog's words and its notice. */
export const USER_ACTIONS: Record<
  UserAction,
  {
    permission: string;
    title: string;
    description: string;
    button: string;
    notice: 'user_suspended' | 'user_reactivated' | 'user_signed_out';
  }
> = {
  suspend: {
    permission: 'users:suspend',
    title: 'Suspend this person',
    description:
      'They are signed out on every device at once and cannot sign in again until someone reactivates them. Their orders, projects and businesses stay as they are. The audit log records that you did it.',
    button: 'Suspend',
    notice: 'user_suspended',
  },
  reactivate: {
    permission: 'users:suspend',
    title: 'Reactivate this person',
    description:
      'They can sign in again with a code. Sessions ended by the suspension stay ended. The audit log records that you did it.',
    button: 'Reactivate',
    notice: 'user_reactivated',
  },
  revoke: {
    permission: 'users:sessions:revoke',
    title: 'Sign out everywhere',
    description:
      'Every device this person is signed in on is signed out within a minute; they can sign in again with a code. Use it for a lost phone or a session they do not recognise.',
    button: 'Sign out everywhere',
    notice: 'user_signed_out',
  },
};

export const isUserAction = (value: string): value is UserAction => value in USER_ACTIONS;

/**
 * What the staff member may do to this person now: suspend an active one or reactivate a
 * suspended one (`users:suspend`), and sign out a person who has a live session
 * (`users:sessions:revoke`). An erased person takes neither.
 */
export function userActions(
  user: { status: string; activeSessions: number },
  permissions: readonly string[],
): UserAction[] {
  const actions: UserAction[] = [];
  if (permissions.includes(USER_ACTIONS.suspend.permission)) {
    if (user.status === 'active') actions.push('suspend');
    if (user.status === 'suspended') actions.push('reactivate');
  }
  if (
    permissions.includes(USER_ACTIONS.revoke.permission) &&
    user.status !== 'deleted' &&
    user.activeSessions > 0
  ) {
    actions.push('revoke');
  }
  return actions;
}

/**
 * Whether the staff list offers to disable this person: an active staff member other than oneself
 * (another admin disables you). Identity still refuses the last admin (LAST_ADMIN), one of the
 * last admins working in every city (LAST_UNSCOPED_ADMIN) and anyone outside a scoped admin's
 * cities (SCOPE_WIDER).
 */
export const canDisable = (person: { userId: string; status: string }, selfId: string): boolean =>
  person.status === 'active' && person.userId !== selfId;

/** A role's permissions grouped by their first segment (`users:read` → `users`), sorted. */
export function permissionGroups(
  permissions: readonly string[],
): { area: string; permissions: string[] }[] {
  const groups = new Map<string, string[]>();
  for (const permission of [...new Set(permissions)].sort()) {
    const area = permission.split(':')[0] ?? permission;
    groups.set(area, [...(groups.get(area) ?? []), permission]);
  }
  return [...groups].map(([area, list]) => ({ area, permissions: list }));
}

/** Org roles first by how much they hold, then by key, so the owner leads. */
export const sortRoles = <R extends { key: string; permissions: readonly string[] }>(
  roles: readonly R[],
): R[] =>
  [...roles].sort(
    (a, b) => b.permissions.length - a.permissions.length || a.key.localeCompare(b.key),
  );
