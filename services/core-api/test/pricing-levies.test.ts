// Levies besides GST (docs/design/adaptability.md §4.2, D-ADAPT-4; R3-15), pure: the four
// computation kinds exact to the paisa and rounded half-up once per line (property tests);
// unchanged (C10) with no levy, so every pricing result is what it was; a levy on a levy; the
// `tax.levies.list` list's own checks; the rate a line gets; quotes and packages carrying levies with
// their refs; the guard that keeps a levy off service bookings (their money carries GST alone),
// and, since R3-16, a list with a levy besides GST accepted wherever it meets the registry.
import { AppError } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pricePackage } from '../src/modules/catalogue';
import { lineTaxRefusal, priceOrder } from '../src/modules/commerce';
import {
  assertLevyInvoiceable,
  codeChain,
  GST_LEVY,
  inBaseOrder,
  leviesAt,
  levyAmount,
  levyCeilingProblem,
  levyListProblems,
  levyListValueProblems,
  levyRateProblems,
  levySettingGroups,
  levyTotal,
  nextIstDayStart,
  pct,
  priceGoodsLine,
  priceLevies,
  priceServiceQuote,
  rateFor,
  SHIPPED_LEVIES,
  sumLines,
  TAX_LEVIES,
  type GoodsLineInput,
  type LevyCharge,
  type LevyComputation,
  type LevyDefinition,
  type LevyRate,
} from '../src/modules/pricing';
import { packRowProblems, valueProblems } from '../src/modules/settings';
import { QuoteContent, QuoteVariables, renderQuote } from '../src/modules/templates';
import { shippedSettings } from './settings-fixtures';

const D = 10_000_000n;
const charge = (overrides: Partial<LevyCharge> = {}): LevyCharge => ({
  code: 'CESS',
  computation: 'ad_valorem',
  base: 'taxable_value',
  rateBps: 100n,
  specificPaise: null,
  uqc: null,
  rateId: 'tlr_01M4T0000000000000000000AA',
  settingRowId: 'cfv_01M4T0000000000000000000AA',
  ...overrides,
});
const COMPUTATIONS: LevyComputation[] = [
  'ad_valorem',
  'specific',
  'ad_valorem_plus_specific',
  'ad_valorem_or_specific_higher',
];
const code = (error: unknown) => (error instanceof AppError ? error.code : String(error));
const thrown = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return code(error);
  }
  return 'none';
};

/** Half-up to the paisa of `numerator / D`, as the definition of the rule (I1). */
const halfUp = (numerator: bigint) => {
  const amount = (numerator + D / 2n) / D;
  // amount − ½ ≤ exact < amount + ½
  expect(2n * numerator >= (2n * amount - 1n) * D).toBe(true);
  expect(2n * numerator < (2n * amount + 1n) * D).toBe(true);
  return amount;
};

