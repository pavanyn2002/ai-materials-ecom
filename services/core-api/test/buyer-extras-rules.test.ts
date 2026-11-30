// FG-13's rules (docs/design/buyer-extras.md DL2, DL3, DL6, DL8, DL10–DL13): when an unpaid
// checkout may be edited and what an edit leaves (property: never adds a line, never keeps a
// dropped one, keeps every untouched quantity); the receipt's figures; a brand letter as typed and
// the badge it gives; a product request's link; duplicate groups (property: the key ignores case,
// spacing and punctuation), what may be merged and which variants are twins.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mergeRules as mr, productRequestRules as pr } from '../src/modules/catalogue';
import { checkoutEditRules as er, receiptVariables } from '../src/modules/commerce';
import { addMonths, letterProblem, mergeBadges } from '../src/modules/network';

const PLAIN: er.EditFacts = {
  status: 'pending_payment',
  buyerOrgId: null,
  procurementContextId: null,
  projectId: null,
  rfqId: null,
  callOffId: null,
  payWith: 'checkout',
  hasEmiPlan: false,
  installationPaise: 0n,
  hasDeposit: false,
  hasSamples: false,
  hasBoqRows: false,
  hasTransportChoice: false,
};

describe('which checkouts may be edited (DL2)', () => {
  it('takes a plain personal checkout waiting for payment', () => {
    expect(er.editBlocker(PLAIN)).toBeNull();
  });

  it('names the first thing that stops one', () => {
    expect(er.editBlocker({ ...PLAIN, status: 'paid' })).toBe('paid');
    expect(er.editBlocker({ ...PLAIN, status: 'lapsed' })).toBe('lapsed');
    expect(er.editBlocker({ ...PLAIN, buyerOrgId: 'org_1' })).toBe('business');
    expect(er.editBlocker({ ...PLAIN, procurementContextId: 'pcx_1' })).toBe('business');
    expect(er.editBlocker({ ...PLAIN, rfqId: 'rfq_1' })).toBe('not_from_cart');
    expect(er.editBlocker({ ...PLAIN, payWith: 'bank_transfer' })).toBe('payment_method');
    expect(er.editBlocker({ ...PLAIN, hasEmiPlan: true })).toBe('payment_method');
    expect(er.editBlocker({ ...PLAIN, hasDeposit: true })).toBe('deposit');
    expect(er.editBlocker({ ...PLAIN, installationPaise: 1n })).toBe('installation');
    expect(er.editBlocker({ ...PLAIN, hasSamples: true })).toBe('samples');
    expect(er.editBlocker({ ...PLAIN, hasBoqRows: true })).toBe('boq');
    expect(er.editBlocker({ ...PLAIN, hasTransportChoice: true })).toBe('transport');
    expect(er.editBlocker({ ...PLAIN, status: 'paid', hasDeposit: true })).toBe('paid');
  });
});

const LINES: er.EditableLine[] = [
  { orderId: 'mto_a', lineNo: 1, variantId: 'var_1', offerId: 'pri_1', quantity: 10 },
  { orderId: 'mto_a', lineNo: 2, variantId: 'var_2', offerId: 'pri_2', quantity: 4 },
  { orderId: 'mto_b', lineNo: 1, variantId: 'var_3', offerId: 'pri_3', quantity: 2 },
];

describe('the lines an edit leaves (DL3, DL5)', () => {
  it('changes a quantity and drops a line, keeping the rest as they are', () => {
    const out = er.editedLines(LINES, [
      { orderId: 'mto_a', lineNo: 1, quantity: 6 },
      { orderId: 'mto_b', lineNo: 1, quantity: 0 },
    ]);
    expect(out).toEqual({
      ok: true,
      wanted: [
        { variantId: 'var_1', offerId: 'pri_1', quantity: 6 },
        { variantId: 'var_2', offerId: 'pri_2', quantity: 4 },
      ],
      dropped: ['var_3'],
    });
  });

  it('refuses a line not the checkout’s, one named twice, a bad quantity, no change or nothing left', () => {
    expect(er.editedLines(LINES, [{ orderId: 'mto_c', lineNo: 1, quantity: 1 }])).toEqual({
      ok: false,
      problem: 'unknown_line',
    });
    expect(
      er.editedLines(LINES, [
        { orderId: 'mto_a', lineNo: 1, quantity: 1 },
        { orderId: 'mto_a', lineNo: 1, quantity: 2 },
      ]),
    ).toEqual({ ok: false, problem: 'repeated_line' });
    expect(er.editedLines(LINES, [{ orderId: 'mto_a', lineNo: 1, quantity: -1 }])).toEqual({
      ok: false,
      problem: 'quantity',
    });
    expect(
      er.editedLines(LINES, [{ orderId: 'mto_a', lineNo: 1, quantity: er.EDIT_MAX_QUANTITY + 1 }]),
    ).toEqual({ ok: false, problem: 'quantity' });
    expect(er.editedLines(LINES, [{ orderId: 'mto_a', lineNo: 1, quantity: 10 }])).toEqual({
      ok: false,
      problem: 'unchanged',
    });
    expect(
      er.editedLines(
        LINES,
        LINES.map((l) => ({ orderId: l.orderId, lineNo: l.lineNo, quantity: 0 })),
      ),
    ).toEqual({ ok: false, problem: 'empty' });
  });

  it('never adds a line, never keeps a dropped one and keeps every untouched quantity', () => {
    fc.assert(
      fc.property(
        fc.array(fc.option(fc.integer({ min: 0, max: 50 }), { nil: undefined }), {
          minLength: LINES.length,
          maxLength: LINES.length,
        }),
        (quantities) => {
          const edits = LINES.flatMap((l, i) =>
            quantities[i] === undefined
              ? []
              : [{ orderId: l.orderId, lineNo: l.lineNo, quantity: quantities[i]! }],
          );
          const out = er.editedLines(LINES, edits);
          if (!out.ok) return;
          const wanted = new Map(out.wanted.map((w) => [w.variantId, w.quantity]));
          expect(out.wanted.length).toBeLessThanOrEqual(LINES.length);
          LINES.forEach((l, i) => {
            const q = quantities[i];
            if (q === undefined) expect(wanted.get(l.variantId)).toBe(l.quantity);
            else if (q === 0) {
              expect(wanted.has(l.variantId)).toBe(false);
              expect(out.dropped).toContain(l.variantId);
            } else expect(wanted.get(l.variantId)).toBe(q);
          });
        },
      ),
    );
  });
});

