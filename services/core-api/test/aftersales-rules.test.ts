// Warranty rules (docs/design/warranties.md §3, §5, W2, W5): the end date over every month end and
// leap day, IST dates, coverage on the last day, the reminder date, full returns and the machine.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  coveredOn,
  expiredOn,
  fullyReturned,
  remindFrom,
  startsOnOf,
  termsOf,
  WARRANTY,
  warrantyEnd,
} from '../src/modules/aftersales';

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** Every date from 2023 to 2030 as [year, month, day]. */
const date = fc
  .record({
    y: fc.integer({ min: 2023, max: 2030 }),
    m: fc.integer({ min: 1, max: 12 }),
    d: fc.integer({ min: 1, max: 31 }),
  })
  .filter(({ y, m, d }) => d <= daysIn(y, m));
const months = fc.integer({ min: 1, max: 120 });

describe('the end date (W2)', () => {
  it('ends the day before the same day-of-month later', () => {
    expect(warrantyEnd('2026-10-23', 12)).toBe('2027-10-22');
    expect(warrantyEnd('2026-10-01', 1)).toBe('2026-10-31');
    expect(warrantyEnd('2026-12-15', 1)).toBe('2027-01-14');
    expect(warrantyEnd('2026-01-01', 120)).toBe('2035-12-31');
  });

  it('runs to the month’s last day when that month lacks the day', () => {
    expect(warrantyEnd('2026-01-31', 1)).toBe('2026-02-28');
    expect(warrantyEnd('2026-01-30', 1)).toBe('2026-02-28');
    expect(warrantyEnd('2026-01-29', 1)).toBe('2026-02-28');
    expect(warrantyEnd('2026-01-28', 1)).toBe('2026-02-27');
    expect(warrantyEnd('2027-01-31', 13)).toBe('2028-02-29');
    expect(warrantyEnd('2026-03-31', 1)).toBe('2026-04-30');
    expect(warrantyEnd('2026-08-31', 1)).toBe('2026-09-30');
  });

  it('handles 29 February at both ends', () => {
    expect(warrantyEnd('2024-02-29', 12)).toBe('2025-02-28');
    expect(warrantyEnd('2024-02-29', 48)).toBe('2028-02-28');
    expect(warrantyEnd('2023-03-01', 12)).toBe('2024-02-29');
    expect(warrantyEnd('2024-02-28', 12)).toBe('2025-02-27');
  });

  it('refuses months outside 1 to the ceiling (600, R3-31)', () => {
    expect(() => warrantyEnd('2026-10-23', 0)).toThrow();
    expect(() => warrantyEnd('2026-10-23', 601)).toThrow();
    expect(() => warrantyEnd('2026-10-23', 1.5)).toThrow();
  });

  it('always lands within the month `months` later, after the start', () => {
    fc.assert(
      fc.property(date, months, ({ y, m, d }, n) => {
        const end = warrantyEnd(iso(y, m, d), n);
        const index = y * 12 + (m - 1) + n;
        const target = [Math.floor(index / 12), (index % 12) + 1] as const;
        const [ey, em] = end.split('-').map(Number) as [number, number];
        const sameMonth = ey === target[0] && em === target[1];
        const monthBefore = d === 1 && addDays(end, 1) === iso(target[0], target[1], 1);
        expect(end > iso(y, m, d)).toBe(true);
        expect(sameMonth || monthBefore).toBe(true);
      }),
    );
  });

  it('never ends earlier for a later start, nor for more months', () => {
    fc.assert(
      fc.property(date, months, ({ y, m, d }, n) => {
        const start = iso(y, m, d);
        expect(warrantyEnd(addDays(start, 1), n) >= warrantyEnd(start, n)).toBe(true);
        if (n < 120) expect(warrantyEnd(start, n + 1) > warrantyEnd(start, n)).toBe(true);
      }),
    );
  });

  it('keeps the day for any start on the 1st to the 28th', () => {
    fc.assert(
      fc.property(date, months, ({ y, m, d }, n) => {
        fc.pre(d <= 28);
        const index = y * 12 + (m - 1) + n;
        const day = iso(Math.floor(index / 12), (index % 12) + 1, d);
        expect(warrantyEnd(iso(y, m, d), n)).toBe(addDays(day, -1));
      }),
    );
  });

  it('starts on the IST date of the delivery, not the UTC one', () => {
    // 20:00 UTC on 22 October is 01:30 IST on 23 October.
    expect(startsOnOf(new Date('2026-10-22T20:00:00Z'))).toBe('2026-10-23');
    expect(startsOnOf(new Date('2026-10-22T18:29:59Z'))).toBe('2026-10-22');
    expect(startsOnOf(new Date('2026-10-22T18:30:00Z'))).toBe('2026-10-23');
  });
});

describe('cover, the reminder and the expiry (§3, Q8)', () => {
  const w = { status: 'active' as const, startsOn: '2026-10-23', endsOn: '2027-10-22' };

  it('covers from the first to the last day, while active', () => {
    expect(coveredOn(w, '2026-10-22')).toBe(false);
    expect(coveredOn(w, '2026-10-23')).toBe(true);
    expect(coveredOn(w, '2027-10-22')).toBe(true);
    expect(coveredOn(w, '2027-10-23')).toBe(false);
    expect(coveredOn({ ...w, status: 'void' }, '2027-01-01')).toBe(false);
    expect(coveredOn({ ...w, status: 'expired' }, '2027-01-01')).toBe(false);
  });

  it('reminds the lead time before the end, and expires the day after it', () => {
    expect(remindFrom('2027-10-22', 30)).toBe('2027-09-22');
    expect(remindFrom('2027-03-01', 1)).toBe('2027-02-28');
    expect(expiredOn('2027-10-22', '2027-10-22')).toBe(false);
    expect(expiredOn('2027-10-22', '2027-10-23')).toBe(true);
  });

  it('moves active to expired or void, and nothing after', () => {
    expect(WARRANTY.can('active', 'expired')).toBe(true);
    expect(WARRANTY.can('active', 'void')).toBe(true);
    expect(WARRANTY.can('expired', 'active')).toBe(false);
    expect(WARRANTY.can('void', 'active')).toBe(false);
    expect(() => WARRANTY.assert('void', 'expired')).toThrow(/Cannot move warranty/);
  });
});

describe('full returns (W5) and terms', () => {
  it('names only the lines whose whole quantity came back', () => {
    const ordered = [
      { lineNo: 1, quantity: 10 },
      { lineNo: 2, quantity: 5 },
      { lineNo: 3, quantity: 1 },
    ];
    expect(
      fullyReturned(ordered, [
        { lineNo: 1, quantity: 4 },
        { lineNo: 2, quantity: 5 },
      ]),
    ).toEqual([2]);
    expect(fullyReturned(ordered, [])).toEqual([]);
    expect(fullyReturned(ordered, [{ lineNo: 3, quantity: 1 }])).toEqual([3]);
  });

  it('reads terms only when both are set', () => {
    expect(termsOf({ warrantyMonths: 12, warrantyTerms: 'Cracks' })).toEqual({
      months: 12,
      terms: 'Cracks',
    });
    expect(termsOf({ warrantyMonths: null, warrantyTerms: null })).toBeNull();
    expect(termsOf({ warrantyMonths: 12, warrantyTerms: null })).toBeNull();
  });
});
