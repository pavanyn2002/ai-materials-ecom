// Labour levies at Payments, pure (plan TC-07): with every levy off a breakdown's lines,
// wire and hash are exactly what they were; on, each levy's line is its rate on its base, half-up,
// under its own role, deducted from the vendor or booked as the platform's expense, and the entry
// always balances; a definition Payments cannot place (the customer as bearer, no rate) is held.
import { isAppError } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  breakdownFromWire,
  breakdownToWire,
  checkBreakdown,
  linesWire,
  type Breakdown,
  type BreakdownContext,
} from '../src/releases/breakdown';
import {
  checkLabourLevies,
  LABOUR_LEVY_KEYS,
  levyDefinitionOf,
  type LabourLevyDefinition,
} from '../src/releases/labour-levies';

const VENDOR = 'org_01M4T0000000000000000VEND1';
const CUSTOMER = 'usr_01M4T00000000000000000CVST';

/** The worked example in payments-ledger.md §5. */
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
  customerStateCode: '29',
};

const ctx = (over: Partial<BreakdownContext> = {}): BreakdownContext => ({
  customerRef: CUSTOMER,
  releasablePaise: 11_800_000n,
  payeeClassification: 'registered',
  payeeGrossThisYearPaise: 0n,
  tdsExemptionCeilingPaise: 50_000_000n,
  ...over,
});

const BOCW: LabourLevyDefinition = {
  code: 'BOCW_CESS',
  rateBps: 100n,
  base: 'taxable_value',
  bearer: 'vendor',
  purposes: ['milestone'],
  serviceCodes: ['residential_construction'],
  states: [],
  individualsOnly: false,
};
const GIG: LabourLevyDefinition = {
  code: 'KA_GIG_WELFARE',
  rateBps: 100n,
  base: 'taxable_value',
  bearer: 'platform',
  purposes: ['quick_job', 'milestone'],
  serviceCodes: ['home_maintenance'],
  states: ['29'],
  individualsOnly: true,
};

const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return undefined;
  } catch (error) {
    return isAppError(error) ? error.code : 'not-app-error';
  }
};

const pct = (base: bigint, bps: bigint) => (base * bps * 2n + 10_000n) / 20_000n;

describe('every levy off', () => {
  it('leaves the lines, the wire and the hash exactly as before', () => {
    const before = checkBreakdown(worked, ctx());
    for (const purpose of ['milestone', 'quick_job', 'enquiry_booking', 'order']) {
      const off = checkBreakdown(worked, ctx({ purpose, labourLevies: [] }));
      expect(off.lines).toEqual(before.lines);
      expect(off.vendorPayablePaise).toBe(before.vendorPayablePaise);
      expect(off.labourLevies).toEqual([]);
    }
    expect(breakdownToWire(worked)).not.toHaveProperty('labourLevies');
    expect(breakdownToWire(worked)).not.toHaveProperty('labourLevyScope');
    expect(breakdownFromWire(breakdownToWire(worked))).toEqual({
      ...worked,
      settingRefs: undefined,
      withholdings: undefined,
      levies: undefined,
      labourLevies: undefined,
      labourLevyScope: undefined,
      tdsExemptReason: undefined,
      payeeStateCode: undefined,
      serviceSacCode: undefined,
      supplierGstin: undefined,
      supplierName: undefined,
      supplierAddress: undefined,
      platformFeeSacCode: undefined,
      platformFeeDescription: undefined,
    });
  });

  it('holds for any amounts: a breakdown without levies posts the same lines either way', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10_000_000_000n }), (taxable) => {
        const b = {
          ...worked,
          supplyPaise: taxable,
          supplyTaxablePaise: taxable,
          commissionPaise: 0n,
          commissionGstPaise: 0n,
          tdsPaise: pct(taxable, 10n) || 1n,
          tcsIgstPaise: 0n,
        };
        const c = ctx({ releasablePaise: taxable });
        expect(
          checkBreakdown(b, ctx({ ...c, purpose: 'milestone', labourLevies: [] })).lines,
        ).toEqual(checkBreakdown(b, c).lines);
      }),
    );
  });
});