describe('the payment receipt (DL6)', () => {
  it('lists what was paid in order and totals it once, in rupees', () => {
    const v = receiptVariables({
      checkoutId: 'chk_01ABC',
      paymentRef: 'pin_1',
      method: 'checkout',
      issuer: { name: 'Brand', legalName: 'Brand Pvt Ltd', gstin: '29AAAAA0000A1Z5', address: 'x' },
      payer: 'Asha',
      city: 'Bengaluru',
      issuedAt: new Date('2026-11-27T08:30:00Z'),
      entries: [
        {
          orderId: 'mto_b',
          sellerName: 'B',
          kind: 'balance',
          amountPaise: 50_000n,
          paidAt: new Date('2026-11-28T00:00:00Z'),
        },
        {
          orderId: 'mto_a',
          sellerName: 'A',
          kind: 'checkout',
          amountPaise: 118_000n,
          paidAt: new Date('2026-11-27T08:00:00Z'),
        },
      ],
    });
    expect(v.number).toBe('R-01ABC');
    expect(v.method).toBe('Online payment');
    expect(v.issuedAt).toBe('2026-11-27 14:00');
    expect(v.entries.map((e) => [e.orderId, e.balance, e.amount])).toEqual([
      ['mto_a', false, '₹1,180.00'],
      ['mto_b', true, '₹500.00'],
    ]);
    expect(v.total).toBe('₹1,680.00');
  });
});

describe('a brand letter as typed (DL8) and the badge it gives (DL10)', () => {
  const OK = {
    brand: 'Acme Tiles',
    role: 'dealer' as const,
    stateCodes: ['29'],
    issuedOn: '2026-01-01',
    validUntil: '2027-12-31',
  };
  const TODAY = '2026-11-27';

  it('takes a letter in force within the months allowed', () => {
    expect(letterProblem(OK, TODAY, 36)).toBeNull();
  });

  it('refuses each fault', () => {
    expect(letterProblem({ ...OK, brand: ' x ' }, TODAY, 36)).toBe('brand');
    expect(letterProblem({ ...OK, stateCodes: [] }, TODAY, 36)).toBe('states');
    expect(letterProblem({ ...OK, stateCodes: ['29', '29'] }, TODAY, 36)).toBe('states');
    expect(letterProblem({ ...OK, stateCodes: ['KA'] }, TODAY, 36)).toBe('states');
    expect(letterProblem({ ...OK, issuedOn: '2026-11-28' }, TODAY, 36)).toBe('issued_after_today');
    expect(letterProblem({ ...OK, validUntil: TODAY }, TODAY, 36)).toBe('expired');
    expect(letterProblem({ ...OK, validUntil: '2025-12-31' }, TODAY, 36)).toBe(
      'until_before_issue',
    );
    expect(letterProblem(OK, TODAY, 12)).toBe('too_long');
  });

  it('adds months, clamped to the month’s end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-15', 14)).toBe('2028-01-15');
  });

  it('badges verified letters in force; a brand’s own badge and a distributor’s win', () => {
    const letters = [
      { orgId: 'org_a', role: 'dealer' as const, status: 'verified' as const, validUntil: TODAY },
      {
        orgId: 'org_a',
        role: 'distributor' as const,
        status: 'verified' as const,
        validUntil: '2027-01-01',
      },
      {
        orgId: 'org_b',
        role: 'dealer' as const,
        status: 'pending' as const,
        validUntil: '2027-01-01',
      },
      {
        orgId: 'org_c',
        role: 'distributor' as const,
        status: 'verified' as const,
        validUntil: '2026-11-26',
      },
      {
        orgId: 'org_d',
        role: 'distributor' as const,
        status: 'verified' as const,
        validUntil: '2027-01-01',
      },
    ];
    const badges = mergeBadges(new Map([['org_d', 'dealer' as const]]), letters, TODAY);
    expect([...badges].sort()).toEqual([
      ['org_a', 'distributor'],
      ['org_d', 'dealer'],
    ]);
  });
});

