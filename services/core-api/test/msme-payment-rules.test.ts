// FG-03's rules (docs/design/msme-payments.md MP1 to MP5): the most days an MSME supplier may give
// (45 in writing, 15 without, only with a Udyam number and the check on), days capped never above
// the cap nor above what was asked (property test), the warning day added to the reminders once,
// the financial year of a day, and where an unpaid order stands for income tax (s.43B(h)): in time,
// late within the year, moved past its end, never moving back as days pass (property test).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { msmePaymentRules as r } from '../src/modules/commerce';

const RULE: r.MsmeRule = {
  enabled: true,
  withAgreementDays: 45,
  withoutAgreementDays: 15,
  warnDaysBefore: 5,
};
const UDYAM = 'UDYAM-KA-01-0012345';

describe('the most days an MSME supplier may give (MP1)', () => {
  it('is 45 agreed in writing and 15 without, only with a Udyam number', () => {
    expect(r.msmeMaxDays(RULE, UDYAM, true)).toBe(45);
    expect(r.msmeMaxDays(RULE, UDYAM, false)).toBe(15);
    expect(r.msmeMaxDays(RULE, null, true)).toBeNull();
    expect(r.msmeMaxDays(RULE, '', false)).toBeNull();
  });

  it('does not apply while the check is off', () => {
    expect(r.msmeMaxDays({ ...RULE, enabled: false }, UDYAM, false)).toBeNull();
    expect(r.isMsme({ enabled: false }, UDYAM)).toBe(false);
    expect(r.isMsme({ enabled: true }, UDYAM)).toBe(true);
  });

  it('never gives more days without a written agreement than with one', () => {
    expect(r.msmeMaxDays({ ...RULE, withoutAgreementDays: 60 }, UDYAM, false)).toBe(45);
  });
});

describe('days capped (MP2)', () => {
  it('keeps the days when there is no cap, and takes the cap when they are more', () => {
    expect(r.cappedDays(90, null)).toBe(90);
    expect(r.cappedDays(90, 45)).toBe(45);
    expect(r.cappedDays(30, 45)).toBe(30);
    expect(r.overCap(46, 45)).toBe(true);
    expect(r.overCap(45, 45)).toBe(false);
    expect(r.overCap(180, null)).toBe(false);
  });

  it('is never above the cap nor above the days asked, and over the cap exactly when it cut them', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 365 }),
        fc.option(fc.integer({ min: 1, max: 180 })),
        (days, max) => {
          const capped = r.cappedDays(days, max);
          expect(capped).toBeLessThanOrEqual(days);
          if (max !== null) expect(capped).toBeLessThanOrEqual(max);
          expect(r.overCap(days, max)).toBe(capped !== days);
          expect(r.overCap(capped, max)).toBe(false);
        },
      ),
    );
  });
});

describe('the warning before the due day (MP4)', () => {
  it('adds the warning day to an MSME order’s reminders once, in order', () => {
    expect(r.msmeOffsets([-3, 0, 3], true, 5)).toEqual([-5, -3, 0, 3]);
    expect(r.msmeOffsets([-5, 0], true, 5)).toEqual([-5, 0]);
    expect(r.msmeOffsets([], true, 5)).toEqual([-5]);
  });

  it('leaves other orders, and a warning of 0 days, as the supplier set them', () => {
    expect(r.msmeOffsets([0, 3], false, 5)).toEqual([0, 3]);
    expect(r.msmeOffsets([0, 3], true, 0)).toEqual([0, 3]);
    expect(r.msmeOffsets([], false, 5)).toEqual([]);
  });
});

describe('the financial year (April to March)', () => {
  it('names a day’s year and its last day', () => {
    expect(r.financialYearOf('2026-04-01')).toEqual({ year: '2026-27', endsOn: '2027-03-31' });
    expect(r.financialYearOf('2027-03-31')).toEqual({ year: '2026-27', endsOn: '2027-03-31' });
    expect(r.financialYearOf('2099-12-31')).toEqual({ year: '2099-00', endsOn: '2100-03-31' });
    expect(() => r.financialYearOf('31-03-2027')).toThrow();
  });
});

describe('where an unpaid order stands for income tax (MP5, s.43B(h))', () => {
  it('is in time to its due day, late within the year, moved once the year ends', () => {
    const at = (today: string) => r.deductionOf('2026-11-10', '2026-12-25', today).deduction;
    expect(at('2026-12-25')).toBe('in_time');
    expect(at('2026-12-26')).toBe('late');
    expect(at('2027-03-31')).toBe('late');
    expect(at('2027-04-01')).toBe('moved');
    expect(r.deductionOf('2026-11-10', '2026-12-25', '2026-11-20')).toEqual({
      deduction: 'in_time',
      purchaseYear: '2026-27',
      yearEndsOn: '2027-03-31',
    });
  });

  it('bought in March and due in April: paid on time it stays that year’s; missed, it moves', () => {
    const at = (today: string) => r.deductionOf('2027-03-20', '2027-04-04', today);
    expect(at('2027-04-04')).toMatchObject({ deduction: 'in_time', purchaseYear: '2026-27' });
    expect(at('2027-04-05').deduction).toBe('moved');
  });

  it('never moves back as the days pass', () => {
    const rank = { in_time: 0, late: 1, moved: 2 } as const;
    const day = fc
      .date({ min: new Date('2025-01-01'), max: new Date('2030-12-31'), noInvalidDate: true })
      .map((d) => d.toISOString().slice(0, 10));
    fc.assert(
      fc.property(day, fc.integer({ min: 1, max: 45 }), day, day, (delivered, terms, a, b) => {
        const dueOn = r.msmeDueOn(delivered, terms);
        const [early, late] = a <= b ? [a, b] : [b, a];
        expect(rank[r.deductionOf(delivered, dueOn, early).deduction]).toBeLessThanOrEqual(
          rank[r.deductionOf(delivered, dueOn, late).deduction],
        );
      }),
    );
  });
});
