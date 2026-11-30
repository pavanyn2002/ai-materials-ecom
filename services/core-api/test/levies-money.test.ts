// Levies besides GST on money (docs/design/adaptability.md §4.2, R3-16), pure: an order line's
// cess is refunded in proportion to the quantity, the parts adding up to the line's exactly
// (property tests); its release carries the cess net of refunds and releases exactly what the hold
// holds; without a levy every refund, release and voucher is what it was; the paths that
// charge GST alone refuse a sale a levy falls on; the display price includes it.
import { AppError } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  netLines,
  priceOrder,
  priceOrderRelease,
  refundLines,
  withGst,
  type LineInput,
} from '../src/modules/commerce';
import {
  assertNoLevies,
  levyShare,
  releaseBreakdown,
  type LevyCharge,
  type ReleaseInput,
} from '../src/modules/pricing';
import { balances, salesVoucher, DEFAULT_LEDGERS, levyLedger } from '../src/modules/sellerapi';
import { SHIPPED_TAX } from './settings-fixtures';

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
  return 'none';
};

/** 1% of the value plus ₹5 a box. */
const CESS: LevyCharge = {
  code: 'CESS',
  computation: 'ad_valorem_plus_specific',
  base: 'taxable_value',
  rateBps: 100n,
  specificPaise: 500n,
  uqc: 'BOX',
  rateId: 'tlr_01M4T0000000000000000000AA',
  settingRowId: 'cfv_01M4T0000000000000000000AA',
  label: 'Cess',
  returnColumn: 'cess',
};

const line = (over: Partial<LineInput> = {}): LineInput => ({
  listItemId: 'mli_1',
  priceItemId: 'cpi_1',
  variantId: 'var_1',
  sku: 'TILE-1',
  description: 'Tile',
  categoryId: 'cat_tiles',
  hsn: '69072100',
  unit: 'BOX',
  quantity: 10,
  unitPricePaise: 100_000n,
  gstRateBps: 1800,
  ...over,
});

const SELLER = {
  orgId: 'org_seller',
  legalName: 'Kaveri',
  gstin: '29AAECK1234M1Z2',
  gstStateCode: '29',
  registeredAddress: '14 Old Madras Road, Bengaluru, KA 560016',
  individualOrHuf: false,
  hasPan: true,
};

describe('a part of a line’s levy (C6)', () => {
  it('parts refunded one after another add up to the line’s levy exactly (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10n ** 9n }),
        fc.array(fc.integer({ min: 1, max: 50 }), { minLength: 1, maxLength: 8 }),
        (amount, parts) => {
          const quantity = parts.reduce((a, b) => a + b, 0);
          let earlier = 0;
          let sum = 0n;
          for (const part of parts) {
            const share = levyShare(amount, quantity, earlier, part);
            expect(share >= 0n).toBe(true);
            sum += share;
            earlier += part;
            expect(sum <= amount).toBe(true);
          }
          expect(sum).toBe(amount);
        },
      ),
    );
    expect(code(() => levyShare(100n, 10, 8, 3))).toBe('PRICING_INPUT_INVALID');
  });

  it('a refund takes its share of the cess; without one, a refund is what it was', () => {
    const plain = priceOrder([line()], false);
    const levied = priceOrder([line({ levies: [CESS] })], false);
    // ₹100 + ₹50 on 10 boxes.
    expect(levied.lines[0]).toMatchObject({ levyPaise: '15000', totalPaise: '1195000' });
    const [part] = refundLines(levied.lines, [{ lineNo: 1, quantity: 2 }], false);
    expect(part).toMatchObject({
      taxablePaise: '200000',
      gstPaise: '36000',
      levyPaise: '3000',
      levies: [{ code: 'CESS', amountPaise: '3000' }],
      totalPaise: '239000',
    });
    const [whole] = refundLines(levied.lines, [{ lineNo: 1, quantity: 10 }], false);
    expect(whole).toMatchObject({ levyPaise: '15000', totalPaise: '1195000' });
    const [before] = refundLines(plain.lines, [{ lineNo: 1, quantity: 2 }], false);
    expect(before).toEqual({
      lineNo: 1,
      quantity: 2,
      taxablePaise: '200000',
      gstPaise: '36000',
      totalPaise: '236000',
    });
    // The rest after a part, then the last part: the line's levy in all.
    const [rest] = refundLines(levied.lines, [{ lineNo: 1, quantity: 8 }], false, [
      { lineNo: 1, quantity: 2 },
    ]);
    expect(BigInt(part!.levyPaise!) + BigInt(rest!.levyPaise!)).toBe(15_000n);
  });

  it('the release carries the cess net of refunds and releases what the hold holds (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 0, max: 40 }),
        fc.bigInt({ min: 100n, max: 10_000_000n }),
        fc.constantFrom(0, 500, 1200, 1800, 2800),
        fc.boolean(),
        (quantity, claimed, unit, rate, interstate) => {
          const priced = priceOrder(
            [line({ quantity, unitPricePaise: unit, gstRateBps: rate, levies: [CESS] })],
            interstate,
          );
          const accepted = Math.min(claimed, quantity);
          if (accepted === quantity) return; // refunded in full: no release
          const refund =
            accepted > 0
              ? refundLines(priced.lines, [{ lineNo: 1, quantity: accepted }], interstate)
              : [];
          const refunded = refund.reduce((acc, r) => acc + BigInt(r.totalPaise), 0n);
          const held = priced.amountPaise - refunded;
          const b = priceOrderRelease({
            lines: priced.lines,
            refunded: refund,
            commissionBps: new Map([[1, 500n]]),
            seller: { ...SELLER, gstStateCode: interstate ? '27' : '29' },
            grossThisYearPaise: 0n,
            siteStateCode: '29',
            heldPaise: held,
            tax: SHIPPED_TAX,
          });
          // The supply is the order less its refund, cess and all (Payments checks it against the
          // goods invoice less its credit notes, which carry the same amounts).
          expect(b.supplyPaise).toBe(held);
          const levy = BigInt(priced.lines[0]!.levyPaise!) - BigInt(refund[0]?.levyPaise ?? '0');
          expect(b.levies?.reduce((acc, l) => acc + l.amountPaise, 0n) ?? 0n).toBe(levy);
          expect(b.supplyPaise - b.supplyTaxablePaise - levy >= 0n).toBe(true);
          const net = netLines(priced.lines, refund);
          expect(net[0]!.levies[0]).toMatchObject({
            code: 'CESS',
            returnColumn: 'cess',
            label: 'Cess',
          });
        },
      ),
    );
  });
});