describe('levy computation kinds (exact to the paisa, half-up once per line)', () => {
  const base = fc.bigInt({ min: 0n, max: 10_000_000_000n });
  const rate = fc.bigInt({ min: 0n, max: 1_000_000n });
  const specific = fc.bigInt({ min: 0n, max: 1_000_000n });
  const thousandths = fc.bigInt({ min: 0n, max: 10_000_000n });

  it('ad valorem is pct of the base, to 10,000%', () => {
    fc.assert(
      fc.property(base, rate, (b, r) => {
        const amount = levyAmount({
          computation: 'ad_valorem',
          basePaise: b,
          rateBps: r,
          specificPaise: null,
          quantityThousandths: 0n,
        });
        expect(amount).toBe(halfUp(b * r * 1000n));
        expect(amount).toBe(pct(b, r));
      }),
    );
  });

  it('specific is paise × quantity, half-up on measured quantities', () => {
    fc.assert(
      fc.property(specific, thousandths, (s, q) => {
        const amount = levyAmount({
          computation: 'specific',
          basePaise: 0n,
          rateBps: 0n,
          specificPaise: s,
          quantityThousandths: q,
        });
        expect(amount).toBe(halfUp(s * q * 10_000n));
        // Whole units are exact.
        if (q % 1000n === 0n) expect(amount).toBe((s * q) / 1000n);
      }),
    );
  });

  it('the combined kinds add or compare the exact parts and round once', () => {
    fc.assert(
      fc.property(base, rate, specific, thousandths, (b, r, s, q) => {
        const exactAdValorem = b * r * 1000n;
        const exactSpecific = s * q * 10_000n;
        const of = (computation: LevyComputation) =>
          levyAmount({
            computation,
            basePaise: b,
            rateBps: r,
            specificPaise: s,
            quantityThousandths: q,
          });
        const plus = of('ad_valorem_plus_specific');
        expect(plus).toBe(halfUp(exactAdValorem + exactSpecific));
        // Rounded once: within a paisa of the parts rounded apart.
        const apart = of('ad_valorem') + of('specific');
        expect(plus - apart).toBeGreaterThanOrEqual(-1n);
        expect(plus - apart).toBeLessThanOrEqual(1n);
        const higher = of('ad_valorem_or_specific_higher');
        expect(higher).toBe(of('ad_valorem') > of('specific') ? of('ad_valorem') : of('specific'));
      }),
    );
  });

  it('refuses rates past 1,000,000 bps and negative inputs', () => {
    const at = (input: Partial<Parameters<typeof levyAmount>[0]>) => () =>
      levyAmount({
        computation: 'ad_valorem',
        basePaise: 100n,
        rateBps: 100n,
        specificPaise: null,
        quantityThousandths: 0n,
        ...input,
      });
    expect(thrown(at({ rateBps: 1_000_001n }))).toBe('PRICING_INPUT_INVALID');
    expect(thrown(at({ basePaise: -1n }))).toBe('PRICING_INPUT_INVALID');
    expect(thrown(at({ specificPaise: -1n }))).toBe('PRICING_INPUT_INVALID');
    expect(thrown(at({ rateBps: 1_000_000n }))).toBe('none');
  });
});

