// Pricing formulas (docs/design/pricing.md §4, §8): the compliance note's worked examples, the
// 194-O edges, and property tests for I2 (sums and splits) and I3 (Payments' release rules).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  platformFee,
  priceGoodsLine,
  priceServiceQuote,
  releaseBreakdown,
  splitGst,
  sumLines,
  toWire,
  type ReleaseInput,
} from '../src/modules/pricing';
import { SHIPPED_TAX } from './settings-fixtures';

const TDS_EXEMPTION_CEILING_PAISE = SHIPPED_TAX.tdsExemptionCeilingPaise;
const FEE_GST = SHIPPED_TAX.feeGstBps;

const rupees = (r: number) => BigInt(r) * 100n;
const payee = { hasPan: true, individualOrHuf: false, grossThisYearPaise: 0n };
const release = (overrides: Partial<ReleaseInput> = {}): ReleaseInput => ({
  payeeRef: 'org_01M4T00000000000000000000A',
  payeeKind: 'vendor',
  gstClassification: 'registered',
  taxablePaise: rupees(100_000),
  supplyGstPaise: rupees(18_000),
  commissionBps: 1000n,
  interstate: false,
  tax: SHIPPED_TAX,
  payee,
  ...overrides,
});

describe('worked examples (compliance note §5.3, §5.4)', () => {
  it('registered vendor: ₹1,00,000 + 18% GST, 10% commission → vendor owed ₹1,05,600', () => {
    const { breakdown, releasablePaise, payeeNetPaise } = releaseBreakdown(release());
    expect(breakdown).toMatchObject({
      supplyPaise: rupees(118_000),
      gst95Paise: 0n,
      tdsPaise: rupees(100),
      tcsCgstPaise: rupees(250),
      tcsSgstPaise: rupees(250),
      tcsIgstPaise: 0n,
      commissionPaise: rupees(10_000),
      commissionGstPaise: rupees(1_800),
    });
    expect(releasablePaise).toBe(rupees(118_000));
    expect(payeeNetPaise).toBe(rupees(105_600));
  });

  it('inter-state TCS is IGST', () => {
    const { breakdown } = releaseBreakdown(release({ interstate: true }));
    expect(breakdown).toMatchObject({
      tcsCgstPaise: 0n,
      tcsSgstPaise: 0n,
      tcsIgstPaise: rupees(500),
    });
  });

  it('unregistered vendor (9(5)): a ₹10,000 job costs the customer ₹11,800; no TCS', () => {
    const quote = priceServiceQuote({
      lineAmountsPaise: [rupees(6_000), rupees(4_000)],
      gstClassification: 'unregistered',
      sacRateBps: 1800n,
      interstate: false,
    });
    expect(quote).toMatchObject({
      taxablePaise: rupees(10_000),
      gstPaise: rupees(1_800),
      gstPayer: 'platform_9_5',
      totalPaise: rupees(11_800),
    });
    const { breakdown, releasablePaise } = releaseBreakdown(
      release({
        gstClassification: 'unregistered',
        taxablePaise: quote.taxablePaise,
        supplyGstPaise: quote.gstPaise,
      }),
    );
    expect(breakdown).toMatchObject({
      supplyPaise: rupees(10_000),
      gst95Paise: rupees(1_800),
      tcsCgstPaise: 0n,
      tcsSgstPaise: 0n,
      tcsIgstPaise: 0n,
      tdsPaise: rupees(10),
    });
    expect(releasablePaise).toBe(rupees(11_800));
  });
});

describe('194-O TDS', () => {
  const individual = (grossThisYearPaise: bigint, hasPan = true) => ({
    hasPan,
    individualOrHuf: true,
    grossThisYearPaise,
  });

  it('exempts an individual with PAN up to ₹5 lakh, and deducts on the release that crosses it', () => {
    const under = releaseBreakdown(release({ payee: individual(0n) }));
    expect(under.breakdown).toMatchObject({
      tdsPaise: 0n,
      tdsExemptReason: 'below_5_lakh_individual',
    });

    const exactly = releaseBreakdown(
      release({ payee: individual(TDS_EXEMPTION_CEILING_PAISE - rupees(118_000)) }),
    );
    expect(exactly.breakdown.tdsExemptReason).toBe('below_5_lakh_individual');

    const crossing = releaseBreakdown(
      release({ payee: individual(TDS_EXEMPTION_CEILING_PAISE - rupees(118_000) + 1n) }),
    );
    expect(crossing.breakdown.tdsExemptReason).toBeUndefined();
    expect(crossing.breakdown.tdsPaise).toBe(rupees(100));
  });

  it('deducts 5% without PAN, and never exempts', () => {
    const { breakdown } = releaseBreakdown(release({ payee: individual(0n, false) }));
    expect(breakdown.tdsPaise).toBe(rupees(5_000));
    expect(breakdown.tdsExemptReason).toBeUndefined();
  });

  it('rounds a due deduction that would be zero up to one paisa', () => {
    const { breakdown } = releaseBreakdown(
      release({ taxablePaise: 4n, supplyGstPaise: 1n, commissionBps: 0n }),
    );
    expect(breakdown.tdsPaise).toBe(1n);
  });
});

