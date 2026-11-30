// Ops' user administration (FS-03, identity.md §5): what staff are offered on a person's page and
// in the staff list, and the roles list's grouping.
import { describe, expect, it } from 'vitest';
import {
  canDisable,
  idTail,
  isUserAction,
  permissionGroups,
  personLabel,
  personTitle,
  sortRoles,
  trailActor,
  USER_ACTIONS,
  userActions,
  userStatus,
} from '../src/lib/people';
import { ERRORS, NOTICES } from '../src/lib/messages';

const ALL = ['users:read', 'users:suspend', 'users:sessions:revoke'];

describe('userStatus', () => {
  it('words each status with a tone, and an unknown one plainly', () => {
    expect(userStatus('active')).toEqual({ label: 'Active', tone: 'success' });
    expect(userStatus('suspended')).toEqual({ label: 'Suspended', tone: 'danger' });
    expect(userStatus('deleted').label).toBe('Erased');
    expect(userStatus('on_hold')).toEqual({ label: 'On hold', tone: 'neutral' });
  });
});

describe('a person in words, never a raw id', () => {
  const ID = `usr_01M8JFQAE29ZN3QS4GD9TE67CD`;
  const names = new Map([[ID, 'Asha Admin']]);

  it('titles a person by name, else by their masked contact, else says no name yet', () => {
    expect(
      personTitle({ displayName: 'Kiran', identities: [{ masked: 'k•••@example.com' }] }),
    ).toBe('Kiran');
    expect(personTitle({ displayName: null, identities: [{ masked: 'k•••@example.com' }] })).toBe(
      'k•••@example.com',
    );
    expect(personTitle({ displayName: null, identities: [] })).toBe('No name yet');
  });

  it('names a known person and labels an unknown one by the end of their id', () => {
    expect(idTail(ID)).toBe('67CD');
    expect(personLabel(ID, names)).toBe('Asha Admin');
    expect(personLabel(ID, new Map())).toBe('Staff · ending 67CD');
    expect(personLabel(ID, new Map(), 'Customer')).toBe('Customer · ending 67CD');
  });

  it('says who did a step in a trail', () => {
    expect(trailActor('staff', ID, names)).toBe('Asha Admin');
    expect(trailActor('user', ID, new Map())).toBe('Customer · ending 67CD');
    expect(trailActor('system', null, names)).toBe('System');
    expect(trailActor('staff', null, names)).toBe('Staff');
  });
});

describe('userActions', () => {
  it('offers suspend to an active person and reactivate to a suspended one', () => {
    expect(userActions({ status: 'active', activeSessions: 2 }, ALL)).toEqual([
      'suspend',
      'revoke',
    ]);
    expect(userActions({ status: 'suspended', activeSessions: 0 }, ALL)).toEqual(['reactivate']);
  });

  it('offers signing out only while a session is live, and nothing on an erased person', () => {
    expect(userActions({ status: 'active', activeSessions: 0 }, ALL)).toEqual(['suspend']);
    expect(userActions({ status: 'deleted', activeSessions: 3 }, ALL)).toEqual([]);
  });

  it('follows the permissions: read-only staff are offered nothing', () => {
    expect(userActions({ status: 'active', activeSessions: 1 }, ['users:read'])).toEqual([]);
    expect(
      userActions({ status: 'active', activeSessions: 1 }, ['users:read', 'users:sessions:revoke']),
    ).toEqual(['revoke']);
  });

  it('never offers an action whose permission the staff member lacks', () => {
    // Every status, a few session counts and every subset of the three permissions.
    const subsets = Array.from({ length: 1 << ALL.length }, (_, mask) =>
      ALL.filter((_, i) => mask & (1 << i)),
    );
    for (const status of ['active', 'suspended', 'deleted'])
      for (const activeSessions of [0, 1, 4])
        for (const permissions of subsets)
          for (const action of userActions({ status, activeSessions }, permissions))
            expect(permissions).toContain(USER_ACTIONS[action].permission);
  });

  it('knows its actions, each with a notice Ops can say', () => {
    expect(isUserAction('suspend')).toBe(true);
    expect(isUserAction('delete')).toBe(false);
    for (const action of Object.values(USER_ACTIONS)) expect(NOTICES[action.notice]).toBeTruthy();
  });

  it('words the refusals the admin pages can meet', () => {
    for (const code of ['LAST_ADMIN', 'LAST_UNSCOPED_ADMIN', 'users_forbidden', 'staff_forbidden'])
      expect(ERRORS[code]).toBeTruthy();
  });
});

describe('canDisable', () => {
  it('offers to disable active staff other than oneself', () => {
    expect(canDisable({ userId: 'usr_a', status: 'active' }, 'usr_b')).toBe(true);
    expect(canDisable({ userId: 'usr_a', status: 'active' }, 'usr_a')).toBe(false);
    expect(canDisable({ userId: 'usr_a', status: 'disabled' }, 'usr_b')).toBe(false);
  });
});

describe('permissionGroups', () => {
  it('groups by the first segment, sorted, without repeats', () => {
    expect(
      permissionGroups(['users:read', 'audit:read', 'users:suspend', 'audit:read', 'config']),
    ).toEqual([
      { area: 'audit', permissions: ['audit:read'] },
      { area: 'config', permissions: ['config'] },
      { area: 'users', permissions: ['users:read', 'users:suspend'] },
    ]);
  });

  it('keeps every permission exactly once', () => {
    const list = ['b:x', 'a:y', 'b:x', 'c', 'a:y:z', 'b:w'];
    const flat = permissionGroups(list).flatMap((g) => g.permissions);
    expect(flat.sort()).toEqual([...new Set(list)].sort());
  });
});

describe('sortRoles', () => {
  it('puts the role holding most first, then by key', () => {
    const roles = [
      { key: 'member', permissions: ['org:read'] },
      { key: 'owner', permissions: ['org:read', 'org:manage'] },
      { key: 'accountant', permissions: ['org:read'] },
    ];
    expect(sortRoles(roles).map((r) => r.key)).toEqual(['owner', 'accountant', 'member']);
  });
});
