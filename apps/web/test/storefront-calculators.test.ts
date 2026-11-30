// The calculators (docs/design/storefront.md SF4, §9 Q1): property tests over seeded random inputs
// that the count always covers the need and one fewer would not, checked against an independent
// integer computation; and that each calculator refuses, naming the fact, when one is missing.
import { describe, expect, it } from 'vitest';
import {
  answer,
  answerSentence,
  buyQuantity,
  calculatorFor,
  calculatorState,
  ceil,
  countText,
  decimalRatio,
  factsFor,
  inputsFrom,
  ratioText,
  readNeed,
  toSqm,
  type Facts,
} from '../src/lib/storefront/calculators';
import type { Product, Variant } from '../src/lib/storefront/catalogue';

/** A small seeded generator (mulberry32), so a failure is reproducible from its seed. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const RUNS = 3000;
const int = (next: () => number, min: number, max: number) =>
  min + Math.floor(next() * (max - min + 1));

/** Hundredths or thousandths as decimal text: 12345 with 2 → "123.45". */
const text = (units: number, decimals: number) =>
  decimals === 0
    ? String(units)
    : `${Math.floor(units / 10 ** decimals)}.${String(units % 10 ** decimals).padStart(decimals, '0')}`;

/** One sq ft in 1e-12 m² is 92,903,040,000; one sq m is 10^12. */
const PICO: Record<'sqft' | 'sqm', bigint> = { sqft: 92_903_040_000n, sqm: 1_000_000_000_000n };

const def = (key: string, unit?: string, level: 'product' | 'variant' = 'variant') => ({
  key,
  label: key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()),
  type: 'number' as const,
  ...(unit ? { unit } : {}),
  level,
});

const variant = (
  attributes: Record<string, unknown>,
  net: [string, string] | null = null,
): Variant => ({
  id: 'var_01M4T000000000000000000001',
  sku: 'TILE-600',
  attributes,
  gtin: null,
  mrpPaise: null,
  netQuantity: net?.[0] ?? null,
  netQuantityUnit: net?.[1] ?? null,
});

const product = (
  defs: ReturnType<typeof def>[],
  attributes: Record<string, unknown> = {},
  variants: Variant[] = [variant({})],
): Product => ({
  id: 'prd_01M4T000000000000000000001',
  slug: 'statuario-600',
  title: 'Statuario 600',
  brand: 'Kajaria',
  description: '',
  path: [{ slug: 'tiles', name: 'Tiles' }],
  attributes,
  attributeDefs: defs,
  images: [],
  variants,
  declarations: null,
  bis: null,
});

describe('exact numbers', () => {
  it('reads plain decimals only, and rounds up', () => {
    expect(decimalRatio('1.44')).toEqual({ num: 144n, den: 100n });
    expect(decimalRatio(15.5)).toEqual({ num: 155n, den: 10n });
    for (const bad of ['', '0', '-1', '1e-7', '1.23456', 'abc', null, undefined, Number.NaN]) {
      expect(decimalRatio(bad)).toBeNull();
    }
    expect(ceil({ num: 10n, den: 5n })).toBe(2n);
    expect(ceil({ num: 11n, den: 5n })).toBe(3n);
    // 100 sq ft is exactly 9.290304 m².
    expect(toSqm({ num: 100n, den: 1n }, 'sqft')).toEqual({ num: 929_030_400n, den: 100_000_000n });
    expect(ratioText({ num: 10n, den: 3n })).toBe('3.34');
  });
});

