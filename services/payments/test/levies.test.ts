// Levies besides GST in Payments (docs/design/adaptability.md §4.2, R3-16), pure: a goods line's
// levy is checked at its stated rate on its stated base (property tests against the exact
// definition); a breakdown without a levy keeps its wire, its hash and its postings; a
// registered supply's levy is within it and posts nothing of its own; a s.9(5) supply's levy is
// {Brand}'s, released beside its GST and posted to `levy_payable` by code; every entry balances.
import { isAppError, Money } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hashOf } from '../src/holds/shared';
import {
  byCode,
  byColumn,
  checkLineLevies,
  levyAmountAt,
  levyRole,
  levyTotal,
  type LineLevy,
} from '../src/invoices/levies';
import {
  breakdownFromWire,
  breakdownToWire,
  checkBreakdown,
  linesWire,
  type Breakdown,
  type BreakdownContext,
} from '../src/releases/breakdown';

const VENDOR = 'org_01M4T0000000000000000VEND1';
const CUSTOMER = 'usr_01M4T00000000000000000CVST';
const D = 10_000_000n;

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return isAppError(error) ? error.code : String(error);
  }
  return 'none';
};

const cess = (over: Partial<LineLevy> = {}): LineLevy => ({
  code: 'CESS',
  label: 'Cess',
  returnColumn: 'cess',
  computation: 'ad_valorem',
  rateBps: 100,
  specificPaise: null,
  uqc: null,
  basePaise: 1_000_000n,
  amountPaise: 10_000n,
  ...over,
});
/** 10 boxes at ₹1,000 with 18% GST. */
const LINE = {
  taxablePaise: 1_000_000n,
  gstPaise: 180_000n,
  quantityThousandths: 10_000n,
  unit: 'BOX',
};

describe('a goods line’s levy is its base at its rate (I1)', () => {
  it('ad valorem equals GST’s own rounding, half-up, for any base and rate', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 12n }),
        fc.integer({ min: 0, max: 1_000_000 }),
        (base, rate) => {
          const amount = levyAmountAt({
            computation: 'ad_valorem',
            basePaise: base,
            rateBps: BigInt(rate),
            specificPaise: null,
            quantityThousandths: 0n,
          });
          expect(amount).toBe(Money.percentage(Money.ofPaise(base), BigInt(rate)).amountPaise);
        },
      ),
    );
  });

  it('every kind is the exact value rounded once, half-up', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          'ad_valorem',
          'specific',
          'ad_valorem_plus_specific',
          'ad_valorem_or_specific_higher',
        ) as fc.Arbitrary<LineLevy['computation']>,
        fc.bigInt({ min: 0n, max: 10n ** 10n }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.bigInt({ min: 0n, max: 10n ** 6n }),
        fc.bigInt({ min: 0n, max: 10n ** 7n }),
        (computation, base, rate, specific, qty) => {
          const adValorem = base * BigInt(rate) * 1000n;
          const perUnit = specific * qty * 10_000n;
          const exact =
            computation === 'ad_valorem'
              ? adValorem
              : computation === 'specific'
                ? perUnit
                : computation === 'ad_valorem_plus_specific'
                  ? adValorem + perUnit
                  : adValorem > perUnit
                    ? adValorem
                    : perUnit;
          const amount = levyAmountAt({
            computation,
            basePaise: base,
            rateBps: BigInt(rate),
            specificPaise: specific,
            quantityThousandths: qty,
          });
          // amount − ½ ≤ exact / D < amount + ½
          expect(2n * exact >= (2n * amount - 1n) * D).toBe(true);
          expect(2n * exact < (2n * amount + 1n) * D).toBe(true);
        },
      ),
    );
  });

  it('accepts the stated computation; refuses another amount, base, unit or GST as a levy', () => {
    expect(codeOf(() => checkLineLevies(LINE, [cess()], 'lines.0'))).toBe('none');
    // On the taxable value plus GST, and per box as well as by value.
    const onGst = cess({ basePaise: 1_180_000n, amountPaise: 11_800n });
    expect(codeOf(() => checkLineLevies(LINE, [onGst], 'lines.0'))).toBe('none');
    const perBox = cess({
      computation: 'ad_valorem_plus_specific',
      specificPaise: 500n,
      uqc: 'BOX',
      amountPaise: 15_000n,
    });
    expect(codeOf(() => checkLineLevies(LINE, [perBox], 'lines.0'))).toBe('none');
    // A levy on another levy of the line.
    const onCess = cess({
      code: 'STATE_LEVY',
      label: 'State levy',
      returnColumn: 'state_levy',
      basePaise: 1_010_000n,
      amountPaise: 10_100n,
    });
    expect(codeOf(() => checkLineLevies(LINE, [cess(), onCess], 'lines.0'))).toBe('none');
    for (const bad of [
      [cess({ amountPaise: 10_001n })],
      [cess({ basePaise: 999_999n, amountPaise: 10_000n })],
      [{ ...perBox, uqc: 'BAG' }],
      [cess({ code: 'GST' })],
      [cess(), cess()],
      [cess({ returnColumn: 'Cess' })],
      [cess({ rateBps: 1_000_001, amountPaise: 10_000_010n })],
    ]) {
      expect(codeOf(() => checkLineLevies(LINE, bad, 'lines.0'))).toBe('INVOICE_INVALID');
    }
  });

  it('sums by code and by return column, in the order first seen', () => {
    const levies = [
      cess(),
      cess({ code: 'STATE_LEVY', label: 'State', returnColumn: 'cess', amountPaise: 5n }),
      cess({ amountPaise: 1n }),
    ];
    expect(byCode(levies).map((l) => [l.code, l.amountPaise])).toEqual([
      ['CESS', 10_001n],
      ['STATE_LEVY', 5n],
    ]);
    expect([...byColumn(levies)]).toEqual([['cess', 10_006n]]);
    expect(levyTotal(undefined)).toBe(0n);
  });
});