describe('a goods line with levies', () => {
  const line = fc.record({
    unitPaise: fc.bigInt({ min: 0n, max: 10_000_000n }),
    quantity: fc.integer({ min: 1, max: 500 }),
    gstRateBps: fc.constantFrom(0n, 500n, 1200n, 1800n, 2800n, 4000n),
    tierDiscountBps: fc.bigInt({ min: 0n, max: 3_000n }),
    interstate: fc.boolean(),
  });

  it('C10: no levy, or an empty list, prices exactly as before', () => {
    fc.assert(
      fc.property(line, (input: GoodsLineInput) => {
        const before = priceGoodsLine(input);
        expect(priceGoodsLine({ ...input, levies: [] })).toEqual(before);
        expect(before).not.toHaveProperty('levies');
        expect(before).not.toHaveProperty('levyPaise');
        expect(before.totalPaise).toBe(before.taxablePaise + before.gstPaise);
        expect(sumLines([before, before])).not.toHaveProperty('levyPaise');
      }),
    );
  });

  it('adds each levy, half-up per line, into the total; lines add up to totals (I2)', () => {
    const levy = fc.record({
      computation: fc.constantFrom(...COMPUTATIONS),
      rateBps: fc.bigInt({ min: 0n, max: 1_000_000n }),
      specificPaise: fc.bigInt({ min: 0n, max: 100_000n }),
    });
    fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 6 }), levy, (inputs, l) => {
        const levied = inputs.map((input) =>
          priceGoodsLine({
            ...input,
            uqc: 'BOX',
            levies: [charge({ ...l, uqc: 'BOX' })],
          }),
        );
        for (const [i, p] of levied.entries()) {
          const plain = priceGoodsLine(inputs[i]!);
          const amount = levyAmount({
            computation: l.computation,
            basePaise: plain.taxablePaise,
            rateBps: l.rateBps,
            specificPaise: l.specificPaise,
            quantityThousandths: BigInt(inputs[i]!.quantity) * 1000n,
          });
          expect(p.levies).toHaveLength(1);
          expect(p.levies![0]).toMatchObject({ code: 'CESS', basePaise: plain.taxablePaise });
          expect(p.levyPaise).toBe(amount);
          expect(p.totalPaise).toBe(plain.totalPaise + amount);
          // GST is untouched by a levy.
          expect([p.taxablePaise, p.gstPaise, p.cgstPaise, p.igstPaise]).toEqual([
            plain.taxablePaise,
            plain.gstPaise,
            plain.cgstPaise,
            plain.igstPaise,
          ]);
        }
        const totals = sumLines(levied);
        expect(totals.levyPaise).toBe(levied.reduce((a, p) => a + p.levyPaise!, 0n));
        expect(totals.totalPaise).toBe(totals.taxablePaise + totals.gstPaise + totals.levyPaise!);
      }),
    );
  });

  it('a levy on a levy, and on GST, takes its base in order', () => {
    const priced = priceLevies(
      { taxablePaise: 100_000n, gstPaise: 18_000n, quantityThousandths: 10_000n, uqc: 'KGS' },
      [
        // Listed before its base: still priced after it.
        charge({ code: 'ON_CESS', base: 'taxable_value_plus:CESS', rateBps: 1_000n }),
        charge({ code: 'CESS', rateBps: 1_250n }),
        charge({ code: 'ON_GST', base: 'taxable_value_plus:GST', rateBps: 100n }),
      ],
    );
    expect(priced.map((l) => [l.code, l.basePaise, l.amountPaise])).toEqual([
      ['CESS', 100_000n, 12_500n],
      ['ON_CESS', 112_500n, 11_250n],
      ['ON_GST', 118_000n, 1_180n],
    ]);
    expect(levyTotal(priced)).toBe(24_930n);
    // A base naming a levy this line does not bear adds nothing.
    const alone = priceLevies(
      { taxablePaise: 100_000n, gstPaise: 0n, quantityThousandths: null, uqc: null },
      [charge({ code: 'ON_CESS', base: 'taxable_value_plus:CESS', rateBps: 1_000n })],
    );
    expect(alone[0]).toMatchObject({ basePaise: 100_000n, amountPaise: 10_000n });
  });

  it('a levy per unit needs the line in its UQC; GST is never a levy line', () => {
    const perBox = charge({
      computation: 'specific',
      rateBps: 0n,
      specificPaise: 500n,
      uqc: 'BOX',
    });
    const base = { unitPaise: 10_000n, quantity: 3, gstRateBps: 1800n, interstate: false };
    expect(priceGoodsLine({ ...base, uqc: 'BOX', levies: [perBox] }).levyPaise).toBe(1_500n);
    expect(thrown(() => priceGoodsLine({ ...base, uqc: 'BAG', levies: [perBox] }))).toBe(
      'LEVY_UNIT_MISMATCH',
    );
    expect(
      thrown(() =>
        priceServiceQuote({
          lineAmountsPaise: [100_000n],
          gstClassification: 'registered',
          sacRateBps: 1800n,
          interstate: false,
          levies: [perBox],
        }),
      ),
    ).toBe('LEVY_UNIT_MISMATCH');
    expect(thrown(() => priceGoodsLine({ ...base, levies: [charge({ code: GST_LEVY })] }))).toBe(
      'PRICING_INPUT_INVALID',
    );
  });
});

