// Staff scoped to cities (docs/design/cities.md C7): the scope a principal carries and the one check
// core-api's guard and queues make with it.
import { describe, expect, it } from 'vitest';
import { cityScopeOf, inCityScope, type Principal } from '../src/index';

const staff = (cities?: string[]): Principal => ({
  kind: 'staff',
  userId: 'usr_9',
  sessionId: 'ses_9',
  roles: ['ops'],
  permissions: ['projects:read'],
  ...(cities ? { cities } : {}),
});

describe('city scope', () => {
  it('limits a scoped staff member to their cities', () => {
    const hyderabad = staff(['hyderabad']);
    expect(cityScopeOf(hyderabad)).toEqual(['hyderabad']);
    expect(inCityScope(hyderabad, 'hyderabad')).toBe(true);
    expect(inCityScope(hyderabad, 'bengaluru')).toBe(false);
    // Work in no registry city is not theirs either.
    expect(inCityScope(hyderabad, null)).toBe(false);
  });

  it('leaves staff without a scope, users, services and anonymous callers unlimited', () => {
    const user: Principal = {
      kind: 'user',
      userId: 'usr_1',
      sessionId: 'ses_1',
      memberships: [],
      permissions: [],
    };
    const service: Principal = { kind: 'service', clientId: 'payments', permissions: [] };
    for (const principal of [staff(), user, service, null]) {
      expect(cityScopeOf(principal)).toBeNull();
      expect(inCityScope(principal, 'bengaluru')).toBe(true);
      expect(inCityScope(principal, null)).toBe(true);
    }
  });

  it('reads an empty scope as no city at all, never as every city', () => {
    const none = staff([]);
    expect(cityScopeOf(none)).toEqual([]);
    expect(inCityScope(none, 'bengaluru')).toBe(false);
  });
});
