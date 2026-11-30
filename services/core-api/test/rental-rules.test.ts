// Equipment rental's rules, pure (docs/design/equipment-rental.md; TX-06): the quote by hour, day
// and month rounded up with the operator and the deposit, every refusal; the calendar's peak use
// and free segments (examples and a property: what fits never exceeds the units); the booking's
// state machine; the deposit's settlement and a claim's limits; proof photos and listing.
import { AppError } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assertClaim,
  assertPhotos,
  bookingMachine,
  BOOKING_STATUSES,
  bpsOf,
  decidedRetained,
  depositDueAt,
  disputeWindowEnds,
  fits,
  freeSegments,
  isLapsed,
  listingProblem,
  offeredUnits,
  peakTaken,
  quoteRent,
  settle,
  unitCount,
  type QuoteInput,
  type Taking,
} from '../src/modules/rentals';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-11-23T06:00:00.000Z');
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  unit: 'day',
  startsAt: at(24),
  endsAt: at(24 + 48),
  quantity: 1,
  rates: { hourPaise: 150_000n, dayPaise: 1_000_000n, monthPaise: 20_000_000n },
  withOperator: false,
  operatorAvailable: true,
  operatorRateDayPaise: 200_000n,
  depositPerUnitPaise: null,
  terms: {
    now: NOW,
    monthDays: 30,
    minNoticeHours: 2,
    maxHireDays: 90,
    horizonDays: 365,
    depositPercentBps: 2_000,
    depositMinPaise: 100_000n,
  },
  ...over,
});

const refusal = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return 'none';
};

describe('unitCount', () => {
  it('rounds a started unit up', () => {
    expect(unitCount('hour', at(0), at(1), 30)).toBe(1);
    expect(unitCount('hour', at(0), new Date(at(1).getTime() + 1), 30)).toBe(2);
    expect(unitCount('day', at(0), at(25), 30)).toBe(2);
    expect(unitCount('month', at(0), at(24 * 30), 30)).toBe(1);
    expect(unitCount('month', at(0), at(24 * 30 + 1), 30)).toBe(2);
    expect(unitCount('month', at(0), at(24 * 28 + 1), 28)).toBe(2);
  });
});

describe('quoteRent', () => {
  it('prices two days at the day rate', () => {
    const q = quoteRent(input());
    expect(q).toMatchObject({
      unit: 'day',
      unitCount: 2,
      unitPricePaise: 1_000_000n,
      rentPaise: 2_000_000n,
      operatorPaise: 0n,
      totalPaise: 2_000_000n,
    });
  });

  it('prices by the hour and by the month', () => {
    expect(quoteRent(input({ unit: 'hour', endsAt: at(24 + 5) })).rentPaise).toBe(750_000n);
    expect(quoteRent(input({ unit: 'month', endsAt: at(24 + 24 * 31) })).rentPaise).toBe(
      40_000_000n,
    );
  });

  it('multiplies by the units asked for', () => {
    expect(quoteRent(input({ quantity: 3 })).rentPaise).toBe(6_000_000n);
  });

  it('adds the operator per started day and per machine', () => {
    const q = quoteRent(input({ withOperator: true, quantity: 2, endsAt: at(24 + 25) }));
    expect(q.operatorDays).toBe(2);
    expect(q.operatorPaise).toBe(800_000n);
    expect(q.totalPaise).toBe(q.rentPaise + 800_000n);
  });

  it('takes a deposit of a share of the rent, never under the floor', () => {
    expect(quoteRent(input()).depositPaise).toBe(400_000n);
    expect(quoteRent(input({ unit: 'hour', endsAt: at(25) })).depositPaise).toBe(100_000n);
  });

  it('takes the machine’s own deposit for each unit when it sets one', () => {
    const q = quoteRent(input({ depositPerUnitPaise: 500_000n, quantity: 3 }));
    expect(q.depositPaise).toBe(1_500_000n);
  });

  it('takes no deposit when the share is 0 and the machine sets none', () => {
    const base = input();
    const q = quoteRent({ ...base, terms: { ...base.terms, depositPercentBps: 0 } });
    expect(q.depositPaise).toBe(0n);
  });

  it('rounds a deposit share up to a whole paise', () => {
    expect(bpsOf(1_001n, 2_000)).toBe(201n);
    expect(bpsOf(1_000n, 2_000)).toBe(200n);
  });

  it('refuses what cannot be priced', () => {
    expect(refusal(() => quoteRent(input({ quantity: 0 })))).toBe('RENTAL_QUANTITY_INVALID');
    expect(refusal(() => quoteRent(input({ endsAt: at(24) })))).toBe('RENTAL_PERIOD_INVALID');
    expect(refusal(() => quoteRent(input({ startsAt: at(1), endsAt: at(5) })))).toBe(
      'RENTAL_NOTICE_TOO_SHORT',
    );
    expect(refusal(() => quoteRent(input({ endsAt: at(24 + 24 * 91) })))).toBe('RENTAL_TOO_LONG');
    expect(refusal(() => quoteRent(input({ startsAt: at(24 * 400), endsAt: at(24 * 401) })))).toBe(
      'RENTAL_TOO_FAR_AHEAD',
    );
    expect(
      refusal(() =>
        quoteRent(input({ rates: { hourPaise: null, dayPaise: null, monthPaise: 1n } })),
      ),
    ).toBe('RENTAL_UNIT_NOT_OFFERED');
    expect(refusal(() => quoteRent(input({ withOperator: true, operatorAvailable: false })))).toBe(
      'RENTAL_OPERATOR_UNAVAILABLE',
    );
    expect(
      refusal(() => quoteRent(input({ withOperator: true, operatorRateDayPaise: null }))),
    ).toBe('RENTAL_OPERATOR_UNAVAILABLE');
  });

  it('refuses a hire priced beyond what can be held', () => {
    const rates = { hourPaise: null, dayPaise: 100_000_000_000n, monthPaise: null };
    expect(refusal(() => quoteRent(input({ rates, quantity: 10_000 })))).toBe(
      'RENTAL_AMOUNT_TOO_LARGE',
    );
    expect(refusal(() => quoteRent(input({ rates, quantity: 1 })))).toBe('none');
  });

  it('lists the units a machine can be billed in', () => {
    expect(offeredUnits({ hourPaise: null, dayPaise: 1n, monthPaise: 2n })).toEqual([
      'day',
      'month',
    ]);
    expect(offeredUnits({ hourPaise: null, dayPaise: null, monthPaise: null })).toEqual([]);
  });
});