describe('a product request’s link (DL11)', () => {
  it('takes an https address or nothing', () => {
    expect(pr.safeLink(undefined)).toBeNull();
    expect(pr.safeLink('  ')).toBeNull();
    expect(pr.safeLink('https://maker.example/p/1')).toBe('https://maker.example/p/1');
    expect(pr.safeLink('http://maker.example/p/1')).toBe('invalid');
    expect(pr.safeLink('javascript:alert(1)')).toBe('invalid');
    expect(pr.safeLink(`https://maker.example/${'a'.repeat(600)}`)).toBe('invalid');
    expect(pr.cleanText('  Acme   Tiles ')).toBe('Acme Tiles');
  });
});

describe('duplicate products (DL12, DL13)', () => {
  const P = (id: string, title: string, brand = 'Acme', categoryId = 'cat_1') => ({
    id,
    categoryId,
    brand,
    title,
    status: 'active',
    mergedIntoId: null as string | null,
  });

  it('groups products of one category, brand and title, leaving merged and lone ones out', () => {
    const groups = mr.duplicateGroups([
      P('prd_2', 'Vitrified Tile 600x600'),
      P('prd_1', 'vitrified tile, 600x600'),
      P('prd_3', 'Vitrified Tile 600x600', 'Other'),
      P('prd_4', 'Vitrified Tile 600x600', 'Acme', 'cat_2'),
      { ...P('prd_5', 'Vitrified Tile 600x600'), mergedIntoId: 'prd_1' },
    ]);
    expect(groups.map((g) => g.map((p) => p.id))).toEqual([['prd_1', 'prd_2']]);
  });

  it('keys a title the same whatever its case, spacing and punctuation', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 30 }), (title) => {
        const noisy = `  ${title.toUpperCase().split('').join(' ')} !! `;
        expect(mr.titleKey(noisy).replace(/ /g, '')).toBe(
          mr.titleKey(title.toUpperCase()).replace(/ /g, ''),
        );
      }),
    );
  });

  it('refuses what cannot be merged', () => {
    const kept = { id: 'prd_1', categoryId: 'cat_1', status: 'active', mergedIntoId: null };
    expect(mr.mergeProblem(kept, { id: 'prd_1', categoryId: 'cat_1', mergedIntoId: null })).toBe(
      'same_product',
    );
    expect(mr.mergeProblem(kept, { id: 'prd_2', categoryId: 'cat_2', mergedIntoId: null })).toBe(
      'other_category',
    );
    expect(mr.mergeProblem(kept, { id: 'prd_2', categoryId: 'cat_1', mergedIntoId: 'prd_9' })).toBe(
      'already_merged',
    );
    expect(
      mr.mergeProblem(
        { ...kept, status: 'archived' },
        { id: 'prd_2', categoryId: 'cat_1', mergedIntoId: null },
      ),
    ).toBe('kept_archived');
    expect(
      mr.mergeProblem(kept, { id: 'prd_2', categoryId: 'cat_1', mergedIntoId: null }),
    ).toBeNull();
  });

  it('pairs an active duplicate variant with the kept product’s active twin only', () => {
    const kept = [
      { id: 'var_k1', status: 'active', attributes: { size: '600x600', finish: 'matt' } },
      { id: 'var_k2', status: 'discontinued', attributes: { size: '300x300', finish: 'matt' } },
    ];
    const dup = [
      { id: 'var_d1', status: 'active', attributes: { size: '600x600', finish: 'matt', x: 1 } },
      { id: 'var_d2', status: 'active', attributes: { size: '300x300', finish: 'matt' } },
      { id: 'var_d3', status: 'discontinued', attributes: { size: '600x600', finish: 'matt' } },
    ];
    expect(mr.pairTwins(kept, dup, ['size', 'finish'])).toEqual([
      { variantId: 'var_d1', twinId: 'var_k1' },
      { variantId: 'var_d2', twinId: null },
      { variantId: 'var_d3', twinId: null },
    ]);
  });

  it('replaces the duplicate in a list once', () => {
    expect(mr.replaceInList(['prd_1', 'prd_2', 'prd_3'], 'prd_2', 'prd_1')).toEqual([
      'prd_1',
      'prd_3',
    ]);
    expect(mr.replaceInList(['prd_2', 'prd_3'], 'prd_2', 'prd_1')).toEqual(['prd_1', 'prd_3']);
  });
});
