// A business's own suppliers, negotiated rates and call-offs: the pure rules
// (docs/design/rate-agreements.md; plan TD-27): the machines, invite codes, what a version's
// terms may say, how an agreement stands on a day, the agreed price, and how the agreed
// quantities and value are used and given back.
import { describe, expect, it } from 'vitest';
import {
  agreedUnitPaise,
  agreementStanding,
  AGREEMENT_VERSION,
  CALL_OFF,
  callOffProblems,
  capacityProblem,
  inviteCodeFrom,
  inviteCodeOf,
  lineKeyOf,
  RATE_AGREEMENT,
  releaseClosed,
  releaseOrder,
  remainingOf,
  SUPPLIER_LINK,
  termsProblems,
  usedOf,
  type CallOffLine,
  type CategoryRateLine,
  type OfferRateLine,
  type RateTerms,
} from '../src/modules/commerce';

const TERMS: RateTerms = {
  validFrom: '2026-11-15',
  validUntil: '2027-03-31',
  contextIds: null,
  lines: [
    {
      lineNo: 1,
      kind: 'offer',
      offerId: 'cpi_1',
      variantId: 'var_1',
      unitPricePaise: '90000',
      minQuantity: 10,
      maxQuantity: 100,
    },
    { lineNo: 2, kind: 'category', categoryId: 'cat_1', discountBps: 1250, minQuantity: 1 },
  ],
  valueCeilingPaise: '10000000',
  minOrderPaise: '500000',
  paymentTerms: '30 days from the invoice',
  note: null,
  sourceBidId: null,
};
const BOUNDS = { today: '2026-11-13', maxLines: 100, maxDays: 366 };

const line = (over: Partial<CallOffLine> = {}): CallOffLine => ({
  lineNo: 1,
  key: 'offer:cpi_1',
  offerId: 'cpi_1',
  variantId: 'var_1',
  sellerOrgId: 'org_s',
  quantity: 10,
  unitPricePaise: '90000',
  amountPaise: '900000',
  orderId: 'mto_1',
  released: false,
  ...over,
});

describe('the machines (A1, A2, A3, A6)', () => {
  it('moves a link, an agreement, a version and a call-off only along their arrows', () => {
    expect(SUPPLIER_LINK.can('invited', 'active')).toBe(true);
    expect(SUPPLIER_LINK.can('withdrawn', 'active')).toBe(false);
    expect(SUPPLIER_LINK.can('ended', 'active')).toBe(false);
    expect(RATE_AGREEMENT.can('proposed', 'active')).toBe(true);
    expect(RATE_AGREEMENT.can('ended', 'active')).toBe(false);
    expect(AGREEMENT_VERSION.can('proposed', 'confirmed')).toBe(true);
    expect(AGREEMENT_VERSION.can('rejected', 'confirmed')).toBe(false);
    expect(AGREEMENT_VERSION.can('confirmed', 'proposed')).toBe(false);
    expect(CALL_OFF.can('placing', 'draft')).toBe(true);
    expect(CALL_OFF.can('placed', 'draft')).toBe(false);
    expect(CALL_OFF.can('placing', 'cancelled')).toBe(false);
  });
});

describe('an invite code (A1)', () => {
  it('is 12 readable characters, read back as typed', () => {
    const code = inviteCodeOf(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 255]));
    expect(code).toMatch(/^[A-Z2-9]{12}$/);
    expect(code).not.toMatch(/[ILOU01]/);
    expect(inviteCodeFrom(` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `)).toBe(code);
    expect(inviteCodeFrom('SHORT')).toBeNull();
    expect(inviteCodeFrom('ABCDEFGHIJKL')).toBeNull();
  });
});

