// EMI options as core-api answers them (financing.md §5): two plans, one with no-cost EMI, a
// pay-later provider and a bank offer; for financing.test.tsx and emi-options.test.tsx.
import type { EmiOptions } from '../src/lib/storefront/emi';

export const OPTIONS: EmiOptions = {
  payPaise: '10000000',
  plans: [
    {
      issuer: 'HDFC',
      issuerName: 'HDFC Bank',
      tenureMonths: 6,
      annualRateBps: 1500,
      monthlyPaise: '1740339',
      totalPaise: '10442034',
      interestPaise: '442034',
      noCost: { discountPaise: '423317', payPaise: '9576683', monthlyPaise: '1666667' },
    },
    {
      issuer: 'HDFC',
      issuerName: 'HDFC Bank',
      tenureMonths: 12,
      annualRateBps: 1450,
      monthlyPaise: '901003',
      totalPaise: '10812036',
      interestPaise: '812036',
      noCost: null,
    },
  ],
  payLater: [{ provider: 'mock_paylater', name: 'Pay Later (mock)' }],
  offers: [{ ref: 'o1', title: '10% off with HDFC Bank cards', issuer: 'HDFC', method: 'card' }],
};