describe('quotes, orders and packages carry levies with their refs', () => {
  it('a service quote: unchanged without, the levy in its total with', () => {
    const input = {
      lineAmountsPaise: [600_000n, 400_000n],
      gstClassification: 'unregistered' as const,
      sacRateBps: 1800n,
      interstate: false,
    };
    const before = priceServiceQuote(input);
    expect(priceServiceQuote({ ...input, levies: [] })).toEqual(before);
    expect(before).not.toHaveProperty('levies');
    const levied = priceServiceQuote({ ...input, levies: [charge({ rateBps: 50n })] });
    expect(levied.levyPaise).toBe(5_000n);
    expect(levied.totalPaise).toBe(before.totalPaise + 5_000n);
    expect(levied.levies![0]).toMatchObject({
      rateId: 'tlr_01M4T0000000000000000000AA',
      settingRowId: 'cfv_01M4T0000000000000000000AA',
    });
  });

  it('an order’s lines keep each levy’s code, rate, amount and rows; the amount includes them', () => {
    const item = {
      listItemId: null,
      priceItemId: 'pri_1',
      variantId: 'var_1',
      sku: 'TILE',
      description: 'Tile',
      categoryId: 'cat_1',
      hsn: '69072100',
      unit: 'BOX' as const,
      quantity: 10,
      unitPricePaise: 100_000n,
      gstRateBps: 1800,
    };
    const plain = priceOrder([item], false);
    expect(plain).not.toHaveProperty('levyPaise');
    expect(plain.lines[0]).not.toHaveProperty('levies');
    const cess = charge({
      computation: 'ad_valorem_plus_specific',
      specificPaise: 500n,
      uqc: 'BOX',
    });
    const levied = priceOrder([{ ...item, levies: [cess] }], false);
    expect(levied.levyPaise).toBe(15_000n);
    expect(levied.amountPaise).toBe(plain.amountPaise + 15_000n);
    expect(levied.lines[0]).toMatchObject({
      levyPaise: '15000',
      totalPaise: String(1_180_000n + 15_000n),
      levies: [
        {
          code: 'CESS',
          computation: 'ad_valorem_plus_specific',
          rateBps: 100,
          specificPaise: '500',
          uqc: 'BOX',
          basePaise: '1000000',
          amountPaise: '15000',
          rateId: cess.rateId,
          settingRowId: cess.settingRowId,
        },
      ],
    });
    // A service booking with a levy is still refused (its money carries GST alone); an order is
    // not (R3-16), so this guard is only on service paths.
    expect(thrown(() => assertLevyInvoiceable(levied.levyPaise!, 'A booking'))).toBe(
      'LEVY_NOT_INVOICEABLE',
    );
    expect(thrown(() => assertLevyInvoiceable(0n, 'An order'))).toBe('none');
  });

  it('a package snapshot: unchanged without, the levy in its totals with; not offered without a rate', () => {
    const pkg = {
      id: 'pkg_1',
      version: 1,
      name: 'Wall painting',
      serviceCode: 'painting',
      unit: 'sqft',
      minQuantity: '100',
      maxQuantity: '5000',
      lines: [{ workItemId: 'wki_1', perUnit: '1' }],
    } as unknown as Parameters<typeof pricePackage>[0];
    const inputs = {
      rates: new Map([['wki_1', { rateId: 'rte_1', ratePaise: 2_000n }]]),
      workItems: new Map([['wki_1', { name: 'Paint', unit: 'sqft' }]]),
      sacRateBps: 1800,
      at: new Date('2026-10-13T06:00:00Z'),
    };
    const before = pricePackage(pkg, 'Bengaluru', '100', inputs);
    expect(before.totals).not.toHaveProperty('levies');
    const levied = pricePackage(pkg, 'Bengaluru', '100', {
      ...inputs,
      levies: [charge({ rateBps: 200n })],
    });
    expect(levied.totals).toMatchObject({
      taxablePaise: before.totals.taxablePaise,
      gstPaise: before.totals.gstPaise,
      levyPaise: '4000',
      totalPaise: String(BigInt(before.totals.totalPaise) + 4_000n),
    });
    expect(thrown(() => pricePackage(pkg, 'Bengaluru', '100', { ...inputs, levies: null }))).toBe(
      'PACKAGE_NOT_OFFERED',
    );
  });

  it('a rendered quote shows its levy and is incomplete (milestones carry GST alone); unchanged without', () => {
    const workItemId = 'wki_01M4T0000000000000000000AA';
    const content = QuoteContent.parse({
      serviceCode: 'painting',
      sections: [{ title: 'Hall', lines: [{ workItemId, quantity: '10' }] }],
    });
    const variables = QuoteVariables.parse({ city: 'Bengaluru' });
    const loaded = {
      workItems: new Map([
        [
          workItemId,
          {
            id: workItemId,
            name: 'Paint',
            unit: 'sqft',
            serviceCode: 'painting',
            status: 'active' as const,
            includesMaterials: false,
          },
        ],
      ]),
      rates: new Map([
        [workItemId, { rateId: 'rte_1', cardId: 'rcd_1', owner: 'platform', ratePaise: 10_000n }],
      ]),
      sacRateBps: 1800,
      at: new Date('2026-10-13T06:00:00Z'),
    };
    const plain = renderQuote(content, variables, loaded);
    expect(plain.complete).toBe(true);
    expect(plain.totals).not.toHaveProperty('levies');
    const levied = renderQuote(content, variables, { ...loaded, levies: [charge()] });
    expect(levied.totals).toMatchObject({ levyPaise: '1000', totalPaise: '119000' });
    expect(levied.complete).toBe(false);
    expect(levied.problems).toContainEqual({ line: 'totals', problem: 'levy_not_invoiceable' });
    const unpriced = renderQuote(content, variables, { ...loaded, levies: null });
    expect(unpriced.problems).toContainEqual({ line: 'totals', problem: 'levy_rate_missing' });
  });
});

