// A supplier's own delivery (docs/design/own-delivery.md, FG-14), its pure rules: the delivery
// code (bound to its delivery and issue, compared in constant time, locked after five) and the
// challan (its number under r.55's sixteen characters, the financial year, a part's lines priced
// pro rata).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  challanHtml,
  challanRules,
  deliveryCodeRules,
  type OrderLine,
} from '../src/modules/commerce';

const { challanLines, challanNumber, challanTotals, financialYearOf } = challanRules;
const {
  codeNeeded,
  DELIVERY_CODE_MAX_ATTEMPTS,
  deliveryCode,
  deliveryCodeMatches,
  deliveryCodeState,
  deliveryCodeView,
  mayRenew,
} = deliveryCodeRules;

const KEY = Buffer.alloc(32, 7).toString('base64');
const facts = (over: Partial<Parameters<typeof deliveryCodeState>[0]> = {}) => ({
  targetId: 'odp_1',
  issue: 1,
  attempts: 0,
  confirmedAt: null,
  ...over,
});

describe('the delivery code (D1–D4)', () => {
  it('is six digits, the same for a delivery and issue, other for another or a later issue', () => {
    const code = deliveryCode(KEY, 'odp_1', 1);
    expect(code).toMatch(/^\d{6}$/);
    expect(deliveryCode(KEY, 'odp_1', 1)).toBe(code);
    expect(deliveryMatches(code)).toBe(true);
    expect(deliveryCodeMatches(KEY, facts({ targetId: 'odp_2' }), code)).toBe(
      deliveryCode(KEY, 'odp_2', 1) === code,
    );
    expect(deliveryCodeMatches(KEY, facts({ issue: 2 }), code)).toBe(
      deliveryCode(KEY, 'odp_1', 2) === code,
    );
    expect(deliveryMatches('12345')).toBe(false);
    expect(deliveryMatches(`${code} `)).toBe(false);
  });

  it('never matches a code of the wrong shape, for any delivery', () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1, max: 5 }), (code, issue) => {
        fc.pre(!/^\d{6}$/.test(code));
        expect(deliveryCodeMatches(KEY, facts({ issue }), code)).toBe(false);
      }),
    );
  });

  it('locks after five wrong entries and renews at most five times', () => {
    expect(deliveryCodeState(facts({ attempts: DELIVERY_CODE_MAX_ATTEMPTS - 1 }))).toBe('active');
    expect(deliveryCodeState(facts({ attempts: DELIVERY_CODE_MAX_ATTEMPTS }))).toBe('locked');
    expect(deliveryCodeState(facts({ confirmedAt: new Date() }))).toBe('confirmed');
    expect(mayRenew(facts({ issue: 4 }))).toBe(true);
    expect(mayRenew(facts({ issue: 5 }))).toBe(false);
    expect(mayRenew(facts({ confirmedAt: new Date() }))).toBe(false);
    expect(deliveryCodeView(facts({ attempts: 2, issue: 3 }))).toMatchObject({
      state: 'active',
      attemptsLeft: 3,
      issuesLeft: 2,
    });
    expect(JSON.stringify(deliveryCodeView(facts()))).not.toMatch(/\d{6}/);
  });

  it('is asked for by the policy', () => {
    expect(codeNeeded('off', true)).toBe('skip');
    expect(codeNeeded('optional', false)).toBe('skip');
    expect(codeNeeded('optional', true)).toBe('check');
    expect(codeNeeded('required', false)).toBe('missing');
    expect(codeNeeded('required', true)).toBe('check');
  });
});

function deliveryMatches(code: string) {
  return deliveryCodeMatches(KEY, facts(), code);
}

const line = (over: Partial<OrderLine> = {}): OrderLine =>
  ({
    lineNo: 1,
    listItemId: null,
    priceItemId: 'pri_1',
    variantId: 'var_1',
    sku: 'TILE-1',
    description: 'Vitrified tile 600x600',
    categoryId: 'cat_1',
    hsn: '6907',
    unit: 'BOX',
    quantity: 10,
    unitPricePaise: '100000',
    taxablePaise: '1000000',
    gstRateBps: 1800,
    gstPaise: '180000',
    totalPaise: '1180000',
    ...over,
  }) as OrderLine;

