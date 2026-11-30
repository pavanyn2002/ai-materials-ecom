import { isAppError } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  breakdownFromWire,
  breakdownToWire,
  checkBreakdown,
  financialYearOf,
  type Breakdown,
  type BreakdownContext,
} from '../src/releases/breakdown';

const VENDOR = 'org_01M4T0000000000000000VEND1';
const CUSTOMER = 'usr_01M4T00000000000000000CVST';

const zero = {
  gst95Paise: 0n,
  platformFeePaise: 0n,
  platformFeeGstPaise: 0n,
  commissionPaise: 0n,
  commissionGstPaise: 0n,
  tdsPaise: 0n,
  tcsCgstPaise: 0n,
  tcsSgstPaise: 0n,
  tcsIgstPaise: 0n,
};

/** The worked example in payments-ledger.md §5 and compliance note §5.4. */
const worked: Breakdown = {
  ...zero,
  payeeRef: VENDOR,
  payeeKind: 'vendor',
  gstClassification: 'registered',
  supplyPaise: 11_800_000n,
  supplyTaxablePaise: 10_000_000n,
  tdsPaise: 10_000n,
  tcsIgstPaise: 50_000n,
  commissionPaise: 1_000_000n,
  commissionGstPaise: 180_000n,
};

const ctx = (over: Partial<BreakdownContext> = {}): BreakdownContext => ({
  customerRef: CUSTOMER,
  releasablePaise: 11_800_000n,
  payeeClassification: 'registered',
  payeeGrossThisYearPaise: 0n,
  // The shipped `tax.tds.ecommerce.exemption_ceiling_paise`, as core-api's register answers it.
  tdsExemptionCeilingPaise: 50_000_000n,
  ...over,
});

const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return undefined;
  } catch (error) {
    return isAppError(error) ? error.code : 'not-app-error';
  }
};

const byRole = (b: Breakdown, c: BreakdownContext) =>
  Object.fromEntries(checkBreakdown(b, c).lines.map((l) => [l.role, l.amount.amountPaise]));

describe('F2: registered vendor', () => {
  it('matches the worked example: the vendor nets ₹1,05,600', () => {
    const checked = checkBreakdown(worked, ctx());
    expect(checked.vendorPayablePaise).toBe(10_560_000n);
    expect(byRole(worked, ctx())).toEqual({
      release: 11_800_000n,
      vendor_net: -10_560_000n,
      tds_194o: -10_000n,
      tcs_igst: -50_000n,
      commission: -1_000_000n,
      commission_gst: -180_000n,
    });
  });

  it('adds the platform fee and its GST on top of the vendor gross', () => {
    const withFee = { ...worked, platformFeePaise: 5_000n, platformFeeGstPaise: 900n };
    const roles = byRole(withFee, ctx({ releasablePaise: 11_805_900n }));
    expect(roles).toMatchObject({
      release: 11_805_900n,
      platform_fee: -5_000n,
      platform_fee_gst: -900n,
    });
  });
});

