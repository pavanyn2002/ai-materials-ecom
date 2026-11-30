// The money invariants of FG-12 (docs/design/money-edges.md §2), as properties of the pure rules:
// a hold's part releases, refunds and final release conserve its money (M1), and a set-off never
// takes a payout below zero nor more than is owed (M2).
import fc from 'fast-check';
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  afterPart,
  assertPartFits,
  remainingOf,
  suppliedOf,
  type HoldMoney,
} from '../src/releases/part-rules';
import { setOffTake } from '../src/releases/set-off-rules';

/** One step on a hold: a part release or a refund, of a size in paise. */
const step = fc.record({
  kind: fc.constantFrom('part' as const, 'refund' as const),
  paise: fc.bigInt({ min: 1n, max: 5_000_000n }),
});

/** Applies the steps a hold accepts, refusing what the rules refuse, as Payments does. */
function run(amountPaise: bigint, steps: readonly { kind: 'part' | 'refund'; paise: bigint }[]) {
  let hold: HoldMoney = { amountPaise, refundedPaise: 0n, releasedInPartsPaise: 0n };
  let parts = 0n;
  let refunded = 0n;
  for (const s of steps) {
    if (s.kind === 'part') {
      try {
        assertPartFits(hold, s.paise);
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        continue;
      }
      hold = afterPart(hold, s.paise);
      parts += s.paise;
    } else {
      // A refund takes at most what is left (refunds.ts assertRefundable).
      if (s.paise > remainingOf(hold)) continue;
      hold = { ...hold, refundedPaise: hold.refundedPaise + s.paise };
      refunded += s.paise;
    }
  }
  return { hold, parts, refunded };
}

describe('part releases conserve the hold (M1)', () => {
  it('parts + refunds + the final release equal what was captured, never more', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 2n, max: 10_000_000n }),
        fc.array(step, { maxLength: 12 }),
        (amount, steps) => {
          const { hold, parts, refunded } = run(amount, steps);
          const finalRelease = remainingOf(hold);
          expect(finalRelease).toBeGreaterThanOrEqual(0n);
          expect(parts + refunded + finalRelease).toBe(amount);
          expect(hold.refundedPaise + hold.releasedInPartsPaise).toBeLessThanOrEqual(amount);
        },
      ),
    );
  });

  it('a part always leaves something held, and never takes nothing', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 1_000_000n }),
        fc.bigInt({ min: 0n, max: 1_000_000n }),
        fc.bigInt({ min: -5n, max: 1_100_000n }),
        (amount, refunded, part) => {
          fc.pre(refunded < amount);
          const hold = { amountPaise: amount, refundedPaise: refunded, releasedInPartsPaise: 0n };
          const fits = part > 0n && part < remainingOf(hold);
          if (fits) expect(() => assertPartFits(hold, part)).not.toThrow();
          else expect(() => assertPartFits(hold, part)).toThrow(/part release takes/);
        },
      ),
    );
  });

  it('adds earlier parts’ supplies and levies up by code', () => {
    const total = suppliedOf([
      { supplyPaise: 100n, supplyTaxablePaise: 80n, levies: [{ code: 'CESS', amountPaise: 2n }] },
      { supplyPaise: 50n, supplyTaxablePaise: 40n, levies: [{ code: 'CESS', amountPaise: 1n }] },
      { supplyPaise: 10n, supplyTaxablePaise: 10n },
    ]);
    expect(total).toEqual({
      supplyPaise: 160n,
      supplyTaxablePaise: 130n,
      levies: new Map([['CESS', 3n]]),
    });
  });
});

describe('set-offs never take a payout below zero (M2)', () => {
  const owed = fc.array(
    fc.record({ id: fc.uuid(), outstandingPaise: fc.bigInt({ min: -10n, max: 2_000_000n }) }),
    { maxLength: 8 },
  );

  it('takes at most the payout and at most what each owes, oldest first', () => {
    fc.assert(
      fc.property(owed, fc.bigInt({ min: -100n, max: 5_000_000n }), (open, available) => {
        const takes = setOffTake(open, available);
        const taken = takes.reduce((sum, t) => sum + t.amountPaise, 0n);
        expect(taken).toBeLessThanOrEqual(available > 0n ? available : 0n);
        expect(taken).toBeGreaterThanOrEqual(0n);
        for (const take of takes) {
          const from = open.find((o) => o.id === take.id)!;
          expect(take.amountPaise).toBeGreaterThan(0n);
          expect(take.amountPaise).toBeLessThanOrEqual(from.outstandingPaise);
        }
        // Oldest first: a later one is taken from only once every earlier one owing is paid.
        const positive = open.filter((o) => o.outstandingPaise > 0n);
        const owing = positive.reduce((sum, o) => sum + o.outstandingPaise, 0n);
        const expected = available <= 0n ? 0n : owing < available ? owing : available;
        expect(taken).toBe(expected);
        takes.forEach((take, i) => {
          if (i < takes.length - 1) {
            expect(take.amountPaise).toBe(open.find((o) => o.id === take.id)!.outstandingPaise);
          }
        });
      }),
    );
  });

  it('takes nothing from an empty payout', () => {
    expect(setOffTake([{ id: 'a', outstandingPaise: 10n }], 0n)).toEqual([]);
  });
});
