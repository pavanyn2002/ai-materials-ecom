// TX-05's rules (docs/design/lender-financing.md §3 to §5): which invoice may be offered to a
// lender (E1 to E9), the request's state machine (property test), whether a consent stands, the
// checks a lender's KFS must pass before it is shown (L4), what an acceptance needs, and when a
// status update is owed to the lender under the consent (L3).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { invoiceDiscountingRules as r } from '../src/modules/financing';

const NOW = new Date('2026-11-24T10:00:00.000Z');
const DAY = 86_400_000;
const days = (n: number) => new Date(NOW.getTime() + n * DAY);

const LIMITS: r.DiscountLimits = {
  minInvoicePaise: 1_000_000n,
  maxInvoicePaise: 5_000_000_00n,
  maxOpenRequests: 2,
  maxOpenPaise: 10_000_000n,
  minDaysToRelease: 1,
};
const invoice = (over: Partial<r.Receivable> = {}): r.Receivable => ({
  orderId: 'ord_1',
  status: 'delivered',
  invoiceNumber: 'INV-1',
  invoicedAt: days(-2),
  amountPaise: 2_000_000n,
  payWith: 'checkout',
  balanceDue: false,
  matchHold: false,
  releaseAt: days(3),
  ...over,
});
const EMPTY: r.OpenBook = { count: 0, totalPaise: 0n, orderOpen: false };

describe('the days the lender is told (§4)', () => {
  it('gives the invoice’s and the payout’s India dates, not UTC’s', () => {
    // 02:00 IST on 1 April is still 31 March in UTC: the invoice is April's.
    expect(
      r.lenderDays(new Date('2027-03-31T20:30:00.000Z'), new Date('2027-04-07T18:29:59.000Z')),
    ).toEqual({ invoicedOn: '2027-04-01', releaseOn: '2027-04-07' });
    expect(
      r.lenderDays(new Date('2027-03-31T18:29:59.000Z'), new Date('2027-04-07T18:30:00.000Z')),
    ).toEqual({ invoicedOn: '2027-03-31', releaseOn: '2027-04-08' });
  });
});

describe('which invoice may be offered (E2 to E9)', () => {
  it('takes a delivered, invoiced, escrowed and fully paid order within the limits', () => {
    expect(r.receivableProblems(invoice(), LIMITS, EMPTY, NOW)).toEqual([]);
    expect(r.receivableProblems(invoice({ payWith: 'bank_transfer' }), LIMITS, EMPTY, NOW)).toEqual(
      [],
    );
    expect(r.receivableProblems(invoice({ payWith: 'trade_credit' }), LIMITS, EMPTY, NOW)).toEqual(
      [],
    );
  });

  it('refuses each condition with its own code', () => {
    const one = (over: Partial<r.Receivable>, book = EMPTY) =>
      r.receivableProblems(invoice(over), LIMITS, book, NOW);
    for (const status of ['paid', 'dispatched', 'claimed', 'returning', 'released', 'refunded']) {
      expect(one({ status }), status).toContain('INVOICE_NOT_DELIVERED');
    }
    expect(one({ invoiceNumber: null })).toContain('INVOICE_NOT_ISSUED');
    // E4: an allow-list, so TD-17's supplier credit and any later method stay out.
    expect(one({ payWith: 'supplier_credit' })).toContain('INVOICE_NOT_ESCROWED');
    expect(one({ payWith: 'anything_new' })).toContain('INVOICE_NOT_ESCROWED');
    expect(one({ balanceDue: true })).toContain('INVOICE_BALANCE_DUE');
    expect(one({ matchHold: true })).toContain('INVOICE_MATCH_HOLD');
    expect(one({ amountPaise: 999_999n })).toContain('INVOICE_AMOUNT');
    expect(one({ amountPaise: 5_000_000_01n })).toContain('INVOICE_AMOUNT');
    expect(one({ releaseAt: days(0.5) })).toContain('INVOICE_RELEASING');
    expect(one({ releaseAt: null })).toContain('INVOICE_RELEASING');
    expect(one({}, { ...EMPTY, orderOpen: true })).toContain('FINANCING_OPEN');
    expect(one({}, { count: 2, totalPaise: 0n, orderOpen: false })).toContain('FINANCING_LIMIT');
    expect(one({}, { count: 1, totalPaise: 8_000_001n, orderOpen: false })).toContain(
      'FINANCING_LIMIT',
    );
    // At the limit exactly is still within it.
    expect(one({}, { count: 1, totalPaise: 8_000_000n, orderOpen: false })).toEqual([]);
  });

  it('asserts the first problem as an error a caller can act on', () => {
    expect(() => r.assertEligible(invoice({ invoiceNumber: null }), LIMITS, EMPTY, NOW)).toThrow(
      expect.objectContaining({ code: 'INVOICE_NOT_ISSUED', statusCode: 409 }),
    );
    expect(() => r.assertEligible(invoice({ amountPaise: 1n }), LIMITS, EMPTY, NOW)).toThrow(
      expect.objectContaining({ code: 'INVOICE_AMOUNT', statusCode: 422 }),
    );
    expect(() => r.assertEligible(invoice(), LIMITS, EMPTY, NOW)).not.toThrow();
  });
});