const taking = (from: number, to: number, units: number): Taking => ({
  startsAt: at(from),
  endsAt: at(to),
  units,
});

describe('the calendar', () => {
  it('counts the most units taken at one instant', () => {
    const takings = [taking(0, 10, 2), taking(5, 15, 3), taking(20, 30, 4)];
    expect(peakTaken(takings, at(0), at(40))).toBe(5);
    expect(peakTaken(takings, at(0), at(5))).toBe(2);
    expect(peakTaken(takings, at(16), at(19))).toBe(0);
    expect(peakTaken(takings, at(20), at(40))).toBe(4);
  });

  it('frees units the instant a period ends', () => {
    const takings = [taking(0, 10, 5)];
    expect(fits(5, takings, at(10), at(20), 5)).toBe(true);
    expect(fits(5, takings, at(9), at(20), 1)).toBe(false);
  });

  it('lists free units by period', () => {
    const segments = freeSegments(5, [taking(0, 10, 2), taking(5, 15, 3)], at(0), at(20));
    expect(segments.map((s) => [s.from.getTime(), s.to.getTime(), s.free])).toEqual([
      [at(0).getTime(), at(5).getTime(), 3],
      [at(5).getTime(), at(10).getTime(), 0],
      [at(10).getTime(), at(15).getTime(), 2],
      [at(15).getTime(), at(20).getTime(), 5],
    ]);
  });

  it('merges neighbouring periods with the same number free', () => {
    const segments = freeSegments(2, [taking(0, 5, 1), taking(5, 10, 1)], at(0), at(10));
    expect(segments).toHaveLength(1);
    expect(segments[0]?.free).toBe(1);
  });

  it('never lets what fits exceed the units, whatever came before', () => {
    const period = fc.tuple(
      fc.integer({ min: 0, max: 80 }),
      fc.integer({ min: 1, max: 40 }),
      fc.integer({ min: 1, max: 4 }),
    );
    fc.assert(
      fc.property(
        fc.array(period, { maxLength: 12 }),
        fc.integer({ min: 4, max: 8 }),
        (raw, total) => {
          let held: Taking[] = [];
          for (const [from, length, units] of raw) {
            if (fits(total, held, at(from), at(from + length), units)) {
              held = [...held, taking(from, from + length, units)];
            }
          }
          expect(peakTaken(held, at(0), at(200))).toBeLessThanOrEqual(total);
          const free = freeSegments(total, held, at(0), at(200));
          expect(free.every((s) => s.free >= 0 && s.free <= total)).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('the booking’s state machine', () => {
  it('moves along the design’s table and no other way', () => {
    expect(bookingMachine.can('requested', 'awaiting_deposit')).toBe(true);
    expect(bookingMachine.can('confirmed', 'on_hire')).toBe(true);
    expect(bookingMachine.can('on_hire', 'returned')).toBe(true);
    expect(bookingMachine.can('returned', 'disputed')).toBe(true);
    expect(bookingMachine.can('disputed', 'settled')).toBe(true);
    expect(bookingMachine.can('requested', 'on_hire')).toBe(false);
    expect(bookingMachine.can('on_hire', 'cancelled')).toBe(false);
    expect(bookingMachine.can('disputed', 'returned')).toBe(false);
    expect(refusal(() => bookingMachine.assert('settled', 'cancelled'))).toBe('INVALID_TRANSITION');
  });

  it('ends every terminal state', () => {
    for (const status of ['settled', 'declined', 'cancelled', 'expired'] as const) {
      expect(BOOKING_STATUSES.filter((to) => bookingMachine.can(status, to))).toEqual([]);
    }
  });

  it('lapses a deposit only past its due time', () => {
    const due = at(10);
    expect(isLapsed({ status: 'awaiting_deposit', depositDueAt: due }, at(9))).toBe(false);
    expect(isLapsed({ status: 'awaiting_deposit', depositDueAt: due }, at(10))).toBe(true);
    expect(isLapsed({ status: 'confirmed', depositDueAt: due }, at(11))).toBe(false);
  });
});

describe('the deposit’s settlement', () => {
  it('refunds what is not kept and never more than was held', () => {
    expect(settle(1_000n, 0n)).toEqual({ refundPaise: 1_000n, retainedPaise: 0n });
    expect(settle(1_000n, 400n)).toEqual({ refundPaise: 600n, retainedPaise: 400n });
    expect(settle(1_000n, 1_000n)).toEqual({ refundPaise: 0n, retainedPaise: 1_000n });
    expect(refusal(() => settle(1_000n, 1_001n))).toBe('RENTAL_AMOUNT_INVALID');
    expect(refusal(() => settle(1_000n, -1n))).toBe('RENTAL_AMOUNT_INVALID');
  });

  it('keeps every paise accounted for', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 10n ** 12n }), fc.nat(10_000), (deposit, bps) => {
        const kept = bpsOf(deposit, bps) > deposit ? deposit : bpsOf(deposit, bps);
        const result = settle(deposit, kept);
        expect(result.refundPaise + result.retainedPaise).toBe(deposit);
      }),
    );
  });

  it('limits a claim to between one paise and the deposit', () => {
    expect(() => assertClaim(null, 1_000n)).not.toThrow();
    expect(() => assertClaim(1_000n, 1_000n)).not.toThrow();
    expect(refusal(() => assertClaim(0n, 1_000n))).toBe('RENTAL_CLAIM_INVALID');
    expect(refusal(() => assertClaim(1_001n, 1_000n))).toBe('RENTAL_CLAIM_INVALID');
  });

  it('keeps for the owner what Ops decide, within the deposit', () => {
    expect(decidedRetained('renter', 300n, 1_000n, null)).toBe(0n);
    expect(decidedRetained('owner', 300n, 1_000n, null)).toBe(300n);
    expect(decidedRetained('split', 300n, 1_000n, 150n)).toBe(150n);
    expect(refusal(() => decidedRetained('split', 300n, 1_000n, null))).toBe(
      'RENTAL_AMOUNT_INVALID',
    );
    expect(refusal(() => decidedRetained('split', 300n, 1_000n, 1_001n))).toBe(
      'RENTAL_AMOUNT_INVALID',
    );
  });

  it('works the windows from their start', () => {
    expect(disputeWindowEnds(NOW, 72).getTime()).toBe(NOW.getTime() + 72 * HOUR);
    expect(depositDueAt(NOW, 24).getTime()).toBe(NOW.getTime() + DAY);
  });
});

describe('proof photos and listing', () => {
  it('needs the business’s least number, each once, at most ten', () => {
    expect(() => assertPhotos(['a'], 1)).not.toThrow();
    expect(() => assertPhotos([], 0)).not.toThrow();
    expect(refusal(() => assertPhotos([], 1))).toBe('RENTAL_PROOF_REQUIRED');
    expect(refusal(() => assertPhotos(['a', 'a'], 1))).toBe('RENTAL_PROOF_INVALID');
    expect(
      refusal(() =>
        assertPhotos(
          Array.from({ length: 11 }, (_, i) => `m${i}`),
          1,
        ),
      ),
    ).toBe('RENTAL_PROOF_INVALID');
  });

  it('lists a machine only with a rate and a way to hand it over', () => {
    const rates = { hourPaise: null, dayPaise: 1n, monthPaise: null };
    expect(listingProblem({ rates, selfPickup: true, delivers: false })).toBeNull();
    expect(
      listingProblem({
        rates: { hourPaise: null, dayPaise: null, monthPaise: null },
        selfPickup: true,
        delivers: true,
      }),
    ).toMatch(/rate/);
    expect(listingProblem({ rates, selfPickup: false, delivers: false })).toMatch(/pickup/);
  });
});
