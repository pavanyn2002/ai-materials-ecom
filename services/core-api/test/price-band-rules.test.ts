// The fair-price band's rules (docs/design/fair-price-band.md F1–F5): where a rate sits against a
// band, the sample said as a floor that never overstates it, the customer's stricter floor, the
// rounded values, and one weighted rate per quote and work item. Pure, so no database.
import { bandPosition, BAND_POSITIONS } from '@platform/contracts/price-bands';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BUSINESS_STEPS,
  CONTRACT_STEPS,
  guidanceRound,
  publicBand,
  quotePositions,
  sampleFloor,
  shownToCustomers,
} from '../src/modules/pricing';

const FLOOR = 'wki_01M4T00000000000000000FLR1';
const GROUT = 'wki_01M4T00000000000000000GRT1';
const band = (p25: bigint, p75: bigint) => ({ p25Paise: p25, p75Paise: p75 });
const paise = fc.bigInt({ min: 0n, max: 100_000_000n });

describe('bandPosition (F3, F4)', () => {
  it.each([
    [11_999n, 'below'],
    [12_000n, 'within'],
    [13_000n, 'within'],
    [14_500n, 'within'],
    [14_501n, 'above'],
  ] as const)('places %s paise against ₹120–₹145 as %s', (rate, expected) => {
    expect(bandPosition(rate, band(12_000n, 14_500n))).toBe(expected);
  });

  it('is within exactly between p25 and p75, both inclusive', () => {
    fc.assert(
      fc.property(paise, paise, paise, (a, b, rate) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const position = bandPosition(rate, band(lo, hi));
        expect(position === 'within').toBe(rate >= lo && rate <= hi);
        expect(BAND_POSITIONS).toContain(position);
      }),
    );
  });

  it('never moves down as the rate rises', () => {
    const order = { below: 0, within: 1, above: 2 } as const;
    fc.assert(
      fc.property(paise, paise, paise, paise, (a, b, r1, r2) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const [low, high] = r1 <= r2 ? [r1, r2] : [r2, r1];
        expect(order[bandPosition(low, band(lo, hi))]).toBeLessThanOrEqual(
          order[bandPosition(high, band(lo, hi))],
        );
      }),
    );
  });
});

describe('sampleFloor (F5)', () => {
  it('rounds down to a step and is null under the first', () => {
    expect(sampleFloor(9, CONTRACT_STEPS)).toBeNull();
    expect(sampleFloor(10, CONTRACT_STEPS)).toBe(10);
    expect(sampleFloor(19, CONTRACT_STEPS)).toBe(10);
    expect(sampleFloor(20, CONTRACT_STEPS)).toBe(20);
    expect(sampleFloor(4_000, CONTRACT_STEPS)).toBe(1000);
    expect(sampleFloor(4, BUSINESS_STEPS)).toBe(3);
  });

  it('never overstates the sample, is always a step and never falls as the count rises', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 5000 }), (a, b) => {
        for (const steps of [CONTRACT_STEPS, BUSINESS_STEPS]) {
          const floor = sampleFloor(a, steps);
          if (floor === null) expect(a).toBeLessThan(steps[0]!);
          else {
            expect(floor).toBeLessThanOrEqual(a);
            expect(steps).toContain(floor);
          }
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          expect(sampleFloor(lo, steps) ?? 0).toBeLessThanOrEqual(sampleFloor(hi, steps) ?? 0);
        }
      }),
    );
  });
});

