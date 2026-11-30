// The credit book's rules (docs/design/supplier-credit.md §12; TD-17): each kind's sign, a
// statement of any movements cut anywhere keeping opening + movements = closing with running
// balances that step by each amount (property tests), two periods back to back chaining, the
// book's balance as owed on orders less paid ahead (CB1), what a reversal moves when part of a
// payment goes back to paid ahead, and a payment dated at the start of its IST day.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { supplierCreditBookRules } from '../src/modules/commerce';

const {
  BOOK_KINDS,
  bookBalanceOf,
  bookStatement,
  givenBackPaise,
  paymentDatedAt,
  signedFor,
  splitAt,
} = supplierCreditBookRules;
type BookKind = supplierCreditBookRules.BookKind;

const T0 = new Date('2026-11-02T10:00:00.000Z');
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);

const move = (kind: BookKind, paise: bigint, hours: number, id = `m${hours}`) => ({
  id,
  kind,
  amountPaise: signedFor(kind, paise),
  occurredAt: at(hours),
});

describe('the kinds and their signs', () => {
  it('adds what is drawn and a reversed payment, and takes away what is given back and paid', () => {
    expect(signedFor('drawn', 500n)).toBe(500n);
    expect(signedFor('payment_reversed', 500n)).toBe(500n);
    expect(signedFor('given_back', 500n)).toBe(-500n);
    expect(signedFor('paid', 500n)).toBe(-500n);
    expect(BOOK_KINDS).toEqual(['drawn', 'given_back', 'paid', 'payment_reversed']);
  });

  it('refuses an amount that is not above zero', () => {
    expect(() => signedFor('drawn', 0n)).toThrow();
    expect(() => signedFor('paid', -1n)).toThrow();
  });
});

describe('a statement (CB2)', () => {
  it('lists each line with its running balance from the opening, and totals by kind', () => {
    const s = bookStatement(10_000n, [
      move('drawn', 100_000n, 1),
      move('given_back', 20_000n, 2),
      move('paid', 50_000n, 3),
      move('payment_reversed', 50_000n, 4),
      move('paid', 60_000n, 5),
    ]);
    expect(s.lines.map((l) => l.balancePaise)).toEqual([
      110_000n,
      90_000n,
      40_000n,
      90_000n,
      30_000n,
    ]);
    expect(s.totals).toEqual({
      drawn: 100_000n,
      given_back: -20_000n,
      paid: -110_000n,
      payment_reversed: 50_000n,
    });
    expect(s.openingPaise).toBe(10_000n);
    expect(s.closingPaise).toBe(30_000n);
  });

  it('goes below zero when the buyer paid ahead', () => {
    const s = bookStatement(0n, [move('drawn', 1_000n, 1), move('paid', 1_500n, 2)]);
    expect(s.closingPaise).toBe(-500n);
    expect(s.lines.at(-1)?.balancePaise).toBe(-500n);
  });

  it('is the opening alone when nothing moved', () => {
    const s = bookStatement(7_000n, []);
    expect(s).toMatchObject({ openingPaise: 7_000n, closingPaise: 7_000n, lines: [] });
  });

  const movements = fc.array(
    fc.record({
      kind: fc.constantFrom(...BOOK_KINDS),
      paise: fc.bigInt({ min: 1n, max: 50_000_000n }),
      hour: fc.integer({ min: 0, max: 2_000 }),
    }),
    { maxLength: 60 },
  );

  it('keeps opening + movements = closing, and steps each running balance by its amount, cut anywhere', () => {
    fc.assert(
      fc.property(movements, fc.integer({ min: 0, max: 2_000 }), (raw, cut) => {
        const all = raw
          .map((r, i) => move(r.kind, r.paise, r.hour, `m${i}`))
          .sort((x, y) => x.occurredAt.getTime() - y.occurredAt.getTime());
        const { before, inside } = splitAt(all, at(cut));
        const opening = before.reduce((acc, m) => acc + m.amountPaise, 0n);
        const s = bookStatement(opening, inside);
        const moved = Object.values(s.totals).reduce((acc, v) => acc + v, 0n);
        expect(s.openingPaise + moved).toBe(s.closingPaise);
        expect(s.closingPaise).toBe(all.reduce((acc, m) => acc + m.amountPaise, 0n));
        let running = s.openingPaise;
        for (const line of s.lines) {
          running += line.amountPaise;
          expect(line.balancePaise).toBe(running);
        }
        expect(s.lines.at(-1)?.balancePaise ?? s.openingPaise).toBe(s.closingPaise);
      }),
    );
  });

  it('chains two periods back to back: one’s closing is the next one’s opening', () => {
    fc.assert(
      fc.property(
        movements,
        fc.integer({ min: 0, max: 1_000 }),
        fc.integer({ min: 1_000, max: 2_000 }),
        (raw, first, second) => {
          const all = raw.map((r, i) => move(r.kind, r.paise, r.hour, `m${i}`));
          const one = splitAt(all, at(first));
          const two = splitAt(all, at(second));
          const sum = (xs: readonly { amountPaise: bigint }[]) =>
            xs.reduce((acc, m) => acc + m.amountPaise, 0n);
          const a = bookStatement(
            sum(one.before),
            one.inside.filter((m) => m.occurredAt < at(second)),
          );
          const b = bookStatement(sum(two.before), two.inside);
          expect(a.closingPaise).toBe(b.openingPaise);
        },
      ),
    );
  });
});