describe('a version’s terms (A3)', () => {
  it('stand when dated, priced and bounded', () => {
    expect(termsProblems(TERMS, BOUNDS)).toEqual([]);
  });

  it('refuse past, reversed or too long validity', () => {
    expect(termsProblems({ ...TERMS, validUntil: '2026-11-12' }, BOUNDS)).toContain(
      'validUntil is today or later',
    );
    expect(
      termsProblems({ ...TERMS, validFrom: '2026-12-01', validUntil: '2026-11-30' }, BOUNDS),
    ).toContain('validUntil is on or after validFrom');
    expect(termsProblems({ ...TERMS, validUntil: '2027-11-16' }, BOUNDS)).toContain(
      'a version runs at most 366 days',
    );
    expect(termsProblems({ ...TERMS, validFrom: '2026-02-30' }, BOUNDS)).toContain(
      'validFrom and validUntil are dates',
    );
  });

  it('refuse lines that are missing, repeated, unpriced or out of bounds', () => {
    expect(termsProblems({ ...TERMS, lines: [] }, BOUNDS)).toContain('name at least one line');
    const [offer, category] = TERMS.lines as [OfferRateLine, CategoryRateLine];
    expect(termsProblems({ ...TERMS, lines: [offer, { ...offer, lineNo: 3 }] }, BOUNDS)).toContain(
      'an offer is named twice',
    );
    expect(
      termsProblems({ ...TERMS, lines: [offer, { ...category, lineNo: 1 }] }, BOUNDS),
    ).toContain('a line number is used twice');
    expect(
      termsProblems({ ...TERMS, lines: [{ ...offer, unitPricePaise: '0' }] }, BOUNDS),
    ).toContain('line 1: a price above zero');
    expect(termsProblems({ ...TERMS, lines: [{ ...offer, maxQuantity: 5 }] }, BOUNDS)).toContain(
      'line 1: maxQuantity at least minQuantity',
    );
    expect(
      termsProblems({ ...TERMS, lines: [{ ...category, discountBps: 9500 }] }, BOUNDS),
    ).toContain('line 2: discountBps between 1 and 9000');
    expect(termsProblems(TERMS, { ...BOUNDS, maxLines: 1 })).toContain(
      'an agreement has at most 1 lines',
    );
  });

  it('refuse a minimum order above the value agreed, empty sites and long words', () => {
    expect(termsProblems({ ...TERMS, minOrderPaise: '20000000' }, BOUNDS)).toContain(
      'minOrderPaise is at most valueCeilingPaise',
    );
    expect(termsProblems({ ...TERMS, contextIds: [] }, BOUNDS)).toContain(
      'sites name at least one, or none at all for every site',
    );
    expect(termsProblems({ ...TERMS, note: 'x'.repeat(1001) }, BOUNDS)).toContain(
      'note is 1 to 1000 characters',
    );
  });
});

describe('how an agreement stands (A4)', () => {
  it('is read against the day, with no sweep', () => {
    expect(agreementStanding('proposed', null, '2026-11-20')).toBe('proposed');
    expect(agreementStanding('active', TERMS, '2026-11-14')).toBe('not_yet');
    expect(agreementStanding('active', TERMS, '2026-11-15')).toBe('active');
    expect(agreementStanding('active', TERMS, '2027-03-31')).toBe('active');
    expect(agreementStanding('active', TERMS, '2027-04-01')).toBe('expired');
    expect(agreementStanding('ended', TERMS, '2026-12-01')).toBe('ended');
  });
});

describe('the agreed price (A5)', () => {
  it('is the line’s own price, or the offer’s less the discount, rounded down', () => {
    expect(agreedUnitPaise(TERMS.lines[0]!, 123_456n)).toBe(90_000n);
    // 12.5% off ₹1,000.01: 87,500.875 paise, rounded down.
    expect(agreedUnitPaise(TERMS.lines[1]!, 100_001n)).toBe(87_500n);
  });
});

describe('a call-off’s lines (A6)', () => {
  it('name agreement lines once, at their minimum, with an offer for a category', () => {
    expect(callOffProblems(TERMS, [{ lineNo: 1, quantity: 10 }], 'pcx_1')).toEqual([]);
    expect(
      callOffProblems(
        TERMS,
        [
          { lineNo: 9, quantity: 1 },
          { lineNo: 1, quantity: 9 },
          { lineNo: 1, quantity: 10 },
          { lineNo: 2, quantity: 1 },
        ],
        'pcx_1',
      ),
    ).toEqual([
      { lineNo: 9, problem: 'line_unknown' },
      { lineNo: 1, problem: 'below_minimum' },
      { lineNo: 1, problem: 'line_twice' },
      { lineNo: 2, problem: 'offer_required' },
    ]);
    expect(
      callOffProblems(TERMS, [{ lineNo: 1, quantity: 10, offerId: 'cpi_other' }], 'pcx_1'),
    ).toEqual([{ lineNo: 1, problem: 'offer_mismatch' }]);
  });

  it('are for the agreement’s sites only', () => {
    const scoped = { ...TERMS, contextIds: ['pcx_1'] };
    expect(callOffProblems(scoped, [{ lineNo: 1, quantity: 10 }], 'pcx_2')).toEqual([
      { lineNo: null, problem: 'site_not_covered' },
    ]);
  });
});

