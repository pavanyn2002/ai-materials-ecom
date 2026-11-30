// A price increase's rules (docs/design/gst-documents.md §3; FG-05): the problems of a proposal,
// its GST at each line's rate as Payments checks it, and what the release adds per line.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { debitNoteRules } from '../src/modules/commerce';

const { debitedByLine, debitGst, debitProblems, pricedDebit, releaseWaits } = debitNoteRules;
type StoredDebitLine = debitNoteRules.StoredDebitLine;

const ORDER = [
  { lineNo: 1, gstRateBps: 1800, levies: [] },
  { lineNo: 2, gstRateBps: 2800, levies: [{ code: 'CESS' }] },
  { lineNo: 3, gstRateBps: 500 },
] as never[];

describe('debitProblems', () => {
  it('takes known, unlevied lines once, each with a value and a quantity', () => {
    expect(debitProblems(ORDER, [{ lineNo: 1, quantity: '0', taxablePaise: 50_000n }])).toEqual([]);
    expect(
      debitProblems(ORDER, [
        { lineNo: 9, quantity: '0', taxablePaise: 1n },
        { lineNo: 2, quantity: '0', taxablePaise: 1n },
        { lineNo: 3, quantity: '1.2345', taxablePaise: 0n },
        { lineNo: 3, quantity: '1', taxablePaise: 1n },
      ]),
    ).toEqual([
      { line: 9, problem: 'unknown' },
      { line: 2, problem: 'levied' },
      { line: 3, problem: 'amount' },
      { line: 3, problem: 'quantity' },
      { line: 3, problem: 'repeated' },
    ]);
    expect(debitProblems(ORDER, [])).toEqual([{ line: null, problem: 'lines' }]);
    expect(
      debitProblems(ORDER, [{ lineNo: 1, quantity: '0', taxablePaise: 1_000_000_001n }]),
    ).toEqual([{ line: null, problem: 'total' }]);
  });
});

describe('pricedDebit', () => {
  it('works out each line’s GST at the order line’s rate, half-up to the paisa', () => {
    expect(debitGst(50_000n, 1800)).toBe(9_000n);
    expect(debitGst(333n, 500)).toBe(17n);
    expect(
      pricedDebit(ORDER, [
        { lineNo: 1, quantity: '0', taxablePaise: 50_000n },
        { lineNo: 3, quantity: '2', taxablePaise: 333n },
      ]),
    ).toEqual({
      lines: [
        { lineNo: 1, quantity: '0', taxablePaise: '50000', gstPaise: '9000' },
        { lineNo: 3, quantity: '2', taxablePaise: '333', gstPaise: '17' },
      ],
      amountPaise: 59_350n,
    });
  });

  it('asks the buyer for exactly the lines’ value and GST (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.bigInt({ min: 1n, max: 10_000_000n }), { minLength: 1, maxLength: 3 }),
        (values) => {
          const lines = values.map((v, i) => ({ lineNo: i + 1, quantity: '0', taxablePaise: v }));
          const orderLines = values.map((_, i) => ({ lineNo: i + 1, gstRateBps: 1800 }));
          const priced = pricedDebit(orderLines as never[], lines);
          const sum = priced.lines.reduce(
            (acc, l) => acc + BigInt(l.taxablePaise) + BigInt(l.gstPaise),
            0n,
          );
          expect(priced.amountPaise).toBe(sum);
        },
      ),
    );
  });
});

describe('what the release adds (D2, D3)', () => {
  const note = (lines: StoredDebitLine[]) => ({ lines });
  it('sums the issued notes per line, in line order', () => {
    expect(
      debitedByLine([
        note([{ lineNo: 2, quantity: '0', taxablePaise: '100', gstPaise: '18' }]),
        note([
          { lineNo: 1, quantity: '0', taxablePaise: '50', gstPaise: '9' },
          { lineNo: 2, quantity: '1', taxablePaise: '200', gstPaise: '36' },
        ]),
      ]),
    ).toEqual([
      { lineNo: 1, taxablePaise: 50n, gstPaise: 9n },
      { lineNo: 2, taxablePaise: 300n, gstPaise: 54n },
    ]);
  });

  it('holds the release back only while money is on its way or held without its document', () => {
    expect(releaseWaits('accepted')).toBe(true);
    expect(releaseWaits('paid')).toBe(true);
    for (const s of ['proposed', 'issued', 'declined', 'withdrawn', 'lapsed'] as const) {
      expect(releaseWaits(s)).toBe(false);
    }
  });
});