describe('lines, fees and inputs', () => {
  it('prices a goods line with a trade discount and splits GST', () => {
    const line = priceGoodsLine({
      unitPaise: rupees(450),
      quantity: 12,
      gstRateBps: 1800n,
      tierDiscountBps: 500n,
      interstate: false,
    });
    expect(line).toMatchObject({
      grossPaise: rupees(5_400),
      discountPaise: rupees(270),
      taxablePaise: rupees(5_130),
      gstPaise: 92_340n,
      cgstPaise: 46_170n,
      sgstPaise: 46_170n,
      totalPaise: 605_340n,
    });
  });

  it('puts an odd paisa of intra-state GST on CGST', () => {
    expect(splitGst(101n, false)).toEqual({ cgstPaise: 51n, sgstPaise: 50n, igstPaise: 0n });
  });

  it('charges fixed or percentage platform fees with 18% GST, and nothing without a rule', () => {
    expect(platformFee({ amountPaise: rupees(99) }, rupees(10_000), FEE_GST)).toEqual({
      feePaise: rupees(99),
      feeGstPaise: 1_782n,
    });
    expect(platformFee({ rateBps: 200n }, rupees(10_000), FEE_GST)).toEqual({
      feePaise: rupees(200),
      feeGstPaise: rupees(36),
    });
    expect(platformFee(undefined, rupees(10_000), FEE_GST)).toEqual({
      feePaise: 0n,
      feeGstPaise: 0n,
    });
  });

  it('prices with the rates it is given, and keeps the rows they came from (configuration.md C3)', () => {
    const refs = [{ key: 'tax.gst_tcs.rate_bps', rowId: 'cfv_X', value: 100 }];
    // The two rates as given, without the withholding heads that would price them instead (R3-17).
    const tax = {
      ...SHIPPED_TAX,
      heads: undefined,
      tdsBps: 100n,
      tcsBps: 100n,
      feeGstBps: 4000n,
      refs,
    };
    const { breakdown } = releaseBreakdown(release({ tax }));
    expect(breakdown).toMatchObject({
      tdsPaise: rupees(1_000),
      tcsCgstPaise: rupees(500),
      tcsSgstPaise: rupees(500),
      commissionPaise: rupees(10_000),
      commissionGstPaise: rupees(4_000),
      settingRefs: refs,
    });
    expect(platformFee({ amountPaise: rupees(100) }, rupees(1), 4000n).feeGstPaise).toBe(
      rupees(40),
    );
    expect(() => releaseBreakdown(release({ tax: { ...tax, tdsBps: 10_001n } }))).toThrow(
      /basis points/,
    );
  });

  it('refuses invalid inputs', () => {
    const goods = { unitPaise: 100n, quantity: 1, gstRateBps: 1800n, interstate: false };
    expect(() => priceGoodsLine({ ...goods, quantity: 0 })).toThrow(/Quantity/);
    expect(() => priceGoodsLine({ ...goods, quantity: 1.5 })).toThrow(/Quantity/);
    expect(() => priceGoodsLine({ ...goods, unitPaise: -1n })).toThrow(/negative/);
    expect(() => priceGoodsLine({ ...goods, gstRateBps: 10_001n })).toThrow(/basis points/);
    expect(() => releaseBreakdown(release({ taxablePaise: 0n }))).toThrow(/something/);
    expect(() =>
      releaseBreakdown(release({ gstClassification: 'unregistered', supplyGstPaise: 0n })),
    ).toThrow(/9\(5\)/);
    expect(() => releaseBreakdown(release({ commissionBps: 10_000n }))).toThrow(/exceed/);
  });

  it('serialises bigints as paise strings', () => {
    expect(toWire({ a: 1n, b: [2n, { c: 3n }], d: 'x', e: null })).toEqual({
      a: '1',
      b: ['2', { c: '3' }],
      d: 'x',
      e: null,
    });
  });
});