describe('a levy on', () => {
  const scope = { serviceCode: 'residential_construction', payeeIndividual: false };

  it('deducts a vendor-borne levy from the payout and posts it under its role', () => {
    const b = {
      ...worked,
      labourLevies: [
        {
          head: 'BOCW_CESS',
          basePaise: 10_000_000n,
          rateBps: 100n,
          amountPaise: 100_000n,
          bearer: 'vendor' as const,
        },
      ],
      labourLevyScope: scope,
    };
    const c = ctx({ purpose: 'milestone', labourLevies: [BOCW] });
    const checked = checkBreakdown(b, c);
    expect(checked.vendorPayablePaise).toBe(10_460_000n);
    expect(checked.lines.filter((l) => l.role === 'lab:BOCW_CESS')).toEqual([
      expect.objectContaining({ account: 'labour_levy_payable', partyRef: VENDOR }),
    ]);
    expect(checked.lines.reduce((sum, l) => sum + l.amount.amountPaise, 0n)).toBe(0n);
    // The wire carries it, and reads back to the same breakdown and hash.
    const again = breakdownFromWire(breakdownToWire(b));
    expect(again.labourLevies).toEqual(b.labourLevies);
    expect(again.labourLevyScope).toEqual(scope);
    expect(linesWire(again)).toEqual(linesWire(b));
  });

  it('books a platform-borne levy as the platform’s expense, the payout unchanged', () => {
    const b = {
      ...worked,
      labourLevies: [
        {
          head: 'KA_GIG_WELFARE',
          basePaise: 10_000_000n,
          rateBps: 100n,
          amountPaise: 100_000n,
          bearer: 'platform' as const,
        },
      ],
      labourLevyScope: { serviceCode: 'home_maintenance', payeeIndividual: true },
    };
    const checked = checkBreakdown(b, ctx({ purpose: 'quick_job', labourLevies: [GIG] }));
    expect(checked.vendorPayablePaise).toBe(10_560_000n);
    const lab = checked.lines.filter((l) => l.role === 'lab:KA_GIG_WELFARE');
    expect(lab.map((l) => [l.account, l.amount.amountPaise])).toEqual([
      ['labour_levy_expense', 100_000n],
      ['labour_levy_payable', -100_000n],
    ]);
  });

  it('is refused when left out, when priced without its scope, or at another amount', () => {
    const c = ctx({ purpose: 'milestone', labourLevies: [BOCW] });
    expect(codeOf(() => checkBreakdown(worked, c))).toBe('LABOUR_LEVY_SCOPE_MISSING');
    expect(codeOf(() => checkBreakdown({ ...worked, labourLevyScope: scope }, c))).toBe(
      'LABOUR_LEVY_MISSING',
    );
    const off = {
      head: 'BOCW_CESS',
      basePaise: 10_000_000n,
      rateBps: 100n,
      amountPaise: 100_001n,
      bearer: 'vendor' as const,
    };
    expect(
      codeOf(() => checkBreakdown({ ...worked, labourLevies: [off], labourLevyScope: scope }, c)),
    ).toBe('BREAKDOWN_INVALID_LINE');
    // A payout kind it does not cover needs no scope at all.
    expect(
      codeOf(() => checkBreakdown(worked, ctx({ purpose: 'order', labourLevies: [BOCW] }))),
    ).toBe(undefined);
  });

  it('computes exactly its rate on its base, half-up, and the entry balances (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10_000_000_000n }),
        fc.integer({ min: 1, max: 2_000 }),
        fc.boolean(),
        (taxable, rate, vendorBears) => {
          const levy = {
            ...BOCW,
            rateBps: BigInt(rate),
            bearer: vendorBears ? 'vendor' : 'platform',
          } as const;
          const amount = pct(taxable, levy.rateBps);
          const b: Breakdown = {
            ...worked,
            supplyPaise: taxable,
            supplyTaxablePaise: taxable,
            commissionPaise: 0n,
            commissionGstPaise: 0n,
            tdsPaise: 0n,
            tdsExemptReason: 'below_5_lakh_individual',
            tcsIgstPaise: 0n,
            labourLevies: [
              {
                head: 'BOCW_CESS',
                basePaise: taxable,
                rateBps: levy.rateBps,
                amountPaise: amount,
                bearer: levy.bearer,
              },
            ],
            labourLevyScope: scope,
          };
          const c = ctx({
            releasablePaise: taxable,
            tdsExemptionCeilingPaise: 10_000_000_000_000n,
            purpose: 'milestone',
            labourLevies: [levy],
          });
          // Withheld nothing else: the payout is the supply less the vendor's share of the levy.
          if (taxable - amount < 0n) return;
          const checked = checkBreakdown({ ...b, withholdings: undefined }, c);
          expect(checked.lines.reduce((sum, l) => sum + l.amount.amountPaise, 0n)).toBe(0n);
          expect(checked.vendorPayablePaise).toBe(vendorBears ? taxable - amount : taxable);
          const owed = checked.lines
            .filter((l) => l.account === 'labour_levy_payable')
            .reduce((sum, l) => sum - l.amount.amountPaise, 0n);
          expect(owed).toBe(amount);
          // A wrong amount by one paisa either way is refused.
          for (const wrong of [amount + 1n, amount - 1n]) {
            if (wrong < 0n) continue;
            const bad = { ...b, labourLevies: [{ ...b.labourLevies![0]!, amountPaise: wrong }] };
            expect(codeOf(() => checkBreakdown(bad, c))).toBe('BREAKDOWN_INVALID_LINE');
          }
        },
      ),
    );
  });

  it('falls only within its scope: service, state and individual payees', () => {
    const levy = (scopeOver: object) =>
      checkLabourLevies(
        {
          ...worked,
          labourLevyScope: { serviceCode: 'home_maintenance', payeeIndividual: true, ...scopeOver },
        },
        { purpose: 'quick_job', on: [GIG] },
      );
    // Each of these: GIG does not fall, so a breakdown without it passes.
    expect(levy({ serviceCode: 'residential_interiors' })).toEqual([]);
    expect(levy({ payeeIndividual: false })).toEqual([]);
    expect(
      checkLabourLevies(
        {
          ...worked,
          customerStateCode: '33',
          labourLevyScope: { serviceCode: 'home_maintenance', payeeIndividual: true },
        },
        { purpose: 'quick_job', on: [GIG] },
      ),
    ).toEqual([]);
    // Where it falls, leaving it out is refused.
    expect(codeOf(() => levy({}))).toBe('LABOUR_LEVY_MISSING');
  });
});

