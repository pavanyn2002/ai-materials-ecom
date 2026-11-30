// Market-rate rules (docs/design/market-rates.md K1–K6): the percentile definition against a
// reference calculation, a contract's one rate per work item, the sample rules, and bands that
// never appear below the minimum or carry anything naming a vendor. Pure, so no database.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BAND_PERCENTILES,
  cityKey,
  contractRate,
  DEFAULT_MARKET_RATE_SETTINGS,
  guidanceRound,
  marketBands,
  marketRateSettingsProblems,
  MarketRateSettingsInput,
  percentile,
  withheldReason,
  type SignedLine,
} from '../src/modules/pricing';

const WKI = 'wki_01M4T00000000000000000FLR1';
const VENDORS = ['org_A', 'org_B', 'org_C', 'org_D', 'org_E'];

/** Type 7 in floating point, exact for these small integers, rounded half-up. */
function reference(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const value = sorted[lo]! + (h - lo) * ((sorted[lo + 1] ?? sorted[lo]!) - sorted[lo]!);
  return Math.floor(value + 0.5);
}

const line = (contractId: string, vendorOrgId: string, ratePaise: bigint, extra = {}) =>
  ({
    contractId,
    vendorOrgId,
    city: 'Bengaluru',
    workItemId: WKI,
    unit: 'sqft',
    quantity: '100',
    ratePaise,
    ...extra,
  }) satisfies SignedLine;

describe('percentiles by linear interpolation (K6)', () => {
  it.each([
    [[100, 200, 300, 400], 2500, 175],
    [[100, 200, 300, 400], 5000, 250],
    [[100, 200, 300, 400], 7500, 325],
    [[100], 2500, 100],
    [[100, 101], 5000, 101], // 100.5, half-up
    [[100, 103], 2500, 101], // 100.75
    [[100, 103], 7500, 102], // 102.25
    [[5, 9, 20], 0, 5],
    [[5, 9, 20], 10_000, 20],
  ] as const)('%j at %i bps is %s', (values, p, expected) => {
    expect(percentile(values.map(BigInt), p)).toBe(BigInt(expected));
  });

  it('agrees with the reference for any sample', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 10_000_000 }), { minLength: 1, maxLength: 60 }),
        fc.constantFrom(...Object.values(BAND_PERCENTILES)),
        (values, p) => {
          const sorted = [...values].sort((a, b) => a - b).map(BigInt);
          expect(percentile(sorted, p)).toBe(BigInt(reference(values, p / 10_000)));
        },
      ),
    );
  });

  it('refuses an empty sample and a p outside 0–100%', () => {
    expect(() => percentile([], 5000)).toThrow();
    expect(() => percentile([1n], 10_001)).toThrow();
  });
});

describe("a contract's one rate per work item (K5)", () => {
  it('is the quantity-weighted mean, half-up; lines with no quantity are left out', () => {
    expect(contractRate([{ quantity: '100', ratePaise: 12000n }])).toBe(12000n);
    // (10 × 12000 + 5 × 13000) / 15 = 12333.33
    expect(
      contractRate([
        { quantity: '10', ratePaise: 12000n },
        { quantity: '5', ratePaise: 13000n },
      ]),
    ).toBe(12333n);
    // (1 × 100 + 1 × 101) / 2 = 100.5 → 101
    expect(
      contractRate([
        { quantity: '0.5', ratePaise: 100n },
        { quantity: '0.5', ratePaise: 101n },
      ]),
    ).toBe(101n);
    expect(
      contractRate([
        { quantity: '0', ratePaise: 1n },
        { quantity: '2.5', ratePaise: 900n },
      ]),
    ).toBe(900n);
    expect(contractRate([{ quantity: '0', ratePaise: 900n }])).toBeNull();
    // A free line is no rate for the work.
    expect(
      contractRate([
        { quantity: '10', ratePaise: 0n },
        { quantity: '5', ratePaise: 900n },
      ]),
    ).toBe(900n);
  });

  it('two lines of one work item count the contract once', () => {
    const lines = [
      ...Array.from({ length: 9 }, (_, i) => line(`c${i}`, VENDORS[i % 3]!, 10_000n)),
      line('c9', 'org_C', 20_000n, { quantity: '1' }),
      line('c9', 'org_C', 20_000n, { quantity: '1' }),
    ];
    const [band] = marketBands(lines, DEFAULT_MARKET_RATE_SETTINGS);
    expect(band).toMatchObject({ contracts: 10, vendors: 3, status: 'shown' });
  });
});

describe('the sample rules (K2, K3)', () => {
  const s = DEFAULT_MARKET_RATE_SETTINGS;
  it.each([
    [[3, 3, 3], 'too_few_contracts'],
    [[5, 5], 'too_few_vendors'],
    [[6, 2, 2], 'vendor_dominates'],
    [[5, 3, 2], null],
    [[4, 3, 3], null],
    [[1, 1, 1, 1, 1, 1, 1, 1, 1, 1], null],
  ] as const)('contracts per vendor %j: %s', (perVendor, reason) => {
    expect(withheldReason(perVendor, s)).toBe(reason);
  });

  it('settings keep the privacy floor', () => {
    const ok = { minContracts: 10, minVendors: 3, maxVendorShareBps: 5000, lookbackDays: 730 };
    expect(MarketRateSettingsInput.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, minVendors: 2 },
      { ...ok, minContracts: 9 },
      { ...ok, maxVendorShareBps: 5001 },
      { ...ok, lookbackDays: 29 },
    ]) {
      expect(MarketRateSettingsInput.safeParse(bad).success).toBe(false);
    }
    expect(marketRateSettingsProblems(ok)).toEqual([]);
    expect(marketRateSettingsProblems({ ...ok, minContracts: 10, minVendors: 11 })).toHaveLength(1);
  });
});

