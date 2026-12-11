// Labour levies as configurable heads (plan TC-07), pure: shipped OFF, so the rates read
// for a release, its breakdown, its refs and the vendor's estimate are exactly what they were;
// switched on by a dated row, a levy is priced at its rate on its base, half-up, only where its
// scope says, and comes off the vendor's net only when the vendor bears it; and the register
// refuses to switch a levy on without a rate (the s.114 slot), without a payout kind, or borne by
// the customer.
import { readFileSync } from 'node:fs';
import { Money } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS, SETTING_GROUPS } from '../src/registries';
import {
  BOCW_CESS,
  KA_GIG_WELFARE,
  labourLevyFromStored,
  labourLevyWire,
  LABOUR_LEVY_BEARER,
  LABOUR_LEVY_ENABLED,
  LABOUR_LEVY_HEADS,
  LABOUR_LEVY_PURPOSES_KEY,
  LABOUR_LEVY_RATE,
  labourLevyProblems,
  lineAmount,
  priceGoodsLine,
  priceLabourLevies,
  releaseBreakdown,
  SSC_PLATFORM,
  taxParamsAt,
  vendorBorne,
  type LabourLevy,
  type LabourLevyScope,
  type ReleaseInput,
} from '../src/modules/pricing';
import {
  overlayReader,
  type ActiveRow,
  type SettingDefinition,
  type SettingsReader,
} from '../src/modules/settings';
import { seededRows } from './seeded-rows';

const REGISTRY: ReadonlyMap<string, SettingDefinition> = new Map(
  SETTING_DEFINITIONS.map((d) => [d.key, d as SettingDefinition]),
);
const SEEDED = seededRows();
const readerOver = (extra: readonly ActiveRow[] = []): SettingsReader =>
  overlayReader(REGISTRY, (key) => SEEDED.filter((r) => r.key === key), extra);

const AT = new Date('2026-11-15T12:00:00+05:30');
const ON_FROM = '2026-11-01T00:00:00+05:30';

/** A levy's rows at its head's scope from ON_FROM, as dated two-person rows would put them. */
function levyRows(code: string, values: Record<string, unknown>): ActiveRow[] {
  return Object.entries({
    'tax.labour_levy.enabled': true,
    'tax.labour_levy.rate_bps': 100,
    'tax.labour_levy.base': 'taxable_value',
    'tax.labour_levy.service_codes': [],
    'tax.labour_levy.states': [],
    'tax.labour_levy.individuals_only': false,
    ...values,
  }).map(([key, value]) => ({
    id: `cfv_${code}_${key}`,
    key,
    scope: `head:${code}`,
    value,
    validFrom: new Date(ON_FROM),
  }));
}

const BOCW_ON = levyRows(BOCW_CESS, {
  'tax.labour_levy.bearer': 'vendor',
  'tax.labour_levy.payout_kinds': ['milestone'],
  'tax.labour_levy.service_codes': ['residential_construction'],
});
const GIG_ON = levyRows(KA_GIG_WELFARE, {
  'tax.labour_levy.bearer': 'platform',
  'tax.labour_levy.payout_kinds': ['quick_job'],
  'tax.labour_levy.service_codes': ['home_maintenance'],
  'tax.labour_levy.states': ['29'],
  'tax.labour_levy.individuals_only': true,
});

/** A registered vendor's milestone of ₹1,00,000 + 18% GST, at 10% commission, in Karnataka. */
const release = (reader: SettingsReader, over: Partial<ReleaseInput> = {}) =>
  releaseBreakdown({
    payeeRef: 'org_vendor',
    payeeKind: 'vendor',
    gstClassification: 'registered',
    taxablePaise: 10_000_000n,
    supplyGstPaise: 1_800_000n,
    commissionBps: 1_000n,
    interstate: false,
    tax: taxParamsAt(reader, AT),
    levyScope: { purpose: 'milestone', serviceCode: 'residential_construction', stateCode: '29' },
    payee: { hasPan: true, individualOrHuf: false, grossThisYearPaise: 100_000_000n },
    ...over,
  });