describe('a release breakdown with levies (R3-16)', () => {
  const input: ReleaseInput = {
    payeeRef: 'org_vendor',
    payeeKind: 'vendor',
    gstClassification: 'registered',
    taxablePaise: 1_000_000n,
    supplyGstPaise: 180_000n,
    commissionBps: 500n,
    interstate: false,
    tax: SHIPPED_TAX,
    payee: { hasPan: true, individualOrHuf: false, grossThisYearPaise: 0n },
  };
  const cess = { code: 'CESS', label: 'Cess', returnColumn: 'cess', amountPaise: 10_000n };

  it('no levy, or none, is the breakdown it was', () => {
    expect(releaseBreakdown({ ...input, supplyLevies: [] })).toEqual(releaseBreakdown(input));
    expect(releaseBreakdown(input).breakdown).not.toHaveProperty('levies');
  });

  it('a registered supplier’s levy is in its supply; withholdings stay on the taxable value', () => {
    const plain = releaseBreakdown(input);
    const levied = releaseBreakdown({ ...input, supplyLevies: [cess] });
    expect(levied.breakdown.supplyPaise).toBe(plain.breakdown.supplyPaise + 10_000n);
    expect(levied.releasablePaise).toBe(plain.releasablePaise + 10_000n);
    expect(levied.breakdown.levies).toEqual([cess]);
    expect(levied.breakdown.tcsCgstPaise).toBe(plain.breakdown.tcsCgstPaise);
    expect(levied.breakdown.commissionPaise).toBe(plain.breakdown.commissionPaise);
    expect(levied.payeeNetPaise).toBe(plain.payeeNetPaise + 10_000n);
  });

  it('a s.9(5) supply’s levy is {Brand}’s: released beside its GST, not the vendor’s', () => {
    const unregistered = { ...input, gstClassification: 'unregistered' as const };
    const plain = releaseBreakdown(unregistered);
    const levied = releaseBreakdown({ ...unregistered, supplyLevies: [cess] });
    expect(levied.breakdown.supplyPaise).toBe(plain.breakdown.supplyPaise);
    expect(levied.releasablePaise).toBe(plain.releasablePaise + 10_000n);
    expect(levied.payeeNetPaise).toBe(plain.payeeNetPaise);
  });
});

describe('what charges GST alone refuses a levy; the display includes it', () => {
  it('assertNoLevies: none never refuses; a levy, or one that cannot be priced, does', () => {
    expect(code(() => assertNoLevies([], 'The counter'))).toBe('none');
    expect(code(() => assertNoLevies([CESS], 'The counter'))).toBe('LEVY_NOT_SUPPORTED');
    expect(code(() => assertNoLevies(undefined, 'The counter'))).toBe('LEVY_NOT_SUPPORTED');
  });

  it('withGst: unchanged without; with the cess the total includes it; unpriceable shows none', () => {
    expect(withGst(100_000n, 1800, 10)).toEqual({ gstPaise: 180_000n, totalPaise: 1_180_000n });
    expect(withGst(100_000n, 1800, 10, [])).toEqual(withGst(100_000n, 1800, 10));
    expect(withGst(100_000n, 1800, 10, [CESS], 'BOX')).toEqual({
      gstPaise: 180_000n,
      totalPaise: 1_195_000n,
      levyPaise: 15_000n,
    });
    expect(withGst(100_000n, 1800, 10, null, 'BOX')).toBeNull();
  });

  it('a Tally sales voucher books the cess to its column’s ledger and balances; unchanged without', () => {
    const order = {
      id: 'mto_1',
      checkoutId: null,
      invoiceNumber: 'SP/2627/000001',
      dispatchedAt: new Date('2026-10-20T06:00:00Z'),
      interstate: false,
      amountPaise: 1_195_000n,
      taxablePaise: 1_000_000n,
      lineGstPaise: [180_000n],
    };
    const plain = salesVoucher({ ...order, amountPaise: 1_180_000n }, DEFAULT_LEDGERS);
    expect(plain.entries.map((e) => e.ledger)).not.toContain('Output Cess');
    const levied = salesVoucher(
      { ...order, levies: [{ returnColumn: 'cess', amountPaise: 15_000n }] },
      DEFAULT_LEDGERS,
    );
    expect(balances(levied)).toBe(true);
    expect(levied.entries).toContainEqual({ ledger: 'Output Cess', amountPaise: -15_000n });
    expect(levied.entries).toContainEqual({
      ledger: DEFAULT_LEDGERS.outputCgst,
      amountPaise: -90_000n,
    });
    expect(levyLedger('state_levy')).toBe('Output State Levy');
  });
});