describe('the levy list (tax.levies.list) and the rate a line gets', () => {
  const cess: LevyDefinition = {
    code: 'CESS',
    name: 'A cess',
    invoiceLabel: 'Cess',
    computation: 'ad_valorem',
    base: 'taxable_value',
    appliesTo: 'goods',
    ledgerKey: 'levy_payable_cess',
    returnColumn: 'cess',
  };

  it('ships GST alone, which the reader answers without the register', () => {
    expect(TAX_LEVIES.default).toEqual(SHIPPED_LEVIES);
    expect(SHIPPED_LEVIES.map((l) => l.code)).toEqual([GST_LEVY]);
    expect(levyListProblems(SHIPPED_LEVIES)).toEqual([]);
    expect(leviesAt(shippedSettings)).toEqual({ levies: SHIPPED_LEVIES, rowId: null });
  });

  it('refuses a list without GST, GST computed otherwise, an unknown base, or a cycle', () => {
    expect(levyListProblems([cess])).toContain('must list GST once');
    expect(levyListProblems([{ ...SHIPPED_LEVIES[0]!, computation: 'specific' }, cess])).toContain(
      'GST is ad valorem on the taxable value, on goods and services',
    );
    expect(
      levyListProblems([...SHIPPED_LEVIES, { ...cess, base: 'taxable_value_plus:NOPE' }]),
    ).toEqual(["CESS's base names NOPE, not listed"]);
    expect(
      levyListProblems([
        ...SHIPPED_LEVIES,
        { ...cess, base: 'taxable_value_plus:OTHER' },
        { ...cess, code: 'OTHER', base: 'taxable_value_plus:CESS' },
      ]),
    ).toEqual(['a levy is computed, through others, on itself']);
    expect(levyListProblems([...SHIPPED_LEVIES, cess])).toEqual([]);
    expect(
      inBaseOrder([{ ...cess, base: 'taxable_value_plus:GST' }, ...SHIPPED_LEVIES])[0]!.code,
    ).toBe(GST_LEVY);
  });

  it('looks a code up 8 → 6 → 4 digits, the line’s UQC before a row without one', () => {
    const row = (over: Partial<LevyRate>): LevyRate => ({
      id: 'tlr_x',
      levyCode: 'CESS',
      code: '6907',
      rateBps: 100,
      specificPaise: null,
      uqc: null,
      effectiveFrom: new Date('2026-11-01T00:00:00Z'),
      citation: 'Under test',
      createdBy: 'usr_x',
      createdAt: new Date('2026-10-13T00:00:00Z'),
      ...over,
    });
    const codes = codeChain('69072100');
    expect(codes).toEqual(['69072100', '690721', '6907']);
    const four = row({ id: 'four' });
    const box = row({ id: 'box', code: '690721', specificPaise: 500n, uqc: 'BOX' });
    const plainSix = row({ id: 'six', code: '690721' });
    expect(rateFor(cess, [four], codes, 'BOX')?.id).toBe('four');
    // Ad valorem: the row without a specific part, even when the line's UQC has a row.
    expect(rateFor(cess, [four, box, plainSix], codes, 'BOX')?.id).toBe('six');
    expect(rateFor(cess, [four, box, plainSix], codes, 'BAG')?.id).toBe('six');
    // By value and per unit: the line's UQC before a row without one.
    const both = { ...cess, computation: 'ad_valorem_plus_specific' as const };
    expect(rateFor(both, [four, box, plainSix], codes, 'BOX')?.id).toBe('box');
    expect(rateFor(both, [four, box, plainSix], codes, 'BAG')).toBeNull();
    // Per unit: a line in another UQC cannot be priced; no row at all: the levy does not fall.
    const perUnit = { ...cess, computation: 'specific' as const };
    expect(rateFor(perUnit, [box], codes, 'BAG')).toBeNull();
    expect(rateFor(perUnit, [box], codes, 'BOX')?.id).toBe('box');
    expect(rateFor(cess, [row({ levyCode: 'OTHER' })], codes, 'BOX')).toBeUndefined();
  });

  it('an ad valorem levy never takes a UQC row’s rate, newest row without a UQC first', () => {
    const row = (over: Partial<LevyRate>): LevyRate => ({
      id: 'tlr_x',
      levyCode: 'CESS',
      code: '6907',
      rateBps: 100,
      specificPaise: null,
      uqc: null,
      effectiveFrom: new Date('2026-11-01T00:00:00Z'),
      citation: 'Under test',
      createdBy: 'usr_x',
      createdAt: new Date('2026-10-13T00:00:00Z'),
      ...over,
    });
    const codes = codeChain('69072100');
    // Newest first, as the lookup reads them: a newer per-box row (from when the levy was charged
    // per unit too) and the newest plain row, then an older plain one.
    const newerBox = row({ id: 'box', rateBps: 900, specificPaise: 500n, uqc: 'BOX' });
    const newest = row({ id: 'new', rateBps: 200, effectiveFrom: new Date('2026-12-01') });
    const older = row({ id: 'old', rateBps: 100, effectiveFrom: new Date('2026-11-01') });
    expect(rateFor(cess, [newerBox, newest, older], codes, 'BOX')?.id).toBe('new');
    expect(rateFor(cess, [newerBox, newest, older], codes, null)?.id).toBe('new');
    // Only UQC rows for the code: an ad valorem levy has no rate it can use there.
    expect(rateFor(cess, [newerBox], codes, 'BOX')).toBeNull();
    // A computation with a specific part never takes the row without one, nor one in no UQC.
    const perUnit = { ...cess, computation: 'specific' as const };
    expect(rateFor(perUnit, [newest, older], codes, 'BOX')).toBeNull();
    expect(rateFor(perUnit, [newerBox, newest], codes, null)).toBeNull();
  });
});