describe('every labour levy off (as shipped)', () => {
  it('reads no levy and keeps no ref of one', () => {
    const tax = taxParamsAt(readerOver(), AT);
    expect(tax.labourLevies).toBeUndefined();
    expect(tax.refs.some((r) => r.key.startsWith('tax.labour_levy.'))).toBe(false);
  });

  it('prices a release exactly as without the levies, whatever its scope', () => {
    const reader = readerOver();
    const withScope = release(reader);
    const withoutScope = release(reader, { levyScope: undefined });
    expect(withScope).toEqual(withoutScope);
    expect(withScope.breakdown).not.toHaveProperty('labourLevies');
    expect(withScope.breakdown).not.toHaveProperty('labourLevyScope');
  });

  it('ships the three levies defined and off, the s.114 slot without a rate (migration 0160)', () => {
    const sql = readFileSync(
      new URL('../migrations/0160_labour_levies.sql', import.meta.url),
      'utf8',
    );
    for (const code of [KA_GIG_WELFARE, BOCW_CESS, SSC_PLATFORM]) {
      expect(sql).toContain(`'tax.labour_levy.enabled', 'head:${code}', 'false'`);
    }
    expect(sql).toContain(`'tax.labour_levy.rate_bps', 'head:${SSC_PLATFORM}', '0'`);
    expect(sql).toContain(`'tax.labour_levy.rate_bps', 'head:${KA_GIG_WELFARE}', '100'`);
    expect(sql).toContain(`'tax.labour_levy.rate_bps', 'head:${BOCW_CESS}', '100'`);
    expect(sql).not.toMatch(/'tax\.labour_levy\.enabled', '[^']+', 'true'/);
    expect(LABOUR_LEVY_HEADS.default).toEqual([KA_GIG_WELFARE, BOCW_CESS, SSC_PLATFORM]);
  });
});

describe('a levy switched on by a dated row', () => {
  it('is priced from its date only, at 1% of the taxable value, off the vendor’s net', () => {
    const reader = readerOver(BOCW_ON);
    const before = release(reader, {
      tax: taxParamsAt(reader, new Date('2026-10-20T12:00:00+05:30')),
    });
    expect(before.breakdown).not.toHaveProperty('labourLevies');
    const off = release(readerOver());
    const on = release(reader);
    expect(on.breakdown.labourLevies).toEqual([
      {
        head: BOCW_CESS,
        basePaise: 10_000_000n,
        rateBps: 100n,
        amountPaise: 100_000n,
        bearer: 'vendor',
      },
    ]);
    expect(on.breakdown.labourLevyScope).toEqual({
      serviceCode: 'residential_construction',
      payeeIndividual: false,
    });
    expect(on.payeeNetPaise).toBe(off.payeeNetPaise - 100_000n);
    // What the hold releases and every other line are unchanged.
    expect(on.releasablePaise).toBe(off.releasablePaise);
    expect({
      ...on.breakdown,
      labourLevies: undefined,
      labourLevyScope: undefined,
      settingRefs: undefined,
    }).toEqual({
      ...off.breakdown,
      labourLevies: undefined,
      labourLevyScope: undefined,
      settingRefs: undefined,
    });
    // Its rows are kept with the breakdown (C3), at its scope.
    expect(on.breakdown.settingRefs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'tax.labour_levy.rate_bps',
          scope: `head:${BOCW_CESS}`,
          value: 100,
        }),
      ]),
    );
  });

  it('falls only within its scope, and carries the scope where it does not fall', () => {
    const reader = readerOver([...BOCW_ON, ...GIG_ON]);
    const interiors = release(reader, {
      levyScope: { purpose: 'milestone', serviceCode: 'residential_interiors', stateCode: '29' },
    });
    expect(interiors.breakdown.labourLevies).toBeUndefined();
    expect(interiors.breakdown.labourLevyScope).toEqual({
      serviceCode: 'residential_interiors',
      payeeIndividual: false,
    });
    // The gig fee: a quick job, home maintenance, in Karnataka, to an individual; the platform's.
    const job = (stateCode: string, individualOrHuf: boolean) =>
      release(reader, {
        levyScope: { purpose: 'quick_job', serviceCode: 'home_maintenance', stateCode },
        payee: { hasPan: true, individualOrHuf, grossThisYearPaise: 100_000_000n },
      });
    const ka = job('29', true);
    expect(ka.breakdown.labourLevies).toEqual([
      expect.objectContaining({ head: KA_GIG_WELFARE, amountPaise: 100_000n, bearer: 'platform' }),
    ]);
    expect(ka.payeeNetPaise).toBe(
      release(readerOver(), {
        levyScope: undefined,
        payee: { hasPan: true, individualOrHuf: true, grossThisYearPaise: 100_000_000n },
      }).payeeNetPaise,
    );
    expect(job('33', true).breakdown.labourLevies).toBeUndefined();
    expect(job('29', false).breakdown.labourLevies).toBeUndefined();
  });

  it('is its rate on its base, half-up to the paisa, and nets exactly (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 100_000_000_000n }),
        fc.integer({ min: 1, max: 2_000 }),
        fc.constantFrom('platform', 'vendor'),
        fc.constantFrom('taxable_value', 'supply'),
        (taxable, rate, bearer, base) => {
          const levy: LabourLevy = {
            code: BOCW_CESS,
            rateBps: BigInt(rate),
            base,
            bearer,
            purposes: ['milestone'],
            serviceCodes: [],
            states: [],
            individualsOnly: false,
          };
          const supply = taxable + taxable / 5n;
          const [priced] = priceLabourLevies(
            [levy],
            { purpose: 'milestone', serviceCode: 'x1', stateCode: '29', payeeIndividual: false },
            { taxablePaise: taxable, supplyPaise: supply },
          );
          const on = base === 'supply' ? supply : taxable;
          expect(priced!.basePaise).toBe(on);
          expect(priced!.amountPaise).toBe(
            Money.percentage(Money.ofPaise(on), BigInt(rate)).amountPaise,
          );
          expect(priced!.amountPaise).toBe((on * BigInt(rate) + 5_000n) / 10_000n);
        },
      ),
    );
  });
});