/** The worked example (payments-ledger.md §5): TDS ₹100, TCS ₹500 as IGST. */
const worked: Breakdown = {
  payeeRef: VENDOR,
  payeeKind: 'vendor',
  gstClassification: 'registered',
  supplyPaise: 11_800_000n,
  supplyTaxablePaise: 10_000_000n,
  gst95Paise: 0n,
  platformFeePaise: 0n,
  platformFeeGstPaise: 0n,
  commissionPaise: 1_000_000n,
  commissionGstPaise: 180_000n,
  tdsPaise: 10_000n,
  tcsCgstPaise: 0n,
  tcsSgstPaise: 0n,
  tcsIgstPaise: 50_000n,
};
const ctx = (over: Partial<BreakdownContext> = {}): BreakdownContext => ({
  customerRef: CUSTOMER,
  releasablePaise: 11_800_000n,
  payeeClassification: 'registered',
  payeeGrossThisYearPaise: 0n,
  tdsExemptionCeilingPaise: 50_000_000n,
  ...over,
});
const CESS_ON_SUPPLY = { code: 'CESS', label: 'Cess', returnColumn: 'cess', amountPaise: 100_000n };
const sumOf = (lines: { amount: Money }[]) =>
  lines.reduce((acc, l) => acc + l.amount.amountPaise, 0n);