describe('the request (§3)', () => {
  it('moves only as the design allows', () => {
    const can = r.INVOICE_REQUEST.can;
    expect(can('submitted', 'approved')).toBe(true);
    expect(can('approved', 'accepted')).toBe(true);
    expect(can('accepted', 'disbursed')).toBe(true);
    expect(can('disbursed', 'closed')).toBe(true);
    expect(can('disbursed', 'withdrawn')).toBe(false);
    expect(can('submitted', 'accepted')).toBe(false);
    expect(can('approved', 'disbursed')).toBe(false);
  });

  it('never leaves a final state, and only undisbursed requests may be withdrawn (property)', () => {
    const states = fc.constantFrom(...r.INVOICE_REQUEST_STATUSES);
    fc.assert(
      fc.property(states, states, (from, to) => {
        if (r.FINAL_INVOICE_STATUSES.includes(from))
          expect(r.INVOICE_REQUEST.can(from, to)).toBe(false);
        if (to === 'withdrawn' && r.INVOICE_REQUEST.can(from, to)) {
          expect(r.UNDISBURSED.includes(from)).toBe(true);
        }
        // Open and final partition the states.
        expect(r.OPEN_INVOICE_STATUSES.includes(from)).toBe(
          !r.FINAL_INVOICE_STATUSES.includes(from),
        );
      }),
    );
  });
});

describe('a consent (L3)', () => {
  it('stands until revoked or its day, and ends at it exactly', () => {
    const given = { revokedAt: null, expiresAt: days(10) };
    expect(r.consentState(given, NOW)).toBe('standing');
    expect(r.consentState(given, days(10))).toBe('ended');
    expect(r.consentState({ revokedAt: days(-1), expiresAt: days(10) }, NOW)).toBe('revoked');
    expect(r.consentEndsAt(NOW, 180).toISOString()).toBe(days(180).toISOString());
  });
});

const KFS: r.InvoiceKfsTerms = {
  version: 'kfs-1',
  lender: 'Lender Ltd (NBFC)',
  invoicePaise: '2000000',
  advancePaise: '1800000',
  discountChargePaise: '15000',
  processingFeePaise: '1000',
  processingFeeGstPaise: '180',
  aprBps: 1800,
  repayOn: '2026-12-24',
  withRecourse: true,
  coolingOffDays: 1,
  grievanceOfficer: 'Grievance Officer, Lender Ltd, grievance@lender.example',
};