describe('properties', () => {
  // From ₹1: a smaller unregistered supply rounds its 9(5) GST to zero, refused by design.
  const paise = fc.bigInt({ min: 100n, max: 100_000_000_00n });
  const rate = fc.constantFrom(0n, 500n, 1200n, 1800n, 2800n);

  it('I2: lines sum to totals, and every GST split sums exactly', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            unitPaise: fc.bigInt({ min: 0n, max: 10_000_000n }),
            quantity: fc.integer({ min: 1, max: 500 }),
            gstRateBps: rate,
            tierDiscountBps: fc.bigInt({ min: 0n, max: 3_000n }),
            interstate: fc.boolean(),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        (inputs) => {
          const lines = inputs.map(priceGoodsLine);
          const totals = sumLines(lines);
          for (const line of lines) {
            expect(line.cgstPaise + line.sgstPaise + line.igstPaise).toBe(line.gstPaise);
            expect(line.taxablePaise + line.gstPaise).toBe(line.totalPaise);
            expect(line.grossPaise - line.discountPaise).toBe(line.taxablePaise);
          }
          expect(totals.taxablePaise + totals.gstPaise).toBe(totals.totalPaise);
          expect(totals.cgstPaise + totals.sgstPaise + totals.igstPaise).toBe(totals.gstPaise);
        },
      ),
    );
  });

  it("I3: every release breakdown satisfies Payments' rules (payments-ledger.md §5)", () => {
    fc.assert(
      fc.property(
        paise,
        fc.constantFrom('registered' as const, 'unregistered' as const),
        fc.bigInt({ min: 0n, max: 2_500n }),
        fc.boolean(),
        fc.record({
          hasPan: fc.boolean(),
          individualOrHuf: fc.boolean(),
          grossThisYearPaise: fc.bigInt({ min: 0n, max: 100_000_000n }),
        }),
        fc.option(fc.record({ feePaise: fc.bigInt({ min: 0n, max: 100_000n }) }), {
          nil: undefined,
        }),
        (taxable, classification, commissionBps, interstate, payeeFacts, fee) => {
          const supplyGst = pct18(taxable);
          const priced = releaseBreakdown(
            release({
              gstClassification: classification,
              taxablePaise: taxable,
              supplyGstPaise: supplyGst,
              commissionBps,
              interstate,
              payee: payeeFacts,
              ...(fee ? { fee: platformFee({ amountPaise: fee.feePaise }, taxable, FEE_GST) } : {}),
            }),
          );
          const b = priced.breakdown;
          const tcs = b.tcsCgstPaise + b.tcsSgstPaise + b.tcsIgstPaise;
          // Every line is non-negative and the payee gets something.
          for (const value of Object.values(b))
            if (typeof value === 'bigint') expect(value >= 0n).toBe(true);
          expect(b.supplyPaise > 0n).toBe(true);
          // The hold releases exactly the breakdown's total.
          expect(b.supplyPaise + b.gst95Paise + b.platformFeePaise + b.platformFeeGstPaise).toBe(
            priced.releasablePaise,
          );
          // The taxable value is the supply without its GST.
          expect(b.supplyTaxablePaise).toBe(taxable);
          expect(b.supplyTaxablePaise <= b.supplyPaise).toBe(true);
          // 9(5) only for unregistered payees, and no TCS for them.
          if (classification === 'registered') expect(b.gst95Paise).toBe(0n);
          else {
            expect(b.gst95Paise > 0n).toBe(true);
            expect(tcs).toBe(0n);
          }
          // TDS present, or validly exempt.
          if (b.tdsExemptReason) {
            expect(b.tdsPaise).toBe(0n);
            expect(
              payeeFacts.grossThisYearPaise + b.supplyPaise <= TDS_EXEMPTION_CEILING_PAISE,
            ).toBe(true);
          } else expect(b.tdsPaise > 0n).toBe(true);
          // The payee's net is what is left after deductions, and never negative.
          expect(priced.payeeNetPaise).toBe(
            b.supplyPaise - b.tdsPaise - tcs - b.commissionPaise - b.commissionGstPaise,
          );
          expect(priced.payeeNetPaise >= 0n).toBe(true);
        },
      ),
    );
  });

  it('I5: the same inputs give the same breakdown', () => {
    fc.assert(
      fc.property(paise, fc.bigInt({ min: 0n, max: 2_500n }), (taxable, commissionBps) => {
        const input = release({
          taxablePaise: taxable,
          supplyGstPaise: pct18(taxable),
          commissionBps,
        });
        expect(releaseBreakdown(input)).toEqual(releaseBreakdown(input));
      }),
    );
  });
});

function pct18(paise: bigint): bigint {
  const v = paise * 1800n;
  return v / 10_000n + (v % 10_000n >= 5_000n ? 1n : 0n);
}