describe('publicBand and the customer floor (F1, F2)', () => {
  const stored = {
    workItemId: FLOOR,
    unit: 'sqft',
    cityName: 'Bengaluru',
    contracts: 23,
    vendors: 6,
    p25Paise: 12_345n,
    p50Paise: 13_051n,
    p75Paise: 14_449n,
  };

  it('shows the vendor’s rounded values and the sample as floors, never the counts', () => {
    const shown = publicBand(stored);
    expect(shown).toEqual({
      workItemId: FLOOR,
      unit: 'sqft',
      cityName: 'Bengaluru',
      p25Paise: guidanceRound(12_345n),
      p50Paise: guidanceRound(13_051n),
      p75Paise: guidanceRound(14_449n),
      contractsAtLeast: 20,
      businessesAtLeast: 5,
    });
    expect(Object.keys(shown)).not.toContain('contracts');
    expect(Object.keys(shown)).not.toContain('vendors');
  });

  it('a band reaches customers only from their floor', () => {
    expect(shownToCustomers({ contracts: 19 }, 20)).toBe(false);
    expect(shownToCustomers({ contracts: 20 }, 20)).toBe(true);
  });

  it('never states a floor below the market minimum for a shown band', () => {
    fc.assert(
      fc.property(fc.integer({ min: 10, max: 5000 }), fc.integer({ min: 3, max: 10 }), (c, v) => {
        const shown = publicBand({ ...stored, contracts: c, vendors: Math.min(v, c) });
        expect(shown.contractsAtLeast).toBeGreaterThanOrEqual(10);
        expect(shown.contractsAtLeast).toBeLessThanOrEqual(c);
        expect(shown.businessesAtLeast).toBeGreaterThanOrEqual(3);
        expect(shown.businessesAtLeast).toBeLessThanOrEqual(Math.min(v, c));
      }),
    );
  });
});

describe('quotePositions (F3)', () => {
  const bands = [
    { workItemId: FLOOR, unit: 'sqft', p25Paise: 3_500n, p75Paise: 4_100n },
    { workItemId: GROUT, unit: 'sqft', p25Paise: 400n, p75Paise: 500n },
  ];
  const line = (workItemId: string, quantity: string, ratePaise: bigint, unit = 'sqft') => ({
    workItemId,
    unit,
    quantity,
    ratePaise,
  });

  it('gives one quantity-weighted rate per quote, work item and unit', () => {
    const positions = quotePositions(
      [
        {
          quoteId: 'pqt_A',
          // (100 × ₹40 + 300 × ₹44) / 400 = ₹43: above ₹41.
          lines: [line(FLOOR, '100', 4_000n), line(FLOOR, '300', 4_400n), line(GROUT, '50', 450n)],
        },
        { quoteId: 'pqt_B', lines: [line(FLOOR, '80.5', 3_400n)] },
      ],
      bands,
    );
    expect(positions).toEqual([
      { quoteId: 'pqt_A', workItemId: FLOOR, unit: 'sqft', ratePaise: 4_300n, position: 'above' },
      { quoteId: 'pqt_A', workItemId: GROUT, unit: 'sqft', ratePaise: 450n, position: 'within' },
      { quoteId: 'pqt_B', workItemId: FLOOR, unit: 'sqft', ratePaise: 3_400n, position: 'below' },
    ]);
  });

  it('gives no position for free or unmeasured lines, another unit, or a work item with no band', () => {
    const positions = quotePositions(
      [
        {
          quoteId: 'pqt_A',
          lines: [
            line(FLOOR, '0', 4_000n),
            line(GROUT, '10', 0n),
            line(FLOOR, '10', 4_000n, 'sqm'),
            line('wki_01M4T00000000000000000OTHR', '10', 4_000n),
            line(FLOOR, 'lots', 4_000n),
          ],
        },
      ],
      bands,
    );
    expect(positions).toEqual([]);
  });

  it('places every weighted rate between its lines’ lowest and highest rate', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            q: fc.integer({ min: 1, max: 10_000 }),
            r: fc.bigInt({ min: 1n, max: 10_000_000n }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        (lines) => {
          const [position] = quotePositions(
            [{ quoteId: 'pqt_A', lines: lines.map((l) => line(FLOOR, String(l.q), l.r)) }],
            bands,
          );
          const rates = lines.map((l) => l.r);
          const min = rates.reduce((a, b) => (a < b ? a : b));
          const max = rates.reduce((a, b) => (a > b ? a : b));
          expect(position!.ratePaise >= min && position!.ratePaise <= max).toBe(true);
          expect(position!.position).toBe(bandPosition(position!.ratePaise, bands[0]!));
        },
      ),
    );
  });
});