describe('tiles: boxes for an area with its wastage (SF4)', () => {
  it('always covers the area with its wastage, and one box fewer would not', () => {
    const next = random(20261017);
    for (let run = 0; run < RUNS; run += 1) {
      const areaUnit = next() < 0.5 ? 'sqft' : 'sqm';
      const coverageUnit = next() < 0.5 ? 'sqft' : 'sqm';
      const areaHundredths = int(next, 1, 2_000_000); // 0.01 to 20,000 sq ft or sq m
      const coverageThousandths = int(next, 100, 60_000); // 0.1 to 60 per box
      const wastageTenths = int(next, 0, 300); // 0% to 30%, in tenths
      const inputs = {
        area: text(areaHundredths, 2),
        unit: areaUnit,
        wastage: text(wastageTenths, 1),
      };
      const read = readNeed('tiles', inputs);
      if (!read.ok) {
        // Only an area beyond 10,000 m² is refused.
        expect(read.error, JSON.stringify(inputs)).toBe('area');
        continue;
      }
      const facts: Facts = {
        kind: 'tiles',
        coverage: { per: decimalRatio(text(coverageThousandths, 3))!, unit: coverageUnit },
        container: 'box',
        piecesPerBox: null,
      };
      const { count } = answer(facts, read.need);
      // Independently, in 1e-12 m² and basis points.
      const need =
        BigInt(areaHundredths) * (PICO[areaUnit] / 100n) * BigInt(10_000 + wastageTenths * 10);
      const box = BigInt(coverageThousandths) * (PICO[coverageUnit] / 1000n) * 10_000n;
      const label = `seed run ${run}: ${JSON.stringify({ ...inputs, coverageThousandths, coverageUnit })}`;
      expect(count * box >= need, label).toBe(true);
      expect((count - 1n) * box < need, label).toBe(true);
    }
  });

  it('counts the pieces in those boxes and says what they cover', () => {
    const p = product([def('coverage_per_box', 'sqft'), def('pieces_per_box', 'pcs')]);
    const v = variant({ coverage_per_box: 15.5, pieces_per_box: 4 });
    const state = calculatorState('tiles', p, v, { area: '120', unit: 'sqft', wastage: '' }, 'en');
    expect(state.kind).toBe('answer');
    if (state.kind !== 'answer') return;
    // 120 × 1.10 = 132 sq ft; 132 ÷ 15.5 = 8.5…, so 9 boxes.
    expect(state.answer.count).toBe(9n);
    expect(state.answer.pieces).toBe(36n);
    expect(countText(state.answer, 'en')).toBe('9 boxes');
    expect(answerSentence(state.answer, state.need, 'en')).toBe(
      'For 120 sq ft with 10% for cuts and breakage: 9 boxes, covering 139.5 sq ft (36 pieces).',
    );
    expect(buyQuantity(state.answer, 'BOX')).toBe(9);
    // An offer sold by the square foot is not priced by a count of boxes.
    expect(buyQuantity(state.answer, 'SQF')).toBeNull();
    expect(buyQuantity(state.answer, null)).toBeNull();
  });

  it('takes wallpaper by the roll, and a coverage held in square metres', () => {
    const p = product([def('coverage_per_roll', 'sqm', 'product')], { coverage_per_roll: 5.3 });
    const state = calculatorState(
      'tiles',
      p,
      p.variants[0],
      {
        area: '20',
        unit: 'sqm',
        wastage: '0',
      },
      'en',
    );
    expect(state.kind === 'answer' && [state.answer.count, state.answer.container]).toEqual([
      4n,
      'roll',
    ]);
  });
});