describe('what vendors are shown (K1)', () => {
  it('is whole rupees to two significant figures, half-up', () => {
    expect(guidanceRound(12626n)).toBe(13000n); // ₹126.26 → ₹130
    expect(guidanceRound(12449n)).toBe(12000n); // ₹124.49 → ₹124 → ₹120
    expect(guidanceRound(4825000n)).toBe(4800000n); // ₹48,250 → ₹48,000
    expect(guidanceRound(9550n)).toBe(9600n); // ₹95.50 → ₹96: two figures already
    expect(guidanceRound(49n)).toBe(0n);
  });

  it('never moves a value by more than 5%, so a band stays useful', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 10_000n, max: 10_000_000_000n }), (paise) => {
        const shown = guidanceRound(paise);
        const diff = shown > paise ? shown - paise : paise - shown;
        return diff * 100n <= paise * 5n + 100n;
      }),
    );
  });
});

interface SampleRow {
  contract: number;
  city: string;
  item: string;
  unit: string;
  quantity: string;
  rate: number;
}

describe('bands (K1)', () => {
  const sample = fc.array(
    fc.record({
      contract: fc.integer({ min: 0, max: 40 }),
      vendor: fc.integer({ min: 0, max: VENDORS.length - 1 }),
      city: fc.constantFrom('Bengaluru', ' bengaluru', 'Mysuru'),
      item: fc.constantFrom(WKI, 'wki_01M4T00000000000000000GRT1'),
      unit: fc.constantFrom('sqft', 'rft'),
      quantity: fc.constantFrom('0', '1', '2.5', '10'),
      // A free line is no rate (K5), so the sample's rates start at one paisa.
      rate: fc.integer({ min: 1, max: 5_000_000 }),
    }),
    { maxLength: 120 },
  );
  /** A contract has one vendor and one city, as in Projects. */
  const toLines = (rows: SampleRow[]): SignedLine[] =>
    rows.map((r) => ({
      contractId: `c${r.contract}`,
      vendorOrgId: VENDORS[r.contract % VENDORS.length]!,
      city: r.contract % 2 ? 'Mysuru' : r.city === 'Mysuru' ? 'Bengaluru' : r.city,
      workItemId: r.item,
      unit: r.unit,
      quantity: r.quantity,
      ratePaise: BigInt(r.rate),
    }));
  const settings = { ...DEFAULT_MARKET_RATE_SETTINGS, minContracts: 5 };

  it('never shows a band below the minimum sample or with a dominant vendor', () => {
    fc.assert(
      fc.property(sample, (rows) => {
        const lines = toLines(rows);
        for (const band of marketBands(lines, settings)) {
          const group = lines.filter(
            (l) =>
              cityKey(l.city) === band.cityKey &&
              l.workItemId === band.workItemId &&
              l.unit === band.unit &&
              l.quantity !== '0',
          );
          const perVendor = new Map<string, Set<string>>();
          for (const l of group) {
            perVendor.set(
              l.vendorOrgId,
              (perVendor.get(l.vendorOrgId) ?? new Set()).add(l.contractId),
            );
          }
          const counts = [...perVendor.values()].map((c) => c.size);
          expect(band.contracts).toBe(counts.reduce((a, b) => a + b, 0));
          expect(band.vendors).toBe(counts.length);
          if (band.status === 'shown') {
            expect(band.contracts).toBeGreaterThanOrEqual(settings.minContracts);
            expect(band.vendors).toBeGreaterThanOrEqual(settings.minVendors);
            expect(Math.max(...counts) * 10_000).toBeLessThanOrEqual(
              band.contracts * settings.maxVendorShareBps,
            );
            expect(band.p25Paise! <= band.p50Paise! && band.p50Paise! <= band.p75Paise!).toBe(true);
          } else {
            expect([band.p25Paise, band.p50Paise, band.p75Paise]).toEqual([null, null, null]);
          }
          // Nothing in a band names a vendor or a contract.
          expect(
            JSON.stringify(band, (_k, v) => (typeof v === 'bigint' ? String(v) : v)),
          ).not.toMatch(/org_|"c\d/);
        }
      }),
    );
  });

  it('does not depend on the order of the lines', () => {
    fc.assert(
      fc.property(sample, (rows) => {
        const lines = toLines(rows);
        const shuffled = [...lines].reverse();
        expect(marketBands(shuffled, settings)).toEqual(marketBands(lines, settings));
      }),
    );
  });

  it('a city is keyed case- and space-insensitively, named as most contracts spell it', () => {
    expect(cityKey('  New   Delhi ')).toBe('new delhi');
    const lines = [
      line('c1', 'org_A', 100n, { city: 'bengaluru' }),
      line('c2', 'org_B', 100n, { city: 'Bengaluru' }),
      line('c3', 'org_C', 100n, { city: ' Bengaluru ' }),
    ];
    const [band] = marketBands(lines, DEFAULT_MARKET_RATE_SETTINGS);
    expect(band).toMatchObject({ cityKey: 'bengaluru', cityName: 'Bengaluru', contracts: 3 });
    expect(band!.withheldReason).toBe('too_few_contracts');
  });
});