describe('since R3-16, a levy besides GST can be put in force', () => {
  const cess: LevyDefinition = {
    code: 'CESS',
    name: 'A cess',
    invoiceLabel: 'Cess',
    computation: 'ad_valorem',
    base: 'taxable_value',
    appliesTo: 'goods',
    ledgerKey: 'levy_payable_cess',
    returnColumn: 'cess',
  };
  const withCess = [...SHIPPED_LEVIES, cess];

  it('the shipped list and a list with a cess pass; the list’s own checks still answer', () => {
    expect(levyListValueProblems(SHIPPED_LEVIES)).toEqual([]);
    expect(levyListValueProblems(withCess)).toEqual([]);
    expect(levyListValueProblems([cess])).toEqual(['must list GST once']);
  });

  it('wherever the value meets the registry: a draft or batch, a pack row, an activation', () => {
    expect(TAX_LEVIES.valueCheck).toBeDefined();
    expect(valueProblems(TAX_LEVIES, SHIPPED_LEVIES)).toEqual([]);
    expect(valueProblems(TAX_LEVIES, withCess)).toEqual([]);
    const packRow = {
      key: TAX_LEVIES.key,
      scope: 'default',
      value: withCess,
      validFrom: '2026-11-15T00:00:00+05:30',
      citation: 'Notification under test',
    };
    expect(packRowProblems(TAX_LEVIES, packRow)).toEqual([]);
    expect(packRowProblems(TAX_LEVIES, { ...packRow, value: [cess] })).toEqual([
      expect.stringContaining('must list GST once'),
    ]);
    const group = levySettingGroups[0]!;
    expect(group.check({ [TAX_LEVIES.key]: withCess })).toEqual([]);
    expect(group.check({ [TAX_LEVIES.key]: [cess] })).toEqual(['must list GST once']);
  });
});