describe('paint: packs for an area and its coats', () => {
  it('always covers every coat, and one pack fewer would not', () => {
    const next = random(42);
    for (let run = 0; run < RUNS; run += 1) {
      const unit = next() < 0.5 ? 'sqft' : 'sqm';
      const areaHundredths = int(next, 100, 500_000);
      const coats = int(next, 1, 4);
      const coverageTenths = int(next, 10, 2_000); // 1 to 200 per litre per coat
      const packMillilitres = [500, 900, 1000, 3600, 4000, 10000, 20000][int(next, 0, 6)]!;
      const facts: Facts = {
        kind: 'paint',
        coverage: { per: decimalRatio(text(coverageTenths, 1))!, unit },
        packLitres: decimalRatio(text(packMillilitres, 3))!,
      };
      const read = readNeed('paint', { area: text(areaHundredths, 2), unit, coats: String(coats) });
      expect(read.ok).toBe(true);
      if (!read.ok) continue;
      const { count } = answer(facts, read.need);
      // area × coats ≤ packs × pack × coverage (same area unit on both sides).
      // packs × ml/1000 × tenths/10 ≥ hundredths/100 × coats, all times 10^6.
      const need = BigInt(areaHundredths) * BigInt(coats) * 10_000n;
      const per = (packs: bigint) => packs * BigInt(packMillilitres) * BigInt(coverageTenths);
      expect(per(count) * 100n >= need, `run ${run}`).toBe(true);
      expect(per(count - 1n) * 100n < need, `run ${run}`).toBe(true);
    }
  });

  it('reads the pack from `pack_size` in litres, else the net quantity', () => {
    const defs = [def('coverage_per_litre', 'sqft', 'product'), def('pack_size', 'l')];
    const p = product(defs, { coverage_per_litre: 120 });
    const byPack = factsFor('paint', p, variant({ pack_size: 4 }), 'en');
    expect(byPack.ok && byPack.facts.kind === 'paint' && byPack.facts.packLitres).toEqual({
      num: 4n,
      den: 1n,
    });
    const byNet = factsFor('paint', p, variant({}, ['900', 'ml']), 'en');
    expect(byNet.ok && byNet.facts.kind === 'paint' && byNet.facts.packLitres).toEqual({
      num: 900n,
      den: 1000n,
    });
    const state = calculatorState(
      'paint',
      p,
      variant({ pack_size: 4 }),
      {
        area: '400',
        unit: 'sqft',
        coats: '2',
      },
      'en',
    );
    // 400 × 2 ÷ 120 = 6.67 litres: two 4-litre packs.
    expect(state.kind === 'answer' && answerSentence(state.answer, state.need, 'en')).toBe(
      'For 400 sq ft in 2 coats: about 6.67 litres, so 2 packs (8 litres).',
    );
  });
});

describe('adhesive and grout', () => {
  it('counts adhesive bags with its wastage', () => {
    const p = product([def('coverage_per_bag', 'sqft')], { type: 'tile_adhesive' });
    expect(calculatorFor(p)).toBe('adhesive');
    const state = calculatorState(
      'adhesive',
      p,
      variant({ coverage_per_bag: 45 }),
      {
        area: '200',
        unit: 'sqft',
      },
      'en',
    );
    // 200 × 1.05 = 210 sq ft ÷ 45 = 4.67: 5 bags.
    expect(state.kind === 'answer' && countText(state.answer, 'en')).toBe('5 bags');
  });

  it('works grout out by the makers’ rule, and its packs always cover it', () => {
    const p = product([def('density', 'kg/l', 'product')], { type: 'grout', density: 1.6 });
    expect(calculatorFor(p)).toBe('grout');
    const v = variant({}, ['1', 'kg']);
    const state = calculatorState(
      'grout',
      p,
      v,
      {
        area: '10',
        unit: 'sqm',
        wastage: '0',
        length: '600',
        width: '600',
        thickness: '9',
        joint: '3',
      },
      'en',
    );
    // 10 × (1200 ÷ 360000) × 9 × 3 × 1.6 = 1.44 kg: two 1 kg packs.
    expect(state.kind === 'answer' && [ratioText(state.answer.needed), state.answer.count]).toEqual(
      ['1.44', 2n],
    );

    const next = random(7);
    for (let run = 0; run < RUNS; run += 1) {
      const [L, W, T, J] = [
        int(next, 50, 1200),
        int(next, 50, 1200),
        int(next, 4, 20),
        int(next, 1, 15),
      ];
      const areaTenths = int(next, 1, 50_000);
      const packGrams = [500, 1000, 5000, 20000][int(next, 0, 3)]!;
      const facts: Facts = {
        kind: 'grout',
        densityKgPerLitre: { num: 16n, den: 10n },
        packKg: decimalRatio(text(packGrams, 3))!,
      };
      const read = readNeed('grout', {
        area: text(areaTenths, 1),
        unit: 'sqm',
        wastage: '10',
        length: String(L),
        width: String(W),
        thickness: String(T),
        joint: String(J),
      });
      expect(read.ok).toBe(true);
      if (!read.ok) continue;
      const { count } = answer(facts, read.need);
      // kg × 10^4: areaTenths/10 × (L+W)/(L·W) × T × J × 1.6 × 1.1, against packs × grams/1000.
      const need = BigInt(areaTenths) * BigInt(L + W) * BigInt(T * J) * 16n * 11n; // ÷ (10 · L·W · 10 · 10)
      const den = 1000n * BigInt(L * W);
      const has = (packs: bigint) => packs * BigInt(packGrams) * den; // ÷ 1000 grams
      expect(has(count) >= need * 1000n, `run ${run}`).toBe(true);
      expect(has(count - 1n) < need * 1000n, `run ${run}`).toBe(true);
    }
  });
});