describe('the delivery challan (C1–C3)', () => {
  it('numbers within sixteen characters, per financial year', () => {
    expect(financialYearOf('2026-04-01')).toBe('2627');
    expect(financialYearOf('2027-03-31')).toBe('2627');
    expect(financialYearOf('2026-03-31')).toBe('2526');
    expect(challanNumber('DC', '2627', 7)).toBe('DC/2627/000007');
    expect(challanNumber('DCHL', '2627', 1)).toBe('DCHL/2627/000001');
    expect(challanNumber('DCHLN', '2627', 1)).toBeNull();
    expect(challanNumber('DC', '2627', 1_000_000)).toBe('DC/2627/1000000');
    expect(challanNumber('TOOLONG', '2627', 1)).toBeNull();
    expect(challanNumber('dc', '2627', 1)).toBeNull();
    expect(challanNumber('DC', '2627', 0)).toBeNull();
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z0-9]{1,4}$/),
        fc.integer({ min: 1, max: 9_999_999 }),
        (p, n) => {
          const number = challanNumber(p, '2627', n);
          expect(number === null || number.length <= 16).toBe(true);
        },
      ),
    );
  });

  it('prices a part pro rata, the whole line at its own value, never above it', () => {
    const order = [
      line(),
      line({
        lineNo: 2,
        hsn: '2523',
        description: 'Cement',
        unit: 'BAG',
        quantity: 3,
        taxablePaise: '100000',
        gstRateBps: 2800,
        gstPaise: '28000',
      }),
    ];
    const lines = challanLines(order, [
      { lineNo: 1, quantity: 4, batch: 'B7' },
      { lineNo: 2, quantity: 1 },
    ]);
    expect(lines).toMatchObject([
      { lineNo: 1, quantity: 4, batch: 'B7', hsn: '6907', taxablePaise: 400000n, gstPaise: 72000n },
      { lineNo: 2, quantity: 1, batch: null, taxablePaise: 33333n, gstPaise: 9333n },
    ]);
    expect(challanTotals(lines)).toEqual({
      taxablePaise: 433333n,
      gstPaise: 81333n,
      totalPaise: 514666n,
    });
    expect(challanLines(order, [{ lineNo: 1, quantity: 10 }])[0]!.taxablePaise).toBe(1_000_000n);
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1000 }),
        fc.bigInt(0n, 10_000_000_000n),
        (of, whole) => {
          const q = Math.max(1, Math.floor(of / 2));
          const [l] = challanLines(
            [line({ quantity: of, taxablePaise: String(whole) })],
            [{ lineNo: 1, quantity: q }],
          );
          expect(l!.taxablePaise <= whole).toBe(true);
        },
      ),
    );
    expect(() => challanLines(order, [{ lineNo: 9, quantity: 1 }])).toThrow();
  });
});

describe('the challan’s page (C4)', () => {
  it('prints r.55’s fields and escapes what a person wrote', () => {
    const html = challanHtml({
      number: 'DC/2627/000007',
      date: '2026-11-27',
      orderId: 'mto_1',
      invoiceNumber: 'ST/2627/0042',
      partSeq: 2,
      consignor: { name: 'Sharma Tiles', gstin: '29AAACS1234Q1Z5', address: 'Bengaluru' },
      consignee: { name: 'Rao Builders', address: 'Tower B, Whitefield', gstin: null },
      placeOfSupply: '29',
      vehicleNumber: 'KA01AB1234',
      ewayBillNumber: null,
      lines: challanLines(
        [line({ description: '<script>x</script> tile' })],
        [{ lineNo: 1, quantity: 4, batch: 'B7' }],
      ),
    });
    expect(html).toContain('DC/2627/000007');
    expect(html).toContain('29AAACS1234Q1Z5');
    expect(html).toContain('6907');
    expect(html).toContain('4 BOX');
    expect(html).toContain('Not a tax invoice');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('E-way bill');
  });
});
