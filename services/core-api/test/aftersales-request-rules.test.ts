// Service request rules (docs/design/warranties.md §3, §5, W3, W4, Q6, Q7): the route fixed on
// the day it is filed (a claim still on the warranty's last day), each route's deadlines, the
// breaches recorded once, the auto-confirm, and the SERVICE_REQUEST machine.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  breachesOf,
  confirmDue,
  REQUEST_ENDED,
  REQUEST_LIVE,
  REQUEST_STATUSES,
  requestDeadlines,
  routeOf,
  SERVICE_REQUEST,
  type RequestStatus,
} from '../src/modules/aftersales';

const HOUR = 3_600_000;
const SLA = { respondHours: 24, resolveDays: 7 };
const warranty = (
  kind: 'product' | 'service',
  status: 'active' | 'expired' | 'void' = 'active',
) => ({
  kind,
  status,
  startsOn: '2026-10-16',
  endsOn: '2027-10-15',
});

describe('the route (W3)', () => {
  it('is a claim to the vendor or seller while in force, the last day included', () => {
    expect(routeOf(warranty('service'), '2026-10-16')).toBe('vendor');
    expect(routeOf(warranty('product'), '2027-10-15')).toBe('seller');
    expect(routeOf(warranty('service'), '2027-10-16')).toBe('paid');
    expect(routeOf(warranty('product'), '2026-10-15')).toBe('paid');
    expect(routeOf(warranty('service', 'expired'), '2027-01-01')).toBe('paid');
    expect(routeOf(warranty('product', 'void'), '2027-01-01')).toBe('paid');
  });
});

describe('the deadlines (W4, Q6)', () => {
  it('gives a claim both deadlines from when it was filed, and paid work none', () => {
    const from = new Date('2026-10-20T04:30:00.000Z');
    expect(requestDeadlines('vendor', from, SLA)).toEqual({
      respondBy: new Date('2026-10-21T04:30:00.000Z'),
      resolveBy: new Date('2026-10-27T04:30:00.000Z'),
    });
    expect(
      requestDeadlines('seller', from, { respondHours: 48, resolveDays: 14 })?.resolveBy,
    ).toEqual(new Date('2026-11-03T04:30:00.000Z'));
    expect(requestDeadlines('paid', from, SLA)).toBeNull();
  });

  it('records each missed deadline once, and none for paid work or an ended request', () => {
    const from = new Date('2026-10-20T00:00:00.000Z');
    const due = requestDeadlines('vendor', from, SLA)!;
    const claim = {
      route: 'vendor' as const,
      status: 'open' as RequestStatus,
      ...due,
      respondedAt: null,
      respondBreachedAt: null,
      resolveBreachedAt: null,
    };
    expect(breachesOf(claim, new Date(from.getTime() + 23 * HOUR))).toEqual([]);
    expect(breachesOf(claim, due.respondBy)).toEqual(['respond']);
    expect(breachesOf(claim, due.resolveBy)).toEqual(['respond', 'resolve']);
    // Answered in time: only the resolution can be missed; recorded already: nothing again.
    expect(breachesOf({ ...claim, respondedAt: from }, due.resolveBy)).toEqual(['resolve']);
    expect(
      breachesOf({ ...claim, respondBreachedAt: from, resolveBreachedAt: from }, due.resolveBy),
    ).toEqual([]);
    // The vendor finished: the customer's confirmation is not the vendor's delay.
    expect(breachesOf({ ...claim, status: 'done', respondedAt: from }, due.resolveBy)).toEqual([]);
    for (const status of REQUEST_ENDED) {
      expect(breachesOf({ ...claim, status }, due.resolveBy)).toEqual([]);
    }
    expect(
      breachesOf({ ...claim, route: 'paid', respondBy: null, resolveBy: null }, due.resolveBy),
    ).toEqual([]);
  });
});

describe('the auto-confirm (Q7)', () => {
  it('resolves a revisit the setting’s days after it was done', () => {
    const visited = new Date('2026-10-20T10:00:00.000Z');
    expect(confirmDue(visited, 7, new Date('2026-10-27T09:59:59.000Z'))).toBe(false);
    expect(confirmDue(visited, 7, new Date('2026-10-27T10:00:00.000Z'))).toBe(true);
  });
});

describe('the machine (§3)', () => {
  it('ends nowhere after resolved, closed or withdrawn, and Ops close any live request', () => {
    for (const status of REQUEST_ENDED) {
      for (const to of REQUEST_STATUSES) expect(SERVICE_REQUEST.can(status, to)).toBe(false);
    }
    for (const status of REQUEST_LIVE) expect(SERVICE_REQUEST.can(status, 'closed')).toBe(true);
    expect(SERVICE_REQUEST.can('done', 'open')).toBe(true);
    expect(SERVICE_REQUEST.can('in_progress', 'withdrawn')).toBe(false);
    expect(SERVICE_REQUEST.can('declined', 'in_progress')).toBe(true);
    expect(() => SERVICE_REQUEST.assert('open', 'done')).toThrow();
  });

  it('keeps every live status reachable from open', () => {
    fc.assert(
      fc.property(fc.constantFrom(...REQUEST_LIVE), (status) => {
        const seen = new Set<RequestStatus>(['open']);
        const queue: RequestStatus[] = ['open'];
        while (queue.length > 0) {
          const from = queue.shift()!;
          for (const to of REQUEST_STATUSES) {
            if (SERVICE_REQUEST.can(from, to) && !seen.has(to)) {
              seen.add(to);
              queue.push(to);
            }
          }
        }
        return seen.has(status);
      }),
    );
  });
});
