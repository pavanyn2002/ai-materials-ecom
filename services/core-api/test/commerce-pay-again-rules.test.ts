// Paying a checkout again (marketplace-orders.md §5: `POST /v1/checkouts/:id/pay` replays the same
// intent while its window is open): the request names how the checkout opened its intent, its EMI
// plan included (financing.md §4), since Payments refuses a key sent with another request.
import { describe, expect, it } from 'vitest';
import { payAgainTerms } from '../src/modules/commerce';

const emiPlan = { issuer: 'HDFC', tenureMonths: 6, annualRateBps: 1500, monthlyPaise: '170000' };

describe('paying a checkout again', () => {
  it('names a no-cost EMI checkout’s plan, as the checkout opened its intent', () => {
    expect(payAgainTerms({ payWith: 'checkout', emiPlan })).toEqual({
      emi: { tenureMonths: 6, issuer: 'HDFC' },
    });
  });

  it('names who pays, and nothing more for a checkout paid in full', () => {
    expect(payAgainTerms({ payWith: 'checkout', emiPlan: null })).toEqual({});
    expect(payAgainTerms({ payWith: 'trade_credit', emiPlan: null })).toEqual({ lender: true });
    expect(payAgainTerms({ payWith: 'bank_transfer', emiPlan: null })).toEqual({
      bankTransfer: true,
    });
    expect(payAgainTerms({ payWith: 'supplier_credit', emiPlan: null })).toEqual({
      supplierCredit: true,
    });
  });
});