describe('a release’s levies (R3-16)', () => {
  it('without a levy, or with none, the wire, its hash and the postings are as before', () => {
    const wire = breakdownToWire(worked);
    expect(wire).not.toHaveProperty('levies');
    expect(breakdownToWire({ ...worked, levies: [] })).toEqual(wire);
    expect(hashOf(linesWire({ ...worked, levies: [] }))).toBe(hashOf(linesWire(worked)));
    expect(breakdownFromWire(wire).levies).toBeUndefined();
    expect(checkBreakdown({ ...worked, levies: [] }, ctx()).lines).toEqual(
      checkBreakdown(worked, ctx()).lines,
    );
  });

  it('a registered supply’s levy is within it: the same postings, its wire round-trips', () => {
    // ₹1,18,000 of supply now holds ₹1,000 of cess (its GST is ₹17,000): paid to the supplier.
    const levied = { ...worked, levies: [CESS_ON_SUPPLY] };
    const checked = checkBreakdown(levied, ctx());
    expect(checked.lines).toEqual(checkBreakdown(worked, ctx()).lines);
    expect(checked.lines.some((l) => l.account === 'levy_payable')).toBe(false);
    expect(breakdownFromWire(breakdownToWire(levied)).levies).toEqual([CESS_ON_SUPPLY]);
    expect(hashOf(linesWire(levied))).not.toBe(hashOf(linesWire(worked)));
    // Never more than the supply less its taxable value.
    const over = { ...CESS_ON_SUPPLY, amountPaise: 1_800_001n };
    expect(codeOf(() => checkBreakdown({ ...worked, levies: [over] }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
    expect(
      codeOf(() =>
        checkBreakdown({ ...worked, levies: [{ ...CESS_ON_SUPPLY, code: 'GST' }] }, ctx()),
      ),
    ).toBe('BREAKDOWN_INVALID_LINE');
  });

  it('a s.9(5) supply’s levy is {Brand}’s: released beside its GST, posted by code', () => {
    const unregistered: Breakdown = {
      ...worked,
      gstClassification: 'unregistered',
      supplyPaise: 1_000_000n,
      supplyTaxablePaise: 1_000_000n,
      gst95Paise: 180_000n,
      commissionPaise: 100_000n,
      commissionGstPaise: 18_000n,
      tdsPaise: 1_000n,
      tcsIgstPaise: 0n,
      levies: [{ ...CESS_ON_SUPPLY, amountPaise: 10_000n }],
    };
    const context = ctx({ payeeClassification: 'unregistered', releasablePaise: 1_190_000n });
    const checked = checkBreakdown(unregistered, context);
    expect(sumOf(checked.lines)).toBe(0n);
    expect(checked.lines).toContainEqual(
      expect.objectContaining({ account: 'levy_payable', role: levyRole('CESS') }),
    );
    const levyLine = checked.lines.find((l) => l.account === 'levy_payable')!;
    expect(levyLine.amount.amountPaise).toBe(-10_000n);
    expect(levyLine).not.toHaveProperty('partyRef');
    // The vendor's money is what it was: the levy is not the vendor's.
    const without = checkBreakdown(
      { ...unregistered, levies: undefined },
      { ...context, releasablePaise: 1_180_000n },
    );
    expect(checked.vendorPayablePaise).toBe(without.vendorPayablePaise);
    // The hold must hold it: without, the sum does not match.
    expect(
      codeOf(() => checkBreakdown(unregistered, { ...context, releasablePaise: 1_180_000n })),
    ).toBe('BREAKDOWN_SUM_MISMATCH');
  });

  it('every levied release balances, and releases exactly what the hold holds (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 100n, max: 10n ** 9n }),
        fc.integer({ min: 0, max: 2800 }),
        fc.bigInt({ min: 0n, max: 10n ** 7n }),
        fc.boolean(),
        (taxable, gstBps, levy, registered) => {
          const gst = (taxable * BigInt(gstBps)) / 10_000n || 1n;
          const levies = levy > 0n ? [{ ...CESS_ON_SUPPLY, amountPaise: levy }] : undefined;
          const supply = registered ? taxable + gst + levy : taxable;
          const b: Breakdown = {
            ...worked,
            gstClassification: registered ? 'registered' : 'unregistered',
            supplyPaise: supply,
            supplyTaxablePaise: taxable,
            gst95Paise: registered ? 0n : gst,
            commissionPaise: 0n,
            commissionGstPaise: 0n,
            tdsPaise: taxable / 1000n || 1n,
            tcsIgstPaise: 0n,
            levies,
          };
          const releasable = registered ? supply : supply + gst + levy;
          const checked = checkBreakdown(
            b,
            ctx({
              payeeClassification: registered ? 'registered' : 'unregistered',
              releasablePaise: releasable,
            }),
          );
          expect(sumOf(checked.lines)).toBe(0n);
          const released = checked.lines.find((l) => l.role === 'release')!;
          expect(released.amount.amountPaise).toBe(releasable);
          const posted = checked.lines
            .filter((l) => l.account === 'levy_payable')
            .reduce((acc, l) => acc - l.amount.amountPaise, 0n);
          expect(posted).toBe(registered ? 0n : levy);
        },
      ),
    );
  });
});