describe('switching a levy on (the register’s group)', () => {
  const on = {
    [LABOUR_LEVY_ENABLED.key]: true,
    [LABOUR_LEVY_RATE.key]: 100,
    [LABOUR_LEVY_BEARER.key]: 'vendor',
    [LABOUR_LEVY_PURPOSES_KEY.key]: ['milestone'],
  };

  it('is registered over the switch, the rate, the bearer and the payout kinds', () => {
    expect(
      SETTING_GROUPS.some(
        (g) =>
          g.keys.map((d) => d.key).join() ===
          [LABOUR_LEVY_ENABLED, LABOUR_LEVY_RATE, LABOUR_LEVY_BEARER, LABOUR_LEVY_PURPOSES_KEY]
            .map((d) => d.key)
            .join(),
      ),
    ).toBe(true);
  });

  it('accepts a levy with a rate, a payout kind and a bearer that is built', () => {
    expect(labourLevyProblems(on)).toEqual([]);
    expect(labourLevyProblems({ ...on, [LABOUR_LEVY_BEARER.key]: 'platform' })).toEqual([]);
  });

  it('refuses the s.114 slot (no rate), the customer as bearer, and no payout kind', () => {
    // SSC_PLATFORM as 0160 ships it, switched on.
    expect(
      labourLevyProblems({
        ...on,
        [LABOUR_LEVY_RATE.key]: 0,
        [LABOUR_LEVY_BEARER.key]: 'platform',
        [LABOUR_LEVY_PURPOSES_KEY.key]: ['milestone', 'quick_job', 'enquiry_booking'],
      }),
    ).toEqual([expect.stringContaining('only with a rate above zero')]);
    expect(labourLevyProblems({ ...on, [LABOUR_LEVY_BEARER.key]: 'customer' })).toEqual([
      expect.stringContaining('borne by the customer'),
    ]);
    expect(labourLevyProblems({ ...on, [LABOUR_LEVY_PURPOSES_KEY.key]: [] })).toEqual([
      expect.stringContaining('at least one kind of payout'),
    ]);
    // Off, anything may be drafted (a lawyer's answer can be recorded before it is switched on).
    expect(
      labourLevyProblems({ ...on, [LABOUR_LEVY_ENABLED.key]: false, [LABOUR_LEVY_RATE.key]: 0 }),
    ).toEqual([]);
  });
});