describe('a levy’s definition from the register', () => {
  const values = (over: Record<string, unknown>) =>
    new Map<string, unknown>(
      Object.entries({
        [LABOUR_LEVY_KEYS.enabled]: true,
        [LABOUR_LEVY_KEYS.rate]: 100,
        [LABOUR_LEVY_KEYS.base]: 'taxable_value',
        [LABOUR_LEVY_KEYS.bearer]: 'vendor',
        [LABOUR_LEVY_KEYS.purposes]: ['milestone'],
        [LABOUR_LEVY_KEYS.services]: [],
        [LABOUR_LEVY_KEYS.states]: [],
        [LABOUR_LEVY_KEYS.individualsOnly]: false,
        ...over,
      }),
    );

  it('is nothing while off, and placeable when on with a rate and a bearer that is built', () => {
    expect(levyDefinitionOf('BOCW_CESS', values({ [LABOUR_LEVY_KEYS.enabled]: false }))).toBeNull();
    expect(levyDefinitionOf('BOCW_CESS', values({}))).toMatchObject({
      code: 'BOCW_CESS',
      rateBps: 100n,
    });
  });

  it('is held when on with no rate, borne by the customer, or unreadable', () => {
    for (const over of [
      { [LABOUR_LEVY_KEYS.rate]: 0 },
      { [LABOUR_LEVY_KEYS.bearer]: 'customer' },
      { [LABOUR_LEVY_KEYS.base]: 'net' },
      { [LABOUR_LEVY_KEYS.purposes]: 'milestone' },
      { [LABOUR_LEVY_KEYS.enabled]: 'yes' },
    ]) {
      expect(levyDefinitionOf('SSC_PLATFORM', values(over))).toHaveProperty('held');
    }
  });
});