describe('refusing rather than guessing (SF4)', () => {
  it('names each missing fact', () => {
    const tiles = product([def('coverage_per_box', 'sqft')]);
    expect(factsFor('tiles', tiles, variant({}), 'en')).toEqual({
      ok: false,
      missing: ['Coverage per box'],
    });
    // A coverage in a unit that is not an area is no coverage.
    const odd = product([def('coverage_per_box', 'pcs')]);
    expect(factsFor('tiles', odd, variant({ coverage_per_box: 12 }), 'en').ok).toBe(false);
    const paint = product([def('coverage_per_litre', 'sqft', 'product')]);
    expect(factsFor('paint', paint, variant({}), 'en')).toEqual({
      ok: false,
      missing: ['Coverage per litre', 'Pack size in litres'],
    });
    const adhesive = product([], { type: 'tile_adhesive' });
    expect(factsFor('adhesive', adhesive, variant({}), 'en')).toEqual({
      ok: false,
      missing: ['Coverage per bag'],
    });
    const grout = product([], { type: 'grout' });
    expect(factsFor('grout', grout, variant({}, ['20', 'l']), 'en')).toEqual({
      ok: false,
      missing: ['Density (kg per litre)', 'Pack size in kg'],
    });
    expect(calculatorState('tiles', tiles, variant({}), { area: '10' }, 'en')).toEqual({
      kind: 'missing',
      missing: ['Coverage per box'],
    });
  });

  it('has no calculator for products without such facts', () => {
    expect(calculatorFor(product([def('thickness', 'mm')], { type: 'plywood' }))).toBeNull();
    expect(calculatorFor(product([def('coverage_per_litre', 'sqft')]))).toBe('paint');
  });

  it('asks first, and says what is wrong with the inputs', () => {
    const p = product([def('coverage_per_box', 'sqft')]);
    const v = variant({ coverage_per_box: 15.5 });
    expect(
      calculatorState(
        'tiles',
        p,
        v,
        inputsFrom(() => undefined),
        'en',
      ),
    ).toEqual({ kind: 'ask' });
    const error = (inputs: Record<string, string>, kind: 'tiles' | 'paint' | 'grout' = 'tiles') =>
      readNeed(kind, inputs);
    expect(error({ area: 'lots' })).toEqual({ ok: false, error: 'area' });
    expect(error({ area: '200000', unit: 'sqm' })).toEqual({ ok: false, error: 'area' });
    expect(error({ area: '10', wastage: '31' })).toEqual({ ok: false, error: 'wastage' });
    expect(error({ area: '10', wastage: '2.505' })).toEqual({ ok: false, error: 'wastage' });
    expect(error({ area: '10', wastage: '0.0' }).ok).toBe(true);
    expect(error({ area: '10', coats: '5' }, 'paint')).toEqual({ ok: false, error: 'coats' });
    expect(error({ area: '10', length: '600' }, 'grout')).toEqual({
      ok: false,
      error: 'tile_size',
    });
    expect(
      error({ area: '10', length: '600', width: '600', thickness: '9', joint: '20' }, 'grout'),
    ).toEqual({ ok: false, error: 'joint' });
    expect(calculatorState('tiles', p, v, { area: 'x' }, 'en')).toEqual({
      kind: 'error',
      error: 'area',
    });
  });
});