describe('what an agreement’s call-offs use and leave (A7)', () => {
  it('counts placing and placed call-offs, never drafts, cancelled ones or lines given back', () => {
    const used = usedOf([
      { status: 'placed', lines: [line()] },
      { status: 'placing', lines: [line({ quantity: 20, amountPaise: '1800000' })] },
      { status: 'draft', lines: [line({ quantity: 50 })] },
      { status: 'cancelled', lines: [line({ quantity: 50 })] },
      { status: 'placed', lines: [line({ quantity: 30, released: true })] },
    ]);
    expect(used.byKey.get('offer:cpi_1')).toBe(30);
    expect(used.valuePaise).toBe(2_700_000n);
    const left = remainingOf(TERMS, used);
    expect(left.byLine.get(1)).toBe(70);
    expect(left.byLine.get(2)).toBeNull();
    expect(left.valuePaise).toBe(7_300_000n);
  });

  it('counts units by what a line is, not its number, across versions', () => {
    expect(lineKeyOf(TERMS.lines[0]!)).toBe('offer:cpi_1');
    expect(lineKeyOf(TERMS.lines[1]!)).toBe('category:cat_1');
    // Version 1 called off 20 of offer cpi_1 as line 1; version 2 renumbers it line 2 and gives
    // line 1 to another offer: the 20 stay with cpi_1, the other offer starts at none.
    const used = usedOf([{ status: 'placed', lines: [line({ quantity: 20 })] }]);
    const v2: RateTerms = {
      ...TERMS,
      valueCeilingPaise: null,
      minOrderPaise: null,
      lines: [
        {
          lineNo: 1,
          kind: 'offer',
          offerId: 'cpi_2',
          variantId: 'var_2',
          unitPricePaise: '40000',
          minQuantity: 1,
          maxQuantity: 10,
        },
        { ...(TERMS.lines[0] as OfferRateLine), lineNo: 2 },
      ],
    };
    const left = remainingOf(v2, used);
    expect(left.byLine.get(1)).toBe(10);
    expect(left.byLine.get(2)).toBe(80);
    const ofOther = line({ lineNo: 1, key: 'offer:cpi_2', offerId: 'cpi_2', quantity: 10 });
    expect(capacityProblem(v2, used, [ofOther])).toBeNull();
    const ofFirst = line({ lineNo: 2, quantity: 81 });
    expect(capacityProblem(v2, used, [ofFirst])).toEqual({
      lineNo: 2,
      problem: 'above_agreed_quantity',
    });
  });

  it('refuses a call-off past the agreed units or value, or under the minimum order', () => {
    const used = usedOf([{ status: 'placed', lines: [line({ quantity: 95 })] }]);
    expect(capacityProblem(TERMS, used, [line({ quantity: 5 })])).toBeNull();
    expect(capacityProblem(TERMS, used, [line({ quantity: 6 })])).toEqual({
      lineNo: 1,
      problem: 'above_agreed_quantity',
    });
    expect(capacityProblem(TERMS, used, [line({ amountPaise: '400000' })])).toEqual({
      lineNo: null,
      problem: 'below_minimum_order',
    });
    const full = usedOf([{ status: 'placed', lines: [line({ amountPaise: '9800000' })] }]);
    expect(capacityProblem(TERMS, full, [line({ quantity: 1, amountPaise: '500000' })])).toEqual({
      lineNo: null,
      problem: 'above_agreed_value',
    });
  });

  it('gives back exactly the units a closed rest will not send, once (batch 10 review M1)', () => {
    // 100 called off at ₹900 (₹90,000); 60 sent, the rest closed: 40 units and ₹36,000 come back.
    const lines = [line({ quantity: 100, amountPaise: '9000000' })];
    const closed = releaseClosed(lines, 'mto_1', [
      { variantId: lines[0]!.variantId, quantity: 40 },
    ]);
    expect(closed.released).toBe(40);
    expect(closed.lines[0]).toMatchObject({ released: false, releasedQuantity: 40 });
    const used = usedOf([{ status: 'placed', lines: closed.lines }]);
    expect(used.byKey.get('offer:cpi_1')).toBe(60);
    expect(used.valuePaise).toBe(5_400_000n);
    // Again, or for another order: nothing more.
    expect(
      releaseClosed(closed.lines, 'mto_1', [{ variantId: lines[0]!.variantId, quantity: 40 }])
        .released,
    ).toBe(0);
    expect(
      releaseClosed(lines, 'mto_9', [{ variantId: lines[0]!.variantId, quantity: 40 }]).released,
    ).toBe(0);
    // Never more than the line, and a cancellation after it gives back only the rest.
    const all = releaseClosed(lines, 'mto_1', [{ variantId: lines[0]!.variantId, quantity: 500 }]);
    expect(all.lines[0]!.releasedQuantity).toBe(100);
    const cancelled = releaseOrder(closed.lines, 'mto_1');
    expect(cancelled.released).toBe(1);
    expect(
      usedOf([{ status: 'placed', lines: cancelled.lines }]).byKey.get('offer:cpi_1') ?? 0,
    ).toBe(0);
  });

  it('gives a cancelled order’s lines back once', () => {
    const lines = [line(), line({ lineNo: 2, orderId: 'mto_2' })];
    const once = releaseOrder(lines, 'mto_1');
    expect(once.released).toBe(1);
    expect(once.lines.map((l) => l.released)).toEqual([true, false]);
    const again = releaseOrder(once.lines, 'mto_1');
    expect(again.released).toBe(0);
    expect(again.lines).toEqual(once.lines);
  });
});