describe('a levy that cannot be meant', () => {
  const scope: LabourLevyScope = {
    purpose: 'milestone',
    serviceCode: 'x1',
    stateCode: '29',
    payeeIndividual: false,
  };
  const amounts = { taxablePaise: 10_000_000n, supplyPaise: 11_800_000n };
  const levy = (over: Partial<LabourLevy> = {}): LabourLevy => ({
    code: BOCW_CESS,
    rateBps: 100n,
    base: 'taxable_value',
    bearer: 'vendor',
    purposes: ['milestone'],
    serviceCodes: [],
    states: [],
    individualsOnly: false,
    ...over,
  });

  it('is refused when its rate is below zero or above the whole base', () => {
    for (const rateBps of [-1n, 10_001n]) {
      expect(() => priceLabourLevies([levy({ rateBps })], scope, amounts)).toThrow(
        expect.objectContaining({ code: 'PRICING_INPUT_INVALID', status: 422 }),
      );
    }
    expect(priceLabourLevies([levy({ rateBps: 10_000n })], scope, amounts)[0]!.amountPaise).toBe(
      10_000_000n,
    );
    expect(priceLabourLevies([levy({ rateBps: 0n })], scope, amounts)[0]!.amountPaise).toBe(0n);
  });

  it('is refused when the customer would bear it, and only where it falls', () => {
    const customers = levy({ bearer: 'customer' });
    expect(() => priceLabourLevies([customers], scope, amounts)).toThrow(
      expect.objectContaining({
        code: 'LABOUR_LEVY_BEARER_UNSUPPORTED',
        status: 422,
        details: { head: BOCW_CESS },
      }),
    );
    // Out of its scope it is not priced, so there is nothing to refuse.
    expect(priceLabourLevies([customers], { ...scope, purpose: 'quick_job' }, amounts)).toEqual([]);
  });
});

describe('the levies priced on a release', () => {
  const priced = [
    {
      head: BOCW_CESS,
      basePaise: 10_000_000n,
      rateBps: 100n,
      amountPaise: 100_000n,
      bearer: 'vendor' as const,
    },
    {
      head: KA_GIG_WELFARE,
      basePaise: 11_800_000n,
      rateBps: 150n,
      amountPaise: 177_000n,
      bearer: 'platform' as const,
    },
  ];

  it('take off the vendor’s payout only what the vendor bears', () => {
    expect(vendorBorne(priced)).toBe(100_000n);
    expect(vendorBorne([priced[1]!])).toBe(0n);
    expect(vendorBorne([])).toBe(0n);
  });

  it('go to Payments as paise strings and read back from storage as they were', () => {
    const wire = priced.map(labourLevyWire);
    expect(wire[0]).toEqual({
      head: BOCW_CESS,
      basePaise: '10000000',
      rateBps: '100',
      amountPaise: '100000',
      bearer: 'vendor',
    });
    expect(wire.map(labourLevyFromStored)).toEqual(priced);
    // Anything but the vendor stored as the bearer is the platform's: never the vendor's by mistake.
    expect(labourLevyFromStored({ ...wire[0], bearer: 'customer' }).bearer).toBe('platform');
  });
});

describe('amounts Pricing refuses to work from', () => {
  it('refuses a seller discount past what is left of the line after the tier discount', () => {
    const line = {
      unitPaise: 10_000n,
      quantity: 2,
      gstRateBps: 1_800n,
      interstate: false,
      tierDiscountBps: 1_000n,
    };
    expect(priceGoodsLine({ ...line, sellerDiscountPaise: 18_000n }).taxablePaise).toBe(0n);
    expect(() => priceGoodsLine({ ...line, sellerDiscountPaise: 18_001n })).toThrow(
      expect.objectContaining({ code: 'PRICING_INPUT_INVALID', status: 422 }),
    );
  });

  it('refuses a commission above the supply it is taken from', () => {
    expect(() => release(readerOver(), { commissionPaise: 10_000_001n })).toThrow(
      expect.objectContaining({
        code: 'PRICING_INPUT_INVALID',
        message: 'Commission cannot exceed the supply.',
      }),
    );
  });

  it('refuses a quantity that is not a plain decimal of up to three places', () => {
    expect(lineAmount(10_000n, '2.5')).toBe(25_000n);
    for (const quantity of ['1.2345', '-1', '1e3', '']) {
      expect(() => lineAmount(10_000n, quantity)).toThrow(/is not a decimal/);
    }
  });
});