describe('the book’s balance (CB1)', () => {
  it('is what is owed on the orders less what is paid ahead', () => {
    expect(
      bookBalanceOf(
        [
          { amountPaise: 100_000n, reversedPaise: 10_000n, paidPaise: 30_000n },
          { amountPaise: 50_000n, reversedPaise: 50_000n, paidPaise: 0n },
        ],
        25_000n,
      ),
    ).toBe(35_000n);
    expect(bookBalanceOf([], 4_000n)).toBe(-4_000n);
  });

  it('gives back the change in what is owed less what went to paid ahead', () => {
    // ₹1,000 owed, ₹800 paid; a ₹500 refund: ₹300 of the payment goes back to paid ahead.
    const before = { amountPaise: 100_000n, reversedPaise: 0n, paidPaise: 80_000n };
    const after = { amountPaise: 100_000n, reversedPaise: 50_000n, paidPaise: 50_000n };
    expect(givenBackPaise(before, after, 30_000n)).toBe(-50_000n);
    // Nothing paid: all of it comes off what is owed.
    expect(
      givenBackPaise(
        { amountPaise: 100_000n, reversedPaise: 0n, paidPaise: 0n },
        { amountPaise: 100_000n, reversedPaise: 40_000n, paidPaise: 0n },
        0n,
      ),
    ).toBe(-40_000n);
  });

  it('keeps the book equal to the rows through any reversal (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10_000_000n }),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.bigInt({ min: 1n, max: 10_000_000n }),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        (amount, reversedRaw, paidRaw, take, unallocated) => {
          const reversed = reversedRaw % (amount + 1n);
          const paid = paidRaw % (amount - reversed + 1n);
          const before = { amountPaise: amount, reversedPaise: reversed, paidPaise: paid };
          // As the ledger's reduce does it: reversed up by what fits, the excess paid handed back.
          const room = amount - reversed;
          const nextReversed = reversed + (take < room ? take : room);
          const keepable = amount - nextReversed;
          const excess = paid > keepable ? paid - keepable : 0n;
          const after = {
            amountPaise: amount,
            reversedPaise: nextReversed,
            paidPaise: paid - excess,
          };
          const delta = givenBackPaise(before, after, excess);
          expect(bookBalanceOf([after], unallocated + excess)).toBe(
            bookBalanceOf([before], unallocated) + delta,
          );
          expect(delta <= 0n).toBe(true);
        },
      ),
    );
  });
});

describe('a payment’s day', () => {
  it('is the start of the IST day the supplier says it was received', () => {
    expect(paymentDatedAt('2026-11-05').toISOString()).toBe('2026-11-04T18:30:00.000Z');
  });
});