describe('the KFS before it is shown (L4, §5)', () => {
  it('passes complete terms within the checks', () => {
    expect(r.kfsProblems(KFS, 2_000_000n, NOW, 1)).toEqual([]);
  });

  it('names each failing check', () => {
    const check = (over: Partial<r.InvoiceKfsTerms>, invoicePaise = 2_000_000n, min = 1) =>
      r.kfsProblems({ ...KFS, ...over }, invoicePaise, NOW, min);
    expect(check({ advancePaise: '2000001' })).toContain('the advance is not within the invoice');
    expect(check({ advancePaise: '0' })).toContain('the advance is not within the invoice');
    expect(check({ invoicePaise: '2100000' })).toContain('the invoice amount is not the one sent');
    expect(check({ repayOn: '2026-11-24' })).toContain('the repayment day is not after today');
    expect(check({ coolingOffDays: 0 })).toContain('the cooling-off period is too short');
    expect(check({}, 2_000_000n, 3)).toContain('the cooling-off period is too short');
  });

  it('counts the cooling-off from the disbursal', () => {
    expect(r.coolingOffEndsAt(NOW, 3).toISOString()).toBe(days(3).toISOString());
  });
});

describe('an acceptance (L4)', () => {
  const approved = {
    status: 'approved' as const,
    kfs: KFS,
    kfsShownAt: days(-0.1),
    offerExpiresAt: days(2),
  };
  it('needs the KFS shown, its version named, before the offer ends', () => {
    expect(r.acceptanceProblem(approved, 'kfs-1', NOW)).toBeNull();
    expect(r.acceptanceProblem({ ...approved, kfsShownAt: null }, 'kfs-1', NOW)?.code).toBe(
      'KFS_NOT_SHOWN',
    );
    expect(r.acceptanceProblem(approved, 'kfs-0', NOW)?.code).toBe('KFS_CHANGED');
    expect(r.acceptanceProblem(approved, 'kfs-1', days(2))?.code).toBe('FINANCING_EXPIRED');
    // An offer the sweep or a read already ended says so.
    expect(r.acceptanceProblem({ ...approved, status: 'expired' }, 'kfs-1', NOW)?.code).toBe(
      'FINANCING_EXPIRED',
    );
    expect(r.acceptanceProblem({ ...approved, status: 'submitted' }, 'kfs-1', NOW)?.code).toBe(
      'INVALID_TRANSITION',
    );
  });
});

describe('the invoice as the lender is told of it (§4 status_updates)', () => {
  it('maps the order to what the lender may know, and owes an update only on a change', () => {
    expect(r.receivableState('delivered')).toBe('held');
    expect(r.receivableState('released')).toBe('released');
    expect(r.receivableState('claimed')).toBe('claimed');
    expect(r.receivableState('returning')).toBe('returning');
    expect(r.receivableState('refunded')).toBe('refunded');
    expect(r.receivableState('refunding')).toBe('refunded');
    const standing = { revokedAt: null, expiresAt: days(10) };
    expect(
      r.updateOwed({ status: 'disbursed', sharedState: 'held' }, standing, 'released', NOW),
    ).toBe(true);
    expect(r.updateOwed({ status: 'disbursed', sharedState: 'held' }, standing, 'held', NOW)).toBe(
      false,
    );
    // Never once the consent is revoked or ended, nor for a request already over.
    expect(
      r.updateOwed(
        { status: 'disbursed', sharedState: 'held' },
        { revokedAt: NOW, expiresAt: days(10) },
        'released',
        NOW,
      ),
    ).toBe(false);
    expect(
      r.updateOwed({ status: 'disbursed', sharedState: 'held' }, standing, 'released', days(10)),
    ).toBe(false);
    expect(r.updateOwed({ status: 'closed', sharedState: 'held' }, standing, 'released', NOW)).toBe(
      false,
    );
  });
});

describe('the lender’s own journey link (review)', () => {
  it('keeps only an https link of a sane length', () => {
    expect(r.safeContinueUrl('https://lender.example/journey/abc')).toBe(
      'https://lender.example/journey/abc',
    );
    expect(r.safeContinueUrl('http://lender.example/journey')).toBeNull();
    expect(r.safeContinueUrl('javascript:alert(1)')).toBeNull();
    expect(r.safeContinueUrl('https://')).toBeNull();
    expect(r.safeContinueUrl(`https://lender.example/${'a'.repeat(600)}`)).toBeNull();
    expect(r.safeContinueUrl(undefined)).toBeNull();
  });
});