describe('F3: unregistered vendor (s.9(5))', () => {
  const unregistered: Breakdown = {
    ...zero,
    payeeRef: VENDOR,
    payeeKind: 'vendor',
    gstClassification: 'unregistered',
    supplyPaise: 10_000_000n,
    supplyTaxablePaise: 10_000_000n,
    gst95Paise: 1_800_000n,
    tdsPaise: 10_000n,
    commissionPaise: 1_000_000n,
    commissionGstPaise: 180_000n,
  };
  const unregCtx = ctx({ payeeClassification: 'unregistered' });

  it('credits s.9(5) GST to the platform and pays the vendor the service value less deductions', () => {
    const checked = checkBreakdown(unregistered, unregCtx);
    expect(checked.vendorPayablePaise).toBe(8_810_000n);
    expect(byRole(unregistered, unregCtx)).toMatchObject({ gst_9_5: -1_800_000n });
  });

  it('refuses TCS, a missing 9(5) line, or a classification that differs from the sub-merchant', () => {
    expect(codeOf(() => checkBreakdown({ ...unregistered, tcsIgstPaise: 1n }, unregCtx))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
    expect(codeOf(() => checkBreakdown({ ...unregistered, gst95Paise: 0n }, unregCtx))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
    expect(codeOf(() => checkBreakdown(unregistered, ctx()))).toBe('BREAKDOWN_INVALID_LINE');
    expect(codeOf(() => checkBreakdown({ ...worked, gst95Paise: 1n }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
  });
});

describe('rules that do not depend on rates', () => {
  it('needs the lines to add up to what the hold can release', () => {
    expect(codeOf(() => checkBreakdown(worked, ctx({ releasablePaise: 11_799_999n })))).toBe(
      'BREAKDOWN_SUM_MISMATCH',
    );
  });

  it('refuses negative lines, an empty supply and deductions above the vendor gross', () => {
    expect(codeOf(() => checkBreakdown({ ...worked, commissionPaise: -1n }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
    expect(
      codeOf(() => checkBreakdown({ ...worked, supplyPaise: 0n }, ctx({ releasablePaise: 0n }))),
    ).toBe('BREAKDOWN_INVALID_LINE');
    expect(codeOf(() => checkBreakdown({ ...worked, commissionPaise: 12_000_000n }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
  });

  it('needs TDS unless exempt, and checks the ₹5 lakh exemption against the year so far', () => {
    expect(codeOf(() => checkBreakdown({ ...worked, tdsPaise: 0n }, ctx()))).toBe(
      'BREAKDOWN_INVALID_LINE',
    );
    const exempt = {
      ...worked,
      tdsPaise: 0n,
      commissionPaise: 1_010_000n,
      tdsExemptReason: 'below_5_lakh_individual' as const,
    };
    expect(checkBreakdown(exempt, ctx()).vendorPayablePaise).toBe(10_560_000n);
    expect(
      codeOf(() => checkBreakdown(exempt, ctx({ payeeGrossThisYearPaise: 40_000_000n }))),
    ).toBe('TDS_EXEMPTION_NOT_APPLICABLE');
    expect(
      codeOf(() => checkBreakdown({ ...exempt, tdsPaise: 1n, commissionPaise: 1_009_999n }, ctx())),
    ).toBe('BREAKDOWN_INVALID_LINE');
    // The ceiling is the setting in force: a higher one exempts what ₹5 lakh would not.
    const higher = ctx({
      payeeGrossThisYearPaise: 40_000_000n,
      tdsExemptionCeilingPaise: 60_000_000n,
    });
    expect(checkBreakdown(exempt, higher).vendorPayablePaise).toBe(10_560_000n);
    // Fail closed: no ceiling read, no exemption accepted.
    expect(codeOf(() => checkBreakdown(exempt, ctx({ tdsExemptionCeilingPaise: undefined })))).toBe(
      'SETTINGS_UNAVAILABLE',
    );
  });

  it('property: any accepted breakdown balances and never pays out more than is released (I1, I5)', () => {
    const paise = (max: bigint) => fc.bigInt({ min: 0n, max });
    fc.assert(
      fc.property(
        fc.record({
          supply: fc.bigInt({ min: 1n, max: 10n ** 10n }),
          fee: paise(10n ** 7n),
          feeGst: paise(10n ** 6n),
          commission: paise(10n ** 9n),
          commissionGst: paise(10n ** 8n),
          tds: fc.bigInt({ min: 1n, max: 10n ** 7n }),
          tcs: paise(10n ** 7n),
        }),
        (r) => {
          const b: Breakdown = {
            ...worked,
            supplyPaise: r.supply,
            supplyTaxablePaise: r.supply,
            platformFeePaise: r.fee,
            platformFeeGstPaise: r.feeGst,
            commissionPaise: r.commission,
            commissionGstPaise: r.commissionGst,
            tdsPaise: r.tds,
            tcsIgstPaise: r.tcs,
          };
          const release = r.supply + r.fee + r.feeGst;
          let checked;
          try {
            checked = checkBreakdown(b, ctx({ releasablePaise: release }));
          } catch (error) {
            // Only refused when the deductions exceed the gross.
            return isAppError(error) && r.tds + r.tcs + r.commission + r.commissionGst > r.supply;
          }
          const sum = checked.lines.reduce((s, l) => s + l.amount.amountPaise, 0n);
          return (
            sum === 0n &&
            checked.vendorPayablePaise <= r.supply &&
            checked.lines[0]?.amount.amountPaise === release
          );
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('financial year and wire form', () => {
  it('turns over at midnight IST on 1 April', () => {
    expect(financialYearOf(new Date('2027-03-31T18:29:59.999Z'))).toBe('2026-27');
    expect(financialYearOf(new Date('2027-03-31T18:30:00.000Z'))).toBe('2027-28');
    expect(financialYearOf(new Date('2099-12-31T00:00:00.000Z'))).toBe('2099-00');
  });

  it('round-trips a breakdown through its stored form', () => {
    const exempt = { ...worked, tdsPaise: 0n, tdsExemptReason: 'below_5_lakh_individual' as const };
    expect(breakdownFromWire(breakdownToWire(worked))).toEqual({
      ...worked,
      tdsExemptReason: undefined,
    });
    expect(breakdownFromWire(breakdownToWire(exempt))).toEqual(exempt);
  });
});

describe('supplier invoice fields (milestones.md Q3)', () => {
  const supplier = { supplierGstin: '29ABCDE1234F1Z5', supplierName: 'Vendor 1' };
  it('takes the payee account’s own GSTIN, and no other or an unseen one', () => {
    expect(
      codeOf(() =>
        checkBreakdown({ ...worked, ...supplier }, ctx({ payeeGstin: supplier.supplierGstin })),
      ),
    ).toBeUndefined();
    expect(
      codeOf(() => checkBreakdown({ ...worked, ...supplier }, ctx({ payeeGstin: null }))),
    ).toBe('BREAKDOWN_INVALID_LINE');
    expect(
      codeOf(() =>
        checkBreakdown({ ...worked, ...supplier }, ctx({ payeeGstin: '27ABCDE1234F1Z5' })),
      ),
    ).toBe('BREAKDOWN_INVALID_LINE');
  });
});