describe('a levy’s ceilings: one person’s rate within what two people listed (LEVY-1)', () => {
  const capped: LevyDefinition = {
    code: 'CESS',
    name: 'A cess',
    invoiceLabel: 'Cess',
    computation: 'ad_valorem_plus_specific',
    base: 'taxable_value',
    appliesTo: 'goods',
    ledgerKey: 'levy_payable_cess',
    returnColumn: 'cess',
    maxRateBps: 1_000,
    maxSpecificPaise: 10_000,
  };
  const rate = { rateBps: 1_000, specificPaise: 10_000n, uqc: 'BOX', citation: 'Under test' };

  it('takes a rate at the ceilings and refuses one above either', () => {
    expect(levyRateProblems(capped, rate)).toEqual([]);
    expect(levyCeilingProblem(capped, { ...rate, rateBps: 1_001 })).toMatch(
      /^CESS’s rate is at most 1000 basis points/,
    );
    expect(levyRateProblems(capped, { ...rate, specificPaise: 10_001n })).toEqual([
      expect.stringMatching(/^CESS’s amount per unit is at most 10000 paise/),
    ]);
    // The shape is checked first: a specific amount without its UQC says so, not the ceiling.
    expect(levyRateProblems(capped, { ...rate, rateBps: 9_999, uqc: undefined })).toEqual([
      'A specific amount is per unit of a UQC: give both, or neither.',
    ]);
  });

  it('a levy listed without the ceiling for a part it charges takes no rate of it (fail closed)', () => {
    const { maxRateBps: _rate, maxSpecificPaise: _unit, ...bare } = capped;
    expect(levyCeilingProblem(bare, rate)).toMatch(/no highest rate \(maxRateBps\)/);
    expect(levyCeilingProblem({ ...bare, maxRateBps: 1_000 }, rate)).toMatch(
      /no highest amount per unit \(maxSpecificPaise\)/,
    );
    // A per-unit levy has no percentage, so only its amount per unit needs a ceiling.
    const perUnit = { ...bare, computation: 'specific' as const, maxSpecificPaise: 10_000 };
    expect(levyCeilingProblem(perUnit, { ...rate, rateBps: 0 })).toBeNull();
    // An ad valorem levy takes no specific part, so only its rate does.
    const byValue = { ...bare, computation: 'ad_valorem' as const, maxRateBps: 1_000 };
    expect(levyRateProblems(byValue, { rateBps: 500, citation: 'Under test' })).toEqual([]);
  });

  it('the ceilings are optional fields of the list, within the table’s bounds', () => {
    const list = [...SHIPPED_LEVIES, capped];
    expect(valueProblems(TAX_LEVIES, list)).toEqual([]);
    expect(valueProblems(TAX_LEVIES, SHIPPED_LEVIES)).toEqual([]);
    expect(
      valueProblems(TAX_LEVIES, [...SHIPPED_LEVIES, { ...capped, maxRateBps: 1_000_001 }]),
    ).toEqual(['item 2 maxRateBps must be between 0 and 1000000']);
    expect(
      valueProblems(TAX_LEVIES, [
        ...SHIPPED_LEVIES,
        { ...capped, maxSpecificPaise: 100_000_000_001 },
      ]),
    ).toEqual(['item 2 maxSpecificPaise must be between 0 and 100000000000']);
  });
});

describe('a levy rate’s soonest start and an order line’s missing rate', () => {
  it('a levy rate starts no sooner than 00:00 IST of the next day', () => {
    const at = (iso: string) => nextIstDayStart(new Date(iso)).toISOString();
    // 11:30 IST on 13 October: 00:00 IST on 14 October.
    expect(at('2026-10-13T06:00:00.000Z')).toBe('2026-10-13T18:30:00.000Z');
    // A millisecond before midnight IST, and midnight itself.
    expect(at('2026-10-13T18:29:59.999Z')).toBe('2026-10-13T18:30:00.000Z');
    expect(at('2026-10-13T18:30:00.000Z')).toBe('2026-10-14T18:30:00.000Z');
    // 00:30 IST on 14 October is still 13 October in UTC: the next IST day is the 15th.
    expect(at('2026-10-13T19:00:00.000Z')).toBe('2026-10-14T18:30:00.000Z');
  });

  it('a missing levy rate is its own refusal, not a missing GST rate', () => {
    const gst = lineTaxRefusal('TILE', 'BOX', undefined);
    expect([gst.code, gst.status]).toEqual(['TAX_RATE_MISSING', 422]);
    expect(gst.message).toContain('No GST rate');
    const levy = lineTaxRefusal('TILE', 'BOX', 1800);
    expect([levy.code, levy.status]).toEqual(['LEVY_RATE_MISSING', 422]);
    expect(levy.message).not.toContain('GST');
    expect(levy.message).toContain('BOX');
  });
});
